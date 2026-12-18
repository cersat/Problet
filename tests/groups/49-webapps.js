// Веб-приложения: данные и ярлыки (webapps.js), установка сайта из браузера, отдельное окно приложения,
// ссылки на чужие сайты — во вкладки браузера, запуск ярлыком (вторым запуском и с нуля), окно браузера прячется, пока открыты приложения,
// список в настройках: переименование и удаление
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { connect, waitFor } = require('../lib/browser');
const { root } = require('../lib/env');

// Exec из .desktop обратно в аргументы: сначала общее для строк экранирование, потом кавычки
function parseExec(line) {
	const text = line.replace(/\\\\/g, '\\').replace(/%%/g, '%');
	const out = [];
	const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
	let m;
	while ((m = re.exec(text))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]);
	return out;
}

module.exports = {
	title: 'Веб-приложения: установка сайта отдельным окном с ярлыком',
	gui: true,
	async run(t) {
		// ---------- Данные и ярлыки без браузера ----------
		const wa = require(path.join(root, 'webapps.js'));
		const udata = path.join(t.dir, 'unit');
		fs.rmSync(udata, { recursive: true, force: true });
		wa.init(udata);
		t.check('сайт: поддомены — тот же сайт, зоны вида co.uk учитываются', wa.siteOf('https://mail.example.com/x') === 'example.com' && wa.siteOf('https://a.b.co.uk/') === 'b.co.uk' && wa.siteOf('http://127.0.0.1:8080/') === '127.0.0.1');
		let refused = '';
		try { wa.add({ name: 'x', url: 'file:///etc/passwd' }); } catch (e) { refused = e.message; }
		t.check('установить можно только сайт по http(s)', /только сайт/.test(refused), refused);
		const png = Buffer.from('89504e470d0a1a0a', 'hex');
		const a = wa.add({ name: 'Почта: "тест" / 1', url: 'https://mail.example.com/inbox', png });
		t.check('приложение добавляется с id и значком', /^[a-z0-9]{12}$/.test(a.id) && fs.existsSync(wa.iconPath(a)) && wa.list().length === 1, a);
		t.check('свой сайт в окне приложения, чужой — нет', wa.inScope(a, 'https://example.com/settings') && !wa.inScope(a, 'https://example.org/') && !wa.inScope(a, 'mailto:x@example.com'));
		const dataHome = path.join(t.dir, 'unit-share');
		const desk = path.join(t.dir, 'unit-desktop');
		const made = wa.createShortcuts(a, { exe: '/opt/My Apps/$problet', pre: ['/src dir'], post: ['--user-data-dir=/tmp/p 1'] }, { platform: 'linux', dataHome, desktopDir: desk });
		const menuFile = path.join(dataHome, 'applications', 'problet-app-' + a.id + '.desktop');
		const text = fs.existsSync(menuFile) ? fs.readFileSync(menuFile, 'utf8') : '';
		const exec = parseExec(((/^Exec=(.*)$/m.exec(text) || [])[1]) || '');
		t.check('ярлык в меню: название, значок, Exec с --problet-app первым после исходников', /^Name=Почта: "тест" \/ 1$/m.test(text) && /^Icon=\/.*problet-app-[a-z0-9]+\.png$/m.test(text) && exec.join('|') === ['/opt/My Apps/$problet', '/src dir', '--problet-app=' + a.id, '--user-data-dir=/tmp/p 1'].join('|'), { text, exec });
		const onDesk = fs.existsSync(desk) ? fs.readdirSync(desk) : [];
		t.check('ярлык на рабочем столе с безопасным именем файла', onDesk.length === 1 && !/[/"]/.test(onDesk[0]) && onDesk[0].endsWith('.desktop'), onDesk);
		t.check('сделанные ярлыки запоминаются', wa.get(a.id).shortcuts.length === made.length && made.length === 3, made);
		const ico = wa.icoFromPngs([{ size: 256, data: png }, { size: 16, data: png }]);
		t.check('ICO для Windows: заголовок и две картинки PNG', ico.readUInt16LE(2) === 1 && ico.readUInt16LE(4) === 2 && ico[6] === 0 && ico[22] === 16 && ico.readUInt32LE(6 + 12) === 38, ico.subarray(0, 38).toString('hex'));
		t.check('параметр запуска --problet-app читается, чужое отбрасывается', wa.appArg(['x', '--problet-app=' + a.id]) === a.id && wa.appArg(['--problet-app=../../etc']) === '' && wa.appArg(['--app=' + a.id]) === '');
		wa.remove(a.id);
		t.check('удаление убирает ярлыки и значок', !fs.existsSync(menuFile) && !fs.readdirSync(desk).length && !fs.existsSync(wa.iconPath(a)) && wa.list().length === 0);

		// ---------- В браузере ----------
		const base = t.server.base;
		const share = t.env.XDG_DATA_HOME;
		const b = await t.browser({});
		const dir = b.dir;
		const apps = () => {
			try { return JSON.parse(fs.readFileSync(path.join(dir, 'webapps', 'apps.json'), 'utf8')); } catch (e) { return []; }
		};
		const key = async (combo, ms = 700, w) => {
			if (w) b.x('windowactivate', '--sync', w);
			else await b.activate();
			await t.sleep(200);
			b.x('key', '--clearmodifiers', combo);
			await t.sleep(ms);
		};
		const visible = (name) => b.x('search', '--onlyvisible', '--name', name).split('\n').filter(Boolean);

		await b.go(base + '/app', 1500);
		await key('ctrl+k', 1000);
		const pal = await connect(await b.find((x) => /palette\.html$/.test(x.url), 6000));
		await pal.ev(`(() => { const q = document.getElementById('q'); q.value = 'установить сайт'; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
		await t.sleep(500);
		await pal.ev(`document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
		pal.close();
		const appTarget = await b.find((x) => x.type === 'page' && x.url === base + '/app?start=1', 15000).catch(() => null);
		t.check('команда палитры ставит сайт и открывает окно приложения с адресом из манифеста', !!appTarget, (await b.targets()).map((x) => x.url));
		const list = apps();
		const app = list[0] || {};
		t.check('приложение записано: название из манифеста', list.length === 1 && app.name === 'Тестапп' && app.url === base + '/app?start=1', list);
		const icon = path.join(dir, 'webapps', app.id + '.png');
		const iconSize = fs.existsSync(icon) ? fs.readFileSync(icon).readUInt32BE(16) : 0;
		t.check('значок сайта сохранён картинкой 256×256', iconSize === 256, iconSize);
		const menuEntry = path.join(share, 'applications', 'problet-app-' + app.id + '.desktop');
		const entry = fs.existsSync(menuEntry) ? fs.readFileSync(menuEntry, 'utf8') : '';
		const argv = parseExec(((/^Exec=(.*)$/m.exec(entry) || [])[1]) || '');
		t.check('ярлык в меню программ запускает это приложение в этом профиле', /^Name=Тестапп$/m.test(entry) && argv.includes('--problet-app=' + app.id) && argv.includes('--user-data-dir=' + dir), { entry, argv });
		await waitFor(() => visible('Тестапп').length > 0, 5000);
		const appWin = visible('Тестапп')[0];
		t.check('окно приложения называется по приложению', !!appWin, b.x('search', '--name', 'Тестапп'));
		t.check('во вкладках браузера окна приложения нет', !(await b.st()).tabs.some((x) => /Тестапп/.test(x)), await b.st());

		const ap = await connect(appTarget);
		// Свой сайт остаётся в окне, чужой открывается вкладкой браузера
		await ap.ev(`document.getElementById('in').click()`);
		await t.sleep(1200);
		const inside = (await b.targets()).find((x) => x.id === appTarget.id);
		t.check('ссылка на свой сайт открывается в окне приложения', inside && inside.url === base + '/a', inside);
		await ap.ev('history.back()');
		await t.sleep(1200);
		const tabsBefore = (await b.st()).tabs.length;
		await ap.ev(`document.getElementById('out').click()`);
		await t.sleep(1500);
		const outTab = (await b.targets()).find((x) => x.type === 'page' && /^http:\/\/localhost:\d+\/b$/.test(x.url) && x.id !== appTarget.id);
		const still = (await b.targets()).find((x) => x.id === appTarget.id);
		t.check('ссылка на чужой сайт открывается вкладкой в браузере, окно приложения остаётся', !!outTab && (await b.st()).tabs.length === tabsBefore + 1 && still && still.url === base + '/app?start=1', { tabs: (await b.st()).tabs, still });
		await ap.ev(`document.getElementById('blank').click()`);
		await t.sleep(1500);
		t.check('target=_blank тоже уходит во вкладку браузера', (await b.st()).tabs.length === tabsBefore + 2, (await b.st()).tabs);

		// Повторная установка того же сайта не делает второго приложения
		await b.go(base + '/app', 1200);
		await key('ctrl+k', 900);
		const pal2 = await connect(await b.find((x) => /palette\.html$/.test(x.url), 6000));
		await pal2.ev(`(() => { const q = document.getElementById('q'); q.value = 'тестапп'; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
		await t.sleep(500);
		const rows = await pal2.ev(`[...document.querySelectorAll('#list .group, #list .row')].map((e) => e.textContent.trim())`);
		t.check('палитра находит установленное приложение', rows.includes('Веб-приложения') && rows.some((x) => /^Тестапп/.test(x)), rows);
		await key('Escape', 400);
		pal2.close();

		// Закрытие окна приложения не трогает браузер; ярлык открывает его снова вторым запуском
		await key('ctrl+w', 1200, appWin);
		t.check('Ctrl+W закрывает окно приложения, браузер работает', visible('Тестапп').length === 0 && b.proc.exitCode === null);
		const second = spawn(argv[0], [...argv.slice(1), '--no-sandbox'], { env: { ...b.env }, stdio: 'ignore' });
		const back = await b.find((x) => x.type === 'page' && x.url === base + '/app?start=1', 15000).catch(() => null);
		t.check('ярлык при запущенном браузере открывает окно приложения', !!back && await waitFor(() => visible('Тестапп').length > 0, 5000));
		await waitFor(() => second.exitCode !== null, 8000);
		t.check('второй запуск сам завершается', second.exitCode !== null, second.exitCode);

		// Окно браузера закрывается, пока открыто приложение: браузер прячется, а с последним приложением выходит
		b.tb.ev('problet.winClose()').catch(() => {});
		await t.sleep(1500);
		t.check('закрытое окно браузера прячется, приложение работает', b.proc.exitCode === null && visible('Тестапп').length > 0 && !visible('— Problet$|^Problet$').length, visible('Problet'));
		await key('ctrl+w', 300, visible('Тестапп')[0]);
		await waitFor(() => b.proc.exitCode !== null, 10000);
		t.check('без окон браузер выходит', b.proc.exitCode !== null, b.proc.exitCode);
		await b.close();

		// Запуск с нуля ярлыком: сразу окно приложения, окно браузера не показывается
		const c = await t.browser({ keep: true, args: ['--problet-app=' + app.id] });
		const solo = await c.find((x) => x.type === 'page' && x.url === base + '/app?start=1', 15000).catch(() => null);
		t.check('ярлык при закрытом браузере открывает только приложение', !!solo && await waitFor(() => c.x('search', '--onlyvisible', '--name', 'Тестапп').trim(), 5000) && !c.x('search', '--onlyvisible', '--name', '— Problet$|^Problet$').trim());
		if (solo) {
			const sp = await connect(solo);
			await sp.ev(`document.getElementById('out').click()`);
			await t.sleep(2000);
			const shownMain = c.x('search', '--onlyvisible', '--name', '— Problet$|^Problet$').trim();
			const urls = (await c.targets()).map((x) => x.url);
			t.check('ссылка из приложения показывает окно браузера с вкладкой', !!shownMain && urls.some((u) => /^http:\/\/localhost:\d+\/b$/.test(u)), { shownMain, urls, st: await c.st() });
			sp.close();
		}

		// Настройки: список, переименование, удаление
		await c.go('problet://settings/');
		const cat = await c.fe(`[...d.querySelectorAll('main > section')].findIndex((s) => s.id === 'webapps')`);
		await c.go('problet://settings/?cat=' + cat);
		await t.sleep(600);
		const row = await c.fe(`[...d.querySelectorAll('#webapp-list .data-row')].map((r) => ({ name: r.querySelector('input').value, url: r.querySelector('.what span').textContent, img: !!r.querySelector('.ico img'), shown: r.offsetParent !== null }))`);
		t.check('раздел «Веб-приложения» показывает приложение со значком', row.length === 1 && row[0].name === 'Тестапп' && row[0].url === base + '/app?start=1' && row[0].img && row[0].shown, row);
		await c.fe(`(() => { const i = d.querySelector('#webapp-list input'); i.value = 'Почтовик'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
		await t.sleep(1200);
		const renamed = fs.existsSync(menuEntry) ? fs.readFileSync(menuEntry, 'utf8') : '';
		t.check('переименование меняет название, ярлык и заголовок окна', ((JSON.parse(fs.readFileSync(path.join(dir, 'webapps', 'apps.json'), 'utf8'))[0] || {}).name === 'Почтовик') && /^Name=Почтовик$/m.test(renamed) && !!c.x('search', '--name', 'Почтовик').trim(), renamed);
		await c.fe(`d.querySelector('#webapp-list button.danger').click()`);
		await t.sleep(1500);
		const left = await c.fe(`({ rows: d.querySelectorAll('#webapp-list .data-row').length, empty: !d.getElementById('webapp-empty').classList.contains('hidden') })`);
		t.check('удаление: окно закрыто, ярлыка и записи нет, в настройках пусто', !fs.existsSync(menuEntry) && JSON.parse(fs.readFileSync(path.join(dir, 'webapps', 'apps.json'), 'utf8')).length === 0 && !(await c.targets()).some((x) => x.url === base + '/app?start=1') && left.rows === 0 && left.empty, left);
		t.check('ошибок на внутренних страницах нет', c.errors.length === 0, c.errors);
		await c.close();
	},
};
