// Протокол Gemini (gemini://): запрос по TLS на порт 1965, разбор ответа «статус meta», перевод gemtext в HTML.
// Сертификаты капсул почти всегда самоподписанные, поэтому доверие — TOFU: отпечаток запоминается при первом заходе,
// а при смене показывается страница-предупреждение. Клиентские сертификаты (статусы 6x) создаются здесь же.
// Данные (известные капсулы и свои сертификаты) лежат в папке профиля: gemini-hosts.json и gemini-identities.json
'use strict';

const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const sn = require('./smallnet');

const DEFAULT_PORT = 1965;
const MAX_REDIRECTS = 5;
const LINK_SCHEMES = /^(gemini|gopher|sernet|https?):$/i;

// ---------- Разбор адреса ----------

function parseUrl(raw) {
	const u = new URL(String(raw));
	if (u.protocol !== 'gemini:') throw new Error('Это не адрес Gemini');
	if (!u.hostname) throw new Error('В адресе нет имени капсулы');
	if (u.username || u.password) throw new Error('В адресе Gemini не бывает имени и пароля');
	u.hash = '';
	if (!u.pathname) u.pathname = '/';
	return u;
}

const hostKey = (u) => u.hostname.toLowerCase() + ':' + (u.port || DEFAULT_PORT);
const plainHost = (u) => u.hostname.replace(/^\[|\]$/g, '');

// ---------- Хранилища ----------

function jsonFile(file) {
	let cache = null;
	return {
		get() {
			if (cache) return cache;
			try {
				cache = JSON.parse(fs.readFileSync(file(), 'utf8'));
				if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = {};
			} catch (e) {
				cache = {};
			}
			return cache;
		},
		save(data) {
			cache = data;
			fs.mkdirSync(path.dirname(file()), { recursive: true });
			const tmp = file() + '.tmp';
			fs.writeFileSync(tmp, JSON.stringify(data, null, '\t'), { mode: 0o600 });
			fs.renameSync(tmp, file());
		},
		reset() {
			cache = null;
		},
	};
}

// ---------- Клиентский сертификат: самоподписанный X.509 на ключе P-256, собранный вручную (DER) ----------

function derLen(n) {
	if (n < 0x80) return Buffer.from([n]);
	const bytes = [];
	while (n > 0) {
		bytes.unshift(n & 0xff);
		n >>= 8;
	}
	return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const der = (tag, ...parts) => {
	const body = Buffer.concat(parts);
	return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
};
const seq = (...p) => der(0x30, ...p);
function oid(str) {
	const n = str.split('.').map(Number);
	const out = [n[0] * 40 + n[1]];
	for (const v of n.slice(2)) {
		const b = [v & 0x7f];
		let x = v >> 7;
		while (x > 0) {
			b.unshift((x & 0x7f) | 0x80);
			x >>= 7;
		}
		out.push(...b);
	}
	return der(0x06, Buffer.from(out));
}
function derTime(d) {
	const p = (n, l = 2) => String(n).padStart(l, '0');
	const y = d.getUTCFullYear();
	const rest = p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
	return y < 2050 ? der(0x17, Buffer.from(p(y % 100) + rest)) : der(0x18, Buffer.from(p(y, 4) + rest));
}

function makeIdentity(name, years) {
	const cn = String(name || 'Problet').slice(0, 64) || 'Problet';
	const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const serial = crypto.randomBytes(16);
	serial[0] &= 0x7f; // положительное число
	const algo = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
	const nameDer = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn, 'utf8')))));
	const now = Date.now();
	const tbs = seq(
		der(0xa0, der(0x02, Buffer.from([2]))), // версия 3
		der(0x02, serial),
		algo,
		nameDer,
		seq(derTime(new Date(now - 86400000)), derTime(new Date(now + (years || 20) * 365.25 * 86400000))),
		nameDer,
		publicKey.export({ type: 'spki', format: 'der' }),
	);
	const sig = crypto.sign('sha256', tbs, privateKey);
	const cert = seq(tbs, algo, der(0x03, Buffer.from([0]), sig));
	const pem = (label, buf) => '-----BEGIN ' + label + '-----\n' + buf.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END ' + label + '-----\n';
	return {
		name: cn,
		cert: pem('CERTIFICATE', cert),
		key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
		fp: crypto.createHash('sha256').update(cert).digest('hex'),
		created: now,
	};
}

// ---------- Gemtext → HTML ----------

function linkHtml(target, label, tr) {
	const shown = label || target;
	let href = '';
	let scheme = '';
	try {
		const u = new URL(target);
		scheme = u.protocol.slice(0, -1).toLowerCase();
		if (LINK_SCHEMES.test(u.protocol)) href = u.href;
	} catch (e) { /* адрес не разобрался: показываем текстом */ }
	const tag = scheme && scheme !== 'gemini' ? '<span class="scheme">' + sn.esc(scheme) + '</span>' : '';
	if (!href) return '<div class="link">' + sn.esc(shown) + ' <span class="scheme" title="' + sn.esc(tr('Такие адреса Problet не открывает')) + '">' + sn.esc(scheme || '?') + '</span></div>';
	return '<div class="link"><a href="' + sn.esc(href) + '">' + sn.esc(shown) + '</a>' + tag + '</div>';
}

// Возвращает { title, html }: title — первый заголовок, если есть
function renderGemtext(text, base, tr = (s) => s) {
	const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	const out = [];
	let title = '';
	let pre = null;
	let list = false;
	const closeList = () => {
		if (list) out.push('</ul>');
		list = false;
	};
	for (const line of lines) {
		if (pre) {
			if (line.startsWith('```')) {
				out.push('<pre' + (pre.alt ? ' title="' + sn.esc(pre.alt) + '" aria-label="' + sn.esc(pre.alt) + '"' : '') + '>' + sn.esc(pre.lines.join('\n')) + '</pre>');
				pre = null;
			} else pre.lines.push(line);
			continue;
		}
		if (line.startsWith('```')) {
			closeList();
			pre = { alt: line.slice(3).trim(), lines: [] };
			continue;
		}
		if (line.startsWith('* ') || line === '*') {
			if (!list) out.push('<ul>');
			list = true;
			out.push('<li>' + sn.esc(line.slice(2)) + '</li>');
			continue;
		}
		closeList();
		let m;
		if ((m = /^=>[ \t]*(\S+)(?:[ \t]+(.*))?$/.exec(line))) {
			let target = m[1];
			try {
				target = new URL(m[1], base).href;
			} catch (e) { /* оставляем как есть */ }
			out.push(linkHtml(target, (m[2] || '').trim(), tr));
		} else if ((m = /^(#{1,3})\s*(.*)$/.exec(line))) {
			const n = m[1].length;
			if (!title && m[2].trim()) title = m[2].trim();
			out.push('<h' + n + '>' + sn.esc(m[2]) + '</h' + n + '>');
		} else if (line.startsWith('>')) {
			out.push('<blockquote>' + sn.esc(line.slice(1).replace(/^ /, '')) + '</blockquote>');
		} else if (!line.trim()) {
			out.push('<p class="gap"></p>');
		} else {
			out.push('<p>' + sn.esc(line) + '</p>');
		}
	}
	closeList();
	if (pre) out.push('<pre>' + sn.esc(pre.lines.join('\n')) + '</pre>');
	return { title, html: out.join('\n') };
}

// Параметры из meta: «text/gemini; charset=utf-8; lang=ru»
function parseMime(meta) {
	const parts = String(meta || '').split(';').map((s) => s.trim());
	const type = (parts.shift() || 'text/gemini').toLowerCase();
	const params = {};
	for (const p of parts) {
		const i = p.indexOf('=');
		if (i > 0) params[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim().replace(/^"|"$/g, '');
	}
	return { type, params };
}

// ---------- Сам запрос ----------

// Один запрос без перенаправлений. opts: { proxy, identity }. Ответ: { status, meta, body, cert }
async function request(url, opts = {}) {
	const u = parseUrl(url);
	const line = u.href + '\r\n';
	if (Buffer.byteLength(line) > 1026) throw new Error('Адрес длиннее 1024 байт');
	const host = plainHost(u);
	const port = Number(u.port) || DEFAULT_PORT;
	const raw = await sn.tcpConnect(host, port, opts.proxy || null);
	const s = await new Promise((resolve, reject) => {
		const o = { socket: raw, rejectUnauthorized: false, minVersion: 'TLSv1.2', ALPNProtocols: [] };
		if (!/^[\d.]+$/.test(host) && !host.includes(':')) o.servername = host;
		if (opts.identity) {
			o.cert = opts.identity.cert;
			o.key = opts.identity.key;
		}
		const t = tls.connect(o);
		const timer = setTimeout(() => {
			t.destroy();
			reject(new Error('Капсула не ответила вовремя'));
		}, 20000);
		t.once('secureConnect', () => {
			clearTimeout(timer);
			resolve(t);
		});
		t.once('error', (e) => {
			clearTimeout(timer);
			reject(e);
		});
	});
	const peer = s.getPeerCertificate(true);
	const cert = peer && peer.raw ? {
		fp: crypto.createHash('sha256').update(peer.raw).digest('hex'),
		expires: Date.parse(peer.valid_to) || 0,
		subject: (peer.subject && peer.subject.CN) || '',
	} : null;
	s.write(line);
	const all = await sn.readAll(s);
	s.destroy();
	const nl = all.indexOf('\r\n');
	const nl2 = nl < 0 ? all.indexOf('\n') : nl;
	if (nl2 < 0 || nl2 > 1029) throw new Error('Капсула прислала неверный ответ');
	const head = all.subarray(0, nl2).toString('utf8');
	const m = /^(\d)(\d)(?:[ \t]+(.*))?$/.exec(head.trim());
	if (!m) throw new Error('Капсула прислала неверный ответ');
	return { status: Number(m[1] + m[2]), meta: (m[3] || '').trim(), body: all.subarray(nl2 + (nl >= 0 ? 2 : 1)), cert, url: u.href };
}

// ---------- Обработчик схемы gemini:// ----------

const STATUS_TEXT = {
	40: 'Временная ошибка капсулы',
	41: 'Капсула временно недоступна',
	42: 'Ошибка программы на капсуле',
	43: 'Ошибка прокси на капсуле',
	44: 'Капсула просит не спешить',
	50: 'Постоянная ошибка',
	51: 'Страница не найдена',
	52: 'Страница удалена насовсем',
	53: 'Капсула не обслуживает такие запросы',
	59: 'Капсула не поняла запрос',
	61: 'Этому сертификату сюда нельзя',
	62: 'Капсула не приняла сертификат',
};

// opts: { dir: () => папка данных, tr, lang: () => 'ru'|'en' }
function create(opts) {
	const tr0 = opts.tr || ((s) => s);
	const tr = (s, ...a) => tr0(a.reduce((r, v) => r.replace('{}', v), s)); // подстановка, затем перевод по шаблону с {}
	const hosts = jsonFile(() => path.join(opts.dir(), 'gemini-hosts.json'));
	const ids = jsonFile(() => path.join(opts.dir(), 'gemini-identities.json'));
	const tokens = new Map(); // одноразовые разрешения страниц-предупреждений: токен → { kind, ... }
	const ready = new Map(); // ответ после перенаправлений ждёт повторного запроса уже по конечному адресу
	const sensitive = new Set(); // адреса, в которые ушёл скрытый ввод (статус 11): их не пишем в историю

	const newToken = (data) => {
		const t = crypto.randomBytes(18).toString('hex');
		tokens.set(t, { ...data, time: Date.now() });
		for (const [k, v] of tokens) if (Date.now() - v.time > 30 * 60000) tokens.delete(k);
		return t;
	};
	const takeToken = (t, kind) => {
		const v = tokens.get(String(t || ''));
		if (!v || v.kind !== kind) return null;
		tokens.delete(String(t));
		return v;
	};

	const identityFor = (u) => {
		const list = ids.get().list || [];
		const key = hostKey(u);
		let best = null;
		for (const i of list) if (i.host === key && u.pathname.startsWith(i.scope) && (!best || i.scope.length > best.scope.length)) best = i;
		return best;
	};

	// Сверка отпечатка: 'ok', 'new' (запомнили) или { changed: старый }
	const checkCert = (u, cert) => {
		if (!cert) return 'ok';
		const all = { ...hosts.get() };
		const key = hostKey(u);
		const known = all[key];
		if (known && known.fp === cert.fp) return 'ok';
		// Срок старого сертификата истёк: смена ожидаема, принимаем новый без вопроса
		if (!known || (known.expires && known.expires < Date.now())) {
			all[key] = { fp: cert.fp, expires: cert.expires, added: Date.now() };
			hosts.save(all);
			return 'new';
		}
		return { changed: known };
	};

	const L = () => (opts.lang ? opts.lang() : 'ru');
	const wrap = (title, html) => sn.htmlResponse(sn.page(title, html, L()));
	const box = (title, inner, danger) => wrap(title, '<div class="box' + (danger ? ' danger' : '') + '"><h1>' + sn.esc(title) + '</h1>' + inner + '</div>');
	const meta = (u) => '<p class="meta">' + sn.esc(u) + '</p>';
	const retry = (u) => '<p><a href="' + sn.esc(u) + '">' + sn.esc(tr('Попробовать ещё раз')) + '</a></p>';

	function errorPage(u, err) {
		const code = err && err.code;
		let msg = err && err.message ? tr(err.message) : String(err);
		if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') msg = tr('Такой капсулы нет: имя не найдено');
		else if (code === 'ECONNREFUSED') msg = tr('Капсула отказала в подключении');
		else if (code === 'ECONNRESET') msg = tr('Капсула оборвала подключение');
		else if (code === 'ETIMEDOUT') msg = tr('Капсула не ответила вовремя');
		else if (/SSL|TLS|ssl|tls/.test(String(code || '') + msg)) msg = tr('Не удалось установить защищённое подключение') + ' (' + sn.esc(err.message) + ')';
		return box(tr('Не удалось открыть капсулу'), '<p>' + sn.esc(msg) + '</p>' + meta(u) + retry(u), true);
	}

	function inputPage(u, prompt, secret) {
		const field = secret
			? '<input type="password" name="problet-input" autofocus autocomplete="off">'
			: '<textarea name="problet-input" autofocus></textarea>';
		const kind = secret ? '<input type="hidden" name="problet-kind" value="secret">' : '';
		return box(tr('Капсула просит ввести текст'), '<p>' + sn.esc(prompt || tr('Введи текст')) + '</p>' + meta(u.href) +
			(secret ? '<p class="note">' + sn.esc(tr('Скрытый ввод: адрес с ответом не попадёт в историю')) + '</p>' : '') +
			'<form method="post" action="' + sn.esc(u.href) + '">' + kind + field + '<button class="primary" type="submit">' + sn.esc(tr('Отправить')) + '</button></form>');
	}

	function certChangedPage(u, cert, known) {
		const token = newToken({ kind: 'trust', key: hostKey(u), fp: cert.fp, expires: cert.expires });
		const short = (fp) => fp.slice(0, 32).replace(/(..)/g, '$1:').replace(/:$/, '') + '…';
		return box(tr('Сертификат капсулы изменился'),
			'<p>' + sn.esc(tr('Капсула {} показала не тот сертификат, что при прошлом заходе. Так бывает, когда владелец обновил сертификат, но так же выглядит и подмена по пути.', hostKey(u))) + '</p>' +
			'<p class="meta">' + sn.esc(tr('Был: {}', short(known.fp))) + '<br>' + sn.esc(tr('Стал: {}', short(cert.fp))) + '</p>' + meta(u.href) +
			'<form method="post" action="' + sn.esc(u.href) + '"><input type="hidden" name="problet-trust" value="' + token + '">' +
			'<button class="danger" type="submit">' + sn.esc(tr('Доверять новому сертификату')) + '</button></form>', true);
	}

	function certAskPage(u, status, text) {
		const token = newToken({ kind: 'identity', url: u.href });
		const title = status === 60 ? tr('Капсула просит клиентский сертификат') : STATUS_TEXT[status] ? tr(STATUS_TEXT[status]) : tr('Нужен другой сертификат');
		const have = identityFor(u);
		return box(title,
			(text ? '<p>' + sn.esc(text) + '</p>' : '') +
			'<p class="note">' + sn.esc(tr('Сертификат — это твоё имя на этой капсуле вместо логина и пароля. Problet создаст его сам и будет показывать только капсуле {} в разделе {}.', hostKey(u), scopeOf(u))) + '</p>' +
			(have ? '<p class="note">' + sn.esc(tr('Сейчас используется сертификат «{}». Новый заменит его.', have.name)) + '</p>' : '') + meta(u.href) +
			'<form method="post" action="' + sn.esc(u.href) + '"><input type="hidden" name="problet-identity" value="' + token + '">' +
			'<input type="text" name="name" maxlength="64" value="' + sn.esc(have ? have.name : 'Problet') + '" aria-label="' + sn.esc(tr('Имя в сертификате')) + '">' +
			'<button class="primary" type="submit">' + sn.esc(have ? tr('Создать новый и открыть') : tr('Создать и открыть')) + '</button></form>');
	}

	const scopeOf = (u) => u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1) || '/';

	function addIdentity(url, name) {
		const u = parseUrl(url);
		const id = makeIdentity(name);
		const data = { ...ids.get() };
		const list = (data.list || []).filter((i) => !(i.host === hostKey(u) && i.scope === scopeOf(u)));
		list.push({ id: crypto.randomBytes(6).toString('hex'), host: hostKey(u), scope: scopeOf(u), name: id.name, cert: id.cert, key: id.key, fp: id.fp, created: id.created });
		data.list = list;
		ids.save(data);
	}

	// Ответ на запрос, уже прошедший перенаправления
	function render(u, res, original) {
		const s = res.status;
		if (s >= 10 && s < 20) return inputPage(u, res.meta, s === 11);
		if (s >= 20 && s < 30) {
			const { type, params } = parseMime(res.meta || 'text/gemini');
			if (type === 'text/gemini' || type === 'text/plain' || (type.startsWith('text/') && type !== 'text/html')) {
				const text = sn.decode(res.body, params.charset);
				const lang = params.lang ? params.lang.split(',')[0] : '';
				if (type === 'text/gemini') {
					const g = renderGemtext(text, u.href, tr);
					return sn.htmlResponse(sn.page(g.title || u.hostname + u.pathname, g.html, lang || 'und'));
				}
				return sn.htmlResponse(sn.page(path.posix.basename(u.pathname) || u.hostname, '<pre class="plain">' + sn.esc(text) + '</pre>', lang || 'und'));
			}
			return new Response(res.body, { status: 200, headers: { 'content-type': res.meta || 'application/octet-stream', 'cache-control': 'no-store' } });
		}
		if (s >= 60 && s < 70) return certAskPage(u, s, res.meta);
		const title = STATUS_TEXT[s] ? tr(STATUS_TEXT[s]) : tr('Капсула вернула ошибку {}', String(s));
		let extra = '';
		if (s === 44 && /^\d+$/.test(res.meta)) extra = '<p>' + sn.esc(tr('Можно повторить через {} с', res.meta)) + '</p>';
		else if (res.meta) extra = '<p>' + sn.esc(res.meta) + '</p>';
		return box(title, extra + meta(original || u.href) + (s < 50 ? retry(u.href) : ''), s >= 50);
	}

	// Запрос с перенаправлениями (не больше пяти, только внутри gemini://)
	async function fetchFollow(url, proxy) {
		let u = parseUrl(url);
		for (let hop = 0; ; hop++) {
			const res = await request(u.href, { proxy, identity: identityFor(u) });
			const check = checkCert(u, res.cert);
			if (check && check.changed) return { u, changed: check.changed, cert: res.cert };
			if (res.status < 30 || res.status >= 40) return { u, res };
			if (hop >= MAX_REDIRECTS) return { u, tooMany: true };
			const next = new URL(res.meta || '/', u.href);
			if (next.protocol !== 'gemini:') return { u, cross: next.href };
			u = parseUrl(next.href);
		}
	}

	// proxyOf(): { host, port } — через SOCKS (Tor), null — напрямую, false — прокси ещё не готов
	function handler(proxyOf) {
		return async (request) => {
			let u;
			try {
				u = parseUrl(request.url);
			} catch (e) {
				return box(tr('Неверный адрес'), '<p>' + sn.esc(tr(e.message)) + '</p>' + meta(request.url), true);
			}
			if (request.method === 'POST') {
				const form = await sn.formOf(request);
				if ('problet-input' in form) {
					const q = encodeURIComponent(String(form['problet-input'])).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
					const next = u.href.replace(/\?.*$/, '') + '?' + q;
					if (form['problet-kind'] === 'secret') sensitive.add(next);
					return new Response(null, { status: 303, headers: { Location: next } });
				}
				const trust = takeToken(form['problet-trust'], 'trust');
				if (trust) {
					const all = { ...hosts.get() };
					all[trust.key] = { fp: trust.fp, expires: trust.expires, added: Date.now() };
					hosts.save(all);
					return new Response(null, { status: 303, headers: { Location: u.href } });
				}
				const ident = takeToken(form['problet-identity'], 'identity');
				if (ident) {
					addIdentity(ident.url, String(form.name || '').trim());
					return new Response(null, { status: 303, headers: { Location: ident.url } });
				}
				return box(tr('Форма устарела'), '<p>' + sn.esc(tr('Открой страницу заново')) + '</p>' + retry(u.href), true);
			}
			const proxy = proxyOf ? proxyOf() : null;
			if (proxy === false) return box(tr('Tor ещё не подключён'), '<p>' + sn.esc(tr('Дождись подключения к Tor и обнови страницу')) + '</p>' + retry(u.href), true);
			const cached = ready.get(u.href);
			if (cached && Date.now() - cached.time < 15000 && cached.proxy === proxy) {
				ready.delete(u.href);
				return render(u, cached.res, cached.original);
			}
			try {
				const r = await fetchFollow(u.href, proxy);
				if (r.changed) return certChangedPage(r.u, r.cert, r.changed);
				if (r.tooMany) return box(tr('Слишком много перенаправлений'), '<p>' + sn.esc(tr('Капсула перенаправляла больше {} раз подряд', String(MAX_REDIRECTS))) + '</p>' + meta(u.href), true);
				if (r.cross) {
					return box(tr('Капсула ведёт на другой протокол'), '<p>' + sn.esc(tr('Перенаправление ведёт за пределы Gemini. Открой адрес, если доверяешь ему:')) + '</p>' +
						(/^(https?|gopher):/i.test(r.cross) ? '<p><a href="' + sn.esc(r.cross) + '">' + sn.esc(r.cross) + '</a></p>' : '<p class="meta">' + sn.esc(r.cross) + '</p>'));
				}
				if (r.u.href !== u.href) {
					ready.set(r.u.href, { res: r.res, time: Date.now(), proxy, original: u.href });
					return new Response(null, { status: 302, headers: { Location: r.u.href } });
				}
				return render(u, r.res);
			} catch (e) {
				return errorPage(u.href, e);
			}
		};
	}

	return {
		handler,
		isSensitive: (url) => sensitive.has(String(url)),
		hosts: () => Object.entries(hosts.get()).map(([key, v]) => ({ key, fp: v.fp, added: v.added || 0, expires: v.expires || 0 })),
		forgetHost(key) {
			const all = { ...hosts.get() };
			delete all[key];
			hosts.save(all);
		},
		identities: () => (ids.get().list || []).map((i) => ({ id: i.id, host: i.host, scope: i.scope, name: i.name, fp: i.fp, created: i.created })),
		removeIdentity(id) {
			const data = { ...ids.get() };
			data.list = (data.list || []).filter((i) => i.id !== id);
			ids.save(data);
		},
		addIdentity,
		reset() {
			hosts.reset();
			ids.reset();
		},
	};
}

module.exports = { create, request, renderGemtext, parseMime, parseUrl, makeIdentity, DEFAULT_PORT };
