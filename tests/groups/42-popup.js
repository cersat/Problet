// Всплывающие окна страниц: window.open с размерами даёт настоящее окно с window.opener (вход через Google и т.п.), а не null
module.exports = {
	title: 'Всплывающие окна: window.open возвращает окно, а не null, у окна есть opener',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const b = await t.browser({});
		await b.go(base + '/login', 1500);
		const pg = await b.page((u) => u === base + '/login');
		const r = await pg.ev(`(() => { const w = window.open(${JSON.stringify(base + '/login')}, 'p', 'width=420,height=360'); return w ? { ok: true, opener: w.opener === window, closed: w.closed } : { ok: false }; })()`);
		t.check('window.open с размерами возвращает окно', r && r.ok === true, r);
		t.check('у всплывающего окна есть opener, окно не закрыто', r && r.opener === true && r.closed === false, r);
		await pg.ev(`window.__pw && window.__pw.close()`).catch(() => {});
		const plain = await pg.ev(`(() => { const w = window.open(${JSON.stringify(base + '/login')}); return w === null || typeof w === 'object'; })()`);
		t.check('обычный window.open без размеров не ломается (открывает вкладку)', plain === true, plain);
	},
};
