// Звук на вкладке (значок, щелчок выключает звук), контейнеры (своя сессия на вкладку: куки не общие), веб-панели
// (сайт в узкой панели рядом со страницей), QR-код адреса страницы и автообновление вкладки по таймеру
const path = require('path');
const { connect, waitFor } = require('../lib/browser');
const env = require('../lib/env');

module.exports = {
	title: 'Звук на вкладке, контейнеры, веб-панели, QR-код страницы, автообновление',
	gui: true,
	async run(t) {
		const root = path.join(__dirname, '..', '..');
		const base = t.server.base;
		const other = base.replace('127.0.0.1', 'localhost');

		// ---------- QR-кодировщик сам по себе ----------
		const qr = require(path.join(root, 'qrcode.js'));
		const small = qr.encode('https://example.com/', 'M');
		t.check('короткий адрес: QR версии 2 (25×25)', !!small && small.version === 2 && small.size === 25 && small.modules.length === 25, small && { v: small.version, s: small.size });
		const finder = (m, r, c) => [0, 1, 2, 3, 4, 5, 6].every((i) => m[r][c + i] && m[r + 6][c + i] && m[r + i][c] && m[r + i][c + 6]) && m[r + 3][c + 3];
		t.check('три метки поиска по углам', !!small && finder(small.modules, 0, 0) && finder(small.modules, 0, small.size - 7) && finder(small.modules, small.size - 7, 0));
		const big = qr.encode('https://example.com/' + 'ж'.repeat(400), 'M');
		t.check('длинный адрес с кириллицей тоже кодируется (версия растёт)', !!big && big.version > 10 && big.size === big.version * 4 + 17, big && big.version);
		t.check('слишком длинный текст не кодируется', qr.encode('x'.repeat(5000), 'L') === null);
		const svg = qr.toSvg(small);
		t.check('SVG с белым фоном и полями', /^<svg[^>]+viewBox="0 0 33 33"/.test(svg) && svg.includes('fill="#fff"'), svg.slice(0, 120));

		const b = await t.browser();
		const settingsApi = async () => {
			await b.go('problet://settings/', 1000);
			return (code) => b.fe(code);
		};
		// Кнопки-команды, чтобы вызывать действия из списка горячих клавиш так же, как кнопкой на панели
		let api = await settingsApi();
		await api(`w.problet.setSettings({ customButtons: [
			{ id: 'cb:mutetab1', name: 'Звук', type: 'action', value: 'muteTab' },
			{ id: 'cb:qrcode01', name: 'QR', type: 'action', value: 'qrCode' },
			{ id: 'cb:webpanel1', name: 'Панель', type: 'action', value: 'webPanel' },
		] })`);
		const run = async (id, ms = 900) => {
			await b.tb.ev(`problet.customButton(${JSON.stringify(id)})`);
			await t.sleep(ms);
		};
		const tabEl = (code) => b.tb.ev(`(() => { const el = document.querySelector('#tabs .tab.active'); return (${code}); })()`);

		// ---------- QR-код страницы ----------
		await b.go(base + '/a', 1200);
		await run('cb:qrcode01', 1500);
		const qrTarget = await b.find((x) => /problet:\/\/qr\//.test(x.url), 6000).catch(() => null);
		t.check('команда «QR-код страницы» открывает окошко с кодом', !!qrTarget, (await b.targets()).map((x) => x.url));
		if (qrTarget) {
			const q = await connect(qrTarget);
			await waitFor(() => q.ev(`!document.getElementById('code').hidden || !document.getElementById('err').hidden`), 5000).catch(() => null);
			const shown = await q.ev(`(() => { const img = document.getElementById('img'); return { url: document.getElementById('url').textContent, src: img.getAttribute('src') || '', w: img.naturalWidth, err: document.getElementById('err').hidden ? '' : document.getElementById('err').textContent }; })()`);
			t.check('в окошке адрес страницы и картинка кода', shown.url === base + '/a' && /^data:image\/svg\+xml;base64,/.test(shown.src) && shown.w > 0 && !shown.err, shown);
			const decoded = Buffer.from(shown.src.split(',')[1] || '', 'base64').toString();
			const expect = qr.toSvg(qr.encode(base + '/a', 'M'));
			t.check('код тот же, что даёт кодировщик для этого адреса', decoded === expect, decoded.slice(0, 120));
			q.close();
		}
		await b.go('problet://history/', 1000);
		const qrErr = await b.fe(`w.problet.qrGet().then((r) => r.error || 'нет ошибки', (e) => String(e))`).catch((e) => String(e));
		t.check('для встроенной страницы QR-кода нет, с понятной причиной', /только для адресов сайтов/.test(qrErr), qrErr);

		// ---------- Звук на вкладке ----------
		await b.go(base + '/sound?play=1', 1500);
		const snd = await b.page((u) => u.includes('/sound?play=1'));
		await snd.ev(`(() => { const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain(); g.gain.value = 0.05; o.connect(g).connect(ctx.destination); o.start(); window.ctxState = ctx.state; return ctx.state; })()`);
		const audible = await waitFor(() => tabEl(`!!el.querySelector('.audio')`), 8000).catch(() => false);
		t.check('у вкладки, которая играет звук, значок звука', !!audible, await tabEl(`el.outerHTML.slice(0, 300)`));
		if (audible) {
			const icon = await tabEl(`({ muted: el.querySelector('.audio').classList.contains('muted'), svg: !!el.querySelector('.audio svg'), title: el.querySelector('.audio').title })`);
			t.check('значок — SVG, подсказка «Выключить звук на вкладке»', !icon.muted && icon.svg && icon.title === 'Выключить звук на вкладке', icon);
			await tabEl(`el.querySelector('.audio').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
			await t.sleep(700);
			const muted = await tabEl(`({ muted: !!el.querySelector('.audio.muted'), title: (el.querySelector('.audio') || {}).title })`);
			t.check('щелчок по значку выключает звук', muted.muted && muted.title === 'Включить звук на вкладке', muted);
			await run('cb:mutetab1', 700);
			const back = await tabEl(`({ shown: !!el.querySelector('.audio'), muted: !!el.querySelector('.audio.muted') })`);
			t.check('команда «Выключить или включить звук вкладки» включает его обратно', back.shown && !back.muted, back);
			await run('cb:mutetab1', 700);
			await snd.ev(`location.reload()`).catch(() => null);
			await t.sleep(1500);
			const kept = await tabEl(`({ muted: !!el.querySelector('.audio.muted') })`);
			t.check('после перезагрузки страницы звук так и остаётся выключенным', kept.muted, kept);
			await run('cb:mutetab1', 500);
		}
		snd.close();
		await b.go('problet://history/', 1000);
		await run('cb:mutetab1', 500);
		t.check('у встроенной страницы звук не трогается и значка нет', !(await tabEl(`!!el.querySelector('.audio')`)));

		// ---------- Контейнеры ----------
		// Настройки открываются в своей вкладке, чтобы не уводить со страниц, которые проверяем
		const activeId = () => tabEl(`Number(el.dataset.id)`);
		const focus = async (id) => {
			await b.tb.ev(`problet.activateTab(${id})`);
			await t.sleep(700);
		};
		const inSettings = async (code) => {
			await b.newTab('problet://settings/', 1000);
			const own = await activeId();
			const r = await b.fe(code);
			await b.tb.ev(`problet.closeTab(${own})`);
			await t.sleep(500);
			return r;
		};
		api = await settingsApi();
		const bad = await api(`w.problet.setSettings({ containers: [{ id: 'work1', name: '', color: 'red' }] }).then(() => 'принято', (e) => String(e))`);
		t.check('контейнер без названия не сохраняется', /название/.test(bad), bad);
		const badId = await api(`w.problet.setSettings({ containers: [{ id: 'BAD!', name: 'x', color: 'blue' }] }).then(() => 'принято', (e) => String(e))`);
		t.check('контейнер с неверным id не сохраняется', /Некорректный список контейнеров/.test(badId), badId);
		let s = await api(`w.problet.setSettings({ containers: [{ id: 'work1', name: 'Работа', color: 'red' }, { id: 'home2', name: 'Дом', color: 'nocolor' }] })`);
		t.check('контейнеры сохраняются, неизвестный цвет становится синим', JSON.stringify(s.containers) === JSON.stringify([{ id: 'work1', name: 'Работа', color: 'red' }, { id: 'home2', name: 'Дом', color: 'blue' }]), s.containers);
		api = await settingsApi();
		const rows = await b.fe(`(() => { const list = d.getElementById('container-list'); return { rows: [...list.querySelectorAll('.data-row .what input[type=text]')].map((x) => x.value), empty: d.getElementById('container-empty').classList.contains('hidden') }; })()`);
		t.check('в настройках список контейнеров', JSON.stringify(rows.rows) === '["Работа","Дом"]' && rows.empty, rows);

		// Обычная вкладка ставит свою куку
		await b.go(base + '/a?plain=1', 1200);
		const plainId = await activeId();
		const plain = await b.page((u) => u.includes('/a?plain=1'));
		await plain.ev(`document.cookie = 'who=plain; path=/'`);
		// Вкладка в контейнере «Работа»: команда из настроек открывает новую вкладку в нём
		const tabsBefore = (await b.st()).tabs.length;
		await inSettings(`w.problet.containerOpen('work1')`);
		await t.sleep(300);
		const st1 = await b.st();
		t.check('вкладка в контейнере открылась', st1.tabs.length === tabsBefore + 1, st1);
		await b.go(base + '/a?work=1', 1200);
		const workId = await activeId();
		const mark = await tabEl(`({ contained: el.classList.contains('contained'), color: el.style.getPropertyValue('--container'), mark: !!el.querySelector('.cont svg'), title: el.title, tip: (el.querySelector('.cont') || {}).title })`);
		t.check('у вкладки цветная метка контейнера и его название в подсказке', mark.contained && mark.color === '#ef5b5b' && mark.mark && / — Работа$/.test(mark.title) && mark.tip === 'Контейнер: Работа', mark);
		const work = await b.page((u) => u.includes('/a?work=1'));
		const workCookie = await work.ev(`document.cookie`);
		t.check('в контейнере не видно куки обычной вкладки', !workCookie.includes('who=plain'), workCookie);
		await work.ev(`document.cookie = 'who=work; path=/'; localStorage.setItem('k', 'work')`);
		t.check('обычная вкладка не видит куку контейнера', (await plain.ev(`document.cookie`)) === 'who=plain', await plain.ev(`document.cookie`));
		t.check('и хранилище у контейнера своё', (await plain.ev(`localStorage.getItem('k')`)) === null);

		// Ссылка из вкладки контейнера открывается в том же контейнере
		await work.ev(`(() => { const a = document.createElement('a'); a.href = '/b?fromwork=1'; a.target = '_blank'; document.body.append(a); a.click(); })()`);
		await t.sleep(1500);
		const child = await b.page((u) => u.includes('/b?fromwork=1'), 6000).catch(() => null);
		t.check('ссылка из вкладки контейнера открывается в том же контейнере', !!child && (await child.ev(`document.cookie`)) === 'who=work', child && await child.ev(`document.cookie`));
		if (child) child.close();
		const childMark = await b.tb.ev(`(() => { const el = [...document.querySelectorAll('#tabs .tab')].find((x) => x.title.startsWith('B')); return el ? { contained: el.classList.contains('contained'), title: el.title } : null; })()`);
		t.check('и с той же меткой на вкладке', !!childMark && childMark.contained && / — Работа$/.test(childMark.title), childMark);

		// Второй контейнер: снова своё
		await inSettings(`w.problet.containerOpen('home2')`);
		await t.sleep(300);
		await b.go(base + '/a?home=1', 1200);
		const home = await b.page((u) => u.includes('/a?home=1'));
		t.check('во втором контейнере куки свои', (await home.ev(`document.cookie`)) === '', await home.ev(`document.cookie`));
		home.close();

		// Переименование видно на вкладке, удаление закрывает вкладки и стирает куки
		await inSettings(`w.problet.setSettings({ containers: [{ id: 'work1', name: 'Офис', color: 'green' }, { id: 'home2', name: 'Дом', color: 'blue' }] })`);
		await t.sleep(500);
		const titles = (await b.st()).tabs;
		t.check('новое название контейнера сразу на вкладках', titles.filter((x) => / — Офис$/.test(x)).length === 2, titles);
		const tabsWithWork = titles.length;
		await inSettings(`w.problet.containerRemove('work1')`);
		await t.sleep(500);
		const afterRemove = await b.st();
		t.check('удаление контейнера закрывает его вкладки', afterRemove.tabs.length === tabsWithWork - 2 && !afterRemove.tabs.some((x) => / — Офис$/.test(x)), afterRemove.tabs);
		s = await inSettings(`w.problet.getSettings()`);
		t.check('и убирает его из списка', s.settings.containers.length === 1 && s.settings.containers[0].id === 'home2', s.settings.containers);
		await inSettings(`w.problet.setSettings({ containers: [{ id: 'home2', name: 'Дом', color: 'blue' }, { id: 'work1', name: 'Работа', color: 'red' }] }).then(() => w.problet.containerOpen('work1'))`);
		await t.sleep(300);
		await b.go(base + '/a?again=1', 1200);
		const again = await b.page((u) => u.includes('/a?again=1'));
		t.check('куки удалённого контейнера стёрты', (await again.ev(`document.cookie`)) === '', await again.ev(`document.cookie`));
		again.close();
		await focus(plainId);
		t.check('у обычной вкладки кука на месте', (await plain.ev(`document.cookie`)) === 'who=plain', await plain.ev(`document.cookie`));
		plain.close();
		const unknown = await inSettings(`w.problet.containerOpen('nope99').then(() => 'открыто', (e) => String(e))`);
		t.check('несуществующий контейнер не открывается', /не найден/.test(unknown), unknown);
		t.check('вкладка удалённого контейнера закрыта', workId !== await activeId());

		// ---------- Веб-панели ----------
		const badPanel = await inSettings(`w.problet.setSettings({ webPanels: [{ id: 'p1aaa', url: 'problet://history/', title: 'x' }] }).then(() => 'принято', (e) => String(e))`);
		t.check('веб-панель только для http и https', /http:\/\/ или https:\/\//.test(badPanel), badPanel);
		await b.go(base + '/a?main=1', 1200);
		const mainId = await activeId();
		const mainPage = await b.page((u) => u.includes('/a?main=1'));
		const width0 = await mainPage.ev(`innerWidth`);
		s = await inSettings(`w.problet.setSettings({ webPanels: [{ id: 'chat01', url: ${JSON.stringify(other + '/b?panel=1')}, title: 'Чат' }], webPanelSide: 'left', webPanelWidth: '360' })`);
		t.check('веб-панель сохраняется', s.webPanels.length === 1 && s.webPanels[0].title === 'Чат', s.webPanels);
		const panelRows = await inSettings(`[...d.getElementById('webpanel-list').querySelectorAll('.data-row input[type=text]')].map((x) => x.value)`);
		t.check('в настройках список веб-панелей', panelRows.includes('Чат'), panelRows);
		await focus(mainId);
		await run('cb:webpanel1', 1500);
		const panel = await b.page((u) => u.includes('/b?panel=1'), 6000).catch(() => null);
		t.check('команда «Показать или скрыть веб-панель» открывает сайт панели', !!panel, (await b.targets()).map((x) => x.url));
		const width1 = await mainPage.ev(`innerWidth`);
		t.check('страница становится уже на ширину панели', width0 - width1 >= 350 && width0 - width1 <= 370, { width0, width1 });
		if (panel) {
			const pw = await panel.ev(`({ w: innerWidth, problet: typeof window.problet })`);
			t.check('панель шириной 360 px и без доступа к API браузера', Math.abs(pw.w - 360) <= 2 && pw.problet === 'undefined', pw);
		}
		await inSettings(`w.problet.setSettings({ webPanelSide: 'right', webPanelWidth: '300' })`);
		await focus(mainId);
		await t.sleep(400);
		const width2 = await mainPage.ev(`innerWidth`);
		t.check('ширина панели меняется в настройках', width0 - width2 >= 290 && width0 - width2 <= 310, { width0, width2 });
		await run('cb:webpanel1', 900);
		const width3 = await mainPage.ev(`innerWidth`);
		t.check('та же команда скрывает панель, страница снова во всю ширину', width3 === width0, { width0, width3 });
		await run('cb:webpanel1', 900);
		t.check('и показывает снова', (await mainPage.ev(`innerWidth`)) < width0);
		await inSettings(`w.problet.setSettings({ webPanels: [] })`);
		await focus(mainId);
		await t.sleep(400);
		t.check('удалённая веб-панель исчезает, страница во всю ширину', (await mainPage.ev(`innerWidth`)) === width0, await mainPage.ev(`innerWidth`));
		mainPage.close();

		// ---------- Автообновление ----------
		// Пункт в меню вкладки: меню системное, по нему ходим клавишами (нужны xdotool и оконный менеджер)
		if (process.platform === 'linux' && env.has('xdotool') && env.has('openbox')) {
			await b.go(base + '/find?refresh=1', 1500);
			const countHits = () => t.server.hits.filter((u) => u === '/find?refresh=1').length;
			const h0 = countHits();
			await b.activate();
			await b.tb.ev(`document.querySelector('#tabs .tab.active').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
			await t.sleep(800);
			// Закрепить, Открыть закрытую вкладку (выше уже закрывали), Дублировать, Обновить, Звук, Автообновление
			const toRefresh = ['Down', 'Down', 'Down', 'Down', 'Down', 'Down', 'Right'];
			for (const k of [...toRefresh, 'Down', 'Return']) {
				b.x('key', k);
				await t.sleep(250);
			}
			await t.sleep(600);
			const tip = await tabEl(`(el.querySelector('.refresh') || {}).title || ''`);
			t.check('у вкладки с автообновлением значок таймера и интервал в подсказке', tip === 'Автообновление: каждые 10 секунд', tip);
			await t.sleep(11500);
			const h1 = countHits();
			t.check('страница обновилась сама через 10 секунд', h1 > h0, { h0, h1 });
			await b.tb.ev(`document.querySelector('#tabs .tab.active').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
			await t.sleep(800);
			for (const k of [...toRefresh, 'Return']) {
				b.x('key', k);
				await t.sleep(250);
			}
			await t.sleep(600);
			const off = await tabEl(`!!el.querySelector('.refresh')`);
			const h2 = countHits();
			await t.sleep(11000);
			t.check('«Выключено» убирает автообновление', !off && countHits() === h2, { off, h2, now: countHits() });
		} else {
			t.check('автообновление: проверка меню пропущена (нет xdotool или openbox)', true);
		}

		t.check('без ошибок в консоли', b.errors.length === 0, b.errors);

		// ---------- Контейнер после перезапуска ----------
		// Вкладка восстанавливается в своём контейнере, а его куки хранятся на диске
		await inSettings(`w.problet.setSettings({ startup: 'session' }).then(() => w.problet.containerOpen('work1'))`);
		await t.sleep(300);
		await b.go(base + '/a?persist=1', 1200);
		const keep = await b.page((u) => u.includes('/a?persist=1'));
		await keep.ev(`document.cookie = 'keep=1; path=/; max-age=3600'`);
		keep.close();
		await b.quit();
		const b2 = await t.browser({ keep: true });
		await t.sleep(2500);
		const restored = await b2.tb.ev(`(() => { const el = [...document.querySelectorAll('#tabs .tab')].find((x) => / — Работа$/.test(x.title)); return el ? { id: Number(el.dataset.id), contained: el.classList.contains('contained') } : null; })()`);
		t.check('после перезапуска вкладка снова в своём контейнере', !!restored && restored.contained, await b2.st());
		if (restored) {
			await b2.tb.ev(`problet.activateTab(${restored.id})`);
			await t.sleep(1500);
			const kp = await b2.page((u) => u.includes('/a?persist=1'), 8000).catch(() => null);
			const cookie = kp ? await kp.ev(`document.cookie`) : '';
			t.check('и куки контейнера сохранились', cookie.includes('keep=1') && !cookie.includes('who=plain'), cookie);
			if (kp) kp.close();
		}
		t.check('без ошибок в консоли после перезапуска', b2.errors.length === 0, b2.errors);
	},
};
