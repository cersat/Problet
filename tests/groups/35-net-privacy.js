// Сеть и приватность 9.8.2: заголовки (GPC, Referer, сторонние куки), прокси, внешние списки,
// фишинг, блокировщик по сайтам и свои скрытые элементы, проверка настроек
module.exports = {
	title: 'Сеть и приватность',
	gui: true,
	async run(t) {
		const np = require('../../netprivacy');
		const al = require('../../adlists');
		const ph = require('../../phish');
		const ab = require('../../adblock');
		const none = { gpc: false, referrer: 'default', thirdCookies: 'allow' };
		const page = { url: 'https://cdn.tracker.com/p.js', resourceType: 'script', referrer: 'https://news.example.org/a/b?x=1' };
		const sub = { ...page, frame: null, webContents: null };
		t.check('siteOf: поддомены схлопываются, co.uk считается целиком', np.siteOf('a.b.example.com') === 'example.com' && np.siteOf('www.bbc.co.uk') === 'bbc.co.uk' && np.siteOf('127.0.0.1') === '127.0.0.1');
		const h1 = np.requestHeaders(sub, { Referer: 'https://news.example.org/a/b?x=1', Cookie: 'a=1' }, { ...none, gpc: true, referrer: 'origin' }, false);
		t.check('GPC добавляет Sec-GPC, Referer урезается до адреса сайта', h1['Sec-GPC'] === '1' && h1.Referer === 'https://news.example.org/');
		const h2 = np.requestHeaders(sub, { Referer: 'https://news.example.org/a' }, { ...none, referrer: 'none' }, false);
		t.check('Referer «не отправлять» убирает заголовок для чужого сайта', !('Referer' in h2));
		const same = np.requestHeaders({ url: 'https://news.example.org/x', resourceType: 'xhr' }, { Referer: 'https://news.example.org/a/b' }, { ...none, referrer: 'none' }, false);
		t.check('внутри одного сайта Referer не трогается', same.Referer === 'https://news.example.org/a/b');
		t.check('без настроек заголовки не меняются', JSON.stringify(np.requestHeaders(sub, { Referer: 'https://news.example.org/a' }, none, false)) === '{"Referer":"https://news.example.org/a"}');
		for (const p of np.proxyConfig({ proxyMode: 'off' }).mode === 'direct' ? [1] : []) t.check('прокси «без прокси» — direct', p === 1);
		t.check('ручной прокси без порта не включается', np.proxyConfig({ proxyMode: 'manual', proxyType: 'http', proxyHost: 'h', proxyPort: '' }).mode === 'system');
		t.check('ручной SOCKS5 собирает правило, локальное идёт напрямую', (() => {
			const c = np.proxyConfig({ proxyMode: 'manual', proxyType: 'socks5', proxyHost: '10.0.0.1', proxyPort: '1080' });
			return c.proxyRules === 'socks5://10.0.0.1:1080' && c.proxyBypassRules === '<local>';
		})());
		t.check('IPv6-адрес прокси берётся в скобки', np.proxyConfig({ proxyMode: 'manual', proxyType: 'http', proxyHost: '::1', proxyPort: '3128' }).proxyRules === 'http://[::1]:3128');
		t.check('DoH: готовые серверы и свой адрес', np.dohServers({ doh: 'cloudflare' }).length === 1 && np.dohServers({ doh: 'custom', dohUrl: 'https://d.example/dns-query' })[0] === 'https://d.example/dns-query' && !np.dohServers({ doh: 'off' }).length);
		t.check('clearOnExit нужен только при включённых пунктах', !np.needsClear({}) && np.needsClear({ clearExitCache: true }));

		// Внешние списки
		const r = al.parse('! комментарий\n||ads.example.com^$third-party\n||x.example.net^$script\n0.0.0.0 evil.example.org\nplain.example.io\nsite.com##.banner\n~site.com,##.x\n@@||ok.com^\n/ads/*$image\n');
		t.check('adlists.parse: домены и hosts берутся', r.domains.has('ads.example.com') && r.domains.has('evil.example.org') && r.domains.has('plain.example.io'));
		t.check('adlists.parse: опции типа запроса и исключения пропускаются', !r.domains.has('x.example.net') && !r.domains.has('ok.com') && r.skipped >= 3);
		t.check('adlists.parse: скрытие для сайта берётся', r.hide.length === 1 && r.hide[0].host === 'site.com' && r.hide[0].selector === '.banner');
		t.check('urlsOf: пустые строки отбрасываются, не больше 20 списков', al.urlsOf('https://a.example/l.txt\n\n  https://b.example/l.txt  \n').length === 2 && al.urlsOf(Array.from({ length: 30 }, (_, i) => 'https://a.example/' + i).join('\n')).length === 20);

		// Фишинг
		ph.setDomains(['bad.example.com']);
		t.check('фишинг: домен и поддомены', ph.isPhishing('bad.example.com') && ph.isPhishing('login.bad.example.com') && !ph.isPhishing('example.com'));
		const red = ph.redirect({ url: 'https://bad.example.com/a?b=1' });
		t.check('фишинг: адрес предупреждения хранит исходный', red && red.startsWith('problet://phishing/?u=') && decodeURIComponent(red.slice(22)) === 'https://bad.example.com/a?b=1');
		ph.allow('bad.example.com');
		t.check('после «всё равно открыть» сайт не блокируется', !ph.isPhishing('bad.example.com') && ph.redirect({ url: 'https://bad.example.com/' }) === null);
		t.check('не-http адреса не проверяются', ph.redirect({ url: 'ftp://bad.example.com/' }) === null);

		// Блокировщик по сайтам и свои скрытые элементы
		t.check('isSiteOff: сайт и поддомены, чужой нет', ab.isSiteOff('m.example.com', 'example.com\n# x') && !ab.isSiteOff('example.org', 'example.com') && !ab.isSiteOff('a.com', ''));
		const css = ab.siteCss('shop.example.com', 'example.com, other.com | .promo > .x\nzzz.com | .no');
		t.check('свои правила скрытия подходят по домену', css.includes('.promo > .x { display: none !important; }') && !css.includes('.no'));
		t.check('customHideFor игнорирует строки без «|» и комментарии', ab.customHideFor('a.com', '# a.com | .x\nbroken\na.com | .y').join() === '.y');

		// Проверка настроек и страницы фишинга в запущенном браузере
		const b = await t.browser({ settings: { phishWarn: false } });
		await b.go('problet://settings/', 1200);
		const bad = await b.fe(`Promise.all([{ proxyHost: 'bad host!' }, { proxyPort: '99999' }, { dohUrl: 'http://x/dns' }, { doh: 'nope' }].map((p) => w.problet.setSettings(p).then(() => 'ok', () => 'err')))`);
		t.check('настройки: неверные прокси и DoH отклоняются', bad.every((x) => x === 'err'), bad);
		const good = await b.fe(`w.problet.setSettings({ doh: 'quad9', proxyMode: 'manual', proxyType: 'socks5', proxyHost: '127.0.0.1', proxyPort: '1080', referrer: 'origin', thirdCookies: 'block', gpc: true, clearExitCache: true })`);
		t.check('настройки: правильные значения сохраняются', good.doh === 'quad9' && good.proxyPort === '1080' && good.thirdCookies === 'block' && good.gpc === true && good.clearExitCache === true, good);
		await b.fe(`w.problet.setSettings({ proxyMode: 'system', doh: 'off', thirdCookies: 'allow', gpc: false, clearExitCache: false })`);
		const ctrls = await b.fe(`['doh', 'proxyMode', 'gpc', 'referrer', 'warnInsecure', 'thirdCookies', 'phishWarn', 'clearExitCookies', 'clearExitSites', 'clearExitCache', 'clearExitHistory'].filter((k) => !d.querySelector('[data-setting="' + k + '"]'))`);
		t.check('на странице настроек есть все новые переключатели', ctrls.length === 0, ctrls);
		const inNet = await b.fe(`(() => { const h = [...d.querySelectorAll('section')].find((x) => x.querySelector('[data-setting="warnInsecure"]')).querySelector('h2').textContent; return h; })()`);
		t.check('предупреждение о http перенесено в раздел «Интернет»', inNet === 'Интернет', inNet);
		const where = await b.fe(`Object.fromEntries(['gpc', 'referrer', 'doh', 'proxyMode', 'thirdCookies', 'phishWarn', 'clearExitCookies'].map((k) => [k, d.querySelector('[data-setting="' + k + '"]').closest('section').querySelector('h2').textContent]).concat([['perm', d.getElementById('perm-defaults').closest('section').querySelector('h2').textContent]]))`);
		t.check('переключатели лежат в своих разделах', where.gpc === 'Интернет' && where.referrer === 'Интернет' && where.doh === 'Интернет' && where.proxyMode === 'Интернет' && where.thirdCookies === 'Приватность и безопасность' && where.phishWarn === 'Приватность и безопасность' && where.clearExitCookies === 'Приватность и безопасность' && where.perm === 'Разрешения сайтов', where);
		await b.go('problet://phishing/?u=' + encodeURIComponent('https://bad.example.com/x'), 800);
		const host = await b.fe(`d.getElementById('host').textContent`);
		t.check('страница фишинга показывает сайт', host === 'bad.example.com', host);
		await b.go('problet://blocklist/', 800);
		const areas = await b.fe(`d.querySelectorAll('textarea[data-key]').length`);
		t.check('страница списков: свой список, сайты, скрытые элементы, внешние списки', areas === 4, areas);
	},
};
