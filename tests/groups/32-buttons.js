// Кнопки на панелях: копии (вторые часы с другим поясом), промежутки, надпись, значок, добавление из меню, удаление,
// главные кнопки (адресная строка, вкладки, закладки) двигаются стрелками, в том числе от края панели
module.exports = {
	title: 'Кнопки: копии, промежутки, надпись и значок, меню добавления, удаление, стрелки у главных кнопок',
	gui: true,
	async run(t) {
		const b = await t.browser();
		await b.go('problet://settings/', 1200);
		const layout = async () => (await b.fe(`w.problet.getSettings()`)).settings.btnLayout;
		const set = async (patch) => {
			await b.fe(`w.problet.setSettings(${JSON.stringify(patch)})`);
			await t.sleep(700);
		};
		const base = await layout();
		t.check('по умолчанию скрытых кнопок нет: ни часов, ни даты, ни тёмной темы', !Object.hasOwn(base, 'hidden') && !['clock', 'date', 'darkpage', 'translate', 'notepad'].some((x) => base.toolbar.includes(x)), base);
		t.check('кнопок, которых нет на панелях, нет и в окне', await b.tb.ev(`['clock', 'date', 'darkpage', 'translate', 'notepad'].every((id) => { const el = document.getElementById(id); return !el || el.offsetParent === null; })`));

		// ---------- Вторые часы с другим поясом ----------
		await set({ btnLayout: { ...base, toolbar: [...base.toolbar, 'clock', 'clock~2', 'date', 'date~2'] }, btnOptions: { 'clock~2': { tz: '+4', seconds: true }, 'date~2': { format: 'full' } } });
		const clocks = await b.tb.ev(`(() => { const a = document.getElementById('clock'); const c = document.querySelector('[data-inst="clock~2"]'); const d = document.querySelector('[data-inst="date~2"]'); return { a: a.textContent, c: c && c.textContent, inBar: !!c && document.getElementById('toolbar').contains(c), d: d && d.textContent }; })()`);
		t.check('вторые часы показывают свой пояс и секунды, первые — местное время', /^\d{2}:\d{2}$/.test(clocks.a) && /^\d{2}:\d{2}:\d{2} UTC\+4$/.test(clocks.c) && clocks.inBar, clocks);
		t.check('вторая дата в своём виде', /^\d{2}\.\d{2}\.\d{4}$/.test(clocks.d), clocks);

		// ---------- Копии обычных кнопок ----------
		await set({ btnLayout: { ...(await layout()), tabs: [...(await layout()).tabs, 'newtab~2'], toolbar: [...(await layout()).toolbar, 'reload~2', 'back~2', 'downloads~2'] } });
		const same = await b.tb.ev(`(() => { const q = (id) => document.querySelector('[data-inst="' + id + '"]'); return { reload: q('reload~2').innerHTML === document.getElementById('reload').innerHTML, noId: !q('reload~2').id, back: q('back~2').disabled === document.getElementById('back').disabled, newtab: !!q('newtab~2') && q('newtab~2').offsetWidth > 0 }; })()`);
		t.check('копии повторяют значок и состояние первой кнопки', same.reload && same.noId && same.back && same.newtab, same);
		const n0 = await b.tb.ev(`document.querySelectorAll('#tabs .tab').length`);
		await b.tb.ev(`document.querySelector('[data-inst="newtab~2"]').click()`);
		await t.sleep(900);
		t.check('копия «Новая вкладка» открывает вкладку', (await b.tb.ev(`document.querySelectorAll('#tabs .tab').length`)) === n0 + 1);
		await b.go(t.server.base + '/a', 800);
		await b.go(t.server.base + '/b', 800);
		const mirror = await t.waitFor(() => b.tb.ev(`(() => { const c = document.querySelector('[data-inst="back~2"]'); return !document.getElementById('back').disabled && !c.disabled; })()`), 4000);
		t.check('копия «Назад» включается вместе с первой', !!mirror);
		await b.tb.ev(`document.querySelector('[data-inst="back~2"]').click()`);
		await t.sleep(900);
		t.check('копия «Назад» возвращает на прошлую страницу', (await b.st()).addr.endsWith('/a'), await b.st());

		// ---------- Промежуток, надпись, значок ----------
		const backed = (await b.st()).addr;
		await b.go('problet://settings/', 1200);
		const lay = await layout();
		await set({ btnLayout: { ...lay, bmbar: [...lay.bmbar, 'gap', 'text', 'icon', 'flex~4'] }, btnOptions: { text: { text: 'Привет, мир' } } });
		const items = await b.tb.ev(`(() => { const g = document.querySelector('#bmbar .gap'); const x = document.querySelector('#bmbar .btn-text'); const i = document.querySelector('#bmbar .btn-icon'); const f = document.querySelectorAll('#bmbar .spacer'); return { gap: g && Math.round(g.getBoundingClientRect().width), text: x && x.textContent, icon: !!(i && i.querySelector('svg')), flex: f.length, click: !!(x && getComputedStyle(x).cursor === 'default') }; })()`);
		t.check('промежуток размером с кнопку, надпись и значок на панели', items.gap >= 26 && items.gap <= 34 && items.text === 'Привет, мир' && items.icon && items.flex >= 1, items);
		const svg = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="red"/></svg>');
		await set({ btnOptions: { icon: { svg } } });
		t.check('свой рисунок значка показывается', await b.tb.ev(`!!document.querySelector('#bmbar .btn-icon img[src^="data:image/svg+xml"]')`));
		// Редактор svg сохраняет рисунок кнопки «Значок» в её настройки и читает его оттуда
		await b.fe(`w.problet.bmIconSet('icon', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="blue"/></svg>')`);
		const stored = (await b.fe(`w.problet.getSettings()`)).settings.btnOptions.icon.svg;
		const got = await b.fe(`w.problet.bmIconGet('icon')`);
		t.check('редактор сохраняет и читает рисунок кнопки «Значок»', /^data:image\/svg\+xml/.test(stored) && /fill="blue"/.test(got.svg) && got.title === 'Значок', [stored.slice(0, 40), got]);
		await t.sleep(600);
		t.check('сохранённый в редакторе рисунок показан на кнопке', await b.tb.ev(`!!document.querySelector('#bmbar .btn-icon img[src*="blue"]')`));
		await b.tb.ev(`document.querySelector('#bmbar .btn-icon').click()`);
		await b.tb.ev(`document.querySelector('#bmbar .btn-text').click()`);
		await t.sleep(300);
		t.check('надпись и значок ничего не делают при нажатии', (await b.st()).addr.startsWith('problet://settings') && backed.endsWith('/a'), await b.st());

		// ---------- Убрать совсем ----------
		const lay2 = await layout();
		await set({ btnLayout: { ...lay2, toolbar: lay2.toolbar.filter((x) => x !== 'reload~2' && x !== 'settings') } });
		t.check('убранной кнопки в окне нет', await b.tb.ev(`!document.querySelector('[data-inst="reload~2"]') && (!document.getElementById('settings') || document.getElementById('settings').offsetParent === null)`));

		// ---------- Меню в настройках ----------
		await b.go('problet://settings/', 1200);
		await b.fe(`([...d.getElementById('cats').children].find(c => /Панели/.test(c.textContent)).click(), 1)`);
		await b.fe(`(d.querySelector('button[data-add="toolbar"]').click(), 1)`);
		await t.sleep(300);
		const menu = await b.fe(`(() => { const cards = [...d.querySelectorAll('#add-grid .add-card')]; return { n: cards.length, withPrev: cards.every((c) => c.querySelector('.add-prev') && c.querySelector('.add-text b') && c.querySelector('.add-text span').textContent.length > 10), types: cards.map((c) => c.dataset.type), open: d.getElementById('add-dialog').open }; })()`);
		t.check('меню добавления: у каждой кнопки превью, название и описание', menu.open && menu.n >= 20 && menu.withPrev && ['clock', 'date', 'flex', 'gap', 'text', 'icon', 'custom'].every((x) => menu.types.includes(x)), menu);
		t.check('кнопки на окно в одном экземпляре, уже стоящие на панели, в меню недоступны', await b.fe(`['spaces', 'winctl'].every((x) => d.querySelector('#add-grid .add-card[data-type="' + x + '"]').disabled)`));
		await b.fe(`(d.querySelector('#add-grid .add-card[data-type="notepad"]').click(), 1)`);
		await t.sleep(800);
		t.check('кнопка из меню встала на панель', (await layout()).toolbar.includes('notepad'), (await layout()).toolbar);
		await b.fe(`(d.querySelector('button[data-add="toolbar"]').click(), 1)`);
		await t.sleep(300);
		await b.fe(`(d.querySelector('#add-grid .add-card[data-type="clock"]').click(), 1)`);
		await t.sleep(800);
		const lay3 = await layout();
		t.check('вторые часы из меню получают номер', lay3.toolbar.includes('clock') && lay3.toolbar.includes('clock~2') && lay3.toolbar.includes('clock~3'), lay3.toolbar);
		await b.fe(`(d.querySelector('[data-del="clock~3"]').click(), 1)`);
		await t.sleep(800);
		t.check('корзина убирает кнопку', !(await layout()).toolbar.includes('clock~3'));
		t.check('у главных кнопок корзины нет, а стрелки есть', await b.fe(`['m:address', 'm:tabs', 'm:bookmarks'].every((id) => { const r = d.querySelector('.prow[data-btn="' + id + '"]'); return r && !r.querySelector('[data-del]') && r.querySelectorAll('button[data-move]').length === 2; })`));

		// ---------- Главная кнопка у края панели двигается ----------
		const lay4 = await layout();
		t.check('вкладки стоят в начале панели, закладки тоже', lay4.tabs.indexOf('m:tabs') >= 0 && lay4.bmbar[0] === 'm:bookmarks', lay4);
		await b.fe(`(d.querySelector('.prow[data-btn="m:bookmarks"] button[data-move="forward"]').click(), 1)`);
		await t.sleep(800);
		const lay5 = await layout();
		t.check('закладки у края панели сдвигаются стрелкой «вперёд»', lay5.bmbar[0] !== 'm:bookmarks' && lay5.bmbar.indexOf('m:bookmarks') === 1, lay5.bmbar);
		await b.fe(`(d.querySelector('.prow[data-btn="m:bookmarks"] button[data-move="back"]').click(), 1)`);
		await t.sleep(800);
		await b.fe(`(d.querySelector('.prow[data-btn="m:bookmarks"] button[data-move="back"]').click(), 1)`);
		await t.sleep(800);
		const lay6 = await layout();
		t.check('стрелка «назад» с первого места отправляет главную кнопку в конец панели', lay6.bmbar.at(-1) === 'm:bookmarks', lay6.bmbar);
		const order = await b.tb.ev(`(() => { const bar = document.getElementById('bmbar'); const kids = [...bar.children]; return kids.indexOf(document.getElementById('bmlist')) === kids.length - 1; })()`);
		t.check('в окне закладки тоже стоят в конце панели', order === true);
		await set({ btnLayout: base });
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
