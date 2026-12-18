// Палитра команд (Ctrl+K): подбор результатов (palette-search.js) и сама палитра в браузере — вкладки, команды, разделы настроек,
// раскладка, выбор стрелками и Enter, Esc, своё сочетание клавиш
const path = require('path');
const { connect, waitFor } = require('../lib/browser');
const { root } = require('../lib/env');

module.exports = {
	title: 'Палитра команд: поиск вкладок, команд, настроек, закладок и истории',
	gui: true,
	async run(t) {
		// ---------- Подбор без браузера ----------
		const ps = require(path.join(root, 'palette-search.js'));
		t.check('раскладка: gjbcr — это «поиск», и обратно', ps.swapLayout('gjbcr') === 'поиск' && ps.swapLayout('поиск') === 'gjbcr', ps.swapLayout('gjbcr'));
		t.check('начало названия важнее середины', ps.scoreOf('Пароли', '', ['пар']) > ps.scoreOf('Запароленный', '', ['пар']));
		t.check('каждое слово запроса должно найтись', ps.scoreOf('Новая вкладка', '', ['новая', 'вкладка']) > 0 && ps.scoreOf('Новая вкладка', '', ['новая', 'окно']) < 0);
		const src = {
			tabs: [{ id: 1, title: 'Почта', sub: 'mail.example.com', lastActive: 1 }, { id: 2, title: 'Новости', sub: 'news.example.com', lastActive: 5 }],
			apps: [{ id: 'abcdef123456', title: 'Почтовик', sub: 'mail.example.com' }],
			commands: [{ id: 'newTab', title: 'Новая вкладка', keys: 'Ctrl+T' }, { id: 'find', title: 'Найти на странице', keys: 'Ctrl+F' }],
			settings: Array.from({ length: 23 }, (_x, i) => ({ id: i, title: i === 16 ? 'Пароли' : 'Раздел ' + i })),
			bookmarks: [{ id: 'b1', title: 'Почта России', sub: 'pochta.ru' }],
			history: [{ id: 'h1', title: 'Почта: входящие', sub: 'mail.example.com/inbox' }],
		};
		const empty = ps.build(src, '');
		t.check('пустой запрос: вкладки (последняя открытая первой), приложения, команды', empty.map((x) => x.kind).join() === 'tab,tab,app,command,command' && empty[0].id === 2, empty.map((x) => x.kind + ':' + x.id));
		const mail = ps.build(src, 'почт');
		t.check('запрос ищет во всех группах по порядку', mail.map((x) => x.kind).join() === 'tab,app,bookmark,history', mail.map((x) => x.kind));
		t.check('у результатов есть название группы', mail.every((x) => typeof x.group === 'string' && x.group), mail.map((x) => x.group));
		t.check('запрос в другой раскладке тоже находит', ps.build(src, 'gfhjkb').some((x) => x.kind === 'setting' && x.id === 16));
		t.check('ничего лишнего: «найти» находит только команду', ps.build(src, 'найти').map((x) => x.id).join() === 'find');
		const many = ps.build({ settings: Array.from({ length: 30 }, (_x, i) => ({ id: i, title: 'Раздел ' + i })) }, 'раздел');
		t.check('в группе не больше нескольких строк', many.length > 0 && many.length <= 6, many.length);

		// ---------- В браузере ----------
		const base = t.server.base;
		const b = await t.browser({});
		await b.go(base + '/a', 1200);
		await b.newTab(base + '/find', 1200);
		const key = async (combo, ms = 700) => {
			await b.activate();
			b.x('key', '--clearmodifiers', combo);
			await t.sleep(ms);
		};
		const paletteTarget = () => b.find((x) => /palette\.html$/.test(x.url), 6000).catch(() => null);
		await key('ctrl+k', 1200);
		const pt = await paletteTarget();
		t.check('Ctrl+K открывает палитру', !!pt, (await b.targets()).map((x) => x.url));
		if (!pt) return;
		const p = await connect(pt);
		const typeQ = async (text) => {
			await p.ev(`(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(text)}; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
			await t.sleep(500);
			return p.ev(`[...document.querySelectorAll('#list .group, #list .row')].map((e) => (e.classList.contains('group') ? '#' : '') + e.textContent.trim().replace(/\\s+/g, ' '))`);
		};
		t.check('строка поиска сразу в фокусе', await waitFor(() => p.ev(`document.hasFocus() && document.activeElement && document.activeElement.id === 'q'`), 3000));
		const first = await typeQ('');
		t.check('без запроса видны вкладки и команды', first.includes('#Вкладки') && first.includes('#Команды') && first.some((x) => x.startsWith('A')), first);
		t.check('у команд показано сочетание клавиш', first.some((x) => /^Новая вкладка.*Ctrl\+T$/.test(x)), first.filter((x) => /Новая вкладка/.test(x)));
		t.check('самой палитры среди команд нет', !first.some((x) => /^Палитра команд/.test(x)), first);
		const found = await typeQ('поиск');
		t.check('«поиск» находит вкладку и раздел настроек', found.includes('#Вкладки') && found.includes('#Настройки') && found.some((x) => /^Поиск/.test(x)), found);
		const swapped = await typeQ('gjbcr');
		t.check('запрос в английской раскладке находит то же', swapped.includes('#Вкладки') && swapped.includes('#Настройки'), swapped);
		const none = await typeQ('ъъъщщщыыы');
		t.check('пустой результат: надпись «Ничего не нашлось»', none.length === 0 && await p.ev(`!document.getElementById('empty').classList.contains('hidden')`), none);

		// Выбор вкладки стрелками и Enter
		await typeQ('A');
		const sel = await p.ev(`(document.querySelector('#list .row.selected') || {}).textContent || ''`);
		await p.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
		await t.sleep(800);
		t.check('Enter переключает на найденную вкладку', /^A/.test(sel.trim()) && (await b.st()).active === 'A', { sel, st: await b.st() });
		t.check('после выбора палитра закрывается', !(await p.ev('document.hasFocus()')));

		// Команда
		await key('ctrl+k', 900);
		await typeQ('новая вкладка');
		const before = (await b.st()).tabs.length;
		await p.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
		await t.sleep(1000);
		t.check('команда «Новая вкладка» выполняется', (await b.st()).tabs.length === before + 1, await b.st());

		// Раздел настроек: стрелка вниз до «Пароли»
		await key('ctrl+k', 900);
		const pw = await typeQ('пароли');
		// «Пароли» есть и среди команд (Ctrl+Shift+K): берём строку из группы «Настройки»
		const inSettings = pw.indexOf('#Настройки');
		const idx = inSettings < 0 ? -1 : pw.slice(0, inSettings).filter((x) => !x.startsWith('#')).length + pw.slice(inSettings + 1).findIndex((x) => /^Пароли/.test(x));
		for (let i = 0; i < idx; i++) await p.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
		await p.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
		await t.sleep(1500);
		const st = await b.st();
		const shown = await b.fe(`(() => { const s = [...d.querySelectorAll('main > section')].find((x) => x.offsetParent !== null); return s ? s.querySelector('h2').textContent : ''; })()`).catch((e) => String(e));
		t.check('раздел настроек открывается сразу на месте', idx >= 0 && /settings\/\?cat=\d+/.test(st.src || '') && shown === 'Пароли', { idx, src: st.src, shown });

		// Esc закрывает палитру и возвращает фокус странице
		await b.go(base + '/find', 1200);
		await key('ctrl+k', 900);
		await typeQ('что-то');
		await key('Escape', 600);
		t.check('Esc закрывает палитру', !(await p.ev('document.hasFocus()')));
		await key('ctrl+k', 900);
		const again = await p.ev(`document.getElementById('q').value`);
		t.check('палитра открывается заново с пустой строкой', again === '', again);
		await key('ctrl+k', 600);
		t.check('Ctrl+K в открытой палитре закрывает её', !(await p.ev('document.hasFocus()')));

		// Своё сочетание: Ctrl+K отпускается, палитра открывается по новому
		await b.go('problet://settings/');
		await b.fe(`w.problet.setSettings({ hotkeys: { palette: 'Ctrl+Shift+M' } })`);
		await b.go(base + '/a', 1200);
		await key('ctrl+k', 900);
		t.check('после смены сочетания Ctrl+K палитру не открывает', !(await p.ev('document.hasFocus()').catch(() => false)));
		await key('ctrl+shift+m', 900);
		const pt2 = await paletteTarget();
		const p2 = pt2 && await connect(pt2);
		t.check('палитра открывается по новому сочетанию', !!p2 && await waitFor(() => p2.ev('document.hasFocus()'), 3000));
		if (p2) p2.close();
		p.close();
		t.check('ошибок на внутренних страницах нет', b.errors.length === 0, b.errors);
		await b.close();
	},
};
