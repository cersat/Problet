// Общие папки в тестовом сервере: тот же договор, что у настоящего (/api/folder/…), только в памяти и без его ограничений.
// Просьбы хозяину тест шлёт сам (ask), минуя проверки сервера: так видно, что папку защищает именно браузер
const crypto = require('crypto');

const lc = (s) => String(s || '').toLowerCase();
const rnd = (n) => crypto.randomBytes(n).toString('base64url');

// acc — сервер аккаунтов, emit и open — поток событий, notify(ники) — приглашения поменялись
function create({ acc, emit, open, notify }) {
	const folders = new Map();
	let enabled = true; // false — прежний сервер, который общих папок не знает

	const invitesFor = (nick) => [...folders.values()].filter((f) => f.users.has(lc(nick))).map((f) => ({ id: f.id, host: f.host, title: f.title, write: f.write, created: f.created }));
	function end(f, reason) {
		if (!folders.delete(f.id)) return;
		emit(f.hostRes, 'end', { reason });
		if (f.hostRes) f.hostRes.end();
		notify([...f.users]);
	}
	function apply(f, b) {
		for (const n of b.users || []) if (!acc.hasNick(n)) throw [404, 'Нет такого аккаунта: ' + n];
		const before = f.users;
		Object.assign(f, { link: b.link === true, write: b.write === true, users: new Set((b.users || []).map(lc)) });
		notify([...new Set([...before, ...f.users])]);
	}
	// Просьба хозяину, как её шлёт настоящий сервер. Ответ — { json } или { buf, size, mtime }
	function ask(f, what, body) {
		return new Promise((resolve, reject) => {
			const rid = rnd(12);
			const timer = setTimeout(() => reject(new Error('хозяин не ответил: ' + JSON.stringify(what))), 8000);
			f.pending.set(rid, { body, done: (v) => { clearTimeout(timer); f.pending.delete(rid); resolve(v); } });
			emit(f.hostRes, 'req', { rid, guest: 'Гость', ...what, ...(body ? { size: body.length } : {}) });
		});
	}

	function route(req, res, url, raw) {
		const send = (code, body) => {
			res.writeHead(code, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		};
		if (!enabled) {
			res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
			return res.end('Только GET');
		}
		const nick = acc.nickOf(req.headers);
		const [id, what, rid] = url.pathname.replace(/^\/api\/folder\/?/, '').split('/');
		if (!id) {
			if (!nick) return send(401, { error: 'Нужно войти' });
			const f = { id: rnd(9), host: nick, key: rnd(24), linkKey: rnd(18), title: JSON.parse(raw).title, users: new Set(), created: Date.now(), hostRes: null, pending: new Map() };
			folders.set(f.id, f);
			try {
				apply(f, JSON.parse(raw));
			} catch ([code, error]) {
				folders.delete(f.id);
				return send(code, { error });
			}
			return send(201, { id: f.id, key: f.key, linkKey: f.linkKey });
		}
		const f = folders.get(id);
		if (!f) return send(404, { error: 'Нет такой общей папки' });
		if (what === 'ticket') return f.users.has(lc(nick)) ? send(200, { path: '/f/' + f.id + '#t.' + rnd(18) }) : send(404, { error: 'Папку больше не показывают или тебя в неё не приглашали' });
		if (req.headers['x-share-key'] !== f.key) return send(404, { error: 'Нет такой общей папки' });
		if (what === 'host') {
			f.hostRes = res;
			open(res);
			return emit(res, 'guests', { guests: [{ guest: 1, name: 'Гость <b>1</b>', nick: '', color: '#e5484d' }] });
		}
		if (what === 'settings') {
			try {
				apply(f, JSON.parse(raw));
			} catch ([code, error]) {
				return send(code, { error });
			}
			return send(200, { ok: true });
		}
		if (what === 'stop') {
			end(f, 'stopped');
			return send(200, { ok: true });
		}
		const p = f.pending.get(rid);
		if (!p) return send(404, { error: 'Этот ответ уже не ждут' });
		if (what === 'body') {
			res.writeHead(200, { 'content-type': 'application/octet-stream' });
			return res.end(p.body);
		}
		const bytes = /octet-stream/.test(req.headers['content-type']);
		p.done(bytes ? { buf: raw, size: Number(req.headers['x-file-size']) } : { json: JSON.parse(raw) });
		send(200, { ok: true });
	}

	return { folders, invitesFor, route, ask, end, setEnabled: (on) => { enabled = on; } };
}

module.exports = { create };
