// Каталог аддонов: автор показывается рядом с описанием, у аддонов Problet стоит Problet, у чужих — указанное имя; кнопка «Предложить свой аддон» ведёт в поддержку
const http = require('http');

module.exports = {
	title: 'Каталог аддонов: автор и предложение своего аддона',
	gui: true,
	async run(t) {
		const index = { addons: [
			{ id: 'ours-one', name: 'Наш', version: '1.0.0', description: 'Наш аддон', path: 'ours-one/' },
			{ id: 'guest-one', name: 'Гостевой', version: '2.0.0', description: 'Чужой аддон', author: 'Anna', path: 'guest-one/' },
		] };
		const srv = http.createServer((req, res) => {
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify(index));
		});
		await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
		const base = 'http://127.0.0.1:' + srv.address().port + '/';
		try {
			const b = await t.browser({ env: { ...t.env, PROBLET_ADDONS_CATALOG: base } });
			await b.go('problet://settings/', 1000);
			const list = await b.fe(`w.problet.addonCatalog()`);
			t.check('каталог отдаёт автора: у наших Problet, у чужих имя из каталога', list.length === 2 && list[0].author === 'Problet' && list[1].author === 'Anna', list.map((x) => x.author));
			await b.fe(`(() => { d.getElementById('addon-add').click(); return 1; })()`);
			await t.sleep(1500);
			const shown = await b.fe(`[...d.querySelectorAll('#addon-catalog .item small')].map((x) => x.textContent)`);
			t.check('в списке под описанием написан автор', shown.join() === 'Автор: Problet,Автор: Anna', shown);
			await b.fe(`d.getElementById('addon-suggest').click()`);
			await t.sleep(500);
			const st = await b.fe(`({ dialog: d.getElementById('addon-dialog').open, kind: d.getElementById('sp-kind').value, vis: !d.getElementById('support').classList.contains('hidden'), box: !d.querySelector('[data-sp=addon]').classList.contains('hidden') })`);
			t.check('«Предложить свой аддон» закрывает окно и открывает форму поддержки для аддона', !st.dialog && st.kind === 'addon' && st.vis && st.box, st);
			t.check('в консоли нет ошибок', b.errors.length === 0, b.errors.slice(0, 3));
		} finally {
			srv.close();
		}
	},
};
