// Общее для Gemini, Gopher и SerNet: подключение напрямую или через прокси (SOCKS5 у вкладок Tor), чтение ответа с ограничениями,
// перевод текста в нужной кодировке и тёмная страница, в которую превращаются ответы этих протоколов
'use strict';

const http = require('http');
const net = require('net');

const CONNECT_TIMEOUT = 20000;
const IDLE_TIMEOUT = 60000;
const MAX_BODY = 100 * 1024 * 1024;

// Подключение через SOCKS5 с именем хоста: имя разрешает сам прокси, поэтому DNS-запросов мимо Tor нет
function socksConnect(proxy, host, port) {
	return new Promise((resolve, reject) => {
		const s = net.connect(proxy.port, proxy.host || '127.0.0.1');
		let stage = 0;
		let buf = Buffer.alloc(0);
		const fail = (msg) => {
			s.destroy();
			reject(new Error(msg));
		};
		s.setTimeout(CONNECT_TIMEOUT, () => fail('Прокси не ответил вовремя'));
		s.on('error', (e) => reject(e));
		s.on('connect', () => s.write(Buffer.from([5, 1, 0])));
		const onData = (d) => {
			buf = Buffer.concat([buf, d]);
			if (stage === 0) {
				if (buf.length < 2) return;
				if (buf[0] !== 5 || buf[1] !== 0) return fail('Прокси не принял подключение без пароля');
				buf = buf.subarray(2);
				stage = 1;
				const name = Buffer.from(String(host), 'utf8');
				if (name.length > 255) return fail('Слишком длинное имя хоста');
				const p = Buffer.alloc(2);
				p.writeUInt16BE(port);
				s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, p]));
			}
			if (stage === 1) {
				if (buf.length < 5) return;
				if (buf[0] !== 5) return fail('Неверный ответ прокси');
				if (buf[1] !== 0) return fail(SOCKS_ERRORS[buf[1]] || 'Прокси не смог подключиться (код ' + buf[1] + ')');
				const len = buf[3] === 1 ? 4 : buf[3] === 4 ? 16 : buf[3] === 3 ? 1 + buf[4] : -1;
				if (len < 0) return fail('Неверный ответ прокси');
				if (buf.length < 4 + len + 2) return;
				const rest = buf.subarray(4 + len + 2);
				s.removeListener('data', onData);
				s.setTimeout(0);
				if (rest.length) s.unshift(rest);
				resolve(s);
			}
		};
		s.on('data', onData);
	});
}

const SOCKS_ERRORS = {
	1: 'Сбой прокси',
	2: 'Прокси запретил подключение',
	3: 'Сеть недоступна',
	4: 'Узел недоступен',
	5: 'Узел отказал в подключении',
	6: 'Время ожидания вышло',
	7: 'Прокси не поддерживает команду',
	8: 'Прокси не поддерживает тип адреса',
};

// Подключение через HTTP-прокси (CONNECT): имя тоже разрешает прокси
function httpConnect(proxy, host, port) {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: host + ':' + port, headers: { Host: host + ':' + port } });
		req.setTimeout(CONNECT_TIMEOUT, () => req.destroy(new Error('Прокси не ответил вовремя')));
		req.on('error', reject);
		req.on('connect', (res, s) => {
			s.setTimeout(0);
			if (res.statusCode === 200) return resolve(s);
			s.destroy();
			reject(new Error('Прокси запретил подключение'));
		});
		req.end();
	});
}

// Голое TCP-подключение: напрямую или через прокси. proxy — { host, port, http: это HTTP-прокси, а не SOCKS5 } или null; lookup — свой поиск имени
function tcpConnect(host, port, proxy, lookup) {
	if (proxy) return (proxy.http ? httpConnect : socksConnect)(proxy, host, port);
	return new Promise((resolve, reject) => {
		const s = net.connect({ host, port, lookup });
		s.setTimeout(CONNECT_TIMEOUT, () => {
			s.destroy();
			reject(new Error('Сервер не ответил вовремя'));
		});
		s.once('error', reject);
		s.once('connect', () => {
			s.setTimeout(0);
			s.removeListener('error', reject);
			resolve(s);
		});
	});
}

// Всё, что пришло до закрытия соединения (с ограничением размера и простоя)
function readAll(s, first) {
	return new Promise((resolve, reject) => {
		const parts = first && first.length ? [first] : [];
		let size = first ? first.length : 0;
		s.setTimeout(IDLE_TIMEOUT, () => {
			s.destroy();
			reject(new Error('Сервер перестал отвечать'));
		});
		s.on('data', (d) => {
			size += d.length;
			if (size > MAX_BODY) {
				s.destroy();
				reject(new Error('Ответ слишком большой'));
				return;
			}
			parts.push(d);
		});
		s.on('error', (e) => {
			// Многие серверы закрывают TLS без уведомления: если данные уже пришли, это не ошибка
			if (parts.length && /ECONNRESET|EPIPE/.test(e.code || '')) resolve(Buffer.concat(parts));
			else reject(e);
		});
		s.on('end', () => resolve(Buffer.concat(parts)));
		s.on('close', () => resolve(Buffer.concat(parts)));
	});
}

// Текст в кодировке из ответа; неизвестная кодировка — UTF-8, неверный UTF-8 — Latin-1 (старые серверы Gopher)
function decode(buf, charset) {
	const cs = String(charset || 'utf-8').trim().toLowerCase();
	try {
		return new TextDecoder(cs, { fatal: true }).decode(buf);
	} catch (e) {
		try {
			return new TextDecoder(cs === 'utf-8' || cs === 'utf8' ? 'latin1' : cs).decode(buf);
		} catch (err) {
			return new TextDecoder('utf-8').decode(buf);
		}
	}
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Тёмная страница для ответов Gemini и Gopher. Скриптов на ней нет совсем
const CSS = `
:root { color-scheme: dark; }
html { background: #15171c; }
body { margin: 0; color: #d9dce3; font: 17px/1.6 Georgia, "DejaVu Serif", "Noto Serif", serif; }
main { max-width: 760px; margin: 0 auto; padding: 32px 24px 64px; }
h1, h2, h3 { font-family: system-ui, "DejaVu Sans", sans-serif; line-height: 1.25; color: #f1f3f7; }
h1 { font-size: 30px; margin: 8px 0 18px; }
h2 { font-size: 23px; margin: 28px 0 12px; }
h3 { font-size: 19px; margin: 22px 0 10px; }
p { margin: 0 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
p.gap { height: 10px; margin: 0; }
a { color: #8fb4ff; text-decoration: none; }
a:hover { text-decoration: underline; }
a:visited { color: #b59cff; }
.link { margin: 4px 0; overflow-wrap: anywhere; }
.link .scheme { font: 12px system-ui, sans-serif; color: #8a909c; border: 1px solid #3a3f4a; border-radius: 4px; padding: 0 5px; margin-left: 8px; vertical-align: 2px; }
ul { margin: 6px 0 10px; padding-left: 26px; }
blockquote { margin: 10px 0; padding: 4px 16px; border-left: 3px solid #4a5162; color: #b8bdc8; white-space: pre-wrap; }
pre { font: 14px/1.45 ui-monospace, "DejaVu Sans Mono", Consolas, monospace; background: #1c1f26; border: 1px solid #2a2e38; border-radius: 6px; padding: 12px 14px; overflow-x: auto; white-space: pre; }
pre.plain { background: none; border: 0; padding: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.menu { font: 15px/1.55 ui-monospace, "DejaVu Sans Mono", Consolas, monospace; white-space: pre; overflow-x: auto; }
.menu .row { min-height: 1.55em; }
.menu .kind { display: inline-block; width: 6ch; color: #8a909c; }
.menu .err { color: #ff8b8b; }
.note { font: 15px/1.55 system-ui, sans-serif; color: #b8bdc8; }
.box { font: 16px/1.55 system-ui, sans-serif; background: #1c1f26; border: 1px solid #2a2e38; border-radius: 10px; padding: 22px 24px; margin-top: 10vh; }
.box h1 { font-size: 24px; margin-top: 0; }
.box.danger h1 { color: #ff7a7a; }
.box .meta { color: #8a909c; font: 13px ui-monospace, monospace; overflow-wrap: anywhere; }
form { margin-top: 16px; display: flex; gap: 10px; flex-wrap: wrap; }
input[type=text], input[type=password], textarea { flex: 1 1 260px; background: #12141a; color: #e6e8ee; border: 1px solid #3a3f4a; border-radius: 6px; padding: 8px 10px; font: 15px system-ui, sans-serif; }
textarea { min-height: 90px; resize: vertical; width: 100%; }
button { background: #2b3242; color: #e6e8ee; border: 1px solid #3f4758; border-radius: 6px; padding: 8px 16px; font: 15px system-ui, sans-serif; cursor: pointer; }
button.primary { background: #3b63c4; border-color: #3b63c4; color: #fff; }
button.danger { background: #8c2e2e; border-color: #a33a3a; color: #fff; }
footer { margin-top: 40px; font: 12px system-ui, sans-serif; color: #6c727e; }
`;

// Полная страница. head — заголовок вкладки, lang — язык документа
function page(title, body, lang) {
	return '<!doctype html><html lang="' + esc(lang || 'ru') + '"><head><meta charset="utf-8">' +
		'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src gemini: gopher: data:; form-action gemini: gopher:">' +
		'<meta name="color-scheme" content="dark"><link rel="icon" href="data:,"><title>' + esc(title) + '</title><style>' + CSS + '</style></head><body><main>' + body + '</main></body></html>';
}

const htmlHeaders = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };

function htmlResponse(html, status) {
	return new Response(html, { status: status || 200, headers: htmlHeaders });
}

// Тело POST-запроса формы как объект
async function formOf(request) {
	try {
		return Object.fromEntries(new URLSearchParams(await request.text()));
	} catch (e) {
		return {};
	}
}

// Тип по первым байтам: для картинок и звука из Gopher, где тип известен лишь приблизительно
function sniff(buf) {
	const b = buf.subarray(0, 16);
	const head = b.toString('latin1');
	if (head.startsWith('\x89PNG')) return 'image/png';
	if (head.startsWith('GIF8')) return 'image/gif';
	if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
	if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
	if (head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE') return 'audio/wav';
	if (head.startsWith('BM')) return 'image/bmp';
	if (head.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
	if (head.startsWith('OggS')) return 'audio/ogg';
	if (head.startsWith('fLaC')) return 'audio/flac';
	if (head.startsWith('%PDF')) return 'application/pdf';
	if (/^\s*<svg[\s>]/i.test(head) || /^<\?xml/.test(head)) return /<svg/i.test(buf.subarray(0, 512).toString('latin1')) ? 'image/svg+xml' : 'text/xml';
	return '';
}

module.exports = { socksConnect, tcpConnect, readAll, decode, esc, page, htmlResponse, formOf, sniff, CSS };
