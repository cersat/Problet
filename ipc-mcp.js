// IPC: MCP — включение, ключ доступа, порт и список последних обращений (раздел настроек «Нейросети (MCP)»)
const { app, clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const mcp = require('./mcp');
const mcpTools = require('./mcp-tools');
const parental = require('./parental');
const containerSites = require('./containersites');

const RECENT = 20; // сколько последних обращений помним (только в памяти)
const WEB = /^(https?|gemini|gopher|sernet):/i;

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	// Ключ лежит отдельно от настроек: настройки попадают в экспорт и синхронизацию, а ключ не должен
	const keyFile = () => path.join(app.getPath('userData'), 'mcp-key');
	let key = '';
	function loadKey() {
		if (key) return key;
		try {
			const saved = fs.readFileSync(keyFile(), 'utf8').trim();
			if (/^[A-Za-z0-9_-]{43}$/.test(saved)) key = saved;
		} catch (e) { /* ключа ещё нет */ }
		return key || newKey();
	}
	function newKey() {
		key = crypto.randomBytes(32).toString('base64url');
		const tmp = keyFile() + '.tmp';
		fs.writeFileSync(tmp, key, { mode: 0o600 });
		fs.renameSync(tmp, keyFile());
		return key;
	}

	const recent = [];
	const live = (t) => !!(t.view && t.view.webContents && !t.view.webContents.isDestroyed());
	const urlOf = (t) => {
		const wc = t.view.webContents;
		const now = wc.getURL();
		return t.pendingUrl || (t.failedUrl && now.startsWith('data:text/html') ? t.failedUrl : now) || t.url || '';
	};
	// Вкладки, которые нейросеть вообще видит: обычные сайты. Инкогнито, Tor, страницы Problet и файлы с диска не видны и не называются
	const open = (t) => live(t) && !t.incognito && !t.tor && !t.hidden && !t.view.virtual && (WEB.test(urlOf(t)) || urlOf(t) === 'about:blank');

	const tools = mcpTools.create({
		settings: () => m.settings(),
		tabs: () => m.tabs.filter(open),
		activeTab: () => m.activeTab(),
		wc: (t) => (live(t) ? t.view.webContents : null),
		urlOf,
		titleOf: (t) => t.customTitle || t.title || '',
		errorOf: (t) => (t.failedUrl && live(t) && t.view.webContents.getURL().startsWith('data:text/html') ? t.failedText || 'the site is not reachable' : ''),
		spaceOf: (t) => (m.spaces.length > 1 ? (m.spaces.find((x) => x.id === t.space) || {}).name || '' : ''),
		open: (url, background) => {
			// В пространстве-инкогнито новые вкладки приватные: нейросеть открывает свою в обычном
			const space = m.spaces.find((x) => x.id === m.currentSpace && !x.incognito) || m.spaces.find((x) => !x.incognito);
			return m.createTab(url, { activate: !background, incognito: false, ...(space ? { space: space.id } : {}) });
		},
		activate: (t) => m.activateTab(t.id),
		onScreen: (t) => m.onScreen(t),
		close: (t) => {
			if (m.tabs.length === 1) m.createTab(m.NEWTAB); // последняя вкладка закрыла бы и браузер
			m.closeTab(t.id);
		},
		wake: (t) => m.wakeTab(t),
		go: (t, url) => { t.view.webContents.loadURL(url).catch(() => {}); },
		step: (t, step) => {
			if (step === 'reload') {
				if (t.failedUrl && t.view.webContents.getURL().startsWith('data:text/html')) t.view.webContents.loadURL(t.failedUrl).catch(() => {});
				else t.view.webContents.reload();
				return true;
			}
			if (!(step === 'back' ? m.canBack(t) : m.canForward(t))) return false;
			(step === 'back' ? m.tabBack : m.tabForward)(t);
			return true;
		},
		isTorUrl: (url) => m.isOnion(url),
		isShareUrl: (url) => !!m.share.linkTarget(url),
		bookmarks: () => {
			const st = store.bookmarksState();
			const names = new Map(st.folders.map((f) => [f.id, f.name]));
			return st.bookmarks.filter((b) => b.folder !== store.HIDDEN_FOLDER && WEB.test(b.url)).map((b) => ({ title: b.title, url: b.url, folder: names.get(b.folder) || '' }));
		},
		addBookmark: (b) => {
			if (store.findBookmarkByUrl(b.url)) return false;
			store.addBookmark({ ...b, folder: store.defaultFolder() });
			m.sendState();
			return true;
		},
		history: (query, max) => (query ? store.searchVisits(query, 1000) : store.visitsList()).filter((v) => WEB.test(v.url)).slice(0, max).map((v) => ({ title: v.title, url: v.url, ...(v.time ? { time: new Date(v.time).toISOString() } : {}) })),
		onCall: (c) => {
			recent.unshift({ tool: c.tool, site: containerSites.cleanHost(c.url), ok: c.ok, time: Date.now() });
			recent.length = Math.min(recent.length, RECENT);
			store.notify('mcp');
		},
	});
	const server = mcp.create({ tools, info: { name: 'problet', title: 'Problet', version: app.getVersion() }, instructions: mcpTools.INSTRUCTIONS, key: () => key, log: m.log });

	let running = ''; // порт, на котором работаем; '' — выключено или не запустилось
	let error = '';
	let wanted = null; // что применяли в последний раз
	// Настройки поменялись или браузер запустился: включить, выключить или переехать на другой порт
	async function apply() {
		const s = m.settings();
		const blocked = parental.isOn();
		const want = s.mcpEnabled && !blocked ? s.mcpPort : '';
		if (want === wanted) return;
		wanted = want;
		server.stop();
		running = '';
		error = '';
		if (want) {
			try {
				loadKey();
				await server.start(Number(want));
				if (wanted === want) running = want;
				m.log('MCP включён на порту', want);
			} catch (e) {
				if (wanted !== want) return;
				error = e.code === 'EADDRINUSE' ? 'Порт ' + want + ' уже занят другой программой. Выбери другой' : e.code === 'EACCES' ? 'Система не даёт открыть порт ' + want + '. Выбери другой' : 'Не получилось включить: ' + (e.message || e);
				m.log('MCP не включился', e);
			}
		}
		store.notify('mcp');
	}

	const address = () => 'http://127.0.0.1:' + m.settings().mcpPort + '/mcp';
	const TEXTS = {
		key: () => loadKey(),
		// Команда для Claude Code: одна строка, подходит и для PowerShell, и для sh
		claude: () => 'claude mcp add --transport http --scope user problet ' + address() + ' --header "Authorization: Bearer ' + loadKey() + '"',
		json: () => JSON.stringify({ mcpServers: { problet: { type: 'http', url: address(), headers: { Authorization: 'Bearer ' + loadKey() } } } }, null, 2),
		// Программы, которые умеют только запускать команду (Claude Desktop): mcp-remote из npm передаёт запросы на адрес
		stdio: () => JSON.stringify({ mcpServers: { problet: { command: 'npx', args: ['-y', 'mcp-remote', address(), '--header', 'Authorization:${PROBLET_KEY}'], env: { PROBLET_KEY: 'Bearer ' + loadKey() } } } }, null, 2),
	};
	m.handle('mcp:state', () => ({ on: m.settings().mcpEnabled, running: !!running, error, parental: parental.isOn(), address: address(), recent }));
	m.handle('mcp:key', () => loadKey());
	m.handle('mcp:new-key', () => {
		newKey();
		server.dropClients();
		return true;
	});
	m.handle('mcp:copy', (what) => {
		if (!Object.hasOwn(TEXTS, String(what))) throw new Error('Неизвестное действие');
		clipboard.writeText(TEXTS[what]());
		return true;
	});

	return {
		apply,
		start: () => {
			apply();
			setInterval(apply, 5000).unref(); // родительский контроль включают и выключают мимо настроек
		},
		stop: () => server.stop(),
	};
};
