// Problet Share: вкладку видят другие люди через сервер Problet.
// Хост раз в ~160 мс снимает картинку своей вкладки и отправляет её на сервер, гости получают кадры потоком событий (SSE).
// Если хост разрешил управлять, мышь и клавиатура гостей приходят хосту и нажимаются в его вкладке, а курсоры гостей
// рисуются поверх страницы хоста (поэтому их видно и в кадрах). Адрес и DevTools меняет только хост
const { net } = require('electron');
const crypto = require('crypto');
const sync = require('./sync');

const EVERY = Number(process.env.PROBLET_SHARE_EVERY) || 160; // кадр не чаще ~6 раз в секунду
const MAX_W = 1280; // шире кадр не нужен: гости смотрят его в своей вкладке
const QUALITY = 70;
const ID = /^[A-Za-z0-9_-]{12}$/;
const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = (p) => sync.siteUrl(p.startsWith('/') ? 'api' + p : 'api/share/' + p); // с «/» — другие адреса сервера (общие папки)

class ShareError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}
// Отказ сервера. bare — это не его ответ с объяснением, а просто код: прежний сервер такого адреса не знает
const refusal = (res, json) => Object.assign(new ShareError(json.error || 'Сервер ответил ' + res.status, res.status), { bare: !json.error });

async function request(method, p, { body, raw, headers = {}, query = '', binary = false } = {}) {
	let res;
	try {
		const type = raw ? { 'Content-Type': 'image/jpeg' } : body ? { 'Content-Type': 'application/json' } : {};
		res = await net.fetch(api(p) + query, { method, headers: { ...type, ...headers }, body: raw || (body ? JSON.stringify(body) : undefined), cache: 'no-store' });
	} catch (e) {
		throw new ShareError('Сервер Problet недоступен', 0);
	}
	if (binary && res.ok) {
		try {
			return Buffer.from(await res.arrayBuffer());
		} catch (e) {
			throw new ShareError('Соединение с сервером прервалось', 0);
		}
	}
	let json = {};
	try {
		json = await res.json();
	} catch (e) { /* пустой ответ */ }
	if (!res.ok) throw refusal(res, json);
	return json;
}

// Поток событий сервера: строки «event: …» и «data: {…}», события разделены пустой строкой. Комментарии (пинг) пропускаем
async function stream(p, headers, onEvent, signal, query = '') {
	let res;
	try {
		res = await net.fetch(api(p) + query, { headers: { Accept: 'text/event-stream', ...headers }, signal, cache: 'no-store' });
	} catch (e) {
		throw new ShareError(signal && signal.aborted ? 'Отключено' : 'Сервер Problet недоступен', 0);
	}
	if (!res.ok) {
		let json = {};
		try {
			json = await res.json();
		} catch (e) { /* пустой ответ */ }
		throw refusal(res, json);
	}
	const reader = res.body.getReader();
	const dec = new TextDecoder();
	let buf = '';
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buf += dec.decode(value, { stream: true }).replace(/\r/g, '');
			let i;
			while ((i = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, i);
				buf = buf.slice(i + 2);
				let ev = 'message';
				let data = '';
				for (const line of block.split('\n')) {
					if (line.startsWith('event:')) ev = line.slice(6).trim();
					else if (line.startsWith('data:')) data += line.slice(5).trim();
				}
				if (!data) continue;
				let parsed;
				try {
					parsed = JSON.parse(data);
				} catch (e) {
					continue;
				}
				onEvent(ev, parsed);
			}
		}
	} catch (e) {
		if (!(signal && signal.aborted)) throw new ShareError('Соединение с сервером прервалось', 0);
	}
}

// Клавиши гостя, которые нажимаются у хоста: печатные символы и клавиши редактирования/перемещения. Сочетаний с Ctrl/Alt нет
const NAMED = { Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Escape: 'Escape', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ' ': 'Space' };
const oneChar = (k) => typeof k === 'string' && [...k].length === 1 && k >= ' ';

// Курсоры гостей поверх страницы хоста: отдельный мир скриптов, закрытый shadow root, мышь сквозь них проходит
const CURSOR_WORLD = 1717;
function cursorCode(list) {
	return `(function (list) {
	var st = window.__probletShare;
	if (!list.length) {
		if (st) st.host.remove();
		window.__probletShare = null;
		return;
	}
	if (!st || !st.host.isConnected) {
		var host = document.createElement('problet-share-cursors');
		host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647;display:block';
		var root = host.attachShadow({ mode: 'closed' });
		document.documentElement.appendChild(host);
		st = window.__probletShare = { host: host, root: root, els: {} };
	}
	var seen = {};
	list.forEach(function (c) {
		seen[c.id] = true;
		var el = st.els[c.id];
		if (!el) {
			el = document.createElement('div');
			el.style.cssText = 'position:fixed;pointer-events:none;transition:left 80ms linear,top 80ms linear';
			var ns = 'http://www.w3.org/2000/svg';
			var svg = document.createElementNS(ns, 'svg');
			svg.setAttribute('width', '18');
			svg.setAttribute('height', '22');
			svg.setAttribute('viewBox', '0 0 18 22');
			var p = document.createElementNS(ns, 'path');
			p.setAttribute('d', 'M1 1l15 9.5-6.5 1.6L13 20l-3 1.4-3.6-7.9L1 18z');
			p.setAttribute('stroke', '#fff');
			p.setAttribute('stroke-width', '1.5');
			p.setAttribute('stroke-linejoin', 'round');
			svg.appendChild(p);
			var tag = document.createElement('span');
			tag.style.cssText = 'position:absolute;left:16px;top:18px;padding:1px 6px;border-radius:6px;color:#fff;font:600 11px/16px system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.4)';
			el.appendChild(svg);
			el.appendChild(tag);
			st.root.appendChild(el);
			st.els[c.id] = el;
		}
		el.style.left = Math.round(c.x * innerWidth) + 'px';
		el.style.top = Math.round(c.y * innerHeight) + 'px';
		el.firstChild.firstChild.setAttribute('fill', c.color);
		el.lastChild.style.background = c.color;
		el.lastChild.textContent = c.name;
	});
	Object.keys(st.els).forEach(function (id) {
		if (!seen[id]) {
			st.els[id].remove();
			delete st.els[id];
		}
	});
})(${JSON.stringify(list)})`;
}

// ---------- Хост: своя вкладка, которую видят другие ----------
class Host {
	constructor(tab, deps) {
		this.tab = tab;
		this.deps = deps;
		this.id = '';
		this.key = '';
		this.linkKey = '';
		this.users = [];
		this.link = false;
		this.interact = false;
		this.guests = [];
		this.cursors = new Map(); // номер гостя -> { x, y }
		this.active = false;
		this.ctl = null;
		this.lastHash = '';
		this.lastSent = 0;
		this.frames = 0;
		this.navTimer = null;
		this.drawTimer = null;
		this.size = { width: 0, height: 0 };
	}

	headers() {
		return { 'X-Share-Key': this.key };
	}

	get linkUrl() {
		return this.id && this.link ? sync.siteUrl('s/' + this.id) + '#' + this.linkKey : '';
	}

	view() {
		return { active: this.active, id: this.id, users: this.users, link: this.link, linkUrl: this.linkUrl, interact: this.interact, guests: this.guests.map((g) => ({ guest: g.guest, name: g.name, nick: g.nick, color: g.color })), frames: this.frames };
	}

	async start({ users, link, interact }) {
		const auth = sync.authHeaders();
		if (!auth) throw new ShareError('Чтобы показывать вкладку, войди в аккаунт Problet: Настройки → Синхронизация', 401);
		const page = this.deps.pageOf(this.tab);
		const r = await request('POST', '', { headers: auth, body: { title: page.title, url: page.url, users, link, interact } });
		this.id = r.id;
		this.key = r.key;
		this.linkKey = r.linkKey;
		this.users = users;
		this.link = link;
		this.interact = interact;
		this.active = true;
		this.listen();
		this.capture();
	}

	async update(patch) {
		const body = {};
		if (patch.users !== undefined) body.users = patch.users;
		if (patch.link !== undefined) body.link = patch.link;
		if (patch.interact !== undefined) body.interact = patch.interact;
		const r = await request('POST', this.id + '/settings', { headers: this.headers(), body });
		if (body.users) this.users = body.users;
		if (body.link !== undefined) this.link = body.link;
		if (body.interact !== undefined) this.interact = body.interact;
		if (!this.interact) this.cursors.clear();
		this.guests = r.guests || this.guests;
		this.drawCursors();
	}

	// Хост перешёл на другую страницу или у неё сменилось название: гостям показываем новые
	navigated() {
		if (!this.active) return;
		clearTimeout(this.navTimer);
		this.navTimer = setTimeout(() => {
			const page = this.deps.pageOf(this.tab);
			request('POST', this.id + '/settings', { headers: this.headers(), body: { title: page.title, url: page.url } }).catch(() => {});
		}, 300);
		this.drawCursors(true);
	}

	async capture() {
		while (this.active) {
			const t0 = Date.now();
			try {
				await this.sendFrame();
			} catch (e) {
				if (e.status === 404) {
					this.ended('stopped');
					return;
				}
			}
			await sleep(Math.max(20, EVERY - (Date.now() - t0)));
		}
	}

	async sendFrame() {
		const wc = this.deps.realWc(this.tab); // у внутренних страниц браузера своей картинки нет — гости видят последний кадр сайта
		if (!wc) return;
		const img = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
		if (!this.active || img.isEmpty()) return;
		const full = img.getSize();
		this.size = full;
		const small = full.width > MAX_W ? img.resize({ width: MAX_W, quality: 'good' }) : img;
		const jpeg = small.toJPEG(QUALITY);
		const hash = crypto.createHash('sha1').update(jpeg).digest('hex');
		if (hash === this.lastHash && Date.now() - this.lastSent < 10000) return; // картинка не менялась
		const { width, height } = small.getSize();
		await request('POST', this.id + '/frame', { headers: this.headers(), raw: jpeg, query: '?w=' + width + '&h=' + height });
		this.lastHash = hash;
		this.lastSent = Date.now();
		this.frames++;
	}

	async listen() {
		while (this.active) {
			this.ctl = new AbortController();
			try {
				await stream(this.id + '/host', this.headers(), (ev, d) => this.onEvent(ev, d), this.ctl.signal);
			} catch (e) {
				if (e.status === 404) {
					this.ended('stopped');
					return;
				}
			}
			if (this.active) await sleep(2000);
		}
	}

	onEvent(ev, d) {
		if (ev === 'guests') {
			this.guests = (Array.isArray(d.guests) ? d.guests : []).filter((g) => g && Number.isInteger(g.guest));
			for (const id of [...this.cursors.keys()]) if (!this.guests.some((g) => g.guest === id)) this.cursors.delete(id);
			this.drawCursors();
			this.deps.changed(this);
		} else if (ev === 'leave') {
			this.cursors.delete(d.guest);
			this.drawCursors();
		} else if (ev === 'input') this.input(d.guest, Array.isArray(d.events) ? d.events : []);
		else if (ev === 'end') this.ended(d.reason);
	}

	input(gid, events) {
		if (!this.interact || !this.guests.some((g) => g.guest === gid)) return;
		const wc = this.deps.realWc(this.tab);
		if (!wc) return;
		const box = this.deps.sizeOf(this.tab) || this.size;
		for (const e of events) {
			if (!e || typeof e !== 'object') continue;
			if (e.t === 'leave') {
				this.cursors.delete(gid);
				continue;
			}
			if (e.t === 'key') {
				this.key1(wc, e);
				continue;
			}
			const nx = Math.min(1, Math.max(0, Number(e.x) || 0));
			const ny = Math.min(1, Math.max(0, Number(e.y) || 0));
			const x = Math.round(nx * box.width);
			const y = Math.round(ny * box.height);
			this.cursors.set(gid, { x: nx, y: ny });
			if (e.t === 'move') wc.sendInputEvent({ type: 'mouseMove', x, y });
			else if (e.t === 'down' || e.t === 'up') {
				const button = ['left', 'middle', 'right'].includes(e.button) ? e.button : 'left';
				wc.sendInputEvent({ type: e.t === 'down' ? 'mouseDown' : 'mouseUp', x, y, button, clickCount: e.clicks === 2 ? 2 : 1 });
			} else if (e.t === 'wheel') {
				const dx = Math.max(-2000, Math.min(2000, Number(e.dx) || 0));
				const dy = Math.max(-2000, Math.min(2000, Number(e.dy) || 0));
				wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: -dx, deltaY: -dy, canScroll: true });
			}
		}
		this.drawCursors();
	}

	key1(wc, e) {
		const key = String(e.key || '');
		if (e.kind === 'char') {
			if (oneChar(key)) wc.sendInputEvent({ type: 'char', keyCode: key });
			return;
		}
		const code = NAMED[key] || (oneChar(key) ? key : '');
		if (!code || (e.kind !== 'down' && e.kind !== 'up')) return;
		wc.sendInputEvent({ type: e.kind === 'down' ? 'keyDown' : 'keyUp', keyCode: code, modifiers: e.shift ? ['shift'] : [] });
		if (e.kind === 'down' && key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' }); // перевод строки в поле ввода
	}

	cursorList() {
		if (!this.active || !this.interact) return [];
		const out = [];
		for (const [id, c] of this.cursors) {
			const g = this.guests.find((x) => x.guest === id);
			if (!g) continue;
			out.push({ id: 'g' + id, x: c.x, y: c.y, name: String(g.name || '').slice(0, 32), color: COLOR.test(g.color) ? g.color : '#4f8cff' });
		}
		return out;
	}

	drawCursors(now) {
		if (this.drawTimer && !now) return;
		clearTimeout(this.drawTimer);
		this.drawTimer = setTimeout(() => {
			this.drawTimer = null;
			const wc = this.deps.realWc(this.tab);
			if (wc) wc.executeJavaScriptInIsolatedWorld(CURSOR_WORLD, [{ code: cursorCode(this.cursorList()) }]).catch(() => {});
		}, now ? 0 : 40);
	}

	async stop() {
		if (!this.active) return;
		this.cleanup();
		await request('POST', this.id + '/stop', { headers: this.headers() }).catch(() => {});
	}

	cleanup() {
		this.active = false;
		clearTimeout(this.navTimer);
		if (this.ctl) this.ctl.abort();
		this.cursors.clear();
		const wc = this.deps.realWc(this.tab);
		if (wc) wc.executeJavaScriptInIsolatedWorld(CURSOR_WORLD, [{ code: cursorCode([]) }]).catch(() => {});
	}

	ended(reason) {
		if (!this.active) return;
		this.cleanup();
		this.deps.ended(this, reason);
	}
}

// ---------- Гость: вкладка с чужой страницей ----------
class Guest {
	constructor(tab, id, key, deps) {
		this.tab = tab;
		this.id = id;
		this.key = key;
		this.deps = deps;
		this.gid = 0;
		this.secret = '';
		this.state = null;
		this.active = true;
		this.ctl = null;
	}

	async run() {
		let tries = 0;
		while (this.active) {
			this.ctl = new AbortController();
			const auth = sync.authHeaders() || {};
			const q = new URLSearchParams();
			if (this.key) q.set('k', this.key);
			let finished = false;
			try {
				await stream(this.id + '/watch', auth, (ev, d) => {
					tries = 0;
					if (ev === 'hello') {
						this.gid = d.guest;
						this.secret = d.secret;
					} else if (ev === 'state') this.state = d;
					else if (ev === 'end') finished = true;
					this.deps.post(this, ev, d);
					if (ev === 'state') this.deps.state(this);
				}, this.ctl.signal, q.toString() ? '?' + q : '');
			} catch (e) {
				if (!this.active) return;
				if (e.status && e.status !== 429 && e.status < 500) {
					this.active = false;
					this.deps.post(this, 'error', { message: e.message, status: e.status });
					return;
				}
				if (++tries > 5) {
					this.active = false;
					this.deps.post(this, 'error', { message: e.message, status: e.status || 0 });
					return;
				}
			}
			if (finished || !this.active) {
				this.active = false;
				return;
			}
			this.deps.post(this, 'reconnect', {});
			await sleep(2000);
		}
	}

	async input(events) {
		if (!this.active || !this.secret || !this.state || !this.state.editor) return { ok: false };
		await request('POST', this.id + '/input', { body: { guest: this.gid, secret: this.secret, events } });
		return { ok: true };
	}

	stop() {
		this.active = false;
		if (this.ctl) this.ctl.abort();
	}
}

// ---------- Приглашения: поток событий аккаунта ----------
class Inbox {
	constructor(deps) {
		this.deps = deps;
		this.list = [];
		this.seen = new Set();
		this.nick = '';
		this.ctl = null;
		this.stopped = false;
	}

	async run() {
		while (!this.stopped) {
			const auth = sync.authHeaders();
			if (!auth) {
				if (this.list.length) {
					this.list = [];
					this.deps.invitesChanged();
				}
				this.deps.folders([]);
				await sleep(2000);
				continue;
			}
			this.nick = auth['X-Nick'];
			this.ctl = new AbortController();
			const watchLogout = setInterval(() => {
				const a = sync.authHeaders();
				if (!a || a['X-Nick'] !== this.nick) this.ctl.abort();
			}, 2000);
			try {
				await stream('inbox', auth, (ev, d) => {
					const list = Array.isArray(d.invites) ? d.invites : [];
					if (ev === 'invites') this.got(list);
					else if (ev === 'folders') this.deps.folders(list); // приглашения в общие папки (folders.js)
				}, this.ctl.signal);
			} catch (e) { /* переподключимся */ }
			clearInterval(watchLogout);
			if (!this.stopped) await sleep(3000);
		}
	}

	got(list) {
		this.list = list.filter((x) => x && ID.test(x.id)).map((x) => ({ id: x.id, host: String(x.host || ''), title: String(x.title || ''), url: String(x.url || ''), created: Number(x.created) || 0 }));
		for (const inv of this.list) {
			if (this.seen.has(inv.id)) continue;
			this.seen.add(inv.id);
			this.deps.invited(inv);
		}
		this.deps.invitesChanged();
	}

	stop() {
		this.stopped = true;
		if (this.ctl) this.ctl.abort();
	}
}

// deps: { pageOf(tab), realWc(tab), sizeOf(tab), changed(), post(tab, ev, data), guestState(tab), invited(inv), folders(приглашения в папки), notify(title, body), tr(text) }
function create(deps) {
	const hosts = new Map(); // вкладка -> Host
	const guests = new Map(); // вкладка -> Guest
	const keys = new Map(); // номер сессии -> ключ ссылки (только в памяти)

	const hostDeps = {
		pageOf: deps.pageOf,
		realWc: deps.realWc,
		sizeOf: deps.sizeOf,
		changed: () => deps.changed(),
		ended: (h, reason) => {
			if (hosts.get(h.tab) === h) hosts.delete(h.tab);
			deps.changed();
			if (reason && reason !== 'stopped') deps.notify(deps.tr('Problet Share выключен'), deps.tr(reason === 'idle' ? 'Вкладку долго никто не смотрел' : 'Сервер закрыл сессию'));
		},
	};
	const guestDeps = {
		post: (g, ev, d) => {
			if (guests.get(g.tab) === g) deps.post(g.tab, ev, d);
		},
		state: (g) => {
			if (guests.get(g.tab) === g) deps.guestState(g.tab);
		},
	};
	const inbox = new Inbox({
		invited: (inv) => deps.invited(inv),
		invitesChanged: () => deps.changed(),
		folders: (list) => deps.folders(list),
	});

	function cleanUsers(list) {
		if (!Array.isArray(list)) return [];
		return [...new Set(list.map((n) => String(n).trim()).filter(Boolean))].slice(0, 20);
	}

	return {
		ShareError,
		start: () => inbox.run(),
		hostOf: (tab) => hosts.get(tab) || null,
		isShared: (tab) => !!hosts.get(tab),
		guestOf: (tab) => guests.get(tab) || null,
		invites: () => inbox.list,
		loggedIn: () => !!sync.authHeaders(),
		nick: () => sync.nick(),
		async share(tab, opts) {
			const users = cleanUsers(opts.users);
			const link = opts.link === true;
			const interact = opts.interact === true;
			if (!link && !users.length) throw new ShareError('Выбери, кому показывать: приглашённым, по ссылке или обоим', 400);
			let h = hosts.get(tab);
			if (h) {
				await h.update({ users, link, interact });
			} else {
				if (!deps.realWc(tab)) throw new ShareError('Показывать можно сайт: внутренние страницы браузера не показываются', 400);
				h = new Host(tab, hostDeps);
				await h.start({ users, link, interact });
				hosts.set(tab, h);
			}
			deps.changed();
			return h.view();
		},
		async unshare(tab) {
			const h = hosts.get(tab);
			if (!h) return;
			hosts.delete(tab);
			await h.stop();
			deps.changed();
		},
		navigated(tab) {
			const h = hosts.get(tab);
			if (h) h.navigated();
		},
		closed(tab) {
			const h = hosts.get(tab);
			if (h) {
				hosts.delete(tab);
				h.stop();
				deps.changed();
			}
			const g = guests.get(tab);
			if (g) {
				guests.delete(tab);
				g.stop();
			}
		},
		// Ссылка вида <сервер>/s/<номер>#<ключ>: Problet открывает её не как сайт, а своей вкладкой гостя
		linkTarget(url) {
			let u;
			try {
				u = new URL(String(url));
			} catch (e) {
				return null;
			}
			let base;
			try {
				base = new URL(sync.siteUrl(''));
			} catch (e) {
				return null;
			}
			if (u.origin !== base.origin) return null;
			const rest = u.pathname.startsWith(base.pathname) ? u.pathname.slice(base.pathname.length) : '';
			const m = /^s\/([A-Za-z0-9_-]{12})\/?$/.exec(rest);
			if (!m) return null;
			const key = u.hash.slice(1);
			if (key && KEY.test(key)) keys.set(m[1], key);
			return 'problet://shareview/?id=' + m[1];
		},
		watch(tab, id) {
			if (!ID.test(String(id))) throw new ShareError('Неверная ссылка Problet Share', 400);
			const old = guests.get(tab);
			if (old) old.stop();
			const g = new Guest(tab, id, keys.get(id) || '', guestDeps);
			guests.set(tab, g);
			g.run();
			return { id, nick: sync.nick() };
		},
		unwatch(tab) {
			const g = guests.get(tab);
			if (!g) return;
			guests.delete(tab);
			g.stop();
		},
		async input(tab, events) {
			const g = guests.get(tab);
			if (!g) return { ok: false };
			return g.input(Array.isArray(events) ? events.slice(0, 60) : []);
		},
		shutdown() {
			inbox.stop();
			for (const [tab, h] of [...hosts]) {
				hosts.delete(tab);
				h.stop();
			}
			for (const g of guests.values()) g.stop();
			guests.clear();
		},
	};
}

module.exports = { create, cursorCode, NAMED, request, stream, ShareError };
