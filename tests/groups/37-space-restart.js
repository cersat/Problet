// Пространства и перезапуск: браузер возвращается в то пространство, где был закрыт,
// в том числе когда совмещённая (тайлинг) пара вкладок лежит в другом пространстве
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Перезапуск возвращает в прежнее пространство, в том числе при тайлинге в другом',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const seed = (name, session) => {
			const dir = path.join(t.dir, name);
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ settings: { language: 'ru', startup: 'session' }, session: { spaces: [{ id: 'sa', name: 'Первое' }, { id: 'sb', name: 'Второе' }], ...session } }));
		};
		const tabs = [
			{ url: base + '/a', title: 'A', space: 'sa' },
			{ url: base + '/b', title: 'B', space: 'sb' },
			{ url: base + '/find', title: 'Поиск', space: 'sb' },
		];
		const spaceName = (b) => b.tb.ev(`document.getElementById('space-name').textContent`);
		const titles = async (b) => (await b.st()).tabs;

		// Закрыли в первом пространстве, а пара лежит во втором
		seed('p1', { tabs, active: 0, space: 'sa', split: { a: 1, b: 2, ratio: 0.5 } });
		let b = await t.browser({ profile: 'p1', keep: true });
		await t.sleep(2500);
		t.check('закрыли в первом пространстве, пара во втором: открывается первое', (await spaceName(b)) === 'Первое' && (await titles(b)).join() === 'A', [await spaceName(b), await titles(b)]);
		await b.quit();

		// Закрыли в пространстве с парой: оно и открывается
		seed('p2', { tabs, active: 1, space: 'sb', split: { a: 1, b: 2, ratio: 0.5 } });
		b = await t.browser({ profile: 'p2', keep: true });
		await t.sleep(2500);
		t.check('закрыли во втором пространстве с парой: открывается второе', (await spaceName(b)) === 'Второе', await spaceName(b));
		await b.quit();

		// Не режим «сессия»: пространство всё равно то, где закрыли
		seed('p3', { tabs, active: 0, space: 'sb', split: null });
		fs.writeFileSync(path.join(t.dir, 'p3', 'data.json'), JSON.stringify({ settings: { language: 'ru', startup: 'newtab' }, session: { spaces: [{ id: 'sa', name: 'Первое' }, { id: 'sb', name: 'Второе' }], tabs, active: 0, space: 'sb', split: null } }));
		b = await t.browser({ profile: 'p3', keep: true });
		await t.sleep(2500);
		t.check('запуск с новой вкладки: пространство то, где закрыли', (await spaceName(b)) === 'Второе', await spaceName(b));
		await b.quit();
	},
};
