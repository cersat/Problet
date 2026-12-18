// Локальные серверы для проверок Gemini, Gopher и Tor: капсула Gemini (TLS с сертификатом, сделанным самим Problet),
// сервер Gopher и поддельный tor — скрипт, который печатает строки журнала как настоящий tor и держит SOCKS5-прокси на 127.0.0.1
const fs = require('fs');
const net = require('net');
const tls = require('tls');
const path = require('path');
const { root } = require('./env');

const gemini = require(path.join(root, 'gemini.js'));

// Капсула: ответ по пути; seen — запросы (адрес и имя из клиентского сертификата)
function geminiServer(opts = {}) {
	const id = opts.identity || gemini.makeIdentity('localhost');
	const seen = [];
	const srv = tls.createServer({ key: id.key, cert: id.cert, requestCert: true, rejectUnauthorized: false }, (s) => {
		let buf = '';
		s.on('error', () => {});
		s.on('data', (d) => {
			buf += d;
			if (!buf.includes('\r\n')) return;
			const u = new URL(buf.trim());
			const c = s.getPeerCertificate();
			const who = c && c.subject ? c.subject.CN || '' : '';
			seen.push({ url: u.href, who });
			const send = (head, body) => s.end(head + '\r\n' + (body || ''));
			const p = u.pathname;
			if (p === '/') return send('20 text/gemini; lang=ru', '# Капсула\n=> /two Вторая страница\n=> gopher://127.0.0.1:' + (opts.gopherPort || 70) + '/ Гофер\n=> javascript:alert(1) плохая ссылка\n* пункт\n> цитата\n```\n<b>не тег</b>\n```\nобычный текст');
			if (p === '/two') return send('20 text/gemini', '# Вторая\nтекст второй');
			if (p === '/in') return u.search ? send('20 text/gemini', '# Ответ: ' + decodeURIComponent(u.search.slice(1))) : send('10 Как тебя зовут?');
			if (p === '/secret') return u.search ? send('20 text/gemini', '# Секрет принят') : send('11 Пароль');
			if (p === '/r') return send('30 /two');
			if (p === '/loop') return send('30 /loop');
			if (p === '/plain') return send('20 text/plain; charset=utf-8', 'a < b');
			if (p.startsWith('/app/')) return who ? send('20 text/gemini', '# Вход: ' + who) : send('60 Нужен сертификат');
			send('51 Нет такой страницы');
		});
	});
	return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen, close: () => srv.close(), identity: id })));
}

function gopherServer() {
	const seen = [];
	const srv = net.createServer((s) => {
		let buf = '';
		s.on('error', () => {});
		s.on('data', (d) => {
			buf += d;
			if (!buf.includes('\r\n')) return;
			const line = buf.split('\r\n')[0];
			seen.push(line);
			const [sel, q] = line.split('\t');
			const port = srv.address().port;
			const item = (type, text, selector) => type + text + '\t' + selector + '\t127.0.0.1\t' + port + '\r\n';
			if (sel === '' || sel === '/') return s.end('iДобро пожаловать\t\terror.host\t1\r\n' + item('0', 'Текстовый файл', '/text') + item('1', 'Подменю', '/sub') + item('7', 'Поиск', '/find') + item('9', 'Файл', '/file') + 'hСайт\tURL:https://example.com/\t127.0.0.1\t' + port + '\r\n.\r\n');
			if (sel === '/text') return s.end('Строка один\r\nСтрока <два>\r\n.\r\n');
			if (sel === '/sub') return s.end('iВложенное меню\t\terror.host\t1\r\n.\r\n');
			if (sel === '/find') return s.end(item('0', 'Найдено: ' + (q || ''), '/text') + '.\r\n');
			if (sel === '/file') return s.end(Buffer.from([0, 1, 2, 3, 255]));
			s.end('3Нет такого\t\terror.host\t1\r\n.\r\n');
		});
	});
	return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen, close: () => srv.close() })));
}

// Поддельный tor: копия скрипта в папке группы с правом запуска. delay — через сколько мс «подключиться»
function fakeTor(dir, opts = {}) {
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, 'tor');
	const script = '#!' + process.execPath + '\n' + fs.readFileSync(path.join(__dirname, 'faketor-main.js'), 'utf8').replace('__DELAY__', String(opts.delay || 0));
	fs.writeFileSync(file, script);
	fs.chmodSync(file, 0o755);
	return file;
}

module.exports = { geminiServer, gopherServer, fakeTor };
