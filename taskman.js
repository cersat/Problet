// Диспетчер задач (problet://tasks): сколько памяти и процессора занимает каждый процесс браузера и кто в нём живёт.
// Память и процессор система считает на процесс. Если в одном процессе несколько вкладок или расширений, делить цифру между ними
// было бы выдумкой: показываем одну строку и перечисляем всех. Кто где живёт, известно от Chromium (pid страниц, рамок и фоновых скриптов)
const { app, webContents } = require('electron');
const fs = require('fs');

const STALE_MS = 15000; // процессор считается от прошлого опроса; если он был давно, цифра ничего не значит

let lastAt = 0;

// Своя память процесса в КБ, без общей с другими (код Chromium иначе посчитался бы в каждой строке заново).
// Windows отдаёт её сразу, на Linux она в /proc, на macOS есть только вся занятая
function memoryOf(p) {
	if (process.platform === 'linux') {
		try {
			const st = fs.readFileSync('/proc/' + p.pid + '/status', 'utf8');
			const kb = (name) => Number((new RegExp('^' + name + ':\\s+(\\d+)', 'm').exec(st) || [])[1]) || 0;
			const own = kb('RssAnon') + kb('VmSwap');
			if (own) return own;
		} catch (e) { /* процесс уже закрылся */ }
	}
	return p.memory.privateBytes || p.memory.workingSetSize;
}

// Номер, который Chromium даёт процессу страниц: по нему узнаётся процесс фонового скрипта без единой страницы. Виден только на Linux
function clientId(pid) {
	if (process.platform !== 'linux') return 0;
	try {
		return Number((/--renderer-client-id=(\d+)/.exec(fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8')) || [])[1]) || 0;
	} catch (e) {
		return 0;
	}
}

const hostOf = (url) => {
	try {
		return new URL(url).host;
	} catch (e) {
		return '';
	}
};

// ctx: { describe(wc) → { kind, title, … } для страницы, ui() → то, что нарисовано в окне панели, extension(id), addon(id) → название,
//        sessions() → сессии, где искать фоновые скрипты, idle() → { extensions, addons, tabs } — все включённые и выгруженные }
function snapshot(ctx) {
	const metrics = app.getAppMetrics();
	const fresh = Date.now() - lastAt < STALE_MS;
	lastAt = Date.now();
	const owners = new Map(); // pid → [{ kind, title, sub, tab }]
	const pidOf = new Map(); // номер процесса у Chromium → pid
	const alive = new Set(); // id расширений и аддонов, у которых процесс нашёлся
	const claim = (pid, who) => {
		if (!pid) return;
		if (!owners.has(pid)) owners.set(pid, []);
		const list = owners.get(pid);
		if (!list.some((x) => x.kind === who.kind && x.title === who.title && x.tab === who.tab)) list.push(who);
		if (who.id) alive.add(who.id);
	};
	const byUrl = (url) => {
		const m = /^(chrome-extension|problet-addon):\/\/([^/]+)/.exec(url || '');
		if (!m) return null;
		return m[1] === 'chrome-extension' ? { kind: 'extension', id: m[2], title: ctx.extension(m[2]) } : { kind: 'addon', id: m[2], title: ctx.addon(m[2]) };
	};

	for (const wc of webContents.getAllWebContents()) {
		if (wc.isDestroyed()) continue;
		const pid = wc.getOSProcessId();
		if (!pid) continue; // выгруженная вкладка: страницы, а значит и процесса, нет
		pidOf.set(wc.getProcessId(), pid);
		const list = ctx.describe(wc) || [byUrl(wc.getURL()) || { kind: 'window', title: 'Окошко Problet', own: true }];
		for (const who of list) claim(pid, who);
		// Рамки чужих сайтов внутри страницы (видео, реклама, вход) Chromium держит в отдельных процессах
		let frames = [];
		try {
			frames = wc.mainFrame.framesInSubtree;
		} catch (e) { /* страница как раз меняется */ }
		for (const f of frames) {
			try {
				const fp = f.osProcessId;
				if (!fp) continue;
				pidOf.set(f.processId, fp);
				if (fp !== pid) claim(fp, byUrl(f.url) || { kind: 'frame', title: hostOf(f.url) || f.url.slice(0, 80), sub: list[0].title });
			} catch (e) { /* рамка уже ушла */ }
		}
	}

	// Фоновые скрипты расширений и сайтов
	const lost = [];
	const workers = [];
	for (const ses of ctx.sessions()) {
		for (const w of Object.values(ses.serviceWorkers.getAllRunning())) workers.push({ process: w.renderProcessId, who: byUrl(w.scope) || { kind: 'worker', title: hostOf(w.scope) } });
	}
	const free = metrics.filter((p) => p.type === 'Tab' && !owners.has(p.pid));
	for (const p of free) {
		const id = clientId(p.pid);
		if (id) pidOf.set(id, p.pid);
	}
	for (const w of workers) {
		const pid = pidOf.get(w.process);
		if (pid) claim(pid, w.who);
		else if (!lost.some((x) => x.kind === w.who.kind && x.title === w.who.title)) lost.push(w.who);
	}
	const unknown = metrics.filter((p) => p.type === 'Tab' && !owners.has(p.pid));

	const own = (kind, title) => [{ kind, title, own: true }];
	const rows = metrics.map((p) => {
		let who = owners.get(p.pid);
		let guess = false;
		if (!who && p.type === 'Browser') who = own('main', 'Problet: главный процесс');
		else if (!who && p.type === 'GPU') who = own('service', 'Рисование страниц (видеокарта)');
		else if (!who && p.type === 'Utility') who = [/network/i.test(p.serviceName || p.name || '') ? own('service', 'Сеть')[0] : /audio/i.test(p.serviceName || p.name || '') ? own('service', 'Звук')[0] : /storage/i.test(p.serviceName || p.name || '') ? own('service', 'Хранилище сайтов')[0] : { kind: 'service', title: p.name || p.serviceName || 'Utility' }];
		else if (!who && p.type === 'Tab') {
			// Чей это процесс, точно не известно: честно говорим, кто это может быть
			guess = lost.length > 0;
			who = guess ? lost : own('service', 'Запасной процесс для новой вкладки');
		} else if (!who) who = [{ kind: 'service', title: p.name || p.type }];
		return { pid: p.pid, memory: memoryOf(p), cpu: fresh ? p.cpu.percentCPUUsage : null, who, guess };
	});
	for (const w of unknown.length ? lost : []) if (w.id) alive.add(w.id);
	const idle = ctx.idle();
	return {
		rows,
		privateMemory: process.platform !== 'darwin',
		// Своего процесса сейчас нет: спят, работают только внутри страниц или выгружены
		idle: { extensions: idle.extensions.filter((x) => !alive.has(x.id)).map((x) => x.name), addons: idle.addons.filter((x) => !alive.has(x.id)).map((x) => x.name), tabs: idle.tabs },
	};
}

module.exports = { snapshot };
