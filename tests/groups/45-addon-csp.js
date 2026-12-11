// Скрипты аддонов на сайте со строгой CSP: стиль, который вставляет аддон, применяется, а CSP самой страницы продолжает действовать
const fs = require('fs');
const path = require('path');
module.exports = {
	title: 'Аддоны на сайтах со строгой CSP',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const profile = path.join(t.dir, 'profile');
		const d = path.join(profile, 'addons', 'csp-test');
		fs.mkdirSync(d, { recursive: true });
		fs.writeFileSync(path.join(d, 'addon.json'), JSON.stringify({ id: 'csp-test', name: 'CSP', version: '1.0.0', content: [{ matches: ['<all_urls>'], js: ['c.js'], runAt: 'start' }] }));
		fs.writeFileSync(path.join(d, 'c.js'), [
			"const st = document.createElement('style');",
			"st.dataset.t = 'csp';",
			"st.textContent = 'html{filter:invert(1)!important}';",
			"new MutationObserver((_m, ob) => { if (document.documentElement) { document.documentElement.append(st); ob.disconnect(); } }).observe(document, { childList: true });",
			"window.addEventListener('load', () => fetch(location.href).then((r) => { document.documentElement.dataset.fetch = String(r.ok); }, () => { document.documentElement.dataset.fetch = 'error'; }));",
		].join('\n'));
		const b = await t.browser({ keep: true });
		await b.go(base + '/csp', 2500);
		const p = await b.page((u) => u.startsWith(base + '/csp'));
		await t.waitFor(() => p.ev(`!!document.documentElement.dataset.fetch`), 8000).catch(() => {});
		const r = JSON.parse(await p.ev(`JSON.stringify({ filter: getComputedStyle(document.documentElement).filter, sheet: !!(document.querySelector('style[data-t]') || {}).sheet, fetch: document.documentElement.dataset.fetch || '' })`));
		t.check('стиль аддона применяется на сайте со строгой CSP', r.sheet && /invert/.test(r.filter), r);
		t.check('запрос скрипта аддона к своему сайту проходит', r.fetch === 'true', r);
		const own = await p.ev(`(() => { const s = document.createElement('style'); s.textContent = 'p{color:red}'; document.head.append(s); return !s.sheet; })()`);
		t.check('встроенный стиль самой страницы CSP по-прежнему блокирует', own === true, own);
	},
};
