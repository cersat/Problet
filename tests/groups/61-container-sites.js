// Привязка сайтов к контейнерам: разбор адресов, любой путь на сайт (адрес, ссылка, новая вкладка, перенаправление, «Назад»),
// запрос не уходит из чужой сессии, инкогнито, защита от бесконечных переездов, удаление контейнера и синхронизация настроек
const fs = require('fs');
const http = require('http');
const path = require('path');
const stub = require('../lib/stub');

module.exports = {
	title: 'Сайт всегда в своём контейнере',
	gui: true,
	async run(t) {
		const cs = require('../../containersites');
		t.check('адрес сайта чистится: схема, www, путь, регистр, порт', ['https://www.Mail.Example.com/inbox?x=1', 'mail.example.com:8080', ' mail.example.com. '].every((x) => cs.cleanHost(x) === 'mail.example.com') && cs.cleanHost('file:///etc') === '' && cs.cleanHost('два слова') === '');
		const map = { 'example.com': 'a', 'mail.example.com': 'b', '10.0.0.1': 'c' };
		const m = (u) => (cs.match(map, u) || {}).id || '';
		t.check('поддомены входят, побеждает самый точный адрес', m('https://example.com/') === 'a' && m('https://docs.example.com/x') === 'a' && m('https://mail.example.com/') === 'b' && m('https://a.mail.example.com') === 'b' && m('https://www.example.com') === 'a');
		t.check('похожие и чужие адреса не входят', !m('https://notexample.com/') && !m('https://example.com.evil.test/') && !m('http://1.10.0.0.1.test/') && m('http://10.0.0.1:81/') === 'c' && !m('file:///example.com') && !m('gemini://example.com/'));

		// Настройки: удаление контейнера, синхронизация со старой версией
		const tmp = stub.install(path.join(t.dir, 'stub'));
		fs.mkdirSync(tmp, { recursive: true });
		const store = stub.fresh('store.js');
		store.init(tmp);
		store.setSettings({ containers: [{ id: 'work1', name: 'Работа', color: 'red' }, { id: 'home2', name: 'Дом', color: 'blue' }], containerSites: { 'https://www.a.test/x': 'work1', 'b.test': 'home2' } });
		t.check('привязки сохраняются чистыми адресами', JSON.stringify(store.getSettings().containerSites) === '{"a.test":"work1","b.test":"home2"}', store.getSettings().containerSites);
		let err = '';
		try {
			store.setSettings({ containerSites: { 'не адрес!': 'work1' } });
		} catch (e) {
			err = e.message;
		}
		t.check('кривой адрес называется в ошибке, прежнее не теряется', /Некорректный адрес сайта: не адрес!/.test(err) && store.getSettings().containerSites['a.test'] === 'work1', err);
		const { containerSites: _s, ...fromOld } = store.syncSettingsGet();
		store.syncSettingsApply(fromOld);
		t.check('настройки от версии без привязок их не стирают', store.getSettings().containerSites['a.test'] === 'work1', store.getSettings().containerSites);
		store.syncSettingsApply({ ...store.syncSettingsGet(), containerSites: { 'a.test': 'home2', 'x.test': 'gone99' } });
		t.check('привязки приходят с настройками, к неизвестному контейнеру — отбрасываются', JSON.stringify(store.getSettings().containerSites) === '{"a.test":"home2"}', store.getSettings().containerSites);
		store.setSettings({ containers: [{ id: 'work1', name: 'Работа', color: 'red' }] });
		t.check('удалили контейнер — пропали и его привязки', JSON.stringify(store.getSettings().containerSites) === '{}', store.getSettings().containerSites);

		// ---------- В браузере ----------
		// Сайт «почта» — localhost, остальное — 127.0.0.1. Сервер запоминает куки каждого запроса
		const seen = [];
		const srv = http.createServer((q, r) => {
			const u = new URL(q.url, 'http://x');
			const host = q.headers.host.split(':')[0];
			if (u.pathname === '/favicon.ico') { // значки грузит панель браузера, к вкладке они не относятся
				r.writeHead(404);
				return r.end();
			}
			seen.push({ host, url: q.url, cookie: q.headers.cookie || '' });
			const port = srv.address().port;
			const other = 'http://' + (host === 'localhost' ? '127.0.0.1' : 'localhost') + ':' + port;
			if (u.pathname === '/to') {
				r.writeHead(302, { location: other + '/landed' });
				return r.end();
			}
			if (u.pathname === '/loop') {
				r.writeHead(302, { location: other + '/loop?n=' + (Number(u.searchParams.get('n') || 0) + 1) });
				return r.end();
			}
			r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			r.end('<!doctype html><title>' + host + u.pathname + '</title><p>' + host + '</p><a id="out" href="' + other + '/linked">туда</a> <a id="blank" target="_blank" href="' + other + '/blank">в новой</a>');
		});
		await new Promise((res) => srv.listen(0, '0.0.0.0', res));
		const plain = 'http://127.0.0.1:' + srv.address().port;
		const mail = 'http://localhost:' + srv.address().port;
		const b = await t.browser({ settings: { containers: [{ id: 'work1', name: 'Работа', color: 'red' }, { id: 'home2', name: 'Дом', color: 'blue' }] } });
		const active = () => b.tb.ev(`(() => { const el = document.querySelector('#tabs .tab.active'); return { id: Number(el.dataset.id), contained: el.classList.contains('contained'), title: el.title, count: document.querySelectorAll('#tabs .tab').length, addr: document.getElementById('address').value }; })()`);
		const until = (pred, ms = 6000) => t.waitFor(async () => { const a = await active(); return pred(a) && a; }, ms, 150);
		const pageOf = (part) => b.page((u) => u.includes(part), 6000);

		// Куки обычной сессии на «почте», до привязки
		await b.newTab(mail + '/before', 900);
		let pg = await pageOf('localhost');
		await pg.ev(`document.cookie = 'who=plain; path=/; max-age=9999'`);
		pg.close();

		// Привязка из настроек, как это делает человек
		await b.newTab('problet://settings/', 1200);
		const typed = await b.fe(`(() => { const i = d.querySelector('#container-list .sites'); i.value = ${JSON.stringify(mail + '/inbox')}; i.dispatchEvent(new w.Event('change')); return 1; })()`);
		await t.sleep(700);
		const saved = (await b.fe(`w.problet.getSettings()`)).settings.containerSites;
		t.check('в настройках адрес вписывается под контейнером', typed && JSON.stringify(saved) === '{"localhost":"work1"}' && (await b.fe(`d.querySelector('#container-list .sites').value`)) === 'localhost', saved);
		await b.tb.ev(`problet.closeTab(${(await active()).id})`);
		await t.sleep(400);

		// Адрес в строке новой вкладки
		seen.length = 0;
		await b.newTab(mail + '/typed', 1200);
		let a = await until((x) => x.contained && x.title.includes('/typed'));
		t.check('адрес в новой вкладке: сразу в контейнере, вкладка та же', a && / — Работа$/.test(a.title), await active());
		t.check('кук обычной сессии сайт не увидел', seen.length === 1 && seen[0].cookie === '', seen);
		pg = await pageOf('/typed');
		await pg.ev(`document.cookie = 'who=work; path=/; max-age=9999'`);
		pg.close();

		// Ссылка на странице другого сайта
		await b.newTab(plain + '/start', 900);
		const n0 = (await active()).count;
		pg = await pageOf('/start');
		t.check('непривязанный сайт открывается без контейнера', !(await active()).contained);
		seen.length = 0;
		await pg.ev(`document.getElementById('out').click()`);
		a = await until((x) => x.contained && x.title.includes('/linked'));
		t.check('ссылка с другого сайта: та же вкладка продолжает в контейнере', a && a.count === n0, await active());
		t.check('и только с куками контейнера', seen.filter((x) => x.host === 'localhost').length === 1 && seen.every((x) => !x.cookie.includes('plain')) && seen.some((x) => x.cookie === 'who=work'), seen);
		await b.tb.ev(`problet.back()`);
		a = await until((x) => !x.contained && x.title.includes('/start'));
		t.check('«Назад» возвращает страницу в обычную сессию', !!a, await active());
		await b.tb.ev(`problet.forward()`);
		a = await until((x) => x.contained && x.title.includes('/linked'));
		t.check('«Вперёд» — снова в контейнер', !!a, await active());

		// Ссылка в новой вкладке
		await b.go(plain + '/start2', 1000);
		await b.newTab(plain + '/start3', 1000);
		pg = await pageOf('/start3');
		await pg.ev(`document.getElementById('blank').click()`);
		a = await until((x) => x.contained && x.title.includes('/blank'));
		t.check('ссылка в новую вкладку открывается в контейнере', a && / — Работа$/.test(a.title), await active());

		// Перенаправление сервера
		await b.newTab(plain + '/a', 800);
		seen.length = 0;
		await b.go(plain + '/to', 1500);
		a = await until((x) => x.contained && x.title.includes('/landed'));
		t.check('перенаправление сервера на привязанный сайт — в контейнер', !!a && seen.filter((x) => x.url === '/landed').every((x) => x.cookie === 'who=work') && seen.filter((x) => x.url === '/landed').length === 1, { a: await active(), seen });

		// Привязка из настроек к другому контейнеру: следующая загрузка переезжает, «Назад» не возвращает в старый
		const cur = (await active()).id;
		await b.newTab('problet://settings/', 900);
		await b.fe(`w.problet.setSettings({ containerSites: { localhost: 'home2' } })`);
		await b.tb.ev(`problet.closeTab(${(await active()).id})`);
		await b.tb.ev(`problet.activateTab(${cur})`);
		await t.sleep(400);
		await b.tb.ev(`problet.reload()`);
		a = await until((x) => / — Дом$/.test(x.title));
		t.check('привязку поменяли: обновление страницы переводит её в новый контейнер', !!a, await active());

		// Два привязанных сайта гоняют вкладку друг к другу
		await b.newTab('problet://settings/', 900);
		await b.fe(`w.problet.setSettings({ containerSites: { localhost: 'home2', '127.0.0.1': 'work1' } })`);
		seen.length = 0;
		await b.newTab(plain + '/loop', 5000);
		const loops = seen.length;
		await t.sleep(2500);
		t.check('бесконечное перенаправление между контейнерами останавливается', seen.length === loops && loops < 60, { loops, now: seen.length });

		// Инкогнито привязка не касается
		await b.newTab('problet://settings/', 900);
		await b.fe(`w.problet.setSettings({ containerSites: { localhost: 'home2' }, customButtons: [{ id: 'cb:incognito1', name: 'И', type: 'action', value: 'incognito' }] })`);
		await b.tb.ev(`problet.customButton('cb:incognito1')`);
		await t.sleep(1200);
		seen.length = 0;
		await b.go(mail + '/secret', 1500);
		a = await active();
		t.check('в инкогнито сайт открывается в инкогнито, без контейнера', !a.contained && a.title.includes('/secret') && seen[0] && seen[0].cookie === '', { a, seen });

		// Удаление контейнера: сайт снова обычный
		await b.newTab('problet://settings/', 900);
		await b.fe(`w.problet.containerRemove('home2')`);
		const left = (await b.fe(`w.problet.getSettings()`)).settings.containerSites;
		await b.newTab(mail + '/after', 1200);
		a = await active();
		t.check('контейнер удалили: привязки нет, сайт открывается обычной вкладкой', JSON.stringify(left) === '{}' && !a.contained && a.title.includes('/after'), { left, a });
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
		srv.close();
	},
};
