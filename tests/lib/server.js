// Локальный сайт для тестов: страницы, формы входа и регистрации, «реклама», скачивания, аддон
const http = require('http');

const page = (title, body) => '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title></head><body>' + body + '</body></html>';
const ROUTES = {
	'/': () => page('Сайт', '<h1 id="h">сайт</h1><a id="link" href="/b">дальше</a><script src="/ads/banner.js"></script><script src="/ok.js"></script>'),
	'/early': () => page('Рано', '<script>document.title = JSON.stringify({ p: window.problet || null, i: window.isProblet === true })</script>'),
	'/a': () => page('A', '<p id="p">страница A</p>'),
	'/cached': () => page('Кеш', '<img src="/pic.svg">'),
	'/pic.svg': (res) => {
		res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' });
		res.end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
	},
	'/b': () => page('B', '<p id="p">страница B</p>'),
	'/long': () => page('Длинная', '<div style="height:5000px">' + 'слово '.repeat(2000) + '</div><p id="needle">иголка</p>'),
	'/find': () => page('Поиск', '<p>кот и ещё один кот, и третий кот</p>'),
	'/login': () => page('Вход', '<form id="f"><input name="login" id="l"><input type="password" id="pw"><button>Войти</button></form>'),
	'/signup': () => page('Регистрация', '<form><input id="fn" name="firstName"><input id="em" type="email" name="email"><input id="pw" type="password" name="password"><button>OK</button></form>'),
	'/signup2': () => page('Регистрация 2', '<form><input id="em" type="email" name="email"><input id="fn" name="name"><input id="pw" type="password" name="password"><button>OK</button></form>'),
	'/signup3': () => page('Регистрация 3', '<form id="f"><input id="un" name="username"><input id="em" type="email" name="email"><input id="pw" type="password" name="password" autocomplete="new-password"><input id="pw2" type="password" name="confirm"><button>OK</button></form>'),
	'/loose': () => page('Без формы', '<input id="l" name="login"><input id="pw" type="password" name="password"><button id="go" onclick="document.title=\'нажато\'">Войти</button>'),
	// Второй шаг входа: одно поле кода, шесть клеточек и поля, похожие на код, но не код
	'/otp': () => page('Код', '<form id="f"><input id="code" type="tel" name="app_otp" autocomplete="one-time-code"><button>OK</button></form>'),
	'/otp6': () => page('Код 6', '<form id="f">' + [0, 1, 2, 3, 4, 5].map((i) => '<input class="c" id="c' + i + '" name="totpPin' + i + '" maxlength="1" size="1">').join('') + '</form>'),
	'/pay': () => page('Оплата', '<form><input id="cvc" name="security_code" autocomplete="cc-csc"><input id="promo" name="promo_code" placeholder="Промокод"><input id="lap" name="laptop"></form>'),
	// Четыре цветных квадрата 100×100 с угла страницы: по ним видно, тот ли кусок попал на скриншот
	'/colors': () => page('Цвета', '<style>html,body{margin:0;background:#fff}i{position:absolute;width:100px;height:100px}</style><i style="left:0;top:0;background:#f00"></i><i style="left:100px;top:0;background:#0f0"></i><i style="left:0;top:100px;background:#00f"></i><i style="left:100px;top:100px;background:#000"></i>'),
	'/dark': () => page('Тёмная', '<style>html,body{background:#111;color:#eee}</style><p>тёмный сайт</p>'),
	'/light': () => page('Светлая', '<style>html,body{background:#fff;color:#111}</style><p>светлый сайт</p>'),
	'/sound': () => page('Звук', '<p>тишина</p>'),
	'/share': () => page('Общая', '<style>html,body{margin:0;height:100%}#btn{position:fixed;left:0;top:0;width:50vw;height:100vh}#in{position:fixed;left:60vw;top:40vh;width:30vw;height:60px;font-size:24px}</style><button id="btn" onclick="this.dataset.n = (+this.dataset.n || 0) + 1">жми</button><input id="in">'),
	'/tts': () => page('Чтение', '<nav>меню сайта</nav><main><p id="w">Кот</p><p>' + 'Длинный текст для чтения вслух, его хватит на несколько кусков. '.repeat(12) + '</p></main>'),
	// Сайт для установки как приложение: манифест со своим названием, началом и значком; ссылки на свой и чужой сайт
	'/app': () => '<!doctype html><html><head><meta charset="utf-8"><title>Приложение</title><link rel="manifest" href="/app.webmanifest"><link rel="icon" href="/app-icon.svg"></head><body><p id="p">приложение</p><a id="in" href="/a">своя страница</a> <a id="out" href="/b">чужой сайт</a> <a id="blank" target="_blank" href="/b">в новой вкладке</a><script>for (const id of ["out", "blank"]) document.getElementById(id).href = "http://localhost:" + location.port + "/b";</script></body></html>',
	'/app.webmanifest': () => ['application/manifest+json', JSON.stringify({ name: 'Тестовое приложение', short_name: 'Тестапп', start_url: '/app?start=1', display: 'standalone', icons: [{ src: '/app-icon.svg', sizes: 'any', type: 'image/svg+xml' }] })],
	'/app-icon.svg': () => ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#2a7"/><circle cx="32" cy="32" r="14" fill="#fff"/></svg>'],
	'/csp': () => null, // ответ с заголовком CSP (см. ниже)
	'/headers': () => null, // ответ собирается из самого запроса (см. ниже)
	'/ok.js': () => ['text/javascript', 'window.okLoaded = 1;'],
	'/ads/banner.js': () => ['text/javascript', 'window.adLoaded = 1;'],
	'/file.bin': (res) => {
		res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('загрузка.bin') });
		res.end(Buffer.alloc(4096, 7));
	},
};

function start() {
	const hits = [];
	const heads = []; // запросы с заголовками: { url, headers }
	const server = http.createServer((req, res) => {
		hits.push(req.url);
		heads.push({ url: req.url, headers: req.headers });
		if (req.url.split('?')[0] === '/slow.bin') {
			// медленное скачивание: 6 кусков по полсекунды
			res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 6 * 65536, 'content-disposition': 'attachment; filename="slow.bin"' });
			let n = 0;
			const t = setInterval(() => {
				res.write(Buffer.alloc(65536, 1));
				if (++n === 6) {
					clearInterval(t);
					res.end();
				}
			}, 500);
			return;
		}
		const path = req.url.split('?')[0];
		const r = ROUTES[path];
		if (!r) {
			res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
			return res.end(page('Нет', 'нет такой страницы'));
		}
		if (path === '/csp') {
			// Сайт со строгой CSP: свои встроенные стили и скрипты запрещены
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'" });
			return res.end(page('CSP', '<p id="p">строгая страница</p>'));
		}
		if (path === '/headers') {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			return res.end(page('Заголовки', '<pre id="h">' + JSON.stringify(req.headers).replace(/</g, '&lt;') + '</pre>'));
		}
		const out = r(res);
		if (out === undefined) return;
		const [type, body] = Array.isArray(out) ? out : ['text/html; charset=utf-8', out];
		res.writeHead(200, { 'content-type': type });
		res.end(body);
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
		const base = 'http://127.0.0.1:' + server.address().port;
		resolve({ base, hits, heads, close: () => server.close() });
	}));
}

module.exports = { start };
