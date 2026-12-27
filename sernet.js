// Протокол SerNet (sernet://имя/путь): сайты за ретранслятором, см. github.com/cersat/SerNet.
// С ретранслятором говорим по WebSocket. Он свой, а не net.WebSocket: у того не прочитать причину отказа и не притормозить большой файл.
// Одно соединение ведёт один запрос и после него ждёт следующего; закрытое соединение и есть отмена
'use strict';

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const path = require('path');
const tls = require('tls');
const { once } = require('events');
const sn = require('./smallnet');

const RELAY = new URL(process.env.PROBLET_TEST_SERNET_RELAY || 'https://sernet.dar-site.uk');
const RELAY_PORT = Number(RELAY.port) || (RELAY.protocol === 'https:' ? 443 : 80);
const GET = 3;
const DATA = 4;
const END = 5;
const ERROR = 6;
const NO_FILE = 0x22;
const BAD_REQUEST = 0x23;
const BUSY = 0x34;
const MAX_FRAME = 64 * 1024 + 128;
const MAX_PATH = 60000;
const PER_SITE = 6; // соединений с одним сайтом сразу, как у браузеров с HTTP/1.1
const BUSY_TRIES = 5;
const CONNECT_TIMEOUT = 20000;
const IDLE_TIMEOUT = 60000; // столько ждём очередной кусок
const KEEP = 30000; // столько свободное соединение ждёт следующего запроса

// Код ошибки SerNet: статус ответа для страницы и объяснение
const ERRORS = {
	0x11: [502, 'У сервера сайта неверный ключ'],
	0x12: [502, 'Сервер сайта не смог прочитать файл'],
	0x21: [404, 'Такого имени в SerNet нет'],
	[NO_FILE]: [404, 'На этом сайте нет такого файла'],
	[BAD_REQUEST]: [400, 'Неверный запрос'],
	0x31: [504, 'Сервер сайта не ответил вовремя'],
	0x32: [503, 'Сервер сайта не в сети'],
	0x33: [429, 'Ретранслятор приостановил запросы с твоего IP. Попробуй через 5 секунд'],
	[BUSY]: [429, 'Слишком много запросов сразу'],
};

class SerNetError extends Error {
	constructor(code) {
		super((ERRORS[code] || [0, 'Неизвестная ошибка SerNet'])[1]);
		this.serNet = code;
	}
}

const TYPES = {
	html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
	json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json', xml: 'text/xml', wasm: 'application/wasm', pdf: 'application/pdf',
	txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
	svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
	mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
	woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

// Типов файлов протокол не передаёт: судим по расширению, а без него по первому куску
function typeOf(file, chunk) {
	const known = TYPES[path.posix.extname(file).slice(1).toLowerCase()];
	if (known && known !== 'text/html') return known;
	const head = chunk.subarray(0, 1024).toString('latin1');
	if (known || /^(\xef\xbb\xbf)?\s*(<!--[^]*?-->\s*)*<(!doctype html|html|head|body|title|meta|link|style|script|h1|div|table|p|a|b|br)[\s>]/i.test(head)) return /<meta[^>]+charset/i.test(head) ? 'text/html' : 'text/html; charset=utf-8';
	const sniffed = sn.sniff(chunk);
	if (sniffed) return sniffed;
	try {
		if (!chunk.includes(0)) {
			new TextDecoder('utf-8', { fatal: true }).decode(chunk, { stream: true });
			return 'text/plain; charset=utf-8';
		}
	} catch (e) { /* не текст */ }
	return 'application/octet-stream';
}

// Имя и путь из адреса. Путь уходит байтами без %-кодирования, запрос после «?» протокол не передаёт
function parseUrl(raw) {
	const u = new URL(raw);
	const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(u.hostname); // имя из одних цифр Chromium принимает за IP: 123 → 0.0.0.123
	const name = ip ? String(ip.slice(1).reduce((n, x) => n * 256 + Number(x), 0)) : u.hostname;
	return { u, name, file: Buffer.from(u.pathname.replace(/%([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1') };
}

// Кадр WebSocket от клиента: всегда целый и с маской
function wsFrame(op, data) {
	const head = data.length < 126 ? Buffer.from([0x80 | op, 0x80 | data.length]) : Buffer.from([0x80 | op, 0x80 | 126, data.length >> 8, data.length & 255]);
	const mask = crypto.randomBytes(4);
	return Buffer.concat([head, mask, data.map((b, i) => b ^ mask[i & 3])]);
}

// Сообщения WebSocket по одному. Пока следующее не попросили, сокет не читается: так тормозится слишком быстрый сервер
async function* messages(s, rest) {
	const chunks = s[Symbol.asyncIterator]();
	const take = async (n) => {
		while (rest.length < n) {
			s.setTimeout(IDLE_TIMEOUT);
			const { value, done } = await chunks.next();
			s.setTimeout(0);
			if (done) throw new Error('Ретранслятор оборвал соединение');
			rest = Buffer.concat([rest, value]);
		}
		const out = rest.subarray(0, n);
		rest = rest.subarray(n);
		return out;
	};
	let msg = Buffer.alloc(0);
	for (;;) {
		const head = await take(2);
		const op = head[0] & 15;
		let len = head[1];
		if (head[0] & 0x70 || len > 127) throw new Error('Ретранслятор прислал неверный ответ');
		if (len === 126) len = (await take(2)).readUInt16BE();
		else if (len === 127) len = Number((await take(8)).readBigUInt64BE());
		if (len + msg.length > MAX_FRAME) throw new Error('Ретранслятор прислал неверный ответ');
		const data = await take(len);
		if (op === 8) throw new Error('Ретранслятор оборвал соединение');
		if (op === 9) s.write(wsFrame(10, data));
		if (op > 2) continue;
		msg = Buffer.concat([msg, data]);
		if (head[0] & 0x80) {
			yield msg;
			msg = Buffer.alloc(0);
		}
	}
}

// Соединение с ретранслятором для одного имени. Отказ приходит текстом «21: нет такого имени» вместо WebSocket
async function connect(name, proxy, lookup) {
	let s = await sn.tcpConnect(RELAY.hostname, RELAY_PORT, proxy, lookup);
	if (RELAY.protocol === 'https:') s = tls.connect({ socket: s, servername: RELAY.hostname });
	const timer = setTimeout(() => s.destroy(new Error('Ретранслятор не ответил вовремя')), CONNECT_TIMEOUT);
	try {
		const key = crypto.randomBytes(16).toString('base64');
		const req = http.get({
			createConnection: () => s, host: RELAY.hostname, port: RELAY_PORT, path: '/client?name=' + encodeURIComponent(name),
			headers: { Host: RELAY.host, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key },
		});
		const [res, , rest] = await Promise.race([once(req, 'upgrade'), once(req, 'response')]);
		if (!rest) {
			const text = (await sn.readAll(res)).toString().trim().slice(0, 200);
			const code = /^([0-9a-f]{2}):/i.exec(text);
			throw code ? new SerNetError(parseInt(code[1], 16)) : new Error('Ретранслятор отказал в подключении');
		}
		const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		if (res.headers['sec-websocket-accept'] !== accept) throw new Error('Ретранслятор прислал неверный ответ');
		s.on('error', () => {}); // об обрыве скажет чтение
		s.on('timeout', () => s.destroy(new Error('Ретранслятор не ответил вовремя')));
		return new Connection(s, rest);
	} catch (e) {
		s.destroy();
		throw e;
	} finally {
		clearTimeout(timer);
	}
}

class Connection {
	constructor(s, rest) {
		this.s = s;
		this.in = messages(s, rest);
		this.id = 0;
	}

	get(file) {
		const head = Buffer.alloc(5);
		head[0] = GET;
		head.writeUInt32BE(++this.id, 1);
		this.s.write(wsFrame(2, Buffer.concat([head, file])));
	}

	// Следующий кусок файла; null — файл кончился. Сообщения сервера всем клиентам (Push) пропускаем: для страниц они не описаны
	async next() {
		for (;;) {
			const { value: m } = await this.in.next();
			if (m.length < 5 || m.readUInt32BE(1) !== this.id) continue;
			if (m[0] === DATA) return m.subarray(5);
			if (m[0] === END) return null;
			if (m[0] === ERROR) throw new SerNetError(m[5]);
		}
	}

	close() {
		this.s.destroy();
	}
}

// Прокси сессии для ретранслятора: null — напрямую. Прокси, с которым мы не умеем работать, не обходим молча
async function sessionProxy(ses) {
	const rule = (await ses.resolveProxy(RELAY.href)).split(';')[0].trim();
	if (rule === 'DIRECT') return null;
	const m = /^(PROXY|SOCKS5) \[?(.+?)\]?:(\d+)$/.exec(rule);
	if (!m) throw new Error('SerNet не работает через прокси этого типа');
	return { host: m[2], port: Number(m[3]), http: m[1] === 'PROXY' };
}

// Имя ретранслятора узнаёт сам Chromium: действуют настройки DNS через HTTPS
const sessionLookup = (ses) => (host, opts, cb) => {
	ses.resolveHost(host).then(({ endpoints }) => {
		const list = endpoints.map((e) => ({ address: e.address, family: e.family === 'ipv6' ? 6 : 4 }));
		if (opts.all) cb(null, list);
		else cb(null, list[0].address, list[0].family);
	}, () => cb(Object.assign(new Error(host), { code: 'ENOTFOUND' })));
};

// opts: { tr, lang: () => 'ru'|'en' }
function create(opts) {
	const { tr } = opts;

	function errorPage(url, err) {
		const known = ERRORS[err.serNet];
		const text = err.code === 'ENOTFOUND' ? 'Ретранслятор SerNet не найден: проверь интернет' : err.code ? 'Нет связи с ретранслятором SerNet' : err.message;
		const code = err.serNet ? tr('Код ошибки SerNet:') + ' ' + err.serNet.toString(16) : err.code || '';
		const title = tr('Не удалось открыть страницу SerNet');
		return sn.htmlResponse(sn.page(title, '<div class="box danger"><h1>' + sn.esc(title) + '</h1><p>' + sn.esc(tr(text)) + '</p>' + (code ? '<p class="meta">' + sn.esc(code) + '</p>' : '') +
			'<p class="meta">' + sn.esc(url) + '</p><p><a href="' + sn.esc(url) + '">' + sn.esc(tr('Попробовать ещё раз')) + '</a></p></div>', opts.lang()), known ? known[0] : 502);
	}

	// У каждой сессии свои соединения: инкогнито, контейнеры и Tor не делят их с обычными вкладками.
	// proxyOf — как у Gemini: SOCKS Tor или false, пока Tor не готов; без него действуют настройки прокси сессии
	function handler(proxyOf, ses) {
		const sites = new Map(); // имя → { free: сколько соединений ещё можно, wait: очередь запросов, idle: свободные соединения }

		// Файл сайта: { first: первый кусок или null, body: весь файл потоком }
		async function load(name, file) {
			if (!sites.has(name)) sites.set(name, { free: PER_SITE, wait: [], idle: [] });
			const site = sites.get(name);
			if (site.free) site.free--;
			else await new Promise((go) => site.wait.push(go));
			let held = true;
			const release = (c, whole) => {
				if (!held) return;
				held = false;
				if (whole) {
					site.idle.push(c);
					setTimeout(() => {
						const i = site.idle.indexOf(c);
						if (i < 0 || c.id !== whole) return;
						site.idle.splice(i, 1);
						c.close();
					}, KEEP).unref();
				} else if (c) c.close();
				if (site.wait.length) site.wait.shift()();
				else site.free++;
			};
			let c;
			let first;
			for (let tries = 1; ; ) {
				c = site.idle.pop();
				const old = !!c;
				try {
					if (!c) {
						const proxy = proxyOf ? proxyOf() : await sessionProxy(ses);
						if (proxy === false) throw new Error('Tor ещё не подключён');
						c = await connect(name, proxy, sessionLookup(ses));
					}
					c.get(file);
					first = await c.next();
					break;
				} catch (e) {
					if (c) c.close();
					if (old && !e.serNet) continue; // свободное соединение успело закрыться: берём другое
					if (e.serNet !== BUSY || tries >= BUSY_TRIES) {
						release();
						throw e;
					}
					await new Promise((r) => setTimeout(r, 300 * tries++));
				}
			}
			const step = async (ctl) => {
				try {
					const chunk = first || await c.next();
					first = null;
					if (chunk) return ctl.enqueue(chunk);
					release(c, c.id);
					ctl.close();
				} catch (e) {
					release(c);
					throw e;
				}
			};
			if (first) return { first, body: new ReadableStream({ pull: step, cancel: () => release(c) }) };
			release(c, c.id);
			return { first: Buffer.alloc(0), body: null };
		}

		return async (req) => {
			const { u, name, file } = parseUrl(req.url);
			try {
				if (req.method !== 'GET' || file.length > MAX_PATH) throw new SerNetError(BAD_REQUEST);
				const { first, body } = await load(name, file);
				const type = typeOf(u.pathname.endsWith('/') ? 'index.html' : u.pathname, first);
				// Папку сервер отдаёт как index.html, ссылки на такой странице считаются от папки: добавляем «/», как обычные веб-серверы
				if (type.startsWith('text/html') && !/\/$|\.html?$/i.test(u.pathname)) {
					if (body) await body.cancel();
					return new Response(null, { status: 302, headers: { Location: 'sernet://' + u.host + u.pathname + '/' + u.search } });
				}
				return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
			} catch (e) {
				return errorPage(req.url, e);
			}
		};
	}

	return { handler };
}

module.exports = { create, parseUrl, typeOf };
