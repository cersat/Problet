// Блокировщик и защита: своё правило режет запрос, счётчик заблокированного, выключенный блокировщик ничего не режет,
// предупреждение о сайте без шифрования (http) и переход «всё равно открыть»
module.exports = {
	title: 'Блокировщик рекламы и предупреждение о http',
	gui: true,
	async run(t) {
		const base = t.server.base;
		// Реклама и трекеры — два списка со своими переключателями
		const ab = require('../../adblock');
		ab.load(require('path').join(__dirname, '..', '..'));
		const onlyAds = { ads: true, trackers: false };
		const onlyTrackers = { ads: false, trackers: true };
		const fb = (u) => ({ url: u, resourceType: 'script' });
		t.check('трекеры отделены от рекламы: домен-счётчик режется только переключателем трекеров', ab.isBlockedHost('005.free-counter.co.uk', onlyTrackers) && !ab.isBlockedHost('005.free-counter.co.uk', onlyAds) && ab.isBlockedHost('005.free-counter.co.uk'));
		t.check('рекламный домен режется только переключателем рекламы', ab.isBlockedHost('0.0.0.0.hpyrdr.com', onlyAds) && !ab.isBlockedHost('0.0.0.0.hpyrdr.com', onlyTrackers));
		t.check('пиксель Meta по пути — трекер, рекламные пути Google — реклама', ab.isBlocked(fb('https://www.facebook.com/tr/?id=1'), onlyTrackers) && !ab.isBlocked(fb('https://www.facebook.com/tr/?id=1'), onlyAds) && ab.isBlocked(fb('https://www.google.com/pagead/x.js'), onlyAds) && !ab.isBlocked(fb('https://www.google.com/pagead/x.js'), onlyTrackers));
		// Заглушки: рекламной картинке — баннер, счётчику — пустой пиксель 1x1 (иначе заглушка 300x100 раздвигает вёрстку, как на statcounter)
		const px = ab.blockedResponse('pixel.svg', null);
		const bn = ab.blockedResponse('image.svg', null);
		const img = (u) => ({ url: u, resourceType: 'image' });
		t.check('счётчик statcounter — трекер, а не реклама', ab.isBlocked(img('https://c.statcounter.com/10011918/0/458f783c/1/'), onlyTrackers) && !ab.isBlocked(img('https://c.statcounter.com/10011918/0/458f783c/1/'), onlyAds));
		const pxText = px ? await px.text() : '';
		t.check('заглушка трекера — прозрачный пиксель 1x1, рекламы — баннер', /width="1" height="1"/.test(pxText) && !pxText.includes('text') && bn && (await bn.text()).includes('width="300"'), pxText);
		// Косметические фильтры сайтов: правила подходят по домену и поддоменам, чужому домену ничего не достаётся
		const fbCss = ab.siteCss('www.facebook.com');
		t.check('правила сайта берутся по домену и его поддоменам', fbCss.includes('/ads/about') && ab.siteCss('facebook.com') === fbCss && ab.siteCss('x.com').includes('placementTracking') && ab.siteCss('notfacebook.com') === '' && ab.siteCss('127.0.0.1') === '', fbCss.slice(0, 80));
		const b = await t.browser({ settings: { adblock: true, customBlock: '127.0.0.1/ads/', warnInsecure: true } });
		const from = t.server.hits.length; // сайт общий для всех групп: считаем запросы только этой группы
		await b.go(base + '/', 2000);
		let pg = await b.page((u) => u === base + '/');
		let r = await pg.ev(`[String(window.adLoaded), String(window.okLoaded)]`);
		t.check('своё правило блокирует скрипт «рекламы», остальное грузится', r[0] === 'undefined' && r[1] === '1', r);
		t.check('сервер не получил запрос к заблокированному', !t.server.hits.slice(from).includes('/ads/banner.js'));
		// Разметка похожа на Facebook: правая колонка с рекламой прячется, а лента с обычными записями остаётся целой
		const hide = await pg.ev(`(() => {
			document.body.innerHTML = '<div role="feed"><div id="post1"><a href="/friend">Post</a></div><div id="post2"><a href="/ads/about/?x=1">Sponsored</a><a href="/friend2">Post</a></div></div><div data-pagelet="RightRail"><div id="rail"><a href="/ads/about/?x=1">Sponsored</a></div><div id="railkeep"><a href="/contacts">Contacts</a></div></div>';
			const st = document.createElement('style');
			st.textContent = ${JSON.stringify(fbCss)};
			document.head.append(st);
			const shown = (id) => getComputedStyle(document.getElementById(id)).display !== 'none';
			return [shown('post1'), shown('post2'), shown('rail'), shown('railkeep')];
		})()`);
		t.check('правила Facebook прячут рекламу справа и не прячут записи ленты', hide[0] === true && hide[1] === true && hide[2] === false && hide[3] === true, hide);
		await b.go('problet://settings/', 1200);
		const stats = await b.fe(`w.problet.adblockStats()`);
		t.check('счётчик заблокированного вырос', stats.session >= 1 && stats.total >= 1, stats);
		await b.fe(`w.problet.setSettings({ adblock: false, blockTrackers: false })`);
		await b.go(base + '/?2', 2000);
		pg = await b.page((u) => u === base + '/?2');
		r = await pg.ev(`String(window.adLoaded)`);
		t.check('выключенный блокировщик ничего не режет', r === '1', r);

		// http без шифрования (локальные адреса не трогаем)
		await b.go('http://example.com/', 1500);
		let s = await b.st();
		t.check('сайт по http — сначала предупреждение', s.virtual && /insecure/.test(s.src || ''), s);
		await b.fe(`d.getElementById('go').click()`);
		await t.sleep(1500);
		s = await b.st();
		t.check('«всё равно открыть» уходит на сайт', !s.virtual && s.addr.includes('example.com'), s);
		await b.go(base + '/a');
		s = await b.st();
		t.check('локальный http не предупреждает', s.active === 'A', s);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
