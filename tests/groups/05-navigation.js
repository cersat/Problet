// Вкладки и переходы: старт, адресная строка (адрес, поиск, путь к файлу, HTML-код), назад/вперёд/обновить,
// красивый адрес (раскодирование %XX), несколько вкладок, закрытие
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Вкладки и переходы: адресная строка, поиск, файлы, HTML-код, назад/вперёд, вкладки',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const b = await t.browser({ settings: { engine: 'custom', customTemplate: base + '/a?q=%s' } });
		let s = await b.st();
		t.check('при старте одна вкладка с новой вкладкой', s.tabs.length === 1 && /problet:\/\/(newtab|ui\/newtab)/.test(s.src || ''), s);

		await b.go(base + '/a');
		s = await b.st();
		t.check('переход по адресу', s.active === 'A' && s.addr.includes('127.0.0.1') && s.addr.includes('/a'), s);
		await b.go(base + '/');
		// Настоящий щелчок по ссылке: переходы без действия человека Chromium пропускает при «назад»
		const pa = await b.page((u) => u === base + '/');
		const [lx, ly] = await pa.ev(`(() => { const r = document.getElementById('link').getBoundingClientRect(); return [r.x + 5, r.y + 5]; })()`);
		for (const type of ['mousePressed', 'mouseReleased']) await pa.send('Input.dispatchMouseEvent', { type, x: lx, y: ly, button: 'left', clickCount: 1 });
		await t.sleep(1200);
		s = await b.st();
		t.check('переход по ссылке внутри страницы', s.active === 'B' && s.back, s);
		await b.tb.ev('problet.back()');
		await t.sleep(1000);
		s = await b.st();
		t.check('назад', s.active === 'Сайт' && s.fwd, s);
		await b.tb.ev('problet.forward()');
		await t.sleep(1000);
		s = await b.st();
		t.check('вперёд', s.active === 'B', s);
		const hitsBefore = t.server.hits.filter((h) => h === '/b').length;
		await b.tb.ev('problet.reload()');
		await t.sleep(1000);
		t.check('обновить — страница запрошена снова', t.server.hits.filter((h) => h === '/b').length > hitsBefore);

		await b.go('кот и пёс');
		s = await b.st();
		t.check('текст без адреса уходит в поиск', s.active === 'A' && t.server.hits.some((h) => h.startsWith('/a?q=') && decodeURIComponent(h.slice(5)) === 'кот и пёс'), { s, hits: t.server.hits.slice(-3) });
		t.check('в адресной строке поиск раскодирован', s.addr.includes('кот') && !s.addr.includes('%D0'), s.addr);

		await b.go(base + '/папка%20с%20пробелом%2Fи%2Fслэшем?x=1%262');
		s = await b.st();
		t.check('красивый адрес: кириллица, пробелы и %2F раскодированы, %26 остался', s.addr.includes('папка с пробелом/и/слэшем') && !s.addr.includes('%2F') && s.addr.includes('%26'), s.addr);

		const file = path.join(t.dir, 'локальная страница.html');
		fs.writeFileSync(file, '<!doctype html><meta charset="utf-8"><title>Файл</title><p>с диска</p>');
		await b.go(file);
		s = await b.st();
		t.check('путь к файлу открывается как file://', s.active === 'Файл', s);

		await b.go('<title>Код</title><p id="x">из адресной строки</p>');
		s = await b.st();
		t.check('HTML-код в адресной строке открывается страницей', s.active === 'Код', s);

		// Вкладки
		await b.newTab(base + '/a');
		await b.newTab(base + '/b');
		s = await b.st();
		t.check('три вкладки, активна последняя', s.tabs.length === 3 && s.active === 'B', s.tabs);
		const ids = await b.tb.ev(`[...document.querySelectorAll('#tabs .tab')].map(e => Number(e.dataset.id))`);
		await b.tb.ev(`problet.activateTab(${ids[0]})`);
		await t.sleep(600);
		s = await b.st();
		t.check('переключение вкладок', s.active === 'Код', s);
		await b.tb.ev(`problet.closeTab(${ids[1]})`);
		await t.sleep(600);
		s = await b.st();
		t.check('закрытие вкладки', s.tabs.length === 2 && !s.tabs.includes('A'), s.tabs);

		await b.go('problet://нет-такой-страницы/');
		s = await b.st();
		const maze = await b.fe(`!!d.querySelector('.mz-canvas, canvas')`).catch(() => false);
		t.check('неизвестная внутренняя страница — 404 с лабиринтом', s.virtual && maze, s);
		await b.go(base + '/нет');
		s = await b.st();
		t.check('404 сайта показывается как есть', s.active === 'Нет', s);
		await b.go('http://127.0.0.1:1/');
		s = await b.st();
		t.check('недоступный сайт — страница ошибки', /Ошибка|Error/.test(s.active), s);
		t.check('адрес остаётся в строке после ошибки загрузки', (await b.st()).addr.includes('127.0.0.1:1'), await b.st());
		const errT = (await b.targets()).find((x) => x.type === 'page' && x.url.startsWith('data:text/html'));
		const errC = errT && (await require('../lib/browser').connect(errT));
		const errMaze = errC ? await errC.ev(`!!document.querySelector('canvas, .mz-canvas')`) : false;
		if (errC) errC.close();
		t.check('на странице ошибки есть лабиринт', errMaze === true, errMaze);

		// Новая вкладка: блоки включаются и выключаются настройками
		await b.fe(`w.problet.setSettings({ ntTitle: false, ntSearch: false })`).catch(() => {});
		await b.go('problet://settings/', 600);
		await b.fe(`w.problet.setSettings({ ntTitle: false, ntSearch: false })`);
		await b.go('problet://newtab/', 800);
		const nt = await b.fe(`({ title: !d.getElementById('title').offsetHeight, form: !d.getElementById('search-form').offsetHeight })`);
		t.check('новая вкладка без названия и без поля поиска', nt.title && nt.form, nt);
		await b.go('problet://settings/', 600);
		await b.fe(`w.problet.setSettings({ ntTitle: true, ntSearch: true })`);
		await b.go('problet://newtab/', 800);
		const nt2 = await b.fe(`({ title: !!d.getElementById('title').offsetHeight, form: !!d.getElementById('search-form').offsetHeight })`);
		t.check('и снова показывает их по включению', nt2.title && nt2.form, nt2);
		t.check('во внутренних страницах нет ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));

		// Объект problet виден сайтам даже при маскировке под Firefox, а свой сайт видит в нём настоящую систему (по ней предлагается файл для скачивания) при скрытых метаданных
		const bs = await t.browser({ env: { ...t.env, PROBLET_TEST_SITE_ORIGIN: base }, settings: { hideSystem: true, maskAs: 'firefox' } });
		await bs.go(base + '/early', 1500);
		const want = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
		const pgs = await bs.page((u) => u === base + '/early');
		const plat = await pgs.ev('navigator.platform');
		const got = JSON.parse(await pgs.ev('document.title'));
		t.check('problet с настоящей системой есть уже у первого скрипта страницы, при маскировке и скрытии системы', got.p && got.p.isProblet === true && got.p.os === want && got.p.arch === process.arch && plat === 'Win32' && got.i === false, { got, plat });
		t.check('свой сайт получает акцентный цвет даже при скрытии системы', /^#[0-9a-f]{6}$/i.test(got.p.mainColor || ''), got.p);
		await bs.quit();

		// Страница в полноэкранном режиме: из него выходят по Esc и F11
		const bf = await t.browser();
		await bf.go(base + '/a', 1500);
		const pf = await bf.page((u) => u === base + '/a');
		const mc = JSON.parse(await pf.ev(`JSON.stringify({ js: window.problet && window.problet.mainColor, css: getComputedStyle(document.documentElement).getPropertyValue('--problet-main-color').trim() })`));
		t.check('сайты получают акцентный цвет браузера: problet.mainColor и --problet-main-color', /^#[0-9a-f]{6}$/i.test(mc.js || '') && mc.css === mc.js, mc);
		const full = async () => {
			await pf.send('Runtime.evaluate', { expression: 'document.documentElement.requestFullscreen()', userGesture: true, awaitPromise: true });
			await t.sleep(900);
			return pf.ev('!!document.fullscreenElement');
		};
		// F11 — через ввод Chromium, а не xdotool: на Ubuntu 26.04 (раннер GitHub) xdotool из-за новой раскладки xkb жмёт Alt+F11, и до горячей клавиши доходит не F11
		const f11 = async () => {
			for (const type of ['rawKeyDown', 'keyUp']) await pf.send('Input.dispatchKeyEvent', { type, key: 'F11', code: 'F11', windowsVirtualKeyCode: 122, nativeVirtualKeyCode: 122 });
		};
		await bf.activate();
		t.check('страница входит в полный экран', (await full()) === true);
		bf.x('key', 'Escape');
		await t.sleep(900);
		t.check('Esc выводит страницу из полного экрана', (await pf.ev('!!document.fullscreenElement')) === false);
		await full();
		// На медленной машине (раннер GitHub) окно ещё доводит переход в полный экран, поэтому даём ему устояться и ждём выхода до 4 с, а не ровно 900 мс
		await t.sleep(600);
		await f11();
		const outF11 = await t.waitFor(async () => (await pf.ev('!!document.fullscreenElement')) === false, 4000);
		t.check('F11 выводит страницу из полного экрана', outF11 === true);
		await t.sleep(900); // окно возвращается из полного экрана вслед за страницей
		// Сама по себе F11 разворачивает окно на весь экран и возвращает обратно
		const wide = () => bf.tb.ev(`outerWidth >= screen.width && outerHeight >= screen.height`);
		const before = await wide();
		await f11();
		const during = await t.waitFor(wide, 4000);
		await f11();
		await t.waitFor(async () => (await wide()) === before, 4000);
		t.check('F11 включает и выключает полный экран окна', during === true && (await wide()) === before, [before, during]);
		await bf.quit();
	},
};
