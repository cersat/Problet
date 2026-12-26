// Диспетчер задач: память и процессор по процессам, кто в каком процессе живёт (по настоящим pid), общие процессы, аддоны и расширения
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Диспетчер задач: вкладки, рамки, расширения, аддоны, процессор',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const put = (dir, files) => {
			for (const [name, body] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
				fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
			}
		};
		// Аддон с фоном и аддон без него, расширение с фоновым скриптом
		const addons = path.join(t.dir, 'profile', 'addons');
		const ext = path.join(t.dir, 'ext');
		put(ext, { 'manifest.json': { manifest_version: 3, name: 'Расширение с фоном', version: '1.0', background: { service_worker: 'sw.js' } }, 'sw.js': 'self.x = 1; setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 5000);' });
		const b0 = await t.browser();
		await b0.close();
		put(path.join(addons, 'bg-one'), { 'addon.json': { id: 'bg-one', name: 'Аддон с фоном', version: '1.0.0', background: 'bg.js' }, 'bg.js': 'window.ok = 1;' });
		put(path.join(addons, 'no-bg'), { 'addon.json': { id: 'no-bg', name: 'Аддон без фона', version: '1.0.0', content: [{ matches: ['*://*/*'], js: ['c.js'] }] }, 'c.js': 'window.y = 1;' });
		const b = await t.browser({ keep: true, env: { ...t.env, PROBLET_TEST_EXT_DIR: ext } });
		await b.go('problet://settings/', 900);
		await b.fe(`w.problet.extAdd()`);
		await b.newTab(base + '/a?busy', 1200);
		const busy = await b.page((u) => u.endsWith('/a?busy'));
		await b.newTab(base + '/b?frame', 1200);
		const framed = await b.page((u) => u.endsWith('/b?frame'));
		await framed.ev(`(() => { const f = document.createElement('iframe'); f.src = ${JSON.stringify(base.replace('127.0.0.1', 'localhost') + '/a')}; document.body.append(f); })()`);
		await busy.ev(`(() => { window.wk = new Worker(URL.createObjectURL(new Blob(['for (;;);']))); return 1; })()`);
		await b.newTab('problet://history/', 700);
		await b.newTab('problet://tasks/', 4000);

		const data = await b.fe(`w.problet.taskList()`);
		const find = (pred) => data.rows.find((r) => r.who.some(pred));
		const tabA = find((w) => w.kind === 'tab' && w.title === 'A');
		const tabB = find((w) => w.kind === 'tab' && w.title === 'B');
		t.check('у каждой вкладки сайта своя строка с памятью', tabA && tabB && tabA.pid !== tabB.pid && tabA.memory > 5000 && tabB.memory > 5000, data.rows);
		// Одно ядро занято целиком: из N ядер это 100/N процентов
		const core = 100 / require('os').cpus().length;
		t.check('загруженная вкладка ест процессор, соседняя нет, цифра — доля от всех ядер', tabA.cpu > core * 0.4 && tabA.cpu < core * 1.3 && tabB.cpu < core * 0.2, { a: tabA.cpu, b: tabB.cpu });
		if (process.platform === 'linux') {
			const real = Number(/RssAnon:\s+(\d+)/.exec(fs.readFileSync('/proc/' + tabB.pid + '/status', 'utf8'))[1]);
			t.check('память — та, что показывает система (своя, без общей)', Math.abs(real - tabB.memory) < Math.max(4000, real * 0.2), { real, shown: tabB.memory });
			const kinds = data.rows.filter((r) => r.who.some((w) => w.kind === 'tab' || w.kind === 'ui')).map((r) => fs.readFileSync('/proc/' + r.pid + '/cmdline', 'utf8').includes('--type=renderer'));
			t.check('pid вкладок — настоящие процессы страниц', kinds.length >= 3 && kinds.every(Boolean), kinds);
		}
		const frame = find((w) => w.kind === 'frame' && w.title.startsWith('localhost'));
		t.check('рамка чужого сайта в своём процессе названа отдельно, с названием вкладки', frame && frame.pid !== tabB.pid && frame.who[0].sub === 'B', frame);
		const ui = find((w) => w.kind === 'ui');
		t.check('встроенные страницы делят процесс с интерфейсом: одна строка, все перечислены', ui && ['История', 'Диспетчер задач'].every((n) => ui.who.some((w) => w.kind === 'tab' && w.title === n)), ui);
		const addon = find((w) => w.kind === 'addon');
		t.check('аддон с фоном — своя строка с названием', addon && addon.who.some((w) => w.title === 'Аддон с фоном') && addon.memory > 0, data.rows.map((r) => r.who.map((w) => w.title)));
		const extension = find((w) => w.kind === 'extension');
		t.check('расширение с фоновым скриптом найдено по процессу, а не угадано', extension && extension.who.some((w) => w.title === 'Расширение с фоном') && (process.platform !== 'linux' || !extension.guess), { extension, idle: data.idle });
		t.check('аддон без фона назван среди тех, у кого своего процесса нет', data.idle.addons.join() === 'Аддон без фона', data.idle);
		t.check('главный процесс и видеокарта тоже в списке, каждый pid один раз', find((w) => w.kind === 'main') && new Set(data.rows.map((r) => r.pid)).size === data.rows.length);

		// Страница
		const page = await b.fe(`({ total: d.getElementById('total').textContent, rows: [...d.querySelectorAll('#list .task')].map((x) => ({ pid: Number(x.dataset.pid), text: x.innerText, mem: x.children[1].textContent, cpu: x.children[2].textContent })) })`);
		t.check('на странице итог и строки с цифрами', /^Всего: [\d.]+ [МГ]Б · [\d.]+%$/.test(page.total) && page.rows.length >= 6 && page.rows.every((r) => /^[\d.]+ [МГ]Б$/.test(r.mem) && /^[\d.]+%$/.test(r.cpu)), page);
		t.check('у общего процесса так и написано', page.rows.find((r) => r.pid === ui.pid).text.includes('Общий процесс, цифры на всех'), page.rows.find((r) => r.pid === ui.pid));
		const nums = page.rows.map((r) => parseFloat(r.mem) * (/ГБ/.test(r.mem) ? 1024 : 1));
		t.check('по умолчанию сверху самые тяжёлые по памяти', nums.every((n, i) => !i || nums[i - 1] >= n), nums);
		await b.fe(`d.getElementById('by-cpu').click()`);
		await t.sleep(300);
		const first = await b.fe(`Number(d.querySelector('#list .task').dataset.pid)`);
		t.check('сортировка по процессору: загруженная вкладка наверху', first === tabA.pid, { first, want: tabA.pid });
		await b.fe(`[...d.querySelectorAll('#list a.name')].find((x) => x.textContent === 'B').click()`);
		await t.sleep(800);
		t.check('нажатие на вкладку переходит на неё', (await b.st()).active.startsWith('B'), await b.st());

		// Закрытая вкладка исчезает вместе с процессом
		await b.tb.ev(`problet.closeTab(Number(document.querySelector('#tabs .tab.active').dataset.id))`);
		await b.go('problet://tasks/', 3500);
		const later = await b.fe(`w.problet.taskList()`);
		t.check('закрытой вкладки в списке больше нет', !later.rows.some((r) => r.who.some((w) => w.title === 'B' || w.sub === 'B')), later.rows.map((r) => r.who.map((w) => w.title)));
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
		busy.close();
		framed.close();
	},
};
