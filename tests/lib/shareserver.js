// Сервер Problet для тестов Share, общих папок и новостей: тот же договор, что у настоящего (/api/share/…, /api/folder/…, /news), только в памяти.
// Аккаунты — из tests/lib/syncserver.js: все остальные адреса передаются ему как есть
const http = require('http');
const crypto = require('crypto');
const sync = require('./syncserver');
const folderSrv = require('./folderserver');

const COLORS = ['#e5484d', '#30a46c', '#0090ff', '#f76b15', '#8e4ec6', '#12a594'];
const lc = (s) => String(s || '').toLowerCase();
const rnd = (n) => crypto.randomBytes(n).toString('base64url');

async function start() {
	const acc = await sync.start();
	const shares = new Map(); // id -> сессия
	const inboxes = new Map(); // ник в нижнем регистре -> Set(res)
	const calls = [];
	const inputs = []; // события гостей, дошедшие до сервера
	let news = null; // текст новостей или null (404)

	const emit = (res, ev, data) => {
		if (res && !res.writableEnded) res.write('event: ' + ev + '\ndata: ' + JSON.stringify(data) + '\n\n');
	};
	const open = (res) => {
		res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
		res.write(': ok\n\n');
	};
	const invitesFor = (nick) => [...shares.values()].filter((s) => s.users.has(lc(nick))).map((s) => ({ id: s.id, host: s.host, title: s.title, url: s.url, created: s.created }));
	const notify = (nicks) => {
		for (const n of nicks) for (const res of inboxes.get(n) || []) emit(res, 'invites', { invites: invitesFor(n) });
	};
	const folders = folderSrv.create({ acc, emit, open, notify: (nicks) => {
		for (const n of nicks) for (const res of inboxes.get(n) || []) emit(res, 'folders', { invites: folders.invitesFor(n) });
	} });
	const guestsOf = (s) => [...s.viewers.values()].map((v) => ({ guest: v.gid, name: v.name, nick: v.nick, color: v.color, editor: s.interact }));
	const stateFor = (s) => ({ title: s.title, url: s.url, host: s.host, interact: s.interact, editor: s.interact, guests: guestsOf(s) });
	const broadcast = (s) => {
		for (const v of s.viewers.values()) emit(v.res, 'state', stateFor(s));
		emit(s.hostRes, 'guests', { guests: guestsOf(s) });
	};
	function end(s, reason) {
		if (!shares.delete(s.id)) return;
		for (const v of s.viewers.values()) {
			emit(v.res, 'end', { reason });
			v.res.end();
		}
		s.viewers.clear();
		emit(s.hostRes, 'end', { reason });
		if (s.hostRes) s.hostRes.end();
		notify([...s.users.keys()]);
	}
	function apply(s, body) {
		if (body.title !== undefined) s.title = String(body.title);
		if (body.url !== undefined) s.url = String(body.url);
		if (body.interact !== undefined) s.interact = body.interact === true;
		if (body.link !== undefined) s.link = body.link === true;
		const before = new Set(s.users.keys());
		if (Array.isArray(body.users)) {
			const users = new Map();
			for (const n of body.users) {
				if (!acc.hasNick(n)) throw [404, 'Нет такого аккаунта: ' + n];
				if (lc(n) !== lc(s.host)) users.set(lc(n), n);
			}
			s.users = users;
		}
		if (!s.link && !s.users.size) throw [400, 'Выбери, кому показывать: приглашённым, по ссылке или обоим'];
		for (const v of [...s.viewers.values()]) {
			if (v.byLink ? s.link : s.users.has(lc(v.nick))) continue;
			s.viewers.delete(v.gid);
			emit(v.res, 'end', { reason: 'removed' });
			v.res.end();
			emit(s.hostRes, 'leave', { guest: v.gid });
		}
		notify(new Set([...before, ...s.users.keys()]));
		broadcast(s);
	}

	function route(req, res, url, raw) {
		const send = (code, body) => {
			res.writeHead(code, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		};
		const json = () => {
			try {
				return JSON.parse(raw.toString('utf8') || '{}');
			} catch (e) {
				return {};
			}
		};
		const nick = acc.nickOf(req.headers);
		const parts = url.pathname.replace(/^\/api\/share\/?/, '').split('/').filter(Boolean);
		const s = parts[0] ? shares.get(parts[0]) : null;
		const byKey = () => s && req.headers['x-share-key'] === s.key;
		if (!parts.length && req.method === 'POST') {
			if (!nick) return send(401, { error: 'Нужно войти' });
			const id = rnd(9);
			const n = { id, host: nick, key: rnd(24), linkKey: rnd(18), title: '', url: '', link: false, users: new Map(), interact: false, created: Date.now(), frame: null, frames: 0, viewers: new Map(), next: 1, hostRes: null };
			shares.set(id, n);
			try {
				apply(n, json());
			} catch ([code, error]) {
				shares.delete(id);
				return send(code, { error });
			}
			return send(201, { id, key: n.key, linkKey: n.linkKey, path: '/s/' + id + '#' + n.linkKey });
		}
		if (parts[0] === 'invites') return nick ? send(200, { invites: invitesFor(nick) }) : send(401, { error: 'Нужно войти' });
		if (parts[0] === 'inbox') {
			if (!nick) return send(401, { error: 'Нужно войти' });
			const set = inboxes.get(lc(nick)) || new Set();
			inboxes.set(lc(nick), set.add(res));
			open(res);
			emit(res, 'invites', { invites: invitesFor(nick) });
			emit(res, 'folders', { invites: folders.invitesFor(nick) });
			res.on('close', () => set.delete(res));
			return;
		}
		if (!s) return send(404, { error: 'Сессия Share закончилась или её не было' });
		const what = parts[1];
		if (what === 'settings' || what === 'frame' || what === 'host' || what === 'stop') {
			if (!byKey()) return send(404, { error: 'Нет такой сессии Share' });
			if (what === 'settings') {
				try {
					apply(s, json());
				} catch ([code, error]) {
					return send(code, { error });
				}
				return send(200, { ok: true, guests: guestsOf(s) });
			}
			if (what === 'frame') {
				if (raw[0] !== 0xff || raw[1] !== 0xd8) return send(400, { error: 'Кадр — JPEG' });
				s.frame = { seq: ++s.frames, w: Number(url.searchParams.get('w')) | 0, h: Number(url.searchParams.get('h')) | 0, jpeg: raw.toString('base64') };
				for (const v of s.viewers.values()) emit(v.res, 'frame', s.frame);
				return send(200, { ok: true, viewers: s.viewers.size });
			}
			if (what === 'stop') {
				end(s, 'stopped');
				return send(200, { ok: true });
			}
			if (s.hostRes) s.hostRes.end();
			s.hostRes = res;
			open(res);
			emit(res, 'guests', { guests: guestsOf(s) });
			res.on('close', () => { if (s.hostRes === res) s.hostRes = null; });
			return;
		}
		if (what === 'watch') {
			const k = url.searchParams.get('k');
			const okLink = !!k && s.link && k === s.linkKey;
			if (req.headers.authorization && !nick) return send(401, { error: 'Нужно войти' });
			if (nick && lc(nick) === lc(s.host)) return send(400, { error: 'Это твоя же вкладка' });
			if (nick ? !s.users.has(lc(nick)) && !okLink : !okLink) return send(403, { error: nick ? 'Тебя не приглашали в эту сессию' : 'Ссылка не подходит или доступ по ссылке выключен' });
			const gid = s.next++;
			const v = { gid, secret: rnd(18), name: nick || String(url.searchParams.get('name') || '') || 'Гость ' + gid, nick, byLink: !(nick && s.users.has(lc(nick))), color: COLORS[(gid - 1) % COLORS.length], res };
			s.viewers.set(gid, v);
			open(res);
			emit(res, 'hello', { guest: gid, secret: v.secret, name: v.name, color: v.color });
			emit(res, 'state', stateFor(s));
			if (s.frame) emit(res, 'frame', s.frame);
			emit(s.hostRes, 'join', { guest: gid, name: v.name, nick, color: v.color });
			broadcast(s);
			res.on('close', () => {
				if (s.viewers.get(gid) !== v) return;
				s.viewers.delete(gid);
				emit(s.hostRes, 'leave', { guest: gid });
				broadcast(s);
			});
			return;
		}
		if (what === 'input' && req.method === 'POST') {
			const b = json();
			const v = s.viewers.get(b.guest);
			if (!v || v.secret !== b.secret) return send(403, { error: 'Неизвестный гость' });
			if (!s.interact) return send(403, { error: 'Хост не разрешил управлять страницей' });
			const events = Array.isArray(b.events) ? b.events : [];
			inputs.push(...events);
			if (events.length) emit(s.hostRes, 'input', { guest: v.gid, events });
			return send(200, { ok: true });
		}
		return send(404, { error: 'Нет такого адреса' });
	}

	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://x');
		const chunks = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => {
			const raw = Buffer.concat(chunks);
			calls.push(req.method + ' ' + url.pathname);
			if (url.pathname === '/news') {
				if (news === null) {
					res.writeHead(404, { 'content-type': 'application/json' });
					return res.end('{"error":"Новостей нет"}');
				}
				const etag = '"' + crypto.createHash('sha1').update(news).digest('hex').slice(0, 16) + '"';
				if (req.headers['if-none-match'] === etag) {
					res.writeHead(304, { etag });
					return res.end();
				}
				res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag, 'cache-control': 'no-cache' });
				return res.end(news);
			}
			if (url.pathname === '/api/share' || url.pathname.startsWith('/api/share/')) return route(req, res, url, raw);
			if (url.pathname === '/api/folder' || url.pathname.startsWith('/api/folder/')) return folders.route(req, res, url, raw);
			if (url.pathname.startsWith('/f/')) {
				res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
				return res.end('<!doctype html><title>Страница гостя</title>');
			}
			// Остальное — серверу аккаунтов
			const fwd = http.request(new URL(req.url, acc.url), { method: req.method, headers: req.headers }, (r) => {
				res.writeHead(r.statusCode, r.headers);
				r.pipe(res);
			});
			fwd.on('error', () => { res.writeHead(502); res.end(); });
			fwd.end(raw);
		});
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
		url: 'http://127.0.0.1:' + server.address().port + '/',
		calls,
		inputs,
		shares,
		folders,
		setNews: (html) => { news = html; },
		close: () => {
			for (const s of [...shares.values()]) end(s, 'stopped');
			for (const f of [...folders.folders.values()]) folders.end(f, 'stopped');
			for (const set of inboxes.values()) for (const res of set) res.end();
			server.close();
			acc.close();
		},
	})));
}

module.exports = { start };
