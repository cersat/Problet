// Расширения Firefox: манифест v2 переводится под Chromium, фоновые скрипты становятся сервис-воркером, везде появляется browser;
// дополнение ставится по ссылке на addons.mozilla.org (проверка с сетью пропускается, если каталог недоступен)
const fs = require('fs');
const path = require('path');
const ff = require('../../ext-firefox');

module.exports = {
	title: 'Расширения Firefox: перевод манифеста, browser, установка из addons.mozilla.org',
	gui: true,
	async run(t) {
		t.check('ссылка на addons.mozilla.org даёт имя дополнения', ff.amoSlug('https://addons.mozilla.org/ru/firefox/addon/ublock-origin/?x=1') === 'ublock-origin' && ff.amoSlug('https://example.com/addon/x') === '');
		const dir = path.join(t.dir, 'fx');
		fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
			manifest_version: 2, name: 'Лиса', version: '1.0',
			browser_specific_settings: { gecko: { id: 'fox@example.com' } },
			permissions: ['storage', 'https://*/*', 'webRequestBlocking', 'tabs'],
			browser_action: { default_popup: 'ui/p.html', default_title: 'Лиса' },
			background: { scripts: ['bg.js'] },
			content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['c.js'] }],
			web_accessible_resources: ['a.png'],
			content_security_policy: "script-src 'self'",
		}));
		fs.writeFileSync(path.join(dir, 'ui', 'p.html'), '<!doctype html><html><head><title>p</title></head><body></body></html>');
		fs.writeFileSync(path.join(dir, 'bg.js'), '');
		fs.writeFileSync(path.join(dir, 'c.js'), 'document.documentElement.dataset.fx = typeof browser + ":" + typeof browser.runtime.getURL;');
		ff.patchDir(dir);
		const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
		t.check('манифест стал v3: action, host_permissions, без blocking и признаков Firefox', m.manifest_version === 3 && m.action && m.action.default_popup === 'ui/p.html' && m.host_permissions.includes('https://*/*') && !m.permissions.includes('webRequestBlocking') && !m.permissions.includes('https://*/*') && !m.browser_specific_settings && !m.content_security_policy, m);
		t.check('фоновые скрипты запускаются сервис-воркером после browser', m.background && m.background.service_worker === 'problet-fx-sw.js' && /problet-browser\.js.*bg\.js/.test(fs.readFileSync(path.join(dir, 'problet-fx-sw.js'), 'utf8')));
		t.check('web_accessible_resources переведены в формат v3', Array.isArray(m.web_accessible_resources) && m.web_accessible_resources[0].resources[0] === 'a.png');
		t.check('страница расширения получает browser', fs.readFileSync(path.join(dir, 'ui', 'p.html'), 'utf8').includes('<script src="/problet-browser.js"></script>'));
		t.check('скрипт на сайтах получает browser первым', m.content_scripts[0].js[0] === 'problet-browser.js');

		// Живая проверка: объект browser в скрипте на странице и установка по ссылке из каталога
		const b = await t.browser({ env: { ...t.env, PROBLET_TEST_EXT_DIR: dir } });
		await b.go('problet://settings/', 1200);
		const add = await b.fe(`w.problet.extAdd()`).catch((e) => ({ error: e.message }));
		t.check('преобразованное расширение Firefox загружается', add && /добавлено/.test(add.message || ''), add);
		await b.go(t.server.base + '/a', 1500);
		const pg = await b.page((u) => u === t.server.base + '/a');
		t.check('в скрипте на странице есть browser с API расширения', (await pg.ev(`document.documentElement.dataset.fx`)) === 'object:function', await pg.ev(`document.documentElement.dataset.fx`));

		await b.go('problet://settings/', 1000);
		const r = await b.fe(`w.problet.extStore('https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/').then((x) => x, (e) => ({ error: String(e.message || e) }))`);
		if (r && r.error && /каталог|Магазин|запрос|Failed|net::|fetch|timeout|ответил кодом/i.test(r.error) && !/Некорректн/.test(r.error)) {
			console.log('  пропуск: каталог Firefox недоступен: ' + r.error.slice(0, 120));
		} else {
			t.check('дополнение ставится по ссылке из Firefox Add-ons', r && /установлено/.test(r.message || ''), r);
			const list = JSON.stringify(await b.fe(`w.problet.extList()`));
			t.check('дополнение из Firefox в списке расширений', /uBlock/i.test(list), list.slice(0, 300));
		}
		t.check('в консоли нет ошибок', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
