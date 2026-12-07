// Аддоны: свои настройки (config в addon.json: проверка, значения, показ в списке расширений, событие) и свои окна (windows)
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Аддоны: свои настройки и свои окна',
	gui: true,
	async run(t) {
		const profile = path.join(t.dir, 'profile');
		const put = (id, files) => {
			const d = path.join(profile, 'addons', id);
			fs.mkdirSync(d, { recursive: true });
			for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(d, n), typeof c === 'string' ? c : JSON.stringify(c));
		};
		put('cfg-test', {
			'addon.json': {
				id: 'cfg-test', name: 'С настройками', version: '1.0.0', background: 'bg.js',
				config: [
					{ id: 'on', type: 'switch', title: 'Включено', default: true },
					{ id: 'mode', type: 'select', title: 'Режим', options: [{ value: 'a', title: 'А' }, { value: 'b', title: 'Б' }], default: 'b' },
					{ id: 'name', type: 'text', title: 'Имя', default: 'x' },
					{ id: 'size', type: 'number', title: 'Размер', min: 1, max: 10, default: 5 },
				],
				windows: [{ id: 'main', page: 'win.html', title: 'Окно аддона', width: 420, height: 300 }],
			},
			'bg.js': "problet.on('config', (v) => { window.lastConfig = v; });",
			'win.html': '<!doctype html><meta charset="utf-8"><title>win</title><body id="w">окно</body><script src="win.js"></script>',
			'win.js': "problet.config.get().then((v) => { document.body.dataset.size = v.size; });",
		});
		put('bad-cfg', { 'addon.json': { id: 'bad-cfg', name: 'Плохие настройки', background: 'bg.js', config: [{ id: 'x', type: 'ящик', title: 'Х' }] }, 'bg.js': '' });
		put('bad-sel', { 'addon.json': { id: 'bad-sel', name: 'Плохой список', background: 'bg.js', config: [{ id: 'x', type: 'select', title: 'Х', options: [] }] }, 'bg.js': '' });
		put('bad-win', { 'addon.json': { id: 'bad-win', name: 'Плохое окно', windows: [{ id: 'w', page: 'w.html' }], options: 'w.html' }, 'w.html': '' });

		const b = await t.browser({ keep: true });
		await b.go('problet://settings/', 1200);
		const list = await b.fe('w.problet.extList()');
		const by = (id) => list.find((x) => x.id === '@' + id) || {};
		t.check('аддон со своими настройками и окном загружается', by('cfg-test').name === 'С настройками' && !by('cfg-test').error && by('cfg-test').config.length === 4, by('cfg-test'));
		t.check('неверный тип настройки отвергается', /тип настройки/.test(by('bad-cfg').error || ''), by('bad-cfg').error);
		t.check('список без вариантов отвергается', /options/.test(by('bad-sel').error || ''), by('bad-sel').error);
		t.check('окно без фона и кнопки отвергается', /background или button/.test(by('bad-win').error || ''), by('bad-win').error);
		const vals = Object.fromEntries(by('cfg-test').config.map((f) => [f.id, f.value]));
		t.check('значения по умолчанию', vals.on === true && vals.mode === 'b' && vals.name === 'x' && vals.size === 5, vals);

		// Настройки показаны в списке расширений и меняются из страницы настроек
		const shown = await b.fe(`d.querySelectorAll('.ext-config .setting').length`);
		t.check('в списке расширений нарисованы все поля', shown === 4, shown);
		await b.fe(`(() => { const s = d.querySelector('.ext-config select'); s.value = 'a'; s.dispatchEvent(new Event('change')); })()`);
		await t.sleep(500);
		const bg = await b.page((u) => u.includes('problet-addon://cfg-test/_background.html'));
		t.check('выбор в списке меняет значение, фон получает событие config', (await bg.ev(`JSON.stringify(window.lastConfig)`)) && (await bg.ev(`window.lastConfig.mode`)) === 'a', await bg.ev(`JSON.stringify(window.lastConfig)`));
		t.check('фон читает сохранённое значение', (await bg.ev(`problet.config.get().then((v) => v.mode)`)) === 'a');

		// Проверка значений
		const err = (patch) => bg.ev(`problet.config.set(${JSON.stringify(patch)}).then(() => 'принято', (e) => e.message)`);
		t.check('неизвестная настройка отвергается', /нет настройки/.test(await err({ нет: 1 })));
		t.check('неверный тип значения отвергается', /Неверное значение/.test(await err({ on: 'да' })));
		t.check('значение вне списка отвергается', /Неверное значение/.test(await err({ mode: 'я' })));
		await bg.ev(`problet.config.set({ size: 99, name: 'привет' })`);
		const v = await bg.ev(`problet.config.get()`);
		t.check('число ограничивается пределом, текст сохраняется', v.size === 10 && v.name === 'привет' && v.mode === 'a', v);

		// Своё окно
		await bg.ev(`problet.windows.open('main')`);
		await t.sleep(1500);
		const win = (await b.targets()).filter((x) => x.url.includes('problet-addon://cfg-test/win.html'));
		t.check('окно аддона открывается', win.length === 1, win.map((x) => x.url));
		await bg.ev(`problet.windows.open('main')`);
		await t.sleep(600);
		t.check('повторное открытие не создаёт второе окно', (await b.targets()).filter((x) => x.url.includes('win.html')).length === 1);
		const wp = await b.page((u) => u.includes('problet-addon://cfg-test/win.html'));
		t.check('страница окна читает настройки аддона', (await wp.ev(`document.body.dataset.size`)) === '10', await wp.ev(`document.body.dataset.size`));
		const no = await bg.ev(`problet.windows.open('чужое').then(() => 'открыто', (e) => e.message)`);
		t.check('окно, которого нет в addon.json, не открывается', /нет окна/.test(no), no);
		await bg.ev(`problet.windows.close('main')`);
		await t.sleep(800);
		t.check('окно закрывается', !(await b.targets()).some((x) => x.url.includes('win.html')));
		t.check('в консоли нет ошибок', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
