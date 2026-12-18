// Закладки на встроенные страницы (звёздочка, значок на панели, служебные страницы не кладутся), кнопка «Закрыть окно»
// без предела копий, кнопка «Калькулятор» на панелях, «Толщина иконок» в теме и наборах тем
module.exports = {
	title: 'Закладки на встроенные страницы, кнопки «Закрыть окно» и калькулятора, толщина иконок',
	gui: true,
	async run(t) {
		const b = await t.browser({ settings: { bmStar: 'toggle', bookmarksBar: true } });
		const settingsApi = async () => {
			await b.go('problet://settings/', 1000);
			return (code) => b.fe(code);
		};
		const bookmarks = async () => {
			await b.go('problet://bookmarks/', 1000);
			return (await b.fe(`w.problet.bookmarks()`)).bookmarks;
		};

		// ---------- Закладки на встроенные страницы ----------
		await b.go('problet://history/', 1000);
		await b.tb.ev('problet.toggleBookmark()');
		await t.sleep(700);
		let list = await bookmarks();
		const hist = list.find((x) => x.url.startsWith('problet://history'));
		t.check('звёздочка кладёт в закладки встроенную страницу', !!hist, list);
		t.check('у такой закладки значок страницы', !!hist && /^data:image\/svg\+xml/.test(hist.icon || ''), hist);
		const barIcon = await b.tb.ev(`(() => { const el = [...document.querySelectorAll('#bmlist .bm')].find((x) => x.title.includes('problet://history')); const img = el && el.querySelector('img'); return img ? img.src : ''; })()`);
		t.check('на панели закладок у встроенной страницы её значок', /^data:image\/svg\+xml/.test(barIcon), barIcon.slice(0, 60));
		await b.go('problet://calc/', 1000);
		await b.tb.ev('problet.toggleBookmark()');
		await t.sleep(700);
		list = await bookmarks();
		t.check('калькулятор тоже кладётся в закладки', list.some((x) => x.url.startsWith('problet://calc')), list.map((x) => x.url));
		const n = list.length;
		await b.newTab();
		await b.tb.ev('problet.toggleBookmark()');
		await t.sleep(700);
		list = await bookmarks();
		t.check('новую вкладку в закладки не кладём', list.length === n && !list.some((x) => x.url.startsWith('problet://newtab')), list.map((x) => x.url));
		await b.go('problet://bookmarks/', 1000);
		const added = await b.fe(`w.problet.addBookmark({ url: 'problet://settings/', title: 'Настройки' }).then(() => 'принято', () => 'отказ')`);
		t.check('из менеджера закладок встроенная страница тоже добавляется', added === 'принято', added);
		await b.tb.ev(`[...document.querySelectorAll('#bmlist .bm')].find((x) => x.title.includes('problet://settings')).click()`);
		await t.sleep(1200);
		t.check('закладка на встроенную страницу открывает её', (await b.st()).addr.startsWith('problet://settings'), await b.st());

		// ---------- «Толщина иконок» ----------
		let api = await settingsApi();
		let s = await api(`w.problet.getSettings()`);
		t.check('толщина иконок по умолчанию средняя', s.settings.iconWeight === 'medium', s.settings.iconWeight);
		t.check('в настройках три варианта толщины', JSON.stringify(Object.values(s.themes.iconWeights)) === JSON.stringify(['Тонкая', 'Средняя', 'Толстая']), s.themes.iconWeights);
		t.check('толщина иконок входит в тему', s.themes.keys.includes('iconWeight'), s.themes.keys);
		const strokeOf = () => b.tb.ev(`(() => { const p = document.querySelector('#reload svg [stroke-width], #reload svg[stroke-width]'); return p ? { attr: Number(p.getAttribute('stroke-width')), css: Number((/[0-9.]+/.exec(getComputedStyle(p).strokeWidth) || [])[0]), k: getComputedStyle(document.documentElement).getPropertyValue('--icon-k').trim() } : null; })()`);
		const mid = await strokeOf();
		t.check('при средней толщине линии значков как нарисованы', !!mid && Math.abs(mid.css - mid.attr) < 0.01, mid);
		const tabIconMid = await b.tb.ev(`(() => { const i = document.querySelector('#tabs .tab.active img'); return i ? i.src : ''; })()`);
		await api(`w.problet.setSettings({ iconWeight: 'thick' })`);
		await t.sleep(900);
		const thick = await strokeOf();
		t.check('«Толстая» утолщает линии значков на панели', !!thick && Math.abs(thick.css - thick.attr * 1.4) < 0.02 && thick.k === '1.4', thick);
		const pageStroke = await b.fe(`(() => { const p = d.querySelector('svg[stroke-width], svg [stroke-width]'); return p ? { attr: Number(p.getAttribute('stroke-width')), css: Number((/[0-9.]+/.exec(w.getComputedStyle(p).strokeWidth) || [])[0]) } : null; })()`);
		t.check('и на внутренних страницах', !pageStroke || Math.abs(pageStroke.css - pageStroke.attr * 1.4) < 0.02, pageStroke);
		const tabIconThick = await b.tb.ev(`(() => { const i = document.querySelector('#tabs .tab.active img'); return i ? i.src : ''; })()`);
		t.check('и у значка вкладки встроенной страницы', !!tabIconThick && tabIconThick !== tabIconMid && decodeURIComponent(tabIconThick).includes('stroke-width="2.8"'), decodeURIComponent(tabIconThick).slice(0, 200));
		await api(`w.problet.setSettings({ iconWeight: 'thin' })`);
		await t.sleep(900);
		const thin = await strokeOf();
		t.check('«Тонкая» делает линии тоньше', !!thin && Math.abs(thin.css - thin.attr * 0.7) < 0.02, thin);
		const bad = await api(`w.problet.setSettings({ iconWeight: 'огромная' }).then((r) => r.iconWeight, () => 'отказ')`);
		t.check('неизвестная толщина не сохраняется', bad === 'thin' || bad === 'отказ', bad);
		await api(`w.problet.setSettings({ themePresets: [{ id: 't:p1', name: 'Тонкий набор', theme: { ...(await w.problet.getSettings()).themes.presets[0].theme, iconWeight: 'thin' } }] })`).catch(() => null);
		s = await api(`w.problet.getSettings()`);
		const own = (s.settings.themePresets || []).find((p) => p.name === 'Тонкий набор');
		t.check('толщина иконок сохраняется в своём наборе темы', !!own && own.theme.iconWeight === 'thin', own);
		t.check('у встроенных наборов толщина средняя', s.themes.presets.every((p) => p.theme.iconWeight === 'medium'), s.themes.presets.map((p) => p.theme.iconWeight));
		await api(`w.problet.setSettings({ iconWeight: 'medium' })`);
		await t.sleep(600);

		// ---------- Кнопка «Калькулятор» на панели ----------
		api = await settingsApi();
		const lay0 = (await api(`w.problet.getSettings()`)).settings.btnLayout;
		t.check('по умолчанию кнопки калькулятора на панелях нет', ![...lay0.tabs, ...lay0.toolbar, ...lay0.bmbar].some((x) => x.startsWith('calc')), lay0);
		s = await api(`w.problet.setSettings({ btnLayout: ${JSON.stringify({ ...lay0, toolbar: [...lay0.toolbar, 'calc'], bmbar: [...lay0.bmbar, 'calc~2'] })} })`);
		t.check('кнопку калькулятора можно поставить на панели, и не одну', s.btnLayout.toolbar.includes('calc') && s.btnLayout.bmbar.includes('calc~2'), s.btnLayout);
		await t.sleep(900);
		const calcBtn = await b.tb.ev(`(() => { const a = document.getElementById('calc'); const c = document.querySelector('[data-inst="calc~2"]'); const sw = (el) => { const p = el && el.querySelector('svg [stroke-width], svg[stroke-width]'); return p ? p.getAttribute('stroke-width') : ''; }; return { shown: !!a && a.offsetParent !== null && document.getElementById('toolbar').contains(a), copy: !!c && document.getElementById('bmbar').contains(c), svg: !!(a && a.querySelector('svg')), stroke: sw(a), title: a && a.title }; })()`);
		t.check('кнопка калькулятора на панели со значком SVG', calcBtn.shown && calcBtn.copy && calcBtn.svg && !!calcBtn.stroke && calcBtn.title === 'Калькулятор', calcBtn);
		await b.go('problet://settings/', 1000);
		const addCard = await b.fe(`(() => { w.openAdd('toolbar'); const c = d.querySelector('#add-dialog [data-type="calc"]'); const txt = c ? c.textContent : ''; d.getElementById('add-dialog').close(); return txt; })()`);
		t.check('в меню добавления у кнопки название и описание', addCard.includes('Калькулятор') && addCard.includes('Открывает калькулятор'), addCard);
		const tabsBefore = (await b.st()).tabs.length;
		await b.tb.ev(`document.getElementById('calc').click()`);
		await t.sleep(1500);
		let stc = await b.st();
		t.check('кнопка открывает калькулятор в новой вкладке', stc.addr.startsWith('problet://calc') && stc.tabs.length === tabsBefore + 1, stc);
		await b.tb.ev(`document.querySelector('#tabs .tab').click()`);
		await t.sleep(800);
		await b.tb.ev(`document.querySelector('[data-inst="calc~2"]').click()`);
		await t.sleep(1200);
		stc = await b.st();
		t.check('копия кнопки переходит в уже открытый калькулятор', stc.addr.startsWith('problet://calc') && stc.tabs.length === tabsBefore + 1, stc);
		api = await settingsApi();
		await api(`w.problet.setSettings({ btnLayout: ${JSON.stringify(lay0)} })`);
		await t.sleep(600);

		// ---------- Кнопка «Закрыть окно» без предела ----------
		const layout = async () => (await api(`w.problet.getSettings()`)).settings.btnLayout;
		const lay = await layout();
		const many = Array.from({ length: 90 }, (_, i) => (i ? 'winclose~' + (i + 1) : 'winclose'));
		s = await api(`w.problet.setSettings({ btnLayout: ${JSON.stringify({ ...lay, toolbar: [...lay.toolbar, ...many, 'winclose~150', 'winclose~1000'] })} })`);
		const kept = s.btnLayout.toolbar.filter((x) => x.startsWith('winclose'));
		t.check('кнопок «Закрыть окно» можно поставить сколько угодно, в предел панели они не считаются', kept.length === 92 && kept.includes('winclose~1000'), kept.length);
		const lay2 = s.btnLayout;
		s = await api(`w.problet.setSettings({ btnLayout: ${JSON.stringify({ ...lay2, toolbar: [...lay2.toolbar, 'reload~100'] })} })`).catch(() => null);
		t.check('у других кнопок предел копий прежний', !s || !s.btnLayout.toolbar.includes('reload~100'), s && s.btnLayout.toolbar.filter((x) => x.startsWith('reload')));
		await t.sleep(900);
		const shown = await b.tb.ev(`document.querySelectorAll('#toolbar button.winclose').length`);
		t.check('все кнопки «Закрыть окно» на панели', shown === 92, shown);
		const menuHas = await b.fe(`typeof d !== 'undefined' && d.body.textContent.includes('Закрыть окно')`);
		t.check('кнопка есть в списке кнопок в настройках', !!menuHas);
		await b.tb.ev(`document.querySelector('#toolbar button.winclose[data-inst="winclose~150"]').click()`);
		const end = Date.now() + 8000;
		while (b.proc.exitCode === null && Date.now() < end) await t.sleep(200);
		t.check('любая из них закрывает окно', b.proc.exitCode !== null, b.proc.exitCode);
		await b.close();
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors);
	},
};
