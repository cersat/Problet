// Общие папки: папка этого компьютера, которую видят другие люди через сервер Problet.
// Браузер держит поток событий сервера, получает по нему просьбы гостей и отвечает на них. Файлы на сервере не лежат: он пропускает их кусками.
// Доступ проверяется здесь (folderbox.js и this.write), сервер и страница гостя могут просить что угодно.
// Папка открыта, пока работает браузер: закрыли его или нажали «Закрыть доступ» — гости отключены
const crypto = require('crypto');
const path = require('path');
const sync = require('./sync');
const { request, stream, ShareError } = require('./share');
const box = require('./folderbox');

const ID = /^[A-Za-z0-9_-]{12}$/;
const RID = /^[A-Za-z0-9_-]{16}$/;
const WRITE_OPS = new Set(['write', 'mkdir', 'rename', 'delete']);
const COLOR = /^#[0-9a-f]{6}$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Host {
	constructor(dir, deps) {
		this.local = crypto.randomUUID(); // номер для страницы «Общие папки»
		this.dir = dir;
		this.name = path.basename(dir) || dir;
		this.deps = deps;
		this.box = box.create(dir, deps.trash);
		this.id = '';
		this.key = '';
		this.linkKey = '';
		this.users = [];
		this.link = false;
		this.write = false;
		this.guests = [];
		this.active = false;
		this.online = false;
		this.ctl = null;
	}

	headers() {
		return { 'X-Share-Key': this.key };
	}

	get linkUrl() {
		return this.link ? sync.siteUrl('f/' + this.id) + '#' + this.linkKey : '';
	}

	view() {
		return { id: this.local, dir: this.dir, name: this.name, users: this.users, link: this.link, linkUrl: this.linkUrl, write: this.write, online: this.online, guests: this.guests };
	}

	async start({ users, link, write }) {
		const auth = sync.authHeaders();
		if (!auth) throw new ShareError('Чтобы делиться папками, войди в аккаунт Problet: Настройки → Синхронизация', 401);
		let r;
		try {
			r = await request('POST', '/folder', { headers: auth, body: { title: this.name, users, link, write } });
		} catch (e) {
			// Прежний сервер этого адреса не знает и отвечает не своей ошибкой
			throw e.bare && (e.status === 404 || e.status === 405) ? new ShareError('Сервер Problet ещё не умеет общие папки: его нужно обновить', e.status) : e;
		}
		Object.assign(this, { id: r.id, key: r.key, linkKey: r.linkKey, users, link, write, active: true });
		this.listen();
	}

	async update({ users, link, write }) {
		const wrote = this.write;
		// Запрещаем у себя сразу, а разрешаем только после ответа сервера
		if (!write) this.write = false;
		if (wrote && !write) this.box.dropUploads();
		try {
			await request('POST', '/folder/' + this.id + '/settings', { headers: this.headers(), body: { users, link, write } });
		} catch (e) {
			if (e.status !== 404) this.write = wrote && write;
			throw e;
		}
		Object.assign(this, { users, link, write });
	}

	async listen() {
		while (this.active) {
			this.ctl = new AbortController();
			try {
				await stream('/folder/' + this.id + '/host', this.headers(), (ev, d) => this.onEvent(ev, d), this.ctl.signal);
			} catch (e) {
				if (e.status === 404) return this.ended('gone');
			}
			if (!this.active) return;
			if (this.online) {
				this.online = false;
				this.deps.changed();
			}
			await sleep(2000);
		}
	}

	onEvent(ev, d) {
		if (!this.active) return;
		if (ev === 'guests') {
			this.online = true;
			this.guests = (Array.isArray(d.guests) ? d.guests : []).slice(0, 50).map((g) => ({ name: String((g && g.name) || '').slice(0, 40), nick: String((g && g.nick) || '').slice(0, 40), color: COLOR.test(g && g.color) ? g.color : '' }));
			this.deps.changed();
		} else if (ev === 'req') this.serve(d);
		else if (ev === 'end') this.ended(d.reason);
	}

	// Просьба гостя. Любой ответ, в том числе отказ, уходит серверу: он ждёт его и передаёт гостю
	async serve(q) {
		if (!q || !RID.test(String(q.rid))) return;
		let headers = { ...this.headers(), 'Content-Type': 'application/json' };
		let raw;
		try {
			const r = await this.run(q);
			if (r.buf) {
				headers = { ...headers, 'Content-Type': 'application/octet-stream', 'X-File-Size': String(r.size), 'X-File-Mtime': String(r.mtime) };
				raw = r.buf;
			} else raw = Buffer.from(JSON.stringify(r));
		} catch (e) {
			if (!(e instanceof box.BoxError)) this.deps.log('общая папка', q.op, e);
			raw = Buffer.from(JSON.stringify(e instanceof box.BoxError ? { error: e.message, code: e.code } : { error: 'Не получилось', code: 400 }));
		}
		if (this.active) await request('POST', '/folder/' + this.id + '/reply/' + q.rid, { headers, raw }).catch(() => {}); // гость ушёл или связь оборвалась
	}

	async run(q) {
		if (WRITE_OPS.has(q.op) && !this.write) throw new box.BoxError(403, 'Папка открыта только для чтения');
		if (q.op === 'list') return this.box.list(q.path);
		if (q.op === 'read') return this.box.read(q.path, q.offset, q.length);
		if (q.op === 'mkdir') return this.box.mkdir(q.path, q.name);
		if (q.op === 'rename') return this.box.rename(q.path, q.name);
		if (q.op === 'delete') return this.box.remove(q.path);
		if (q.op === 'write') {
			const buf = await request('GET', '/folder/' + this.id + '/body/' + q.rid, { headers: this.headers(), binary: true });
			if (buf.length !== q.size) throw new box.BoxError(400, 'Загрузка прервалась, начни её заново');
			if (!this.write) throw new box.BoxError(403, 'Папка открыта только для чтения'); // запретили, пока кусок шёл
			return this.box.write(q.path, q.name, String(q.up), q.offset, q.total, buf);
		}
		throw new box.BoxError(400, 'Неизвестное действие');
	}

	cleanup() {
		this.active = false;
		this.online = false;
		this.write = false;
		this.box.close();
		if (this.ctl) this.ctl.abort();
	}

	async stop() {
		if (!this.active) return;
		this.cleanup();
		await request('POST', '/folder/' + this.id + '/stop', { headers: this.headers() }).catch(() => {});
	}

	ended(reason) {
		if (!this.active) return;
		this.cleanup();
		this.deps.ended(this, reason);
	}
}

// deps: { changed(), notify(title, body), invited(приглашение), secret() → папки, которыми делиться нельзя, trash(путь), tr, log }
function create(deps) {
	const hosts = new Map(); // номер -> Host
	let invites = [];
	let last = '';
	const seen = new Set();
	const hostDeps = {
		trash: deps.trash,
		log: deps.log,
		changed: deps.changed,
		ended: (h, reason) => {
			hosts.delete(h.local);
			deps.changed();
			if (reason !== 'stopped') deps.notify(deps.tr('Общая папка закрыта') + ': ' + h.name, deps.tr(reason === 'idle' ? 'Её долго никто не открывал' : 'Сервер закрыл доступ'));
		},
	};
	const opts = (o) => {
		const users = [...new Set((Array.isArray(o.users) ? o.users : []).map((n) => String(n).trim()).filter(Boolean))].slice(0, 20);
		const out = { users, link: o.link === true, write: o.write === true };
		if (!out.link && !users.length) throw new ShareError('Выбери, кому открыть папку: приглашённым, по ссылке или обоим', 400);
		return out;
	};
	const hostOf = (id) => {
		const h = hosts.get(String(id));
		if (!h) throw new ShareError('Эта папка уже закрыта', 404);
		return h;
	};

	return {
		list: () => [...hosts.values()].map((h) => h.view()),
		invites: () => invites,
		async share(dir, o) {
			const want = opts(o);
			const real = box.checkRoot(dir, deps.secret());
			if ([...hosts.values()].some((h) => h.dir === real)) throw new ShareError('Эта папка уже открыта', 409);
			const h = new Host(real, hostDeps);
			hosts.set(h.local, h);
			try {
				await h.start(want);
			} catch (e) {
				hosts.delete(h.local);
				h.cleanup();
				throw e;
			}
			deps.changed();
			return h.view();
		},
		async update(id, o) {
			const h = hostOf(id);
			await h.update(opts(o));
			deps.changed();
			return h.view();
		},
		async stop(id) {
			const h = hostOf(id);
			hosts.delete(h.local);
			deps.changed();
			await h.stop();
		},
		linkOf: (id) => hostOf(id).linkUrl,
		// Приглашения приходят тем же потоком, что и приглашения во вкладки (share.js)
		gotInvites(list) {
			invites = list.filter((x) => x && ID.test(x.id)).map((x) => ({ id: x.id, host: String(x.host || ''), title: String(x.title || ''), write: x.write === true }));
			for (const x of invites) {
				if (seen.has(x.id)) continue;
				seen.add(x.id);
				deps.invited(x);
			}
			// Без аккаунта сюда приходит пустой список раз в пару секунд: страницу зря не трогаем, но вход и выход она видит
			const now = JSON.stringify([!!sync.authHeaders(), invites]);
			if (now === last) return;
			last = now;
			deps.changed();
		},
		// Адрес страницы папки с билетом: по нему сервер узнаёт приглашённого, пароль и токен аккаунта на страницу не попадают
		async inviteUrl(id) {
			if (!ID.test(String(id))) throw new ShareError('Неверное приглашение', 400);
			const auth = sync.authHeaders();
			if (!auth) throw new ShareError('Войди в аккаунт Problet', 401);
			const r = await request('POST', '/folder/' + id + '/ticket', { headers: auth, body: {} });
			const m = /^\/f\/([A-Za-z0-9_-]{12}#t\.[A-Za-z0-9_-]{10,60})$/.exec(String(r.path));
			if (!m) throw new ShareError('Сервер ответил непонятно', 502);
			return sync.siteUrl('f/' + m[1]);
		},
		shutdown() {
			for (const h of [...hosts.values()]) h.stop();
			hosts.clear();
		},
	};
}

module.exports = { create };
