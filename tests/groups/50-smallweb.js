// Gemini и Gopher: разбор адресов и gemtext, капсула с TLS и проверкой сертификата по первому знакомству, ввод (статусы 10 и 11),
// перенаправления, клиентские сертификаты, меню и поиск Gopher — сначала модули без браузера, потом во вкладках Problet
const fs = require('fs');
const path = require('path');
const { connect, waitFor } = require('../lib/browser');
const { root } = require('../lib/env');
const { geminiServer, gopherServer } = require('../lib/smallweb');

module.exports = {
	title: 'Gemini и Gopher: капсулы, сертификаты, меню и поиск',
	gui: true,
	async run(t) {
		const gemini = require(path.join(root, 'gemini.js'));
		const gopher = require(path.join(root, 'gopher.js'));

		// ---------- Без браузера ----------
		const g = gemini.renderGemtext('# Заголовок\n=> /a Ссылка\n=> javascript:alert(1) плохая\n```\n<b>x</b>\n```\n* пункт', 'gemini://example.org/dir/page');
		t.check('gemtext: заголовок страницы и ссылка относительно адреса', g.title === 'Заголовок' && g.html.includes('href="gemini://example.org/a"'), g);
		t.check('gemtext: javascript: не становится ссылкой, теги в тексте экранируются', !/href="javascript/i.test(g.html) && g.html.includes('&lt;b&gt;x&lt;/b&gt;'), g.html);
		let bad = '';
		try { gemini.parseUrl('gemini://user@example.org/'); } catch (e) { bad = e.message; }
		t.check('адрес Gemini с именем пользователя отклоняется', !!bad);
		const id = gemini.makeIdentity('Тест');
		const x509 = new (require('crypto').X509Certificate)(id.cert);
		t.check('клиентский сертификат: имя, подпись и срок', /CN=Тест/.test(x509.subject) && x509.verify(x509.publicKey) && new Date(x509.validTo).getFullYear() >= new Date().getFullYear() + 19, x509.subject);
		const gu = gopher.parseUrl('gopher://example.org/7/find%09кот');
		t.check('адрес Gopher: тип, селектор и запрос', gu.type === '7' && gu.selector === '/find' && gu.search === 'кот', gu);
		const menu = gopher.renderMenu(gopher.parseMenu('0Файл\t/f\texample.org\t70\r\niИнфо\t\terr\t1\r\nhСайт\tURL:https://example.com/\texample.org\t70\r\n.\r\n'));
		t.check('меню Gopher: ссылки на файл и сайт, строка-подпись без ссылки', menu.html.includes('href="gopher://example.org/0/f"') && menu.html.includes('href="https://example.com/"') && !/<a[^>]*>Инфо/.test(menu.html), menu.html);

		// ---------- В браузере ----------
		const gph = await gopherServer();
		const cap = await geminiServer({ gopherPort: gph.port });
		const G = 'gemini://127.0.0.1:' + cap.port;
		const b = await t.browser({});
		const text = async (pred, ms = 8000) => {
			const p = await connect(await b.find((x) => x.type === 'page' && pred(x.url), ms));
			await waitFor(() => p.ev('document.readyState === "complete"'), 5000);
			const r = await p.ev('({ title: document.title, text: document.body.innerText, links: [...document.links].map((a) => a.href), html: document.documentElement.outerHTML })');
			return { p, ...r };
		};

		await b.go(G + '/', 2500);
		let pg = await text((u) => u === G + '/');
		t.check('капсула открывается во вкладке: заголовок и текст gemtext', pg.title === 'Капсула' && pg.text.includes('обычный текст') && pg.text.includes('<b>не тег</b>'), pg.text);
		t.check('ссылки капсулы: Gemini и Gopher кликабельны, javascript: нет', pg.links.includes(G + '/two') && pg.links.some((l) => l.startsWith('gopher://')) && !pg.links.some((l) => /^javascript/i.test(l)), pg.links);
		const st = await b.st();
		t.check('в адресной строке адрес капсулы', st.addr === G + '/', st);
		await pg.p.ev(`document.querySelector('a[href$="/two"]').click()`);
		pg.p.close();
		await t.sleep(1500);
		pg = await text((u) => u === G + '/two');
		t.check('переход по ссылке на другую страницу капсулы', pg.title === 'Вторая', pg.title);
		pg.p.close();

		// Ввод (10): форма, ответ уходит в адрес
		await b.go(G + '/in', 2000);
		pg = await text((u) => u === G + '/in');
		t.check('статус 10: страница с вопросом капсулы и полем ввода', pg.text.includes('Как тебя зовут?') && pg.html.includes('name="problet-input"'), pg.text);
		await pg.p.ev(`(() => { const f = document.querySelector('form'); f.querySelector('[name="problet-input"]').value = 'Кот Ю'; f.submit(); })()`);
		pg.p.close();
		await t.sleep(2000);
		pg = await text((u) => u.startsWith(G + '/in?'));
		t.check('ответ на ввод приходит в запросе, кириллица и пробел закодированы', pg.title === 'Ответ: Кот Ю' && cap.seen.some((s) => s.url === G + '/in?%D0%9A%D0%BE%D1%82%20%D0%AE'), cap.seen.slice(-2));
		pg.p.close();

		// Скрытый ввод (11): поле пароля, адрес с ответом не пишется в историю
		await b.go(G + '/secret', 2000);
		pg = await text((u) => u === G + '/secret');
		t.check('статус 11: поле пароля', pg.html.includes('type="password"'), pg.html.slice(0, 400));
		await pg.p.ev(`(() => { const f = document.querySelector('form'); f.querySelector('[name="problet-input"]').value = 'тайна'; f.submit(); })()`);
		pg.p.close();
		await t.sleep(2000);
		pg = await text((u) => u.startsWith(G + '/secret?'));
		t.check('скрытый ответ принят', pg.title === 'Секрет принят', pg.title);
		pg.p.close();

		// Перенаправления
		await b.go(G + '/r', 2000);
		pg = await text((u) => u === G + '/two');
		t.check('перенаправление (30) ведёт на конечный адрес', pg.title === 'Вторая');
		pg.p.close();
		await b.go(G + '/loop', 2500);
		pg = await text((u) => u === G + '/loop');
		t.check('бесконечное перенаправление останавливается на понятной странице', pg.text.includes('Слишком много перенаправлений'), pg.text);
		pg.p.close();
		await b.go(G + '/nope', 2000);
		pg = await text((u) => u === G + '/nope');
		t.check('ошибка 51: «Страница не найдена» и текст капсулы', pg.text.includes('Страница не найдена') && pg.text.includes('Нет такой страницы'), pg.text);
		pg.p.close();

		// Клиентский сертификат (60): Problet создаёт его сам, капсула видит имя
		await b.go(G + '/app/', 2000);
		pg = await text((u) => u === G + '/app/');
		t.check('статус 60: предложение создать сертификат', pg.text.includes('клиентский сертификат') && pg.html.includes('name="name"'), pg.text);
		await pg.p.ev(`(() => { const f = document.querySelector('form'); f.querySelector('[name="name"]').value = 'Серёга'; f.submit(); })()`);
		pg.p.close();
		await t.sleep(2500);
		pg = await text((u) => u === G + '/app/');
		t.check('с сертификатом капсула узнаёт имя', pg.title === 'Вход: Серёга' && cap.seen.some((s) => s.who === 'Серёга'), cap.seen.slice(-2));
		pg.p.close();
		const ids = JSON.parse(fs.readFileSync(path.join(b.dir, 'gemini-identities.json'), 'utf8'));
		t.check('сертификат хранится в профиле (gemini-identities.json)', ids.list.length === 1 && ids.list[0].scope === '/app/', ids.list.map((i) => i.scope));

		// Сертификат капсулы сменился: предупреждение и «Доверять новому»
		cap.close();
		const cap2 = await geminiServer({ gopherPort: gph.port });
		const G2 = 'gemini://127.0.0.1:' + cap2.port;
		await b.go(G2 + '/', 2500); // другой порт — другая капсула: первое знакомство без вопросов
		pg = await text((u) => u === G2 + '/');
		t.check('новая капсула открывается без предупреждения', pg.title === 'Капсула');
		pg.p.close();
		cap2.close();
		const cap3 = await new Promise((resolve) => {
			// тот же порт, но другой сертификат
			const tls = require('tls');
			const id3 = gemini.makeIdentity('другой');
			const srv = tls.createServer({ key: id3.key, cert: id3.cert }, (s) => {
				s.on('error', () => {});
				s.on('data', () => s.end('20 text/gemini\r\n# Подмена'));
			});
			srv.listen(cap2.port, '127.0.0.1', () => resolve(srv));
		});
		await b.go(G2 + '/', 2500);
		pg = await text((u) => u === G2 + '/');
		t.check('сменился сертификат: предупреждение вместо страницы', pg.text.includes('Сертификат капсулы изменился') && !pg.text.includes('Подмена'), pg.text);
		await pg.p.ev(`document.querySelector('form [type="submit"], form button').click()`);
		pg.p.close();
		await t.sleep(2500);
		pg = await text((u) => u === G2 + '/');
		t.check('после «Доверять новому сертификату» страница открывается', pg.title === 'Подмена', pg.title);
		pg.p.close();
		cap3.close();

		// Gopher
		const P = 'gopher://127.0.0.1:' + gph.port;
		await b.go(P + '/', 2000);
		pg = await text((u) => u === P + '/');
		t.check('меню Gopher: подписи, файл, подменю, поиск и ссылка на сайт', pg.text.includes('Добро пожаловать') && pg.links.includes(P + '/0/text') && pg.links.includes(P + '/1/sub') && pg.links.includes(P + '/7/find') && pg.links.includes('https://example.com/'), pg.links);
		pg.p.close();
		await b.go(P + '/0/text', 2000);
		pg = await text((u) => u === P + '/0/text');
		t.check('текстовый файл Gopher показывается как текст', pg.text.includes('Строка <два>') && !pg.text.trim().endsWith('.'), pg.text);
		pg.p.close();
		await b.go(P + '/7/find', 2000);
		pg = await text((u) => u === P + '/7/find');
		t.check('поиск Gopher: страница с полем', pg.html.includes('name="problet-search"'), pg.html.slice(0, 300));
		await pg.p.ev(`(() => { const f = document.querySelector('form'); f.querySelector('[name="problet-search"]').value = 'кот'; f.submit(); })()`);
		pg.p.close();
		await t.sleep(2000);
		t.check('запрос поиска уходит серверу через табуляцию', gph.seen.includes('/find\tкот'), gph.seen);

		// Настройки: знакомые капсулы и сертификаты
		await b.go('problet://settings/', 2000);
		const hosts = await b.fe(`[...d.querySelectorAll('#gem-hosts .data-row b')].map((e) => e.textContent)`);
		const idRows = await b.fe(`[...d.querySelectorAll('#gem-ids .data-row b')].map((e) => e.textContent)`);
		t.check('в настройках видны знакомые капсулы и сертификат', hosts.includes('127.0.0.1:' + cap.port) && hosts.includes('127.0.0.1:' + cap2.port) && idRows.includes('Серёга'), { hosts, idRows });
		await b.fe(`d.querySelector('#gem-ids .data-row button').click()`);
		await t.sleep(1000);
		const left = JSON.parse(fs.readFileSync(path.join(b.dir, 'gemini-identities.json'), 'utf8'));
		t.check('кнопка «Удалить» убирает сертификат', left.list.length === 0, left);

		// История: обычные капсулы попадают, адрес со скрытым вводом — нет
		await b.quit();
		const data = fs.readFileSync(path.join(b.dir, 'data.json'), 'utf8');
		t.check('страницы Gemini и Gopher попадают в историю', data.includes(G + '/two') && data.includes(P + '/'), data.length);
		t.check('ответ на скрытый ввод в историю не попадает', !data.includes('/secret?'));
		t.check('ошибок в консоли страниц нет', b.errors.length === 0, b.errors);
		gph.close();
	},
};
