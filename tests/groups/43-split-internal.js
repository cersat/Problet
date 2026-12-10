// Разделённый экран с внутренними страницами (problet://calc и др.): рамка встаёт в свою половину, а не на всю область
module.exports = {
	title: 'Разделённый экран: внутренняя страница рядом с обычной',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const fs = require('fs');
		let b = await t.browser({ settings: { startup: 'session' } });
		await b.newTab(base + '/a', 800);
		await b.newTab('problet://calc/', 800);
		await b.quit();
		const file = require('path').join(b.dir, 'data.json');
		const data = JSON.parse(fs.readFileSync(file, 'utf8'));
		const idx = (u) => data.session.tabs.findIndex((x) => x.url === u || x.url.startsWith(u));
		const ia = idx(base + '/a');
		const ic = idx('problet://calc');
		data.session.active = ia;
		data.session.split = { a: ia, b: ic, ratio: 0.4 };
		fs.writeFileSync(file, JSON.stringify(data));
		b = await t.browser({ keep: true });
		await t.sleep(3000);
		const layer = (await b.targets()).some((x) => /split\.html/.test(x.url));
		t.check('разделённый экран с внутренней страницей вернулся из сессии', layer && ia >= 0 && ic >= 0, [ia, ic]);
		const r = await b.tb.ev(`(() => { const h = document.querySelector('.vhost'); const hr = h.getBoundingClientRect(); const f = [...h.querySelectorAll('.vframe.on')].map((e) => { const q = e.getBoundingClientRect(); return { x: q.x, w: q.width, hw: hr.width }; }); return f; })()`);
		t.check('рамка калькулятора видна и занимает только свою долю области', r.length === 1 && r[0].w < r[0].hw * 0.75 && r[0].w > r[0].hw * 0.4, r);
		await b.shot('/tmp/split-calc.png');
	},
};
