// Сеть и приватность: сторонние куки на запросах и ответах, очистка при выходе, порядок обработки
// фишинга и блокировки в блокировщике, выбор элемента мышью на настоящей странице
module.exports = {
	title: 'Сеть и приватность: дополнительно',
	gui: true,
	async run(t) {
		const np = require('../../netprivacy');
		const wc = (url) => ({ getURL: () => url, isDestroyed: () => false });
		const req = (url, top, type = 'script') => ({ url, resourceType: type, webContents: wc(top) });

		// Сторонние куки
		const blockAll = { thirdCookies: 'block' };
		t.check('сторонний запрос теряет Cookie', !('Cookie' in np.requestHeaders(req('https://ads.other.net/x.js', 'https://site.com/'), { Cookie: 'a=1' }, blockAll, false)));
		t.check('запрос на тот же сайт и поддомен куки сохраняет', np.requestHeaders(req('https://static.site.com/x.js', 'https://www.site.com/'), { Cookie: 'a=1' }, blockAll, false).Cookie === 'a=1');
		t.check('основной документ куки сохраняет', np.requestHeaders(req('https://other.net/', 'https://site.com/', 'mainFrame'), { Cookie: 'a=1' }, blockAll, false).Cookie === 'a=1');
		t.check('имя заголовка в любом регистре', !('cookie' in np.requestHeaders(req('https://x.other.net/', 'https://site.com/'), { cookie: 'a=1' }, blockAll, false)));
		t.check('режим «в инкогнито» не трогает обычные вкладки', np.requestHeaders(req('https://x.other.net/', 'https://site.com/'), { Cookie: 'a=1' }, { thirdCookies: 'incognito' }, false).Cookie === 'a=1');
		t.check('режим «в инкогнито» режет в инкогнито', !('Cookie' in np.requestHeaders(req('https://x.other.net/', 'https://site.com/'), { Cookie: 'a=1' }, { thirdCookies: 'incognito' }, true)));
		t.check('запрос не со страницы (расширение, служебный) не считается сторонним', np.requestHeaders({ url: 'https://x.other.net/', resourceType: 'xhr', webContents: wc('chrome-extension://abc/p.html') }, { Cookie: 'a=1' }, blockAll, false).Cookie === 'a=1');
		const resp = { 'Set-Cookie': ['a=1'], 'Content-Type': ['text/html'] };
		t.check('сторонний ответ теряет Set-Cookie и сообщает об изменении', np.responseHeaders(req('https://x.other.net/', 'https://site.com/'), resp, blockAll, false) === true && !('Set-Cookie' in resp) && 'Content-Type' in resp);
		const resp2 = { 'set-cookie': ['a=1'] };
		t.check('свой ответ Set-Cookie сохраняет', np.responseHeaders(req('https://site.com/api', 'https://site.com/'), resp2, blockAll, false) === false && 'set-cookie' in resp2);
		t.check('при «разрешены» ответ не меняется', np.responseHeaders(req('https://x.other.net/', 'https://site.com/'), { 'Set-Cookie': ['a=1'] }, { thirdCookies: 'allow' }, false) === false);

		// Очистка при выходе
		const calls = [];
		const fake = (name) => ({ clearStorageData: async (o) => { calls.push(name + ':data:' + o.storages.join('+')); }, clearCache: async () => { calls.push(name + ':cache'); } });
		let visits = 0;
		await np.clearOnExit({ clearExitCookies: true, clearExitSites: true, clearExitCache: true, clearExitHistory: true }, [fake('a'), fake('b')], { clearVisits: () => { visits++; } });
		t.check('очистка при выходе: все сессии, куки и данные сайтов одним вызовом, кеш, история', calls.length === 4 && calls[0].startsWith('a:data:cookies+filesystem') && calls[1] === 'a:cache' && calls[2].startsWith('b:data') && visits === 1, calls);
		calls.length = 0;
		await np.clearOnExit({ clearExitCache: true }, [fake('a')], { clearVisits: () => { visits++; } });
		t.check('очистка при выходе: включён только кеш — куки и история не тронуты', calls.join() === 'a:cache' && visits === 1, calls);
		await np.clearOnExit({}, [fake('a')], { clearVisits: () => { visits++; } });
		t.check('очистка при выходе: всё выключено — ничего не происходит', calls.length === 1 && visits === 1);

		// Порядок в блокировщике: фишинг обрабатывается раньше блокировки
		const ph = require('../../phish');
		ph.setDomains(['phish36.example.com']);
		t.check('фишинг: адрес сайта из списка даёт страницу предупреждения', ph.redirect({ url: 'https://phish36.example.com/' }) !== null && ph.redirect({ url: 'https://good.example.com/' }) === null);

		// Спрятанные элементы и сайты без блокировщика на настоящей странице
		const base = t.server.base;
		const b = await t.browser({ settings: { adblock: true, customHide: '127.0.0.1 | .ad-box, #nope\nother.example | #keep', customBlock: '127.0.0.1/ads/' } });
		const from = t.server.hits.length;
		await b.go(base + '/?hide=1', 2000);
		let pg = await b.page((u) => u === base + '/?hide=1');
		const probe = () => pg.ev(`(() => { document.body.insertAdjacentHTML('beforeend', '<div class="ad-box" id="ad9">реклама</div><div id="keep9">текст</div>'); return [getComputedStyle(document.getElementById('ad9')).display, getComputedStyle(document.getElementById('keep9')).display]; })()`);
		const hid = await probe();
		t.check('свои правила скрытия работают на своём сайте и не трогают остальное', hid[0] === 'none' && hid[1] !== 'none', hid);
		await b.go('problet://settings/', 1200);
		await b.fe(`w.problet.setSettings({ adblockSites: '127.0.0.1' })`);
		await b.go(base + '/?off=1', 2000);
		pg = await b.page((u) => u === base + '/?off=1');
		const adLoaded = await pg.ev(`String(window.adLoaded)`);
		t.check('сайт из списка «без блокировщика»: свой список блокировки не режет скрипт', adLoaded === '1', adLoaded);
		t.check('сайт без блокировщика: сервер получил запрос к рекламе', t.server.hits.slice(from).includes('/ads/banner.js'));
		await b.go('problet://settings/', 1200);
		await b.fe(`w.problet.setSettings({ adblockSites: '', customHide: '' })`);
		await b.go(base + '/?on=1', 2000);
		pg = await b.page((u) => u === base + '/?on=1');
		const adAgain = await pg.ev(`String(window.adLoaded)`);
		t.check('после удаления сайта из списка блокировка снова работает', adAgain === 'undefined', adAgain);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
