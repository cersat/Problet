// Раскладка окна: вкладки в ряду / слева / справа, панель закладок вкл/выкл, выравнивание кнопок на растянутой панели
// вкладок, переставленные кнопки появляются на нужной панели; страница занимает место под панелями
module.exports = {
	title: 'Раскладка и кнопки: положение вкладок, панель закладок, выравнивание, кнопки по панелям, настройки кнопок',
	gui: true,
	async run(t) {
		const b = await t.browser();
		await b.go('problet://settings/', 1200);
		const set = async (patch) => {
			await b.fe(`w.problet.setSettings(${JSON.stringify(patch)})`);
			await t.sleep(600);
			return b.tb.ev(`({ ...document.body.dataset, bmbarVisible: !!document.getElementById('bmbar').offsetHeight })`);
		};
		let ds = await set({ tabsPos: 'left' });
		t.check('вкладки слева', ds.tabs === 'left', ds);
		ds = await set({ tabsPos: 'right' });
		t.check('вкладки справа', ds.tabs === 'right', ds);
		const wc = await b.tb.ev(`(() => { const w = document.getElementById('winctl'); const r = w.getBoundingClientRect(); return { inTabs: document.getElementById('tabbar').contains(w), dir: getComputedStyle(w).flexDirection, h: r.height, strip: document.body.dataset.title }; })()`);
		t.check('вкладки сбоку: кнопки окна на панели вкладок в строку, без лишней полосы', wc.inTabs && wc.dir === 'row' && wc.h < 50 && wc.strip === 'off', wc);
		ds = await set({ tabsPos: 'row' });
		t.check('вкладки в ряду панелей', ds.tabs === 'top' || ds.tabs === 'bottom', ds);
		ds = await set({ bookmarksBar: false });
		t.check('панель закладок выключается', ds.bm === 'off' && !ds.bmbarVisible, ds);
		ds = await set({ bookmarksBar: true });
		t.check('панель закладок включается', ds.bm !== 'off' && ds.bmbarVisible, ds);
		for (const a of ['center', 'top', 'bottom']) {
			ds = await set({ tabsAlign: a });
			t.check('выравнивание кнопок на панели вкладок: ' + a, ds.tabsAlign === a, ds);
		}
		// Вкладки сбоку в два слоя: видны все, а не две первые
		for (const n of ['/a', '/b', '/find', '/a?2', '/b?2']) await b.newTab(t.server.base + n, 600);
		await b.newTab('problet://settings/', 1200);
		await b.fe(`w.problet.setSettings({ tabsScale: 2 })`);
		await set({ tabsPos: 'left', tabsTwoRows: true });
		const sideTwo = await t.waitFor(async () => {
			const r = await b.tb.ev(`(() => { const box = document.getElementById('tabs').getBoundingClientRect(); const tabs = [...document.querySelectorAll('#tabs .tab')]; const seen = tabs.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right <= box.right + 1 && r.left >= box.left - 1 && r.bottom <= box.bottom + 1; }); return { all: tabs.length, seen: seen.length, cols: new Set(tabs.map((el) => Math.round(el.getBoundingClientRect().left))).size }; })()`);
			return r.all >= 6 && r.seen === r.all && r;
		}, 5000);
		t.check('вкладки сбоку в два слоя: видны все вкладки в два столбца', !!sideTwo && sideTwo.cols === 2, sideTwo);
		await set({ tabsTwoRows: false, tabsPos: 'row' });
		await b.fe(`w.problet.setSettings({ tabsScale: 1 })`);
		// Кнопка пространств на панели закладок при вкладках сбоку не вытесняет закладки
		await b.go('problet://settings/', 800);
		await b.fe(`w.problet.addBookmark({ url: ${JSON.stringify(t.server.base + '/a')}, title: 'Закладка для ширины' })`);
		const layout0 = (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		const spLayout = JSON.parse(JSON.stringify(layout0));
		for (const k of Object.keys(spLayout)) spLayout[k] = spLayout[k].filter((x) => x !== 'spaces');
		spLayout.bmbar.unshift('spaces');
		await set({ btnLayout: spLayout, tabsPos: 'left' });
		const spW = await t.waitFor(() => b.tb.ev(`(() => { const sp = document.querySelector('#bmbar .spaces'); const bm = document.querySelector('#bmbar .bm'); if (!sp || !bm) return null; return { sp: Math.round(sp.getBoundingClientRect().width), bm: Math.round(bm.getBoundingClientRect().width) }; })()`), 5000);
		t.check('кнопка пространств на панели закладок при вкладках сбоку не растягивается, закладки видны', !!spW && spW.sp < 300 && spW.bm > 30, spW);
		await set({ btnLayout: layout0, tabsPos: 'row' });
		// Кнопка «История» переезжает на панель закладок
		const layout = (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		const L = JSON.parse(JSON.stringify(layout));
		const id = [...L.toolbar].find((x) => x === 'history') || L.toolbar.find((x) => !/^(back|forward|reload|address|x:)/.test(x));
		for (const k of Object.keys(L)) L[k] = L[k].filter((x) => x !== id);
		L.bmbar.unshift(id);
		await set({ btnLayout: L });
		const where = await t.waitFor(() => b.tb.ev(`(() => { const el = document.getElementById('${id}'); return el && el.closest('#bmbar') ? 'bmbar' : ''; })()`), 5000) || await b.tb.ev(`(() => { const el = document.getElementById('${id}'); return el ? el.parentElement.id : 'нет'; })()`);
		t.check('кнопка «' + id + '» переехала на панель закладок', where === 'bmbar', { id, where });
		await set({ btnLayout: layout });
		// Страница не залезает под панели
		await b.go(t.server.base + '/a', 1200);
		const pg = await b.page((u) => u === t.server.base + '/a');
		const vh = await pg.ev('innerHeight');
		const top = await b.tb.ev(`Math.round(document.getElementById('bmbar').getBoundingClientRect().bottom)`);
		t.check('страница не прячется под панелями', vh > 300 && vh + top <= 1000, { vh, top });

		// ---------- Настройки кнопок (шестерёнка на карточке в «Панелях») ----------
		const fs = require('fs');
		const path = require('path');
		const base = t.server.base;
		await b.go('problet://settings/', 1000);
		// Кнопок «тёмная тема», «часы» и «дата» по умолчанию на панелях нет: ставим их, чтобы увидеть шестерёнки
		const baseLay = (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		await set({ btnLayout: { ...baseLay, toolbar: [...baseLay.toolbar, 'darkpage', 'clock', 'date'] } });
		await b.go('problet://settings/', 1000);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		const gears = await b.fe(`[...d.querySelectorAll('button[data-opts]')].map(g => g.dataset.opts)`);
		t.check('шестерёнки на карточках кнопок с настройками', ['darkpage', 'clock', 'date', 'downloads', 'reload', 'newtab'].every((x) => gears.includes(x)), gears);
		const openOpts = (id) => b.fe(`(d.querySelector('button[data-opts="${id}"]').click(), new Promise(r => setTimeout(r, 300)))`);
		const setOpt = async (sel, v) => {
			await b.fe(`(() => { const e = d.querySelector('[data-opt="${sel}"]'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(v)}; else e.value = ${JSON.stringify(v)}; e.dispatchEvent(new w.Event('change')); })()`);
			await t.sleep(500);
		};
		await openOpts('clock');
		t.check('шестерёнка раскрывает настройки кнопки', await b.fe(`!!d.querySelector('[data-opt="clock.ampm"]') && !!d.querySelector('[data-opt="clock.tz"]')`));
		// Часы и дата на панель инструментов
		const lay = (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		const L2 = JSON.parse(JSON.stringify(lay));
		for (const k of Object.keys(L2)) L2[k] = L2[k].filter((x) => x !== 'clock' && x !== 'date');
		L2.toolbar.push('clock', 'date');
		await b.fe(`w.problet.setSettings({ btnLayout: ${JSON.stringify(L2)} })`);
		await t.sleep(800);
		const clock = () => b.tb.ev(`document.getElementById('clock').textContent`);
		t.check('часы по умолчанию — 24 часа без секунд', /^\d{2}:\d{2}$/.test(await clock()), await clock());
		await setOpt('clock.ampm', true);
		await setOpt('clock.seconds', true);
		await t.sleep(1200);
		t.check('часы: AM/PM и секунды', /^\d{1,2}:\d{2}:\d{2} (AM|PM)$/.test(await clock()), await clock());
		await setOpt('clock.ampm', false);
		await setOpt('clock.tz', 'UTC+0');
		await t.sleep(1200);
		const utcNow = new Date();
		const c0 = await clock();
		t.check('часы: другой часовой пояс', c0.endsWith('UTC+0') && c0.startsWith(String(utcNow.getUTCHours()).padStart(2, '0') + ':'), c0);
		await setOpt('clock.tz', 'плохо');
		t.check('кривой часовой пояс не принимается', (await b.fe(`w.problet.getSettings()`)).settings.btnOptions.clock.tz === '+0' && /UTC/.test(await b.fe(`d.getElementById('status').textContent`)));
		await setOpt('clock.tz', '');
		await setOpt('clock.seconds', false);
		await openOpts('date');
		const dateText = () => b.tb.ev(`document.getElementById('date').textContent`);
		const nowD = new Date();
		t.check('кнопка «Дата» на панели, вид по умолчанию 24.11', (await dateText()) === String(nowD.getDate()).padStart(2, '0') + '.' + String(nowD.getMonth() + 1).padStart(2, '0'), await dateText());
		await setOpt('date.format', 'full');
		await t.sleep(1200);
		t.check('дата: полный вид с годом', (await dateText()).endsWith('.' + nowD.getFullYear()), await dateText());
		await setOpt('date.calendar', true);
		await t.sleep(1200);
		t.check('дата: при «открывать календарь» на кнопке подсказка и курсор-рука', await b.tb.ev(`document.getElementById('date').style.cursor === 'pointer' && /календар/.test(document.getElementById('date').title)`));

		// Длинная дата на боковой панели переносится, а не уходит за края
		const L3 = JSON.parse(JSON.stringify(L2));
		L3.toolbar = L3.toolbar.filter((x) => x !== 'date');
		L3.side = ['date'];
		await b.fe(`w.problet.setSettings({ sidebar: 'left', btnLayout: ${JSON.stringify(L3)} })`);
		await setOpt('date.format', 'long');
		await t.sleep(1500);
		const sideDate = await b.tb.ev(`(() => { const s = document.getElementById('sidebar').getBoundingClientRect(); const e = document.getElementById('date'); const r = e.getBoundingClientRect(); return { text: e.textContent, inside: r.left >= s.left - 0.5 && r.right <= s.right + 0.5, fits: e.scrollWidth <= e.clientWidth + 1 }; })()`);
		t.check('длинная дата на боковой панели не вылезает за края', sideDate.inside && sideDate.fits, sideDate);
		// Время с секундами на боковой панели остаётся в одной строке
		const L4 = JSON.parse(JSON.stringify(L2));
		L4.toolbar = L4.toolbar.filter((x) => x !== 'clock');
		L4.side = ['clock'];
		await b.fe(`w.problet.setSettings({ sidebar: 'left', btnLayout: ${JSON.stringify(L4)} })`);
		await setOpt('clock.seconds', true);
		await t.sleep(1500);
		const sideClock = await b.tb.ev(`(() => { const e = document.getElementById('clock'); const lh = parseFloat(getComputedStyle(e).lineHeight) || 14; return { text: e.textContent, lines: Math.round((e.getBoundingClientRect().height - 8) / lh) }; })()`);
		t.check('время с секундами на боковой панели не переносится', sideClock.lines <= 1, sideClock);
		await setOpt('clock.seconds', false);
		await b.fe(`w.problet.setSettings({ sidebar: 'off', btnLayout: ${JSON.stringify(L2)} })`);
		await t.sleep(800);

		// Загрузки: подсветка после завершения и число идущих загрузок
		const dl = path.join(t.dir, 'dl');
		fs.mkdirSync(dl, { recursive: true });
		await b.fe(`w.problet.setSettings({ askDownload: false, downloadDir: ${JSON.stringify(dl)} })`);
		await openOpts('downloads');
		await setOpt('downloads.highlight', true);
		await setOpt('downloads.count', true);
		await b.go(base + '/slow.bin', 1200);
		t.check('загрузки: пока идёт загрузка, на кнопке число', (await b.tb.ev(`document.getElementById('downloads').dataset.count`)) === '1');
		await t.waitFor(() => fs.existsSync(path.join(dl, 'slow.bin')) && fs.statSync(path.join(dl, 'slow.bin')).size === 6 * 65536, 10000);
		await t.sleep(800);
		t.check('загрузки: файл скачан — кнопка подсвечена, числа нет', await b.tb.ev(`document.getElementById('downloads').classList.contains('fresh') && !document.getElementById('downloads').dataset.count`));
		await b.tb.ev(`document.getElementById('downloads').click()`);
		await t.sleep(600);
		t.check('загрузки: нажатие снимает подсветку', !(await b.tb.ev(`document.getElementById('downloads').classList.contains('fresh')`)));

		// Обновить без кеша
		await b.go('problet://settings/', 800);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		await openOpts('reload');
		await setOpt('reload.hard', true);
		await b.go(base + '/cached', 1500);
		const before = t.server.heads.length;
		await b.tb.ev('problet.reload()');
		await t.sleep(1500);
		const re = t.server.heads.slice(before).filter((h) => h.url === '/pic.svg');
		t.check('обновить без кеша: картинка запрошена заново с no-cache', re.length >= 1 && /no-cache/.test((re[0].headers['cache-control'] || '') + (re[0].headers.pragma || '')), re.map((h) => h.headers['cache-control']));

		// Тёмная тема страницы запоминается для сайта
		await b.go('problet://settings/', 800);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		await openOpts('darkpage');
		await setOpt('darkpage.remember', true);
		await b.go(base + '/light', 1500);
		await b.tb.ev('problet.darkPage()');
		await t.sleep(800);
		await b.tb.ev('problet.reload()');
		await t.sleep(1500);
		let lp = await b.page((u) => u === base + '/light');
		t.check('тёмная тема включилась снова после перезагрузки сайта', /invert/.test(await lp.ev('document.documentElement.style.filter')));
		await b.tb.ev('problet.darkPage()');
		await t.sleep(800);
		await b.tb.ev('problet.reload()');
		await t.sleep(1500);
		lp = await b.page((u) => u === base + '/light');
		t.check('выключенная — не включается', (await lp.ev('document.documentElement.style.filter')) === '');

		// Боковая панель и промежуток
		await b.go('problet://settings/', 800);
		const curLay = (await b.fe('w.problet.getSettings()')).settings.btnLayout;
		const sideLay = JSON.parse(JSON.stringify(curLay));
		for (const k of Object.keys(sideLay)) sideLay[k] = sideLay[k].filter((x) => !['history', 'downloads', 'flex~5', 'winctl'].includes(x));
		sideLay.side = ['history', 'flex~5', 'downloads', 'winctl'];
		await b.fe(`w.problet.setSettings(${JSON.stringify({ sidebar: 'left', btnLayout: sideLay })})`);
		await t.sleep(1000);
		const side = await b.tb.ev(`(() => { const s = document.getElementById('sidebar'); const r = s.getBoundingClientRect(); return { w: r.width, h: r.height, inside: ['history', 'downloads'].every((id) => s.contains(document.getElementById(id))) && !!s.querySelector('[data-inst="flex~5"]'), winctlVertical: getComputedStyle(document.getElementById('winctl')).flexDirection }; })()`);
		t.check('боковая панель слева: показана, кнопки и промежуток внутри', side.w > 20 && side.h > 200 && side.inside, side);
		t.check('кнопки окна на боковой панели встают столбцом', side.winctlVertical === 'column', side);
		const sp = await b.tb.ev(`(() => { const a = document.getElementById('history').getBoundingClientRect(); const z = document.getElementById('downloads').getBoundingClientRect(); return z.top - a.top; })()`);
		t.check('промежуток прижимает нижние кнопки панели к её концу', sp > 150, sp);
		await b.fe(`w.problet.setSettings(${JSON.stringify({ sidebar: 'off', btnLayout: curLay })})`);
		await t.sleep(800);
		t.check('боковая панель выключается', (await b.tb.ev(`document.getElementById('sidebar').getBoundingClientRect().width`)) < 2);
		// Кнопки окна: вид, порядок, размер
		await b.go('problet://settings/', 1200);
		const defLay = (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		const win = (o) => set({ btnOptions: { winctl: o } });
		let w = await win({ style: 'circles', order: 'close,min,max', size: 150 });
		const ord = await b.tb.ev(`['min', 'max', 'close'].map((x) => document.getElementById('win-' + x).style.order).join()`);
		t.check('кнопки окна: вид «кружки», порядок macOS и размер применяются', w.winstyle === 'circles' && ord === '1,2,0' && (await b.tb.ev(`document.body.style.getPropertyValue('--ws')`)) === '1.5', [w, ord]);
		await win({ order: 'max,close,min' });
		t.check('кнопки окна: другой порядок', (await b.tb.ev(`['min', 'max', 'close'].map((x) => document.getElementById('win-' + x).style.order).join()`)) === '2,0,1');
		let bad = false;
		try {
			await b.fe(`w.problet.setSettings({ btnOptions: { winctl: { order: 'min,min,close' } } })`);
		} catch (e) {
			bad = true;
		}
		t.check('кнопки окна: порядок с повтором отклоняется', bad);
		await win({ style: 'system', order: 'system', size: 100 });
		await win({ size: 200 });
		t.check('размер кнопок окна меняет и значок', (await b.tb.ev(`getComputedStyle(document.querySelector('#win-min svg')).width`)) === '24px');
		await win({ size: 100 });
		t.check('кнопки окна: по умолчанию вид и порядок системные', (await b.tb.ev(`document.body.dataset.winstyle`)) === 'flat');
		// У кнопки окон в списке кнопок есть шестерёнка с этими настройками
		await b.go('problet://settings/', 1200);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		const gearOk = await b.fe(`!!d.querySelector('button[data-opts="winctl"]')`);
		t.check('у кнопок окна есть шестерёнка настроек', gearOk === true, gearOk);
		await openOpts('winctl');
		const opts = await b.fe(`[...d.querySelectorAll('[data-opt^="winctl."]')].map((e) => e.dataset.opt).join()`);
		t.check('в настройках кнопок окна вид, порядок и размер', opts === 'winctl.style,winctl.order,winctl.size', opts);
		// Список кнопок в настройках: шестерёнка стоит левее кнопок «назад/вперёд по панели», а та из них, что перебросит
		// кнопку на другой край панели, нарисована стрелкой с загибом (у остальных обычные стрелки)
		const withClock = { ...defLay, toolbar: [...defLay.toolbar.filter((x) => x !== 'clock'), 'clock'] };
		await set({ btnLayout: withClock });
		await b.go('problet://settings/', 1200);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		const rows = await b.fe(`(() => {
			const out = {};
			for (const row of d.querySelectorAll('#btn-lists .prow')) {
				const name = row.firstElementChild.textContent.trim();
				const kids = [...row.children];
				const mv = kids.filter((k) => /по панели|В конец|В начало/.test(k.title));
				out[name] = { gear: kids.findIndex((k) => k.dataset && k.dataset.opts), first: kids.indexOf(mv[0]), titles: mv.map((k) => k.title), turned: mv.map((k) => /a5 5/.test(k.innerHTML)) };
			}
			return out;
		})()`);
		const clk = rows['Часы'];
		const mid = rows['Обновить страницу'];
		t.check('шестерёнка настроек кнопки левее кнопок движения', clk && clk.gear >= 0 && clk.gear < clk.first, clk);
		t.check('кнопка в конце панели: «вперёд» с загибом, «назад» обычная', clk && clk.turned[1] === true && clk.turned[0] === false && clk.titles[1] === 'В начало панели', clk);
		t.check('кнопка посередине: обе стрелки обычные', mid && !mid.turned[0] && !mid.turned[1], mid);
		const firstRow = rows['Назад'];
		t.check('кнопка в начале панели: «назад» с загибом, «вперёд» обычная', firstRow && firstRow.turned[0] === true && firstRow.turned[1] === false && firstRow.titles[0] === 'В конец панели', firstRow);
		await set({ btnLayout: defLay });
		t.check('вид кнопок панели браузера не менялся', !/a5 5/.test(await b.tb.ev(`document.getElementById('forward').innerHTML + document.getElementById('back').innerHTML`)));
		// Новая вкладка — инкогнито
		await b.go('problet://settings/', 800);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		await openOpts('newtab');
		await setOpt('newtab.incognito', true);
		await b.tb.ev(`document.getElementById('newtab').click()`);
		await t.sleep(1000);
		t.check('кнопка «Новая вкладка» открывает инкогнито', await b.tb.ev(`!!document.querySelector('#tabs .tab.active.incognito')`));
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
