// Ключи запуска: --focus (окно на передний план, второй запуск выходит сразу), --terminal-folder <папка> (терминал в папке,
// относительные пути от папки вызова), --terminal <команда> (команда в новом терминале), быстрый путь команды problet через inbox
// и кнопка «Терминал» на панелях
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ELECTRON } = require('../lib/browser');
const root = path.join(__dirname, '..', '..');
const cli = require(path.join(root, 'cli.js'));
const desktop = require(path.join(root, 'desktop.js'));

// Второй запуск с тем же профилем: сколько он живёт и с каким кодом выходит
function second(b, args, cwd, env) {
	return new Promise((resolve) => {
		const t0 = Date.now();
		const p = spawn(ELECTRON, [root, '--no-sandbox', '--user-data-dir=' + b.dir, ...args], { cwd, env: { ...env, DISPLAY: b.env.DISPLAY }, stdio: ['ignore', 'pipe', 'pipe'] });
		let err = '';
		p.stderr.on('data', (d) => { err += d; });
		const timer = setTimeout(() => p.kill('SIGKILL'), 30000);
		p.on('exit', (code) => {
			clearTimeout(timer);
			resolve({ code, ms: Date.now() - t0, err: err.slice(-300) });
		});
	});
}

module.exports = {
	title: 'Ключи --focus, --terminal-folder, --terminal и кнопка «Терминал»',
	gui: true,
	async run(t) {
		// ---------- Разбор ключей ----------
		let c = cli.parse(['--terminal-folder', 'proj', 'https://a.example', '--focus']);
		t.check('значение --terminal-folder не считается адресом', c.terminal && c.folder === 'proj' && c.focus && c.rest.join() === 'https://a.example', c);
		c = cli.parse(['--terminal-folder=..', '--terminal', 'ls -la']);
		t.check('--terminal-folder=папка и команда одним аргументом', c.folder === '..' && c.command === 'ls -la' && !c.rest.length, c);
		c = cli.parse(['--terminal', 'echo', 'a b', "it's"], 'linux');
		t.check('несколько слов после --terminal склеиваются с кавычками', c.command === "echo 'a b' 'it'\\''s'", c.command);
		c = cli.parse(['--terminal', 'echo', 'a b'], 'win32');
		t.check('на Windows слово с пробелом берётся в двойные кавычки', c.command === 'echo "a b"', c.command);
		c = cli.parse(['--terminal']);
		t.check('--terminal без команды просто открывает терминал', c.terminal && c.command === '' && c.folder === null, c);
		t.check('папка: «.», относительный путь и абсолютный', cli.folderOf({ folder: '.' }, '/a/b', '/h') === '/a/b' && cli.folderOf({ folder: '../c' }, '/a/b', '/h') === '/a/c' && cli.folderOf({ folder: '/x' }, '/a/b', '/h') === '/x' && cli.folderOf({ folder: null }, '/a/b', '/h') === '/a/b' && cli.folderOf({ folder: null }, '', '/h') === '/h');

		// ---------- Скрипт команды problet ----------
		const home = path.join(t.dir, 'home');
		desktop.installCommand('/bin/false', home, 'linux', {}, path.join(t.dir, 'ud'));
		const script = path.join(home, '.local', 'bin', 'problet');
		const text = fs.readFileSync(script, 'utf8');
		t.check('скрипт команды знает путь к inbox и проверяется оболочкой', text.includes(path.join(t.dir, 'ud', 'inbox')) && spawnSync('sh', ['-n', script]).status === 0);
		desktop.installCommand('/bin/false', home, 'linux', {});
		t.check('без папки профиля быстрого пути нет', !fs.readFileSync(script, 'utf8').includes('inbox'));
		if (process.platform !== 'linux') return;

		// ---------- Первый запуск с --terminal-folder ----------
		const b = await t.browser({ args: ['--terminal-folder', 'tests'] });
		await t.waitFor(async () => /^problet:\/\/terminal\//.test((await b.st()).addr), 10000);
		let st = await b.st();
		const firstDir = path.join(root, 'tests');
		t.check('первый запуск: терминал открыт активной вкладкой в папке относительно папки запуска', st.addr.startsWith('problet://terminal/?p=' + firstDir), st.addr);
		t.check('первый запуск: значение ключа не открылось вкладкой-адресом', !st.tabs.some((x) => /^tests$/.test(x)), st.tabs);
		// Счёт вкладок без обращения к рамкам: рамку, которую трогают до загрузки, прелоад обслуживает пустой, и у страницы нет API
		const count = (br = b) => br.tb.ev(`document.querySelectorAll('#tabs .tab').length`);
		const waitTabs = async (n, br = b) => {
			await t.waitFor(async () => (await count(br)) === n, 8000);
			await t.sleep(1500);
		};
		const live = () => b.fe(`d.getElementById('live').textContent + '\\n' + d.getElementById('hist').textContent`);
		const nameOk = await t.waitFor(() => b.fe(`d.getElementById('name').title`), 6000);
		t.check('оболочка запущена в этой папке', nameOk === firstDir, nameOk);

		// ---------- Второй запуск: --terminal-folder . ----------
		const work = fs.mkdtempSync(path.join(os.tmpdir(), 'problet-cli-'));
		fs.mkdirSync(path.join(work, 'sub dir'));
		let tabs0 = await count();
		let r = await second(b, ['--terminal-folder', '.'], work, t.env);
		t.check('второй запуск выходит сразу и без ошибки', r.code === 0 && r.ms < 4000, r);
		await waitTabs(tabs0 + 1);
		st = await b.st();
		t.check('«.» — папка, где набрана команда, а не папка браузера', st.addr === 'problet://terminal/?p=' + work && st.tabs.length === tabs0 + 1, { addr: st.addr, tabs: st.tabs.length, tabs0 });

		tabs0 = await count();
		r = await second(b, ['--terminal-folder', 'sub dir'], work, t.env);
		await waitTabs(tabs0 + 1);
		st = await b.st();
		t.check('относительный путь с пробелом', r.code === 0 && st.addr === 'problet://terminal/?p=' + path.join(work, 'sub dir'), st.addr);

		// ---------- --terminal <команда> ----------
		tabs0 = await count();
		r = await second(b, ['--terminal', 'pwd; echo cmd$((6*7))'], path.join(work, 'sub dir'), t.env);
		await waitTabs(tabs0 + 1);
		st = await b.st();
		t.check('команда не попадает в адрес вкладки', r.code === 0 && /[?&]run=[0-9a-f]{32}$/.test(st.addr) && !st.addr.includes('cmd'), st.addr);
		let out = await t.waitFor(async () => { const s = await live(); return /cmd42/.test(s) && s; }, 10000);
		t.check('--terminal: команда выполнена в новом терминале, в папке вызова', !!out && out.includes(path.join(work, 'sub dir')), String(out).slice(-400));
		t.check('команда набрана один раз', !!out && (out.match(/echo cmd\$\(\(6\*7\)\)/g) || []).length === 1, String(out).slice(-400));

		tabs0 = await count();
		r = await second(b, ['--terminal-folder', 'tests', '--terminal', 'printf', '%s-%s\\n', 'two words', 'end'], root, t.env);
		await waitTabs(tabs0 + 1);
		out = await t.waitFor(async () => { const s = await live(); return /two words-end/.test(s) && s; }, 10000);
		t.check('--terminal-folder вместе с --terminal: команда из нескольких слов в той папке', !!out && (await b.st()).addr.startsWith('problet://terminal/?p=' + firstDir), String(out).slice(-300));

		// Папки нет: терминал в домашней папке с предупреждением, команда не запускается
		const marker = path.join(work, 'should-not-exist');
		tabs0 = await count();
		await second(b, ['--terminal-folder', 'no-such-folder', '--terminal', 'touch ' + marker], work, t.env);
		await waitTabs(tabs0 + 1);
		out = await t.waitFor(async () => { const s = await live(); return /no-such-folder/.test(s) && s; }, 8000);
		await t.sleep(1500);
		t.check('папки нет: терминал говорит об этом, команда не запущена', !!out && /Команда не запущена/.test(out) && !fs.existsSync(marker), String(out).slice(0, 300));

		// Сессия: после перезапуска команда из старой вкладки не повторяется (номер одноразовый)
		await b.go('problet://terminal/?p=' + encodeURIComponent(work) + '&run=' + 'a'.repeat(32), 2000);
		await t.sleep(1200);
		t.check('чужой или старый номер команды ничего не запускает', !/cmd42/.test(await live()), (await live()).slice(-200));

		// ---------- --focus ----------
		const winId = b.winId();
		const other = spawn('xmessage', ['-geometry', '300x120+40+40', 'other window'], { env: { ...process.env, DISPLAY: b.env.DISPLAY }, stdio: 'ignore' });
		await t.sleep(1200);
		const otherId = b.x('search', '--name', 'xmessage').split('\n').filter(Boolean).pop();
		if (otherId) b.x('windowactivate', '--sync', otherId);
		await t.sleep(500);
		t.check('перед проверкой активно другое окно', !!otherId && b.x('getactivewindow') !== winId, { otherId, active: b.x('getactivewindow') });
		tabs0 = await count();
		r = await second(b, ['--focus'], work, t.env);
		await t.waitFor(() => b.x('getactivewindow') === winId, 4000);
		t.check('--focus: окно Problet стало активным, второй запуск сразу вышел', b.x('getactivewindow') === winId && r.code === 0 && r.ms < 4000, { active: b.x('getactivewindow'), winId, r });
		t.check('--focus не открывает вкладок', (await count()) === tabs0);
		b.x('windowminimize', '--sync', winId);
		await t.sleep(700);
		r = await second(b, ['--focus'], work, t.env);
		await t.waitFor(() => b.x('getactivewindow') === winId, 4000);
		t.check('--focus разворачивает свёрнутое окно', b.x('getactivewindow') === winId, { active: b.x('getactivewindow'), winId });
		// Скорость: второй запуск не грузит браузер. Без ключа замок брался только после загрузки всего main.js
		const times = [];
		for (let i = 0; i < 3; i++) times.push((await second(b, ['--focus'], work, t.env)).ms);
		t.check('второй запуск с --focus укладывается в секунду', Math.min(...times) < 1000, times);

		// ---------- Кнопка «Терминал» на панелях ----------
		await b.go('problet://settings/', 1000);
		const api = (code) => b.fe(code);
		const lay0 = (await api(`w.problet.getSettings()`)).settings.btnLayout;
		let s;
		t.check('по умолчанию кнопки терминала на панелях нет', ![...lay0.tabs, ...lay0.toolbar, ...lay0.bmbar].some((x) => x.startsWith('terminal')), lay0);
		s = await api(`w.problet.setSettings({ btnLayout: ${JSON.stringify({ ...lay0, toolbar: [...lay0.toolbar, 'terminal'], bmbar: [...lay0.bmbar, 'terminal~2'] })} })`);
		t.check('кнопку терминала можно поставить на панели, и не одну', s.btnLayout.toolbar.includes('terminal') && s.btnLayout.bmbar.includes('terminal~2'), s.btnLayout);
		await t.sleep(600);
		const btn = await b.tb.ev(`(() => { const a = document.getElementById('terminal'); const c = document.querySelector('[data-inst="terminal~2"]'); return { shown: !!a && a.offsetParent !== null && document.getElementById('toolbar').contains(a), copy: !!c && document.getElementById('bmbar').contains(c), svg: !!(a && a.querySelector('svg')), title: a && a.title }; })()`);
		t.check('кнопка терминала на панели со значком SVG', btn.shown && btn.copy && btn.svg && btn.title === 'Терминал', btn);
		tabs0 = await count();
		await b.tb.ev(`document.getElementById('terminal').click()`);
		await waitTabs(tabs0 + 1);
		st = await b.st();
		t.check('кнопка открывает новый терминал', st.addr === 'problet://terminal/' && st.tabs.length === tabs0 + 1, { addr: st.addr, n: st.tabs.length, tabs0 });
		await b.tb.ev(`document.querySelector('[data-inst="terminal~2"]').click()`);
		await waitTabs(tabs0 + 2);
		t.check('копия кнопки тоже открывает ещё один терминал', (await count()) === tabs0 + 2);
		const name = await t.waitFor(() => b.fe(`d.getElementById('name').title`), 6000);
		t.check('терминал с кнопки — в домашней папке', name === os.homedir(), name);
		await b.go('problet://settings/', 1500);
		const addCard = await b.fe(`(() => { w.openAdd('toolbar'); const c = d.querySelector('#add-dialog [data-type="terminal"]'); const txt = c ? c.textContent : ''; d.getElementById('add-dialog').close(); return txt; })()`);
		t.check('в меню добавления у кнопки название и описание', addCard.includes('Терминал') && addCard.includes('Открывает новый терминал'), addCard);
		try { other.kill(); } catch (e) { /* уже закрыто */ }
		t.check('в консоли нет ошибок', b.errors.length === 0, b.errors.slice(0, 5));
		await b.quit();

		// ---------- Быстрый путь команды problet (Linux): ключи уходят через inbox, без запуска программы ----------
		const bf = await t.browser({ profile: 'fast', env: { ...t.env, APPIMAGE: path.join(t.dir, 'fake.AppImage') }, settings: { autoUpdate: false } });
		await t.waitFor(() => fs.existsSync(path.join(bf.dir, 'running.pid')), 8000);
		desktop.installCommand('/bin/false', home, 'linux', {}, bf.dir);
		const runScript = (args, cwd) => {
			const t0 = Date.now();
			const res = spawnSync(script, args, { cwd, env: t.env, encoding: 'utf8' });
			return { code: res.status, ms: Date.now() - t0 };
		};
		tabs0 = await count(bf);
		r = runScript(['--terminal-folder', '.'], work);
		await waitTabs(tabs0 + 1, bf);
		st = await bf.st();
		t.check('команда problet --terminal-folder . отдаёт ключ браузеру сама (программу не запускает)', r.code === 0 && r.ms < 500 && st.addr === 'problet://terminal/?p=' + work, { r, addr: st.addr });
		r = runScript(['--terminal', 'echo fast$((2+3))'], work);
		await waitTabs(tabs0 + 2, bf);
		const fastOut = await t.waitFor(async () => { const v = await bf.fe(`d.getElementById('live').textContent`); return /fast5/.test(v) && v; }, 8000);
		t.check('команда problet --terminal через inbox выполняет команду', r.code === 0 && !!fastOut, String(fastOut).slice(-200));
		bf.x('windowminimize', '--sync', bf.winId());
		await t.sleep(600);
		r = runScript(['--focus'], work);
		await t.waitFor(() => bf.x('getactivewindow') === bf.winId(), 4000);
		t.check('команда problet --focus через inbox поднимает окно', r.code === 0 && bf.x('getactivewindow') === bf.winId(), r);
		r = runScript(['--user-data-dir=/nonexistent', '--focus'], work);
		t.check('с другим профилем быстрый путь не используется', r.code === 1, r);
		t.check('в консоли нет ошибок (быстрый путь)', bf.errors.length === 0, bf.errors.slice(0, 5));
		await bf.quit();
		fs.rmSync(work, { recursive: true, force: true });
	},
};
