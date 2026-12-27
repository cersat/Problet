// SerNet: файлы сайта через ретранслятор, свой origin у каждого имени, типы файлов, папки, ошибки с кодами, большие файлы потоком,
// отмена при закрытии вкладки, не больше шести соединений на сайт, вкладка Tor только через SOCKS
const fs = require('fs');
const path = require('path');
const { connect, waitFor } = require('../lib/browser');
const { root } = require('../lib/env');
const { fakeTor } = require('../lib/smallweb');
const relay = require('../lib/sernetrelay');

// Полсекунды тишины: WAV, 8 кГц, 8 бит
const wav = () => {
	const b = Buffer.alloc(44 + 4000, 128);
	b.write('RIFF', 0);
	b.writeUInt32LE(b.length - 8, 4);
	b.write('WAVEfmt ', 8);
	[[16, 4], [1, 2], [1, 2], [8000, 4], [8000, 4], [1, 2], [8, 2]].reduce((at, [v, n]) => b.writeUIntLE(v, at, n), 16);
	b.write('data', 36);
	b.writeUInt32LE(4000, 40);
	return b;
};
const BIG = Buffer.alloc(3 * 1024 * 1024 + 7, 'SerNet\0');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function files(file, name, log) {
	const html = (title, body) => Buffer.from('<!doctype html><title>' + title + '</title>' + body);
	if (file === '/') return html('Главная ' + name, '<link rel="icon" href="icon.svg"><link rel="stylesheet" href="css/a.css"><script type="module" src="js/a.js"></script><p id="p">привет</p><img id="i" src="pic"><a id="next" href="docs">дальше</a>');
	if (file === '/icon.svg') return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
	if (file === '/css/a.css') return Buffer.from('#p { color: rgb(1, 2, 3); }');
	if (file === '/js/a.js') return Buffer.from('import { x } from "./b.js"; window.mod = x;');
	if (file === '/js/b.js') return Buffer.from('export const x = "модуль";');
	if (file === '/pic') return PNG;
	if (file === '/sound.wav') return wav();
	if (file === '/docs' || file === '/docs/') return html('Папка', '<img id="i" src="in.png">');
	if (file === '/docs/in.png') return PNG;
	if (file === '/файл с пробелом.txt') return Buffer.from('текст & <b>не тег</b>');
	if (file === '/README') return Buffer.from('просто текст');
	if (file === '/empty.txt') return Buffer.alloc(0);
	if (file === '/big.bin') return BIG;
	if (file === '/cut.bin') return { cut: BIG };
	if (file === '/endless.txt') return { endless: true };
	if (file === '/many.html') return html('Много', Array.from({ length: 20 }, (_, i) => '<img src="/img/' + i + '.png">').join(''));
	if (file.startsWith('/img/')) return PNG;
	if (file === '/busy.txt') return log.busy++ < 2 ? { code: 0x34 } : Buffer.from('дождались');
	if (file === '/offline') return { code: 0x32 };
	return null;
}

module.exports = {
	title: 'SerNet: сайты через ретранслятор, ошибки, большие файлы, Tor',
	gui: true,
	async run(t) {
		const { parseUrl, typeOf } = require(path.join(root, 'sernet.js'));
		const p1 = parseUrl('sernet://a-1/%D0%BA%20%2f?v=1');
		t.check('адрес: имя, путь без кодирования и без запроса', p1.name === 'a-1' && p1.file.toString() === '/к /', { ...p1, file: p1.file.toString() });
		t.check('имя из цифр: Chromium превращает его в IP, ретранслятор получает само имя', parseUrl('sernet://0.0.8.0/').name === '2048');
		t.check('тип по содержимому: HTML, текст, двоичный файл', ['<!-- x -->\n<html>', '<title>Без html</title><p>'].every((s) => typeOf('/a', Buffer.from(s)).startsWith('text/html')) && typeOf('/a', Buffer.from('текст')).startsWith('text/plain') && typeOf('/a', Buffer.from([0, 1, 2])) === 'application/octet-stream');
		t.check('кодировка из самой страницы важнее', typeOf('/a.html', Buffer.from('<meta charset="windows-1251">')) === 'text/html' && typeOf('/a.html', Buffer.from('<p>')) === 'text/html; charset=utf-8');

		const r = await relay.start(['site', 'other'], files);
		t.env.PROBLET_TEST_SERNET_RELAY = r.url;
		fs.mkdirSync(path.join(t.dir, 'dl'), { recursive: true });
		const fake = fakeTor(path.join(t.dir, 'faketor'), {});
		const b = await t.browser({ settings: { torPath: fake, askDownload: false, downloadDir: path.join(t.dir, 'dl') } });
		const S = 'sernet://site';
		const open = async (url, at = url) => {
			await b.go(url, 300);
			const p = await connect(await b.find((x) => x.type === 'page' && x.url === at, 10000));
			await waitFor(() => p.ev('document.readyState === "complete"'), 8000);
			return p;
		};

		let p = await open(S + '/');
		const main = await p.ev(`({ title: document.title, origin, secure: isSecureContext, color: getComputedStyle(document.getElementById('p')).color, mod: window.mod, img: document.getElementById('i').naturalWidth, text: document.getElementById('p').textContent })`);
		t.check('страница открывается: заголовок и текст', main.title === 'Главная site' && main.text === 'привет', main);
		t.check('относительные стили, модули и картинки работают', main.color === 'rgb(1, 2, 3)' && main.mod === 'модуль' && main.img === 1, main);
		t.check('у имени свой origin', main.origin === S, main);
		const st = await b.st();
		t.check('в адресной строке адрес сайта', st.addr === S + '/', st);
		t.check('значок сайта виден на вкладке', await waitFor(() => b.tb.ev(`[...document.querySelectorAll('#tabs img')].some((i) => i.src === '${S}/icon.svg' && i.naturalWidth > 0)`), 4000));
		t.check('звук проигрывается из SerNet', await p.ev(`new Promise((ok) => { const a = new Audio('/sound.wav'); a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok('ошибка ' + a.error.message); })`) === 0.5);
		await p.ev('localStorage.setItem("k", "site"); 0');

		// Чужое: другое имя, файлы, страницы Problet
		const reach = await p.ev(`(async () => {
			const out = {};
			for (const u of ['sernet://other/', 'file:///etc/hostname', 'problet://settings/', '${t.server.base}/a']) out[u.split(':')[0] + (u.includes('other') ? '-other' : '')] = await fetch(u).then((r) => 'прочитано ' + r.type, () => 'нет');
			out.own = await fetch('/README').then((r) => r.text());
			out.api = Object.values(window.problet || {}).some((v) => typeof v === 'function') || typeof window.require !== 'undefined';
			const f = document.createElement('iframe');
			f.src = 'sernet://other/';
			document.body.append(f);
			await new Promise((r) => { f.onload = r; setTimeout(r, 3000); });
			out.frame = f.contentDocument === null;
			return out;
		})()`);
		t.check('другое имя, файлы, страницы Problet и обычные сайты прочитать нельзя, своё — можно', reach['sernet-other'] === 'нет' && reach.file === 'нет' && reach.problet === 'нет' && reach.http === 'нет' && reach.own === 'просто текст' && reach.frame, reach);
		t.check('внутренности Problet странице не видны', reach.api === false, reach.api);

		// Папка без «/» в конце
		await p.ev(`document.getElementById('next').click()`);
		p.close();
		p = await connect(await b.find((x) => x.type === 'page' && x.url === S + '/docs/', 8000));
		await waitFor(() => p.ev('document.readyState === "complete"'), 5000);
		t.check('ссылка на папку открывает её с «/», картинка рядом находится', await p.ev(`document.title + document.getElementById('i').naturalWidth`) === 'Папка1');
		p.close();
		p = await open('sernet://other/');
		t.check('хранилище у другого имени своё', await p.ev('origin + localStorage.getItem("k")') === 'sernet://othernull');
		p.close();

		p = await open(S + '/файл с пробелом.txt', S + '/' + encodeURIComponent('файл с пробелом.txt'));
		t.check('текстовый файл с кириллицей в имени', await p.ev('document.body.innerText') === 'текст & <b>не тег</b>');
		t.check('пустой файл — не ошибка', await p.ev(`fetch('/empty.txt').then(async (r) => r.status + '|' + (await r.text()))`) === '200|');
		const sum = await p.ev(`fetch('/big.bin').then((r) => r.arrayBuffer()).then((a) => { const v = new Uint8Array(a); let ok = true; const s = 'SerNet\\0'; for (let i = 0; i < v.length; i++) if (v[i] !== s.charCodeAt(i % 7)) { ok = false; break; } return v.length + ' ' + ok; })`);
		t.check('файл из многих кусков приходит целиком', sum === BIG.length + ' true', sum);
		t.check('ответы на ping уходят', r.log.pongs > 10, r.log.pongs);
		t.check('оборванный файл — ошибка, а не половина', await p.ev(`fetch('/cut.bin').then((r) => r.arrayBuffer()).then(() => 'целый', () => 'ошибка')`) === 'ошибка');
		t.check('«слишком много запросов»: Problet ждёт и повторяет сам', await p.ev(`fetch('/busy.txt').then((r) => r.text())`) === 'дождались');
		r.drop(); // свободные соединения оборвались
		await t.sleep(200);
		t.check('после обрыва свободных соединений сайт открывается дальше', await p.ev(`fetch('/README').then((r) => r.text())`) === 'просто текст');

		// Поток и отмена
		await p.ev(`fetch('/endless.txt').then(async (r) => { window.rd = r.body.getReader(); await rd.read(); }); 0`);
		await waitFor(() => r.log.endless > 5, 5000);
		await t.sleep(2000);
		const at = r.log.endless;
		await t.sleep(1000);
		t.check('страница не читает — ретранслятор тоже ждёт, файл не копится в памяти', r.log.endless === at && at * 65536 < 64 * 1024 * 1024, { at, now: r.log.endless });
		const open1 = r.log.open;
		p.close();
		const tab = await b.tb.ev(`Number(document.querySelector('#tabs .tab.active').dataset.id)`);
		await b.newTab();
		await b.tb.ev(`problet.closeTab(${tab})`);
		t.check('вкладку закрыли — соединение закрыто', await waitFor(() => r.log.open < open1, 5000), { open1, now: r.log.open });

		r.log.most = r.log.open;
		p = await open(S + '/many.html');
		t.check('двадцать картинок загрузились', await waitFor(() => p.ev(`[...document.images].filter((i) => i.naturalWidth).length === 20`), 8000));
		t.check('соединений с сайтом не больше шести', r.log.most <= 6, r.log.most);
		const total = r.log.total;
		await p.ev(`fetch('/README').then((r) => r.text())`);
		t.check('свободное соединение используется снова', r.log.total === total, { total, now: r.log.total });
		p.close();

		// Ошибки
		const text = async (url) => {
			const x = await open(url);
			const s = await x.ev('document.body.innerText');
			x.close();
			return s;
		};
		let e = await text(S + '/nope');
		t.check('нет файла: понятная страница с кодом 22', e.includes('нет такого файла') && e.includes('SerNet: 22'), e);
		e = await text('sernet://nobody/');
		t.check('нет имени: причина отказа ретранслятора, код 21', e.includes('Такого имени в SerNet нет') && e.includes('21'), e);
		e = await text(S + '/offline');
		t.check('сервер не в сети: код 32', e.includes('не в сети') && e.includes('32'), e);

		// Скачивание
		await b.go(S + '/big.bin', 500);
		const file = path.join(t.dir, 'dl', 'big.bin');
		t.check('двоичный файл скачивается целиком', await waitFor(() => fs.existsSync(file) && fs.readFileSync(file).equals(BIG), 8000));

		// Tor: соединение с ретранслятором только через SOCKS, а не напрямую
		const socks = () => {
			try { return fs.readFileSync(path.join(b.dir, 'tor', 'fake-requests.log'), 'utf8'); } catch (err) { return ''; }
		};
		t.check('обычные вкладки прокси Tor не трогают', socks() === '');
		const before = r.log.total;
		await b.go('problet://tor/');
		await b.fe(`w.problet.torOpen('sernet://other/')`);
		await waitFor(() => socks().includes('name 127.0.0.1:' + r.port), 10000);
		await t.sleep(500);
		const via = socks().split('\n').filter((l) => l.endsWith(':' + r.port)).length;
		t.check('во вкладке Tor все соединения идут через SOCKS', via > 0 && r.log.total - before === via, { via, made: r.log.total - before });
		await b.quit();
		const data = fs.readFileSync(path.join(b.dir, 'data.json'), 'utf8');
		t.check('сайты SerNet попадают в историю', data.includes(S + '/docs/'));
		t.check('ошибок в консоли страниц нет', b.errors.length === 0, b.errors);
		r.close();
	},
};
