// Problet Share (вкладку видят другие: приглашённые и по ссылке, с разрешения хоста — управляют ей) и новости с сервера.
// Сервер тестовый (tests/lib/shareserver.js), договор тот же, что у сервера Problet
const path = require('path');
const fs = require('fs');
const { connect, waitFor } = require('../lib/browser');
const shareSrv = require('../lib/shareserver');

const NEWS = (word) => '<!doctype html><html><head><meta charset="utf-8"><style>h1{color:var(--accent)}</style></head><body>'
	+ '<section lang="ru"><h1>' + word + '</h1><a href="https://example.com/">ссылка</a></section>'
	+ '<section lang="en"><h1>Hello</h1></section><script>document.title = "скрипт"</script></body></html>';

module.exports = {
	title: 'Problet Share и новости',
	gui: true,
	async run(t) {
		const root = path.join(__dirname, '..', '..');
		const { cursorCode, NAMED } = require(path.join(root, 'share.js'));
		t.check('курсоры гостей: код для страницы собирается, пустой список их убирает', /attachShadow\(\{ mode: 'closed' \}\)/.test(cursorCode([{ id: 1, x: 0.5, y: 0.5, name: 'A', color: '#f00' }])) && /\(\[\]\)$/.test(cursorCode([])));
		t.check('клавиши гостя переводятся в коды Electron', NAMED.Enter === 'Enter' && NAMED.ArrowLeft === 'Left' && NAMED[' '] === 'Space');

		const srv = await shareSrv.start();
		const base = t.server.base;
		try {
			// ---------- Новости ----------
			srv.setNews(NEWS('Привет'));
			const newsEnv = { ...t.env, PROBLET_SYNC_URL: srv.url, PROBLET_NEWS_URL: srv.url + 'news', PROBLET_NEWS_FIRST: '300', PROBLET_NEWS_EVERY: '1500' };
			const n = await t.browser({ profile: 'news', env: newsEnv });
			const onNews = async () => /\/news/.test((await n.st()).src || '');
			await waitFor(onNews, 8000).catch(() => null);
			t.check('первые новости открываются вкладкой problet://news', await onNews(), await n.st());
			const doc = await waitFor(() => n.fe(`d.getElementById('news').srcdoc`), 5000).catch(() => '');
			t.check('показан язык интерфейса, другой язык убран', /Привет/.test(doc) && !/Hello/.test(doc), doc.slice(0, 300));
			t.check('скрипты из новостей вырезаны', !/<script/i.test(doc));
			t.check('новостям переданы акцентные цвета браузера', /--accent:\s*[^;"]+/.test(doc) && /--on-accent:/.test(doc), doc.slice(0, 300));
			t.check('ссылки в новостях открываются новой вкладкой', /<base target="_blank">/.test(doc));
			t.check('iframe новостей без скриптов и без доступа к браузеру', await n.fe(`(() => { const f = d.getElementById('news'); return f.sandbox.contains('allow-popups') && !f.sandbox.contains('allow-scripts') && !f.sandbox.contains('allow-same-origin'); })()`));
			const copy = path.join(n.dir, 'news.html');
			t.check('копия новостей лежит в папке данных, а не в кеше', fs.existsSync(copy) && fs.readFileSync(copy, 'utf8') === NEWS('Привет'));
			await n.go('problet://history/', 800);
			const tabsBefore = (await n.st()).tabs.length;
			await t.sleep(3500);
			const same = await n.st();
			t.check('те же новости второй раз не показываются', !/\/news/.test(same.src || '') && same.tabs.length === tabsBefore, same);
			srv.setNews(NEWS('Новость два'));
			await waitFor(onNews, 6000).catch(() => null);
			const doc2 = await waitFor(async () => { const s = await n.fe(`d.getElementById('news').srcdoc`); return /Новость два/.test(s) && s; }, 5000).catch(() => '');
			t.check('изменённые новости показываются снова', await onNews() && /Новость два/.test(doc2), { st: await n.st(), doc: String(await n.fe(`d.getElementById('news').srcdoc`).catch((e) => e)).slice(0, 200) });
			await n.go('problet://settings/', 800);
			await n.fe(`w.problet.setSettings({ language: 'en' })`);
			await n.go('problet://news/', 1200);
			const docEn = await waitFor(async () => { const s = await n.fe(`d.getElementById('news').srcdoc`); return /Hello/.test(s) && s; }, 5000).catch(() => '');
			t.check('с английским интерфейсом — английский блок', /Hello/.test(docEn) && !/Новость два/.test(docEn), docEn.slice(0, 300));
			srv.setNews(null);
			await n.close();

			// ---------- Problet Share ----------
			const env = { ...t.env, PROBLET_SYNC_URL: srv.url, PROBLET_SHARE_EVERY: '120' };
			const h = await t.browser({ profile: 'host', env });
			const g = await t.browser({ profile: 'guest', env });
			for (const [b, nick] of [[h, 'Anna_1'], [g, 'Boris_1']]) {
				await b.go('problet://settings/', 800);
				await b.fe(`w.problet.setSettings({ customButtons: [{ id: 'cb:share0001', name: 'Share', type: 'action', value: 'share' }, { id: 'cb:devtools01', name: 'DevTools', type: 'action', value: 'devtools' }] })`);
				await b.fe(`w.problet.syncRegister(${JSON.stringify(nick)}, 'password-1', 'password-1')`);
			}
			const panelOf = async (b) => {
				await b.tb.ev(`problet.customButton('cb:share0001')`);
				await t.sleep(600);
				const p = await connect(await b.find((x) => /problet:\/\/share\//.test(x.url), 6000));
				await waitFor(() => p.ev(`!document.getElementById('main').hidden || !document.getElementById('out').hidden || !document.getElementById('invbox').hidden`), 5000);
				return p;
			};

			const shut = async (q) => {
				await q.ev(`problet.panelClose()`).catch(() => null);
				q.close();
				await t.sleep(400);
			};

			// Внутреннюю страницу показать нельзя
			let p = await panelOf(h);
			t.check('страницу браузера показать нельзя: окошко объясняет почему', await p.ev(`!document.getElementById('why').hidden && document.getElementById('form').hidden`), await p.ev(`document.getElementById('why').textContent`));
			await shut(p);
			await h.go(base + '/share', 1500);
			p = await panelOf(h);
			const shown = await p.ev(`document.getElementById('url').textContent`);
			t.check('окошко Share показывает открытую страницу', shown === base + '/share', shown);
			await p.ev(`(() => { const d = document; d.getElementById('link').checked = true; d.getElementById('interact').checked = true; d.getElementById('users').value = 'Boris_1'; d.getElementById('form').requestSubmit(); })()`);
			const link = await waitFor(() => p.ev(`document.getElementById('linkbox').hidden ? '' : document.getElementById('linkurl').value`), 6000).catch(() => '');
			t.check('сессия началась, есть ссылка на неё', /\/s\/[A-Za-z0-9_-]{12}#.+/.test(link) && link.startsWith(srv.url), link);
			t.check('после начала кнопки «Сохранить» и «Остановить»', await p.ev(`document.getElementById('go').textContent === 'Сохранить' && !document.getElementById('stop').hidden`));
			await shut(p);
			const sess = [...srv.shares.values()][0];
			t.check('сервер получил название, адрес и приглашённых', !!sess && sess.title === 'Общая' && sess.url === base + '/share' && sess.users.has('boris_1') && sess.link && sess.interact, sess && { title: sess.title, url: sess.url });
			await waitFor(() => sess.frames > 0, 6000).catch(() => null);
			t.check('хост отправляет кадры страницы', sess.frames > 0);
			t.check('кнопка Share на панели подсвечена', await h.tb.ev(`document.getElementById('share').classList.contains('active')`));

			// Приглашённый гость: приглашение приходит в окошко, «Смотреть» открывает вкладку гостя
			let gp = await panelOf(g);
			const inv = await waitFor(() => gp.ev(`document.getElementById('invbox').hidden ? '' : document.getElementById('invites').textContent`), 8000).catch(() => '');
			t.check('гостю пришло приглашение от хоста', /Anna_1/.test(inv), inv);
			await gp.ev(`document.querySelector('#invites button').click()`);
			await shut(gp);
			await waitFor(async () => /\/shareview/.test((await g.st()).src || ''), 6000).catch(() => null);
			await waitFor(() => g.fe(`!d.getElementById('frame').hidden && d.getElementById('frame').naturalWidth > 0`), 8000).catch(() => null);
			const gst = await g.st();
			t.check('у гостя открылась вкладка с кадром страницы хоста', /\/shareview/.test(gst.src || '') && await g.fe(`d.getElementById('frame').naturalWidth > 0`), { gst, msg: await g.fe(`d.getElementById('msg').textContent`), calls: srv.calls.filter((c) => /share/.test(c)).slice(-8), err: g.stderr().slice(-1500) });
			t.check('в адресной строке гостя адрес хоста, и её не поменять', gst.addr === base + '/share' && await g.tb.ev(`document.getElementById('address').readOnly`), gst.addr);
			const head = await g.fe(`({ host: d.getElementById('host').textContent, mode: d.getElementById('mode').textContent, title: d.getElementById('ptitle').textContent })`);
			t.check('гость видит хоста, название и что может управлять', head.host === 'Anna_1' && head.title === 'Общая' && head.mode === 'Можно управлять', head);
			await waitFor(() => sess.viewers.size === 1, 3000).catch(() => null);
			p = await panelOf(h);
			const watching = await waitFor(() => p.ev(`document.getElementById('guestsbox').hidden ? '' : document.getElementById('guests').textContent`), 4000).catch(() => '');
			t.check('хост видит, кто смотрит', /Boris_1/.test(watching), watching);
			await shut(p);

			// Гость управляет: щелчок по кнопке и текст в поле ввода
			const hp = await h.page((u) => u === base + '/share', 6000);
			const at = (x, y) => `(() => { const img = d.getElementById('frame'); const r = img.getBoundingClientRect(); const o = { clientX: r.left + r.width * ${x}, clientY: r.top + r.height * ${y}, bubbles: true, button: 0, pointerId: 1 }; for (const t of ['pointermove', 'pointerdown', 'pointerup']) img.dispatchEvent(new w.PointerEvent(t, o)); })()`;
			await g.fe(at(0.25, 0.5));
			await waitFor(() => hp.ev(`document.getElementById('btn').dataset.n === '1'`), 4000).catch(() => null);
			t.check('щелчок гостя нажимает кнопку на странице хоста', await hp.ev(`document.getElementById('btn').dataset.n`) === '1', srv.inputs.slice(-4));
			const cursor = await waitFor(() => hp.ev(`!!document.querySelector('problet-share-cursors')`), 3000).catch(() => false);
			t.check('на странице хоста появился курсор гостя', cursor);
			t.check('курсор гостя не виден скриптам страницы (закрытый shadow root)', await hp.ev(`document.querySelector('problet-share-cursors').shadowRoot === null`));
			await g.fe(at(0.75, 0.45));
			await t.sleep(300);
			await g.fe(`(() => { const s = d.getElementById('stage'); for (const k of ['П', 'р', 'и']) { s.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true })); s.dispatchEvent(new w.KeyboardEvent('keyup', { key: k, bubbles: true })); } })()`);
			await waitFor(() => hp.ev(`document.getElementById('in').value === 'При'`), 4000).catch(() => null);
			t.check('клавиши гостя печатают в поле хоста', await hp.ev(`document.getElementById('in').value`) === 'При', await hp.ev(`document.getElementById('in').value`));
			await g.fe(`(() => { const s = d.getElementById('stage'); s.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true })); s.dispatchEvent(new w.KeyboardEvent('keyup', { key: 'Backspace', bubbles: true })); })()`);
			await waitFor(() => hp.ev(`document.getElementById('in').value === 'Пр'`), 4000).catch(() => null);
			t.check('Backspace гостя стирает у хоста', await hp.ev(`document.getElementById('in').value`) === 'Пр');

			// Гостю нельзя: менять адрес, открывать DevTools
			await g.tb.ev(`problet.go(${JSON.stringify(base + '/b')})`);
			await t.sleep(1200);
			t.check('адрес вкладки гостя не меняется', /\/shareview/.test((await g.st()).src || ''), await g.st());
			const devBefore = (await g.targets()).filter((x) => /^devtools:/.test(x.url)).length;
			await g.tb.ev(`problet.customButton('cb:devtools01')`);
			await t.sleep(1500);
			t.check('DevTools у вкладки гостя не открываются', (await g.targets()).filter((x) => /^devtools:/.test(x.url)).length === devBefore);

			// Хост может перейти на другую страницу, не выключая Share: гость видит новый адрес
			await h.tb.ev(`problet.go(${JSON.stringify(base + '/a')})`);
			await waitFor(async () => (await g.st()).addr === base + '/a', 6000).catch(() => null);
			t.check('хост сменил страницу — у гостя новый адрес и название', (await g.st()).addr === base + '/a' && await g.fe(`d.getElementById('ptitle').textContent`) === 'A', (await g.st()).addr);
			const devHost = (await h.targets()).filter((x) => /^devtools:/.test(x.url)).length;
			await h.tb.ev(`problet.customButton('cb:devtools01')`);
			await waitFor(async () => (await h.targets()).filter((x) => /^devtools:/.test(x.url)).length > devHost, 5000).catch(() => null);
			t.check('хост открывает DevTools, и Share продолжается', (await h.targets()).filter((x) => /^devtools:/.test(x.url)).length > devHost && srv.shares.has(sess.id));
			await h.tb.ev(`problet.customButton('cb:devtools01')`);
			await t.sleep(600);

			// Гость по ссылке, без аккаунта: ссылка открывается вкладкой гостя
			const c = await t.browser({ profile: 'link', env });
			await c.go(link, 1500);
			await waitFor(async () => /\/shareview/.test((await c.st()).src || ''), 6000).catch(() => null);
			await waitFor(() => c.fe(`d.getElementById('frame').naturalWidth > 0`), 8000).catch(() => null);
			t.check('ссылка Share открывается вкладкой гостя, кадр виден без аккаунта', /\/shareview/.test((await c.st()).src || '') && await c.fe(`d.getElementById('frame').naturalWidth > 0`), await c.st());
			const cst = await c.st();
			t.check('у гостя по ссылке адрес хоста, и его не поменять', cst.addr === base + '/a' && await c.tb.ev(`document.getElementById('address').readOnly`), cst.addr);
			t.check('ключ ссылки не остаётся в адресе вкладки', !/#/.test((await c.st()).src || ''), (await c.st()).src);
			await h.go(base + '/share', 1200);
			p = await panelOf(h);
			await p.ev(`(() => { const d = document; d.getElementById('link').checked = false; d.getElementById('form').requestSubmit(); })()`);
			const cut = await waitFor(() => c.fe(`d.getElementById('msg').hidden ? '' : d.getElementById('msg').textContent`), 6000).catch(() => '');
			t.check('выключили доступ по ссылке — гость по ссылке отключён', cut === 'Хост закрыл тебе доступ', cut);
			t.check('приглашённый гость при этом остался', await g.fe(`d.getElementById('msg').hidden`));

			// Остановка
			await p.ev(`document.getElementById('stop').click()`);
			await shut(p);
			const ended = await waitFor(() => g.fe(`d.getElementById('msg').hidden ? '' : d.getElementById('msg').textContent`), 6000).catch(() => '');
			t.check('хост остановил Share — гость видит, что показ выключен', ended === 'Хост выключил показ вкладки', ended);
			t.check('сессии на сервере больше нет, кнопка не подсвечена', srv.shares.size === 0 && !(await h.tb.ev(`document.getElementById('share').classList.contains('active')`)));
			await waitFor(() => hp.ev(`!document.querySelector('problet-share-cursors')`), 3000).catch(() => null);
			t.check('курсоры гостей со страницы хоста убраны', await hp.ev(`!document.querySelector('problet-share-cursors')`));
			hp.close();
			t.check('без ошибок в консоли страниц', !h.errors.length && !g.errors.length && !c.errors.length, [...h.errors, ...g.errors, ...c.errors].slice(0, 4));
		} finally {
			srv.close();
		}
	},
};
