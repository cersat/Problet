const { app, BrowserWindow, WebContentsView, ipcMain, protocol, net, dialog, nativeTheme, session, Menu, clipboard, shell, nativeImage, Notification, screen, webContents, powerMonitor, ClipboardItem } = require('electron');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { pathToFileURL, fileURLToPath } = require('url');
const store = require('./store');
const cache = require('./cache');
const adblock = require('./adblock');
const identity = require('./identity');
const netp = require('./netprivacy');
const phish = require('./phish');
const adlists = require('./adlists');
const updater = require('./updater');
const importer = require('./importer');
const extensions = require('./extensions');
const extapi = require('./extapi');
const addons = require('./addons');
const accel = require('./pages/accel');
const paletteSearch = require('./palette-search');
const webapps = require('./webapps');
const pageTranslate = require('./pagetranslate');
const tts = require('./tts');
const ttsEngine = require('./tts-engine');
const vault = require('./vault');
const passcsv = require('./passcsv');
const totp = require('./totp');
const calcEngine = require('./calcengine');
const qrcode = require('./qrcode');
const { themePayload, accentColor, accentList, PRESETS, TINTS, CONTRASTS, UI_SCALES, ICON_WEIGHTS, THEME_KEYS, PALETTES, iconK } = require('./theme');
const headless = require('./headless');
const parental = require('./parental');
const offline = require('./offline');
const i18nMain = require('./i18n-main');
const vtab = require('./vtab');
const gemini = require('./gemini');
const gopher = require('./gopher');
const sernet = require('./sernet');
const torMod = require('./tor');
const shareMod = require('./share');
const newsMod = require('./news');
const cli = require('./cli');
const taskman = require('./taskman');
const containerSites = require('./containersites');
const { tr } = i18nMain;

// Память: молодое поколение кучи V8 в каждом процессе ограничено 2 МБ (по умолчанию растёт до 16). Страницы с большим числом
// недолговечных объектов собирают мусор чаще, зато каждая вкладка занимает заметно меньше (в замерах около 20 МБ на 7 вкладок)
app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=2');

// Родительский контроль: с ним нельзя запускаться с параметрами, которые дают обойти его (управление браузером снаружи, отладчик, режим без окна)
parental.init(app.getPath('appData'), 'Problet');
if (parental.isOn()) {
	const bad = parental.badArgs(process.argv.slice(1).concat(process.execArgv));
	for (const sw of parental.BLOCKED_SWITCHES) if (app.commandLine.hasSwitch(sw) && !bad.some((a) => a.replace(/^-+/, '').split('=')[0].toLowerCase() === sw)) bad.push('--' + sw);
	let inspector = false;
	try {
		inspector = !!require('inspector').url();
		if (inspector) require('inspector').close();
	} catch (e) { /* отладчика нет */ }
	if (inspector && !bad.length) bad.push('--inspect');
	if (bad.length) {
		for (const sw of parental.BLOCKED_SWITCHES) app.commandLine.removeSwitch(sw);
		const text = 'Родительский контроль запрещает запуск с параметрами: ' + bad.join(' ');
		console.error(text);
		if (headless.enabled) process.exit(1);
		app.whenReady().then(() => {
			dialog.showErrorBox('Problet', tr(text));
			app.exit(1);
		});
	}
}

// Портативная установка: данные лежат рядом с программой
if (app.isPackaged) {
	const portableData = require('./portable').dataDir(process.execPath, process.argv);
	if (portableData) {
		fs.mkdirSync(portableData, { recursive: true });
		app.setPath('userData', portableData);
	}
}

// Режим без окна: одноразовый профиль, если папка профиля не задана явно
if (headless.enabled && !process.argv.some((a) => a.startsWith('--user-data-dir='))) {
	const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'problet-headless-'));
	app.setPath('userData', tmpProfile);
	process.on('exit', () => {
		try {
			fs.rmSync(tmpProfile, { recursive: true, force: true });
		} catch (e) { /* не страшно: папка во временных файлах */ }
	});
}

// Язык: перевод меню и диалогов ставится сразу, язык самого Chromium — до запуска приложения
i18nMain.applyChromiumLang();
// Папка кеша: Electron сам выбирает путь кеша (флаг --disk-cache-dir он не слушает), поэтому подменяем папку «Cache» ссылкой на нужную. Делается до запуска Chromium, настройка берётся прямо из файла
try {
	const raw = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'data.json'), 'utf8'));
	const dir = raw && raw.settings && raw.settings.cacheDir;
	const link = path.join(app.getPath('userData'), 'Cache');
	let st = null;
	try {
		st = fs.lstatSync(link);
	} catch (e) { /* кеша ещё нет */ }
	if (typeof dir === 'string' && dir && path.isAbsolute(dir)) {
		fs.mkdirSync(dir, { recursive: true });
		const same = st && st.isSymbolicLink() && path.resolve(fs.readlinkSync(link)) === path.resolve(dir);
		if (!same) {
			if (st && st.isSymbolicLink()) fs.unlinkSync(link);
			else if (st) fs.rmSync(link, { recursive: true, force: true });
			fs.symlinkSync(dir, link, 'junction');
		}
	} else if (st && st.isSymbolicLink()) {
		fs.unlinkSync(link); // вернули стандартную папку: Chromium создаст кеш заново
	}
} catch (e) { /* профиль ещё пустой или папка недоступна: стандартный кеш */ }
i18nMain.install(() => {
	try {
		return store.getSettings().language;
	} catch (e) {
		return 'auto'; // настройки ещё не загружены
	}
});
const curLang = () => i18nMain.lang();

// ---------- Журнал: /tmp/problet/log (на Windows — в папке временных файлов) ----------

const LOG_DIR = path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'problet');
const LOG_FILE = path.join(LOG_DIR, 'log');

function log(...parts) {
	try {
		const text = parts.map((p) => (p instanceof Error ? p.stack || String(p) : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
		fs.mkdirSync(LOG_DIR, { recursive: true });
		try {
			if (fs.statSync(LOG_FILE).size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
		} catch (e) { /* файла ещё нет */ }
		fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + text + '\n');
	} catch (e) { /* журнал не должен ронять браузер */ }
}

// Неожиданная ошибка в главном процессе не должна ронять браузер: пишем её в журнал и работаем дальше (окно с ошибкой показывает boot.js)
const errorwin = require('./errorwin');
const sync = require('./sync');
const support = require('./support');
const passkeys = require('./passkeys');
const permissions = require('./permissions');
const backup = require('./backup');
const uninstall = require('./uninstall');
process.on('uncaughtException', (err) => log('uncaughtException', err));
process.on('unhandledRejection', (err) => log('unhandledRejection', err instanceof Error ? err : String(err)));
// На Linux каждое новое окно (инструменты разработчика, окно ошибки) без своей иконки получает шестерёнку — задаём всем нашу
// В бета-версии иконка с оранжевой надписью beta
const appIcon = () => path.join(__dirname, updater.isBeta() ? 'icon-beta.png' : 'icon.png');
app.on('browser-window-created', (_e, w) => {
	try {
		w.setIcon(appIcon());
	} catch (e) { /* иконка не критична */ }
});
// Стала ли сборка бетой или stable, выясняется при проверке обновлений: тогда иконка меняется и у открытых окон, и в ярлыках Linux
let shownIcon = '';
const ownIcons = new WeakSet(); // окна веб-приложений со своим значком
function refreshIcon() {
	const icon = appIcon();
	if (icon === shownIcon) return;
	const first = !shownIcon;
	shownIcon = icon;
	try {
		if (process.platform === 'darwin') {
			if (!first || updater.isBeta()) app.dock.setIcon(icon); // в самой программе лежит обычная иконка
		} else for (const w of BrowserWindow.getAllWindows()) if (!ownIcons.has(w)) w.setIcon(icon);
		if (process.platform === 'linux' && !headless.enabled) require('./desktop').setLauncherIcon(icon, os.homedir());
	} catch (e) { log('не удалось сменить иконку', e); }
}

// Окно ошибки (errorwin.js) показывается и для своих ошибок, например из showError('Заголовок', текст)
const showError = (title, text) => errorwin.show(title, text);

log('запуск', app.getVersion(), process.platform, process.arch, 'electron', process.versions.electron);
app.on('render-process-gone', (_e, wc, details) => log('render-process-gone', wc && !wc.isDestroyed() ? wc.getURL() : '', details));
app.on('child-process-gone', (_e, details) => log('child-process-gone', details));

const TABBAR_HEIGHT = 36;
const TITLEBAR_HEIGHT = 28;
const TOOLBAR_HEIGHT = 44;
const BMBAR_HEIGHT = 32;
const XBAR_HEIGHT = 32;
const SIDE_WIDTH = 220; // ширина вертикальной панели вкладок
const SIDEBAR_WIDTH = 44; // ширина боковой панели с кнопками
const ROW_HEIGHT = 34;
const POPUP_PADDING = 4;
const MAX_SUGGESTIONS = 7;
// ---------- Общее состояние для модулей ----------
// Модули (bmicons.js и другие) получают этот объект и читают через него то, что живёт в main.js. Чтение ленивое: значение берётся в момент обращения
const m = {
	get takeTermCommand() {
		return takeTermCommand;
	},
	get log() {
		return log;
	},
	get appIcon() {
		return appIcon;
	},
	get iconByOrigin() {
		return iconByOrigin;
	},
	get sendState() {
		return sendState;
	},
	get originOf() {
		return originOf;
	},
	get downloads() {
		return downloads;
	},
	get settings() {
		return settings;
	},
	get notifyDownloads() {
		return notifyDownloads;
	},
	get persistDownloads() {
		return persistDownloads;
	},
	get downloadsView() {
		return downloadsView;
	},
	get isUnfinished() {
		return isUnfinished;
	},
	get pauseDownload() {
		return pauseDownload;
	},
	get resumeDownload() {
		return resumeDownload;
	},
	get cancelDownload() {
		return cancelDownload;
	},
	get retryDownload() {
		return retryDownload;
	},
	get parkDownloads() {
		return parkDownloads;
	},
	get handle() {
		return handle;
	},
	get currentSpace() {
		return currentSpace;
	},
	get spaces() {
		return spaces;
	},
	get spaceActive() {
		return spaceActive;
	},
	get tabs() {
		return tabs;
	},
	get activateTab() {
		return activateTab;
	},
	get closePanel() {
		return closePanel;
	},
	get openSpacesApplet() {
		return openSpacesApplet;
	},
	get spacesState() {
		return spacesState;
	},
	get spacesChanged() {
		return spacesChanged;
	},
	get switchSpace() {
		return switchSpace;
	},
	get cleanSpaceName() {
		return cleanSpaceName;
	},
	get tr() {
		return tr;
	},
	get curLang() {
		return curLang;
	},
	get INTERNAL_PAGES() {
		return INTERNAL_PAGES;
	},
	get NEWTAB() {
		return NEWTAB;
	},
	get win() {
		return win;
	},
	get navigate() {
		return navigate;
	},
	get createTab() {
		return createTab;
	},
	get applySettings() {
		return applySettings;
	},
	get safeMode() {
		return safeMode;
	},
	get setSafeMode() {
		return setSafeMode;
	},
	get activeId() {
		return activeId;
	},
	get senderPageUrl() {
		return senderPageUrl;
	},
	get guard() {
		return guard;
	},
	get permState() {
		return permState;
	},
	get LOG_FILE() {
		return LOG_FILE;
	},
	get profile() {
		return profile;
	},
	get DEBUG_ASK() {
		return DEBUG_ASK;
	},
	get restartApp() {
		return restartApp;
	},
	get sendExtActions() {
		return sendExtActions;
	},
	get incSession() {
		return incSession;
	},
	get activeTab() {
		return activeTab;
	},
	get senderTab() {
		return senderTab;
	},
	get closeTab() {
		return closeTab;
	},
	get wakeTab() {
		return wakeTab;
	},
	get onScreen() {
		return onScreen;
	},
	get canBack() {
		return canBack;
	},
	get canForward() {
		return canForward;
	},
	get tabBack() {
		return tabBack;
	},
	get tabForward() {
		return tabForward;
	},
	get isOnion() {
		return isOnion;
	},
	get shareNotify() {
		return shareNotify;
	},
	get share() {
		return share;
	},
	set currentSpace(v) {
		currentSpace = v;
	},
	set spaces(v) {
		spaces = v;
	},
};

const INTERNAL_PAGES = new Set(['settings', 'bookmarks', 'newtab', 'history', 'downloads', 'passwords', 'version', 'spaces', 'chars', 'insecure', 'phishing', 'blocklist', 'cookies', 'pwsave', 'pwfill', 'files', 'svgedit', 'folder', 'bmstar', 'offline', 'game', 'parental', 'notepad', 'terminal', 'welcome', 'calc', 'tor', 'qr', 'share', 'shareview', 'sharedfolders', 'news', 'tasks']);
const FIND_WIDTH = 390;
const FIND_HEIGHT = 46;
const NEWTAB = 'problet://newtab/';

// Внутренние страницы живут на адресах problet://settings, problet://bookmarks и problet://newtab
protocol.registerSchemesAsPrivileged([
	{ scheme: 'problet', privileges: { standard: true, secure: true, supportFetchAPI: true } },
	{ scheme: 'problet-addon', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }, // страницы аддонов Problet
	// Gemini и Gopher — не «стандартные» схемы: стандартным Electron отрезает порт из адреса (gemini://host:1966/ стал бы host:1965).
	// Ссылки на их страницах всегда полные, их собирает главный процесс, так что относительные адреса Chromium разбирать не нужно
	{ scheme: 'gemini', privileges: { secure: true, supportFetchAPI: true } }, // капсулы Gemini (всегда TLS)
	{ scheme: 'gopher', privileges: { supportFetchAPI: true } },
	{ scheme: 'sernet', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }, // у SerNet портов нет, а сайты обычные: свой origin у каждого имени
]);

let win = null;
let popup = null;
let popupReady = false;
let findView = null;
let paletteView = null;
let findOpen = false;
let findText = '';
const downloads = []; // { id, name, path, url, from, received, total, state, time, item, incognito, tor, container, etag, modified, mime, part }
let quitting = false; // загрузки уже отложены до следующего запуска, их события больше ничего не меняют
let started = false;
let nextTabId = 1;
let activeId = null;
let sessionTimer = null;
const iconByOrigin = new Map(); // известные иконки сайтов, чтобы показать их сразу при начале загрузки
let currentSpace = store.DEFAULT_SPACE;
let spaces = [{ id: store.DEFAULT_SPACE, name: 'Основное' }];
const spaceActive = {}; // последняя активная вкладка каждого пространства
const tabs = []; // { id, view, title, url, icon, loading, pendingUrl, pinned }

// Состояние выпадающего списка подсказок
const sug = { items: [], selected: -1, original: '', x: 0, width: 0 };

const settings = () => store.getSettings();
const bgColor = () => themePayload(settings()).vars['--bg'];
const themeMsg = () => ({ ...themePayload(settings()), lang: curLang() }); // тема и язык уходят в окна одним сообщением
const surfaceColor = () => themePayload(settings()).vars['--surface'];
// Масштаб интерфейса: панели и окошки браузера рисуются крупнее, их размеры в окне умножаются на него
const uiZ = () => themePayload(settings()).scale;
const uiPx = (n) => Math.round(n * uiZ());
// Положение кнопки, которое прислали панели, — в их единицах; в окне оно больше во столько же раз
const uiRect = (r) => (r && Number.isFinite(r.x) && Number.isFinite(r.y) ? { ...r, x: r.x * uiZ(), y: r.y * uiZ(), width: (Number(r.width) || 0) * uiZ(), height: (Number(r.height) || 0) * uiZ() } : r);
function uiZoom(wc) {
	if (wc && !wc.isDestroyed() && Math.abs(wc.getZoomFactor() - uiZ()) > 0.001) wc.setZoomFactor(uiZ());
}
const activeTab = () => tabs.find((t) => t.id === activeId) || null;
const activeContents = () => {
	const t = activeTab();
	return t ? t.view.webContents : null;
};
// Вставка текста в поле с фокусом. В Electron 45 метода wc.insertText нет, поэтому вставляем через фокусный фрейм страницы
function insertTextInto(wc, text) {
	if (!wc || wc.isDestroyed()) return;
	if (typeof wc.insertText === 'function') {
		wc.insertText(text);
		return;
	}
	const run = 'document.execCommand("insertText", false, ' + JSON.stringify(String(text)) + ')';
	// Внутренние страницы (блокнот и др.) живут во вложенном окне панели: вводить надо в том окне, где курсор стоит в поле
	const editing = '(() => { const a = document.activeElement; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName)); })()';
	if (!wc.mainFrame) wc = win.webContents; // у внутренней страницы нет своего окна: она лежит внутри панели браузера
	const frames = (wc.mainFrame && wc.mainFrame.framesInSubtree) || [];
	Promise.all(frames.map((f) => f.executeJavaScript(editing).catch(() => false))).then((found) => {
		const frame = frames.find((f, i) => found[i]) || wc.focusedFrame || wc.mainFrame;
		if (frame) frame.executeJavaScript(run).catch(() => {});
	});
}
const isNewTab = (url) => String(url).startsWith('problet://newtab');

// ---------- Что ввели в адресной строке ----------

// allowRelativeFile — для аргумента командной строки: там `page.html` это файл, а не поиск
function resolveInput(raw, allowRelativeFile, engine) {
	const text = String(raw || '').trim();
	if (!text) return null;
	if (text.startsWith('<')) {
		return { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(text) };
	}
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(data|about|file|view-source):/i.test(text)) {
		return { url: text };
	}
	const looksLikePath = path.isAbsolute(text) || text.startsWith('./') || text.startsWith('../');
	if ((looksLikePath || allowRelativeFile) && fs.existsSync(text)) {
		return { url: pathToFileURL(path.resolve(text)).href };
	}
	if (/^localhost(:\d+)?([/?#]|$)/i.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#]|$)/.test(text)) {
		return { url: 'http://' + text };
	}
	if (/^[^\s/]+\.onion(:\d+)?([/?#].*)?$/i.test(text)) {
		return { url: 'http://' + text }; // у сайтов .onion шифрование даёт сам Tor, https у них редкость
	}
	if (/^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(text)) {
		return { url: 'https://' + text };
	}
	return { url: store.searchUrl(text, engine), search: text };
}

function loadInActive(url) {
	const tab = activeTab();
	if (!tab) return;
	url = share.linkTarget(url) || url; // ссылка Problet Share открывается вкладкой гостя, а не страницей сайта
	hideSuggest();
	if (isOnion(url) && !tab.tor) {
		openTor(url); // адрес .onion открывается только во вкладке Tor
		return;
	}
	tab.pendingUrl = null;
	tab.view.webContents.loadURL(url).catch(() => {});
	focusWc(tab.view.webContents);
}

// История поисковых запросов не пополняется из вкладок инкогнито
function rememberSearch(text, tab) {
	const t = tab === undefined ? activeTab() : tab;
	if (!t || !t.incognito) store.addSearch(text);
}

function tabOfContents(wc) {
	return tabs.find((t) => t.view.webContents === wc) || {};
}

// ---------- Виртуальные вкладки ----------
// Внутренние страницы problet:// рисуются рамками в окне панели (см. vtab.js), а не отдельными страницами со своим процессом.
// Вкладка инкогнито остаётся настоящей страницей: у неё своя сессия, следов в обычной быть не должно

const PAGE_PRELOAD = path.join(__dirname, 'preload-page.js');
let vtBounds = '';
const vfKeys = new Map(); // последний отправленный прямоугольник каждой рамки
const vhost = {
	send: (msg) => {
		if (win && !win.isDestroyed()) win.webContents.send('vt', msg);
	},
	toolbar: () => win.webContents,
	focus: (vc) => {
		if (win && win.isDestroyed()) return; // окно уже закрыто, браузер выходит
		focusWc(win.webContents);
		vhost.send({ op: 'focus', id: vc.id });
	},
	external: (vc, url) => {
		const tab = tabs.find((t) => t.view.webContents === vc);
		if (tab) switchView(tab, url, false);
	},
	// Область страницы в единицах окна панели (у него свой масштаб интерфейса)
	rect: () => {
		const b = pageBounds();
		const z = uiZ();
		return { x: b.x / z, y: b.y / z, width: b.width / z, height: b.height / z };
	},
	bounds: () => {
		const r = vhost.rect();
		const key = JSON.stringify(r);
		if (key === vtBounds) return;
		vtBounds = key;
		vfKeys.clear(); // рамки считают положение от общей области
		vhost.send({ op: 'bounds', ...r });
	},
	// Окно панели уже увеличено масштабом интерфейса, а внутренние страницы раньше его не получали: делим обратно
	// Положение одной рамки внутри общей области страницы; в окне панели единицы масштабированы
	frameBounds: (id, b) => {
		const p = pageBounds();
		const z = uiZ();
		const r = { x: (b.x - p.x) / z, y: (b.y - p.y) / z, width: b.width / z, height: b.height / z };
		const key = id + JSON.stringify(r);
		if (vfKeys.get(id) === key) return;
		vfKeys.set(id, key);
		vhost.send({ op: 'fbounds', id, ...r });
	},
	cssZoom: (level) => Math.pow(1.2, Number(level) || 0) / uiZ(),
	print: (vc, opts, cb) => {
		withGhost(vc, (wc, done) => wc.print(opts, (ok, reason) => {
			done();
			if (cb) cb(ok, reason);
		})).catch((e) => cb && cb(false, String(e.message || e)));
	},
};

// Адрес самой панели (problet://ui/) в обычной странице не открывается никогда: такая вкладка покажет внутреннюю страницу «не найдено»
const isVirtualFor = (tab, url) => (!(tab && tab.incognito) && vtab.isVirtualUrl(url)) || /^problet:\/\/ui([/?#]|$)/i.test(String(url));

// Вкладка внутренней страницы по рамке, из которой пришло событие
function vtabOfFrame(frame) {
	if (!frame || !win || win.isDestroyed()) return null;
	try {
		if (!frame.parent || frame.parent.frameTreeNodeId !== win.webContents.mainFrame.frameTreeNodeId) return null;
		const m = /^vt-(\d+)$/.exec(frame.name);
		if (!m) return null;
		const id = Number(m[1]);
		return tabs.find((t) => t.view.virtual && t.view.webContents.id === id) || null;
	} catch (e) {
		return null;
	}
}

// Вкладка, из которой пришло сообщение: настоящая страница или рамка внутренней
function senderTab(e) {
	return tabs.find((t) => t.view.webContents === e.sender) || (win && e.sender === win.webContents ? vtabOfFrame(e.senderFrame) : null);
}

// Адрес страницы, из которой пришло сообщение, в том виде, в каком его видит человек
function senderPageUrl(e) {
	const f = e.senderFrame;
	if (!f) return '';
	return vtabOfFrame(f) ? vtab.fromFrameUrl(f.url) : f.url;
}

function newRealView(tab) {
	const prefs = { preload: PAGE_PRELOAD, contextIsolation: true, sandbox: true };
	if (tab && tab.tor) prefs.session = torSession();
	else if (tab && tab.incognito) prefs.session = incognitoSession();
	else if (tab && tab.container) prefs.session = containerSession(tab.container);
	const view = new WebContentsView({ webPreferences: prefs });
	if (tab && tab.tor) view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // WebRTC не выдаёт настоящий адрес в обход Tor
	view.setBackgroundColor(bgColor());
	view.setVisible(false);
	if (profile) view.webContents.setUserAgent(profile.userAgent);
	return view;
}

// Слои поверх страниц должны остаться сверху после добавления новой страницы
function raiseLayers() {
	if (findView) win.contentView.addChildView(findView);
	if (popup) win.contentView.addChildView(popup); // подсказки всегда поверх страниц
	if (panel) win.contentView.addChildView(panel);
	if (paletteView) win.contentView.addChildView(paletteView);
}

// Меняем страницу вкладки: настоящая ↔ виртуальная (и при выгрузке)
function swapView(tab, view) {
	const old = tab.view;
	tab.view = view;
	view.setBounds(boundsFor(tab));
	if (!old.virtual) win.contentView.removeChildView(old);
	if (!view.virtual) {
		win.contentView.addChildView(view);
		raiseLayers();
	}
	wireTab(tab);
	if (onScreen(tab)) view.setVisible(true);
	const dying = old.webContents;
	// Боковая панель расширения была привязана к старой странице вкладки: переносим её на новую (расширение узнаёт вкладку по номеру в адресе панели)
	if (sideView && dying && dying.id === sideTab && !view.webContents.isDestroyed()) {
		sideTab = view.webContents.id;
		const u = new URL(sideView.webContents.getURL());
		u.searchParams.set('tabId', String(sideTab));
		sideView.webContents.loadURL(u.href).catch(() => {});
	}
	if (dying && !dying.isDestroyed()) dying.close();
	if (sideView) layout();
}

// История вкладки, которая успела побыть и обычной, и внутренней страницей: куски до и после текущего
function snapshotView(tab) {
	const nav = tab.view.webContents.navigationHistory;
	const entries = nav.getAllEntries().filter((e) => e && e.url && e.url !== 'about:blank');
	if (!entries.length) return null;
	return { virtual: !!tab.view.virtual, entries: nav.getAllEntries(), index: nav.getActiveIndex(), container: tab.container };
}

function switchView(tab, url, toVirtual) {
	if (!tabs.includes(tab)) return;
	const snap = snapshotView(tab);
	if (snap) tab.backSegs.push(snap);
	tab.fwdSegs = [];
	if (!toVirtual) tab.container = wrongContainer(tab, url) || tab.container; // со страницы браузера сразу в контейнер сайта
	swapView(tab, toVirtual ? new vtab.VirtualView(vhost) : newRealView(tab));
	tab.view.webContents.loadURL(url).catch(() => {});
	if (tab.id === activeId) focusWc(tab.view.webContents);
}

function restoreSegment(tab, seg) {
	tab.container = containerOf(seg.container) ? seg.container : ''; // контейнер, в котором была открыта эта часть истории
	swapView(tab, seg.virtual ? new vtab.VirtualView(vhost) : newRealView(tab));
	tab.view.webContents.navigationHistory.restore({ entries: seg.entries, index: seg.index }).catch(() => {});
	if (tab.id === activeId) focusWc(tab.view.webContents);
}

const canBack = (tab) => !!tab && (tab.view.webContents.navigationHistory.canGoBack() || tab.backSegs.length > 0);
const canForward = (tab) => !!tab && (tab.view.webContents.navigationHistory.canGoForward() || tab.fwdSegs.length > 0);

function tabBack(tab) {
	const nav = tab.view.webContents.navigationHistory;
	if (nav.canGoBack()) return nav.goBack();
	if (!tab.backSegs.length) return;
	const seg = tab.backSegs.pop();
	const snap = snapshotView(tab);
	if (snap) tab.fwdSegs.push(snap);
	restoreSegment(tab, seg);
}

function tabForward(tab) {
	const nav = tab.view.webContents.navigationHistory;
	if (nav.canGoForward()) return nav.goForward();
	if (!tab.fwdSegs.length) return;
	const seg = tab.fwdSegs.pop();
	const snap = snapshotView(tab);
	if (snap) tab.backSegs.push(snap);
	restoreSegment(tab, seg);
}

// Печать и снимок всей страницы нужны настоящей странице: для внутренней на время открываем её копию в скрытом окне
const ghosts = new Set(); // скрытые копии внутренних страниц: им тоже можно звать API страниц
async function withGhost(vc, fn) {
	const b = pageBounds();
	// offscreen: скрытое окно иначе может так и не отрисовать кадр, и снимок ждёт вечно
	const ghost = new BrowserWindow({ show: false, width: Math.max(400, b.width), height: Math.max(300, b.height), webPreferences: { preload: PAGE_PRELOAD, contextIsolation: true, sandbox: true, offscreen: true } });
	const gwc = ghost.webContents;
	ghosts.add(gwc);
	const done = () => {
		ghosts.delete(gwc);
		if (!ghost.isDestroyed()) ghost.destroy();
	};
	try {
		await ghost.loadURL(vc.getURL());
		await new Promise((r) => setTimeout(r, 500)); // страница дорисовывает данные из главного процесса
		return await fn(ghost.webContents, done);
	} catch (e) {
		done();
		throw e;
	}
}

function navigate(raw) {
	const r = resolveInput(raw);
	if (!r) return;
	if (r.search) rememberSearch(r.search);
	loadInActive(r.url);
}

function searchFor(text) {
	rememberSearch(text);
	loadInActive(store.searchUrl(text));
}

// ---------- Состояние тулбара и вкладок ----------

// Встроенные страницы тоже можно класть в закладки, кроме служебных: новая вкладка, окошки и предупреждения
const NOT_BOOKMARKABLE = new Set(['newtab', 'qr', 'share', 'shareview', 'bmstar', 'pwsave', 'pwfill', 'insecure', 'phishing']);
function isBookmarkable(url) {
	if (/^(https?|file|gemini|gopher|sernet):\/\//i.test(url)) return true;
	const m = /^problet:\/\/([\w-]+)/i.exec(url || '');
	return !!m && INTERNAL_PAGES.has(m[1].toLowerCase()) && !NOT_BOOKMARKABLE.has(m[1].toLowerCase());
}

function tabTitle(t) {
	if (t.customTitle) return t.customTitle; // переименованная вкладка держит своё имя до закрытия
	if (t.url.startsWith('data:') && t.title.startsWith('data:')) return tr('HTML-страница');
	return t.title;
}

// Значки внутренних страниц (SVG в виде data-адреса, из общего набора иконок); у новой вкладки — значок браузера
const ICONS = require('./pages/icons');
const fm = require('./filemanager');
// страница → значок; толщина линий — из темы («Толщина иконок»), готовые картинки помнятся для каждой толщины
const INTERNAL_ICON_NAMES = { parental: 'lock', cookies: 'lock', files: 'folder', terminal: 'terminal', tasks: 'tasks', sharedfolders: 'folder' };
for (const name of ['settings', 'bookmarks', 'history', 'version', 'passwords', 'downloads', 'offline', 'svgedit', 'spaces', 'game', 'blocklist', 'notepad', 'calc']) INTERNAL_ICON_NAMES[name] = name;
const internalIconCache = new Map();
function internalIconsNow() {
	const w = settings().iconWeight;
	if (!internalIconCache.has(w)) {
		const out = {};
		for (const [page, name] of Object.entries(INTERNAL_ICON_NAMES)) out[page] = ICONS.dataUrl(name, '', Math.round(2 * iconK(w) * 100) / 100);
		internalIconCache.set(w, out);
	}
	return internalIconCache.get(w);
}
let browserIcon = '';

function internalIcon(url) {
	const m = /^problet:\/\/([\w-]+)/.exec(url);
	if (!m) return '';
	if (m[1] === 'newtab') {
		if (!browserIcon) browserIcon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 32 }).toDataURL();
		return browserIcon;
	}
	return internalIconsNow()[m[1]] || '';
}

// Панель вкладок можно растянуть до двойного размера (tabsScale от 1 до 2)
function panelHeight(k) {
	return uiPx(k === 'tabs' ? Math.round(TABBAR_HEIGHT * settings().tabsScale) : k === 'toolbar' ? TOOLBAR_HEIGHT : k === 'extra' ? XBAR_HEIGHT : BMBAR_HEIGHT);
}

const sidebarWidth = () => uiPx(SIDEBAR_WIDTH);

function sideWidth() {
	return uiPx(Math.round(SIDE_WIDTH * settings().tabsScale));
}

// Где что стоит: какие панели над страницей, какие под ней, нужна ли узкая полоса заголовка для кнопок окна.
// Тот же план получает окно с панелями (renderer.js), а высоты и ширины заданы и в style.css
function panelPlan() {
	const s = settings();
	const side = s.tabsPos === 'left' || s.tabsPos === 'right' ? s.tabsPos : '';
	const order = s.panelOrder.filter((k) => (k === 'tabs' ? !side : k === 'extra' ? s.btnLayout.extra.length > 0 : k !== 'bmbar' || s.bookmarksBar));
	const at = order.indexOf('page');
	const before = order.slice(0, at);
	const after = order.slice(at + 1);
	// Кнопки окна на панели вкладок живут в самой верхней полосе: если панель вкладок не первая сверху, для них есть отдельная узкая полоса.
	// Боковая панель вкладок — это и есть их панель: кнопки остаются на ней столбцом, без лишней полосы
	const strip = s.btnLayout.tabs.includes('winctl') && !side && before[0] !== 'tabs';
	const sidebar = s.sidebar === 'left' || s.sidebar === 'right' ? s.sidebar : '';
	return { side, sidebar, before, after, strip };
}

function panelsHeight(list) {
	return list.reduce((n, k) => n + panelHeight(k), 0);
}

// Верхний край панели инструментов в окне; null, если она под страницей
function toolbarTop() {
	const p = panelPlan();
	const at = p.before.indexOf('toolbar');
	if (at < 0) return null;
	return (p.strip ? uiPx(TITLEBAR_HEIGHT) : 0) + panelsHeight(p.before.slice(0, at));
}

const LAYOUT_KEYS = ['tabsPos', 'sidebar', 'bmOnlyIcons', 'bookmarksBar', 'btnLayout', 'btnOptions', 'tabsScale', 'tabsTwoRows', 'tabsAlign'];

function layoutPayload() {
	const s = settings();
	const out = {};
	for (const k of LAYOUT_KEYS) out[k] = s[k];
	out.plan = panelPlan();
	out.tabsTwoRows = s.tabsTwoRows && s.tabsScale >= store.TWO_ROWS_MIN; // выбор сохраняется, а действует, пока панель растянута
	out.arrows = s.arrows;
	out.platform = process.platform;
	out.extButtons = [...extensions.actions(), ...addons.actions()];
	out.customButtons = s.customButtons.map((c) => ({ id: c.id, name: c.name, icon: c.icon, svg: c.svg }));
	out.tabsBase = { row: TABBAR_HEIGHT, side: SIDE_WIDTH };
	out.maximized = !!(win && !win.isDestroyed() && win.isMaximized());
	return out;
}


function sendLayout() {
	if (win && !win.isDestroyed()) win.webContents.send('layout', layoutPayload());
}

ipcMain.on('layout:get', (e) => {
	e.returnValue = layoutPayload();
});

const fromToolbar0 = (e) => !!win && e.sender === win.webContents;
ipcMain.on('newtab-menu', (e) => {
	if (!fromToolbar0(e)) return;
	popupMenu([
		{ label: 'Новая вкладка', click: () => createTab(NEWTAB) },
		{ label: 'Новая вкладка инкогнито', click: () => openIncognito() },
		{ label: 'Новая вкладка Tor', click: () => openTor() },
		...(settings().containers.length ? [containerSubmenu('Новая вкладка в контейнере', '', (id) => openInContainer(NEWTAB, id), false)] : []),
	]);
});
ipcMain.on('win:minimize', (e) => fromToolbar0(e) && win.minimize());
ipcMain.on('win:maximize', (e) => {
	if (!fromToolbar0(e)) return;
	if (win.isMaximized()) win.unmaximize();
	else win.maximize();
});
ipcMain.on('win:close', (e) => fromToolbar0(e) && win.close());

// Панель закладок: папки и закладки целиком, рисует их окно тулбара
function barPayload() {
	const st = store.bookmarksState();
	// Папка «Скрытые» и её закладки на панель не попадают
	return { folders: st.folders.filter((f) => f.id !== store.HIDDEN_FOLDER).map((f) => ({ id: f.id, name: f.name, color: f.color })), bookmarks: st.bookmarks.filter((b) => b.folder !== store.HIDDEN_FOLDER).map((b) => ({ id: b.id, title: b.title, url: b.url, icon: b.icon || internalIcon(b.url), iconTone: b.icon ? b.iconTone : undefined, customIcon: b.customIcon, folder: b.folder })) };
}

function sendBar() {
	if (win && !win.isDestroyed()) win.webContents.send('bar', barPayload());
}

ipcMain.on('bar:get', (e) => {
	e.returnValue = barPayload();
});
// Закладка открывается в текущей вкладке или в новой (если так выбрано в настройках; пустую новую вкладку занимаем сами)
function openBookmarkUrl(url, forceNew) {
	const tab = activeTab();
	const blank = tab && isNewTab(tab.view.webContents.getURL() || tab.url);
	if ((forceNew || settings().bmNewTab) && !blank) createTab(url, { activate: true });
	else {
		// «Не открывать вторую идентичную вкладку»: закладка, открытая в текущей вкладке, тоже не должна дублировать уже открытую
		if (settings().noDuplicateTabs && url) {
			const same = tabs.find((t) => t !== tab && !t.hidden && !t.incognito === !(tab && tab.incognito) && (settings().spacesMerged || t.space === currentSpace) && sameUrl(t.pendingUrl || t.url, url));
			if (same) {
				activateTab(same.id);
				return;
			}
		}
		loadInActive(url);
	}
}

ipcMain.on('bar:open', (e, id, newTab) => {
	if (!fromToolbar0(e)) return;
	const b = store.bookmarksState().bookmarks.find((x) => x.id === id);
	if (!b) return;
	openBookmarkUrl(b.url, newTab);
});
ipcMain.on('bar:menu', (e, id) => {
	if (!fromToolbar0(e)) return;
	const b = store.bookmarksState().bookmarks.find((x) => x.id === id);
	if (!b) return;
	popupMenu([
		{ label: 'Изменить закладку', click: () => createTab('problet://bookmarks/?edit=' + encodeURIComponent(b.id), { activate: true }) },
		{ label: 'Добавить кастомную иконку', click: () => createTab('problet://svgedit/?bm=' + encodeURIComponent(b.id), { activate: true }) },
		{ label: 'Скрыть', click: () => store.hideBookmark(b.id) },
		...addons.menuItems('bookmark', { url: b.url, title: b.title, bookmarkId: b.id }),
		{ type: 'separator' },
		{ label: 'Удалить закладку', click: () => store.removeBookmark(b.id) },
	]);
});
// Папка на панели закладок: нажатие раскрывает её окошко, правая кнопка даёт меню
const folderRect = (rect) => ({ ...(uiRect(rect) || {}), addr: false });
const folderItems = (id) => store.bookmarksState().bookmarks.filter((b) => b.folder === id);
function openFolderAll(id) {
	const items = folderItems(id);
	items.forEach((b, i) => createTab(b.url, { activate: i === 0 }));
}
ipcMain.on('bar:folder', (e, folderId, rect) => {
	if (!fromToolbar0(e) || !store.bookmarksState().folders.some((f) => f.id === folderId)) return;
	openPanel('folder', folderRect(rect), folderId);
});
ipcMain.on('bar:folder-menu', async (e, folderId, rect) => {
	if (!fromToolbar0(e)) return;
	const st = store.bookmarksState();
	const f = st.folders.find((x) => x.id === folderId);
	if (!f) return;
	const count = folderItems(folderId).length;
	popupMenu([
		{ label: 'Открыть', click: () => openPanel('folder', folderRect(rect), folderId) },
		{ label: 'Открыть все в новых вкладках', enabled: count > 0, click: () => openFolderAll(folderId) },
		{ label: 'Открыть в менеджере закладок', click: () => createTab('problet://bookmarks/?folder=' + encodeURIComponent(folderId), { activate: true }) },
		{ type: 'separator' },
		{
			label: 'Цвет',
			submenu: [
				{ label: 'Без цвета', type: 'radio', checked: !f.color, click: () => store.setFolderColor(folderId, '') },
				...st.colors.map((c) => ({ label: c.name, type: 'radio', checked: f.color === c.hex, click: () => store.setFolderColor(folderId, c.hex) })),
			],
		},
		{ type: 'separator' },
		{ label: 'Удалить папку', click: () => removeFolderAsk(folderId) },
	]);
});
// Закладки из удалённой папки остаются, просто без папки
async function removeFolderAsk(id) {
	const f = store.bookmarksState().folders.find((x) => x.id === id);
	if (!f) return;
	const r = await dialog.showMessageBox(win, { type: 'question', message: 'Удалить папку «' + f.name + '»? Закладки из неё останутся без папки.', buttons: ['Удалить', 'Отмена'], defaultId: 1, cancelId: 1 });
	if (r.response !== 0) return;
	store.removeFolder(id);
	closePanel();
}

// Звук вкладки: играет ли страница сейчас и выключен ли у неё звук. У внутренних страниц звука нет
function tabAudio(t) {
	const wc = t.view.virtual ? null : t.view.webContents;
	return { audible: !!wc && !wc.isDestroyed() && wc.isCurrentlyAudible(), muted: !!t.muted };
}

function setTabMuted(tab, muted) {
	tab.muted = !!muted;
	const wc = tab.view.virtual ? null : tab.view.webContents;
	if (wc && !wc.isDestroyed()) wc.setAudioMuted(tab.muted);
	sendTabs();
}

// Linux: если звук системы не открылся с первого раза, Chromium играет в пустоту, пока хоть одна страница держит звук открытым: все сайты молчат до перезапуска.
// Каждый звук, дошедший до PulseAudio или PipeWire, — отдельный поток threaded-ml в звуковом процессе, ещё один всегда занят связью с сервером
let soundTimer = null;
function soundLost() {
	if (!webContents.getAllWebContents().some((w) => w.isCurrentlyAudible() && !w.isAudioMuted())) return false;
	try {
		const dir = '/proc/' + app.getAppMetrics().find((p) => /audio/i.test(p.serviceName)).pid + '/task/';
		return fs.readdirSync(dir).filter((id) => fs.readFileSync(dir + id + '/comm', 'utf8') === 'threaded-ml\n').length === 1;
	} catch (e) { // звуковой процесс как раз меняется
		return false;
	}
}

// Страницы ненадолго глушатся: Chromium закрывает пустой вывод (на это у него 5 секунд) и открывает настоящий. Перезагружать их не нужно
function checkSound(tries = 3) {
	if (soundTimer || process.platform !== 'linux') return;
	soundTimer = setTimeout(() => {
		soundTimer = null;
		if (!tries || !soundLost()) return;
		log('звук не дошёл до системы, открываю его заново');
		const list = webContents.getAllWebContents().filter((w) => !w.isAudioMuted());
		for (const w of list) w.setAudioMuted(true);
		soundTimer = setTimeout(() => {
			soundTimer = null;
			for (const w of list) if (!w.isDestroyed() && !tabs.some((t) => t.muted && t.view.webContents === w)) w.setAudioMuted(false);
			checkSound(tries - 1);
		}, 6500);
	}, 3000);
}
app.on('web-contents-created', (_e, wc) => wc.on('audio-state-changed', () => checkSound()));

// ---------- Автообновление вкладки по таймеру ----------
// Таймер живёт, пока открыта вкладка, и после перезапуска не возвращается. Выгруженную вкладку и внутреннюю страницу не трогает
const REFRESH_STEPS = [[10, 'Каждые 10 секунд'], [30, 'Каждые 30 секунд'], [60, 'Каждую минуту'], [300, 'Каждые 5 минут'], [900, 'Каждые 15 минут'], [1800, 'Каждые 30 минут'], [3600, 'Каждый час']];
function setAutoRefresh(tab, sec) {
	if (tab.autoRefresh) clearInterval(tab.autoRefresh.timer);
	tab.autoRefresh = null;
	if (sec > 0 && tabs.includes(tab)) {
		const timer = setInterval(() => {
			if (!tabs.includes(tab)) return clearInterval(timer);
			if (tab.frozen || tab.view.virtual) return;
			const wc = tab.view.webContents;
			if (wc && !wc.isDestroyed() && !wc.isLoading()) wc.reload();
		}, sec * 1000);
		tab.autoRefresh = { sec, timer };
	}
	sendTabs();
}
function refreshMenu(tab) {
	const cur = tab.autoRefresh ? tab.autoRefresh.sec : 0;
	return [[0, 'Выключено'], ...REFRESH_STEPS].map(([sec, label]) => ({ label, type: 'radio', checked: cur === sec, click: () => setAutoRefresh(tab, sec) }));
}

function sendTabs() {
	if (win && win.isDestroyed()) return; // окно уже закрыто, браузер выходит
	sendTabEvents();
	const s = settings();
	win.webContents.send('tabs', {
		activeId,
		showUrl: s.showUrlInTabs,
		showIcons: s.showTabIcons,
		overflow: s.tabOverflow,
		space: spaces.find((x) => x.id === currentSpace) || spaces[0],
		tabs: visibleTabs().map((t) => ({ id: t.id, title: tabTitle(t), url: t.pendingUrl || t.url, icon: internalIcon(t.pendingUrl || t.url) || t.icon, loading: t.loading, pinned: t.pinned, frozen: !!t.frozen, incognito: !!t.incognito, tor: !!t.tor, ...tabAudio(t), refresh: t.autoRefresh ? t.autoRefresh.sec : 0, ...containerMark(t), space: s.spacesMerged ? (spaces.find((x) => x.id === t.space) || {}).name || '' : '' })),
		side: s.tabsPos === 'left' || s.tabsPos === 'right',
	});
}

// navigated — страница действительно сменилась, reset — вкладку переключили и адрес надо заменить в любом случае
function sendState(navigated, reset) {
	if (win && win.isDestroyed()) return; // окно уже закрыто, браузер выходит
	bmicons.scanIconTones(); // у новых иконок закладок узнаём тон в фоне
	const tab = activeTab();
	if (!tab) return;
	const wc = tab.view.webContents;
	const url = tab.pendingUrl || wc.getURL() || tab.url;
	const bookmarkable = isBookmarkable(url);
	const failed = tab.failedUrl && url.startsWith('data:text/html') ? tab.failedUrl : '';
	const guest = isShareView(tab) ? share.guestOf(tab) : null;
	win.webContents.send('state', {
		// Вкладка гостя Problet Share показывает адрес страницы хоста, и поменять его нельзя
		url: isShareView(tab) ? (guest && guest.state && guest.state.url) || '' : failed || (url.startsWith('data:text/html') || isNewTab(url) ? '' : url),
		locked: isShareView(tab),
		shared: share.isShared(tab),
		canGoBack: canBack(tab),
		canGoForward: canForward(tab),
		loading: tab.loading,
		canBookmark: bookmarkable,
		bookmarked: bookmarkable && !!store.findBookmarkByUrl(url),
		navigated: !!navigated,
		reset: !!reset,
		zoom: levelToPercent(wc.getZoomLevel()),
		pwOffer: offerFor(tab),
		translated: !!tab.translated,
		canTranslate: !tab.tor && pageTranslate.translatable(url),
		safeMode,
	});
}

function focusAddress() {
	focusWc(win.webContents);
	win.webContents.send('focus-address');
}

const btnOpt = (id) => (settings().btnOptions || {})[id] || {};
function toggleReload() {
	const wc = activeContents();
	if (!wc) return;
	const t = activeTab();
	if (wc.isLoading()) wc.stop();
	else if (t && t.failedUrl && wc.getURL().startsWith('data:text/html')) wc.loadURL(t.failedUrl).catch(() => {}); // обновление страницы с ошибкой повторяет открытие исходного адреса
	else if (btnOpt('reload').hard) wc.reloadIgnoringCache(); // настройка кнопки: обновлять без кеша
	else wc.reload();
}

function goBack() {
	const tab = activeTab();
	if (tab) tabBack(tab);
}

function goForward() {
	const tab = activeTab();
	if (tab) tabForward(tab);
}

// ☆ и Ctrl+D: закладка сразу добавляется в папку по умолчанию и открывается окошко, где её можно переименовать, перенести или убрать.
// Если в настройках выбрано «молча», звёздочка просто добавляет или убирает закладку
let bmStarCreated = '';
async function toggleBookmark() {
	const tab = activeTab();
	if (!tab) return;
	const wc = tab.view.webContents;
	const url = wc.getURL();
	if (!isBookmarkable(url)) return;
	const existing = store.findBookmarkByUrl(url);
	if (settings().bmStar === 'toggle') {
		if (existing) store.removeBookmark(existing.id);
		else store.addBookmark({ title: wc.getTitle(), url, icon: tab.icon, folder: store.defaultFolder() });
		sendState();
		return;
	}
	let bm = existing;
	if (!bm) {
		bm = store.addBookmark({ title: wc.getTitle(), url, icon: tab.icon, folder: store.defaultFolder() });
		bmStarCreated = bm.id;
		sendState();
	} else if (!(panelOpen && panelKind === 'bmstar' && panelArg === bm.id)) bmStarCreated = '';
	let rect = null;
	try {
		rect = await win.webContents.executeJavaScript("(() => { const e = document.getElementById('star'); if (!e || !e.offsetParent) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()");
	} catch (e) { /* звёздочки нет на панели */ }
	openPanel('bmstar', rect ? { ...uiRect(rect), addr: false } : { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8), addr: false }, bm.id);
}

// Окошко закладки
handle('bm:star-get', (id) => {
	const st = store.bookmarksState();
	const b = st.bookmarks.find((x) => x.id === id);
	if (!b) throw new Error('Закладка не найдена');
	return { bookmark: { id: b.id, title: b.title, url: b.url, folder: b.folder || '' }, folders: st.folders.map((f) => ({ id: f.id, name: f.name, color: f.color })), created: bmStarCreated === id };
});
handle('bm:star-save', (id, p) => {
	const patch = p && typeof p === 'object' ? p : {};
	let folder = typeof patch.folder === 'string' ? patch.folder : '';
	if (typeof patch.newFolder === 'string' && patch.newFolder.trim()) folder = store.addFolder(patch.newFolder).id;
	store.updateBookmark(id, { title: String(patch.title || ''), folder: folder || null });
	store.setSettings({ bmLastFolder: folder });
	bmStarCreated = '';
	sendState();
});
handle('bm:star-remove', (id) => {
	store.removeBookmark(id);
	bmStarCreated = '';
	sendState();
});

// ---------- Резервные копии закладок ----------

const backupDir = () => settings().bmBackupDir || path.join(app.getPath('userData'), 'bookmark-backups');
const BACKUP_RE = /^bookmarks-(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-(\d+))?\.json$/;
function listBackups() {
	let names = [];
	try {
		names = fs.readdirSync(backupDir()).filter((n) => BACKUP_RE.test(n));
	} catch (e) {
		return [];
	}
	const order = (n) => { const m = BACKUP_RE.exec(n); return m.slice(1, 7).join('') + String(m[7] || 1).padStart(4, '0'); };
	return names.sort((a, b) => order(b).localeCompare(order(a))).map((name) => {
		const m = BACKUP_RE.exec(name);
		let count = null;
		let size = 0;
		try {
			const full = path.join(backupDir(), name);
			size = fs.statSync(full).size;
			count = JSON.parse(fs.readFileSync(full, 'utf8')).bookmarks.length;
		} catch (e) { /* повреждённая копия */ }
		return { name, date: m[3] + '.' + m[2] + '.' + m[1] + ' ' + m[4] + ':' + m[5], time: new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(), count, size };
	});
}
// force — по кнопке: копия делается, даже если ничего не поменялось
function makeBackup(force) {
	const st = store.bookmarksState();
	if (!st.bookmarks.length && !st.folders.length) {
		if (force) throw new Error('Закладок пока нет');
		return null;
	}
	const dir = backupDir();
	fs.mkdirSync(dir, { recursive: true });
	const data = store.bookmarksBackup();
	const list = listBackups();
	if (!force && list[0]) {
		try {
			const last = JSON.parse(fs.readFileSync(path.join(dir, list[0].name), 'utf8'));
			if (JSON.stringify([last.folders, last.bookmarks]) === JSON.stringify([data.folders, data.bookmarks])) return null; // с прошлой копии ничего не поменялось
		} catch (e) { /* прошлая копия повреждена: делаем новую */ }
	}
	const d = new Date();
	const p2 = (n) => String(n).padStart(2, '0');
	const base = 'bookmarks-' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '_' + p2(d.getHours()) + '-' + p2(d.getMinutes()) + '-' + p2(d.getSeconds());
	let name = base + '.json';
	for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = base + '-' + n + '.json'; // две копии в одну секунду не затирают друг друга
	fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, '\t'));
	// старые копии сверх заданного числа удаляются
	const keep = Number(settings().bmBackupKeep) || 10;
	for (const old of listBackups().slice(keep)) {
		try {
			fs.rmSync(path.join(dir, old.name), { force: true });
		} catch (e) { /* занято */ }
	}
	log('копия закладок', name);
	return name;
}
function backupIfDue() {
	const every = { day: 864e5, week: 7 * 864e5 }[settings().bmBackup];
	if (!every) return;
	const last = listBackups()[0];
	if (last && Date.now() - last.time < every) return;
	try {
		makeBackup(false);
	} catch (e) {
		log('не удалось сохранить копию закладок', e);
	}
}
handle('bm:backup-list', () => ({ dir: backupDir(), list: listBackups() }));
handle('bm:backup-now', () => {
	const name = makeBackup(true);
	return { message: 'Копия сохранена: ' + name };
});
handle('bm:backup-restore', (name) => {
	if (!BACKUP_RE.test(String(name))) throw new Error('Нет такой копии');
	const raw = JSON.parse(fs.readFileSync(path.join(backupDir(), String(name)), 'utf8'));
	try {
		makeBackup(false); // текущие закладки тоже сохраняются: восстановление можно откатить
	} catch (e) { /* без страховочной копии */ }
	const r = store.restoreBookmarks(raw);
	sendState();
	return { message: 'Восстановлено закладок: ' + r.bookmarks + ', папок: ' + r.folders };
});
handle('bm:backup-dir-pick', async () => {
	const r = await dialog.showOpenDialog(win, { title: 'Папка для копий закладок', defaultPath: backupDir(), properties: ['openDirectory', 'createDirectory'] });
	if (r.canceled || !r.filePaths[0]) return { canceled: true };
	return { path: r.filePaths[0] };
});
handle('bm:backup-open', () => {
	fs.mkdirSync(backupDir(), { recursive: true });
	return shell.openPath(backupDir());
});

// ---------- Проверка закладок: какие адреса больше не открываются ----------

// broken — страницы точно нет (404, 410, сайта нет, файла нет); maybe — сервер ошибся или не ответил, может быть временно
async function checkLink(url) {
	let u;
	try {
		u = new URL(url);
	} catch (e) {
		return { kind: 'broken', reason: 'неверный адрес' };
	}
	if (u.protocol === 'file:') return fs.existsSync(fileURLToPath(u)) ? null : { kind: 'broken', reason: 'файла больше нет' };
	if (!/^https?:$/.test(u.protocol) || /\.onion$/i.test(u.hostname)) return null; // Gemini, Gopher, SerNet и .onion (только через Tor) не проверяем
	const ask = async (method) => {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), 15000);
		try {
			const res = await net.fetch(u.href, { method, signal: ctl.signal, redirect: 'follow', bypassCustomProtocolHandlers: true });
			if (res.body) res.body.cancel().catch(() => {});
			return res.status;
		} finally {
			clearTimeout(timer);
		}
	};
	try {
		let status = await ask('HEAD');
		if (status === 405 || status === 501 || status === 404 || status === 403) status = await ask('GET'); // некоторые сайты не понимают HEAD
		if (status === 404 || status === 410) return { kind: 'broken', reason: 'страницы нет (' + status + ')' };
		if (status >= 500) return { kind: 'maybe', reason: 'ошибка сервера (' + status + ')' };
		return null;
	} catch (e) {
		if (e && e.name === 'AbortError') return { kind: 'maybe', reason: 'сайт не ответил за 15 секунд' };
		const msg = String((e && e.message) || e);
		if (/NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|CONNECTION_REFUSED/.test(msg)) return { kind: 'broken', reason: /NAME_NOT_RESOLVED/.test(msg) ? 'сайта больше нет' : 'сайт не принимает соединения' };
		return { kind: 'maybe', reason: 'не удалось открыть: ' + msg.replace(/^net::/, '') };
	}
}
let bmChecking = false;
ipcMain.handle('bm:check', async (e) => {
	guard(e);
	if (bmChecking) throw new Error('Проверка уже идёт');
	bmChecking = true;
	try {
		const st = store.bookmarksState();
		const folderName = new Map(st.folders.map((f) => [f.id, f.name]));
		const list = st.bookmarks.slice();
		const out = [];
		let done = 0;
		let next = 0;
		const worker = async () => {
			while (next < list.length) {
				const b = list[next++];
				const r = await checkLink(b.url);
				if (r) out.push({ id: b.id, title: b.title, url: b.url, folder: folderName.get(b.folder) || '', ...r });
				done++;
				const to = vtabOfFrame(e.senderFrame) ? e.senderFrame : e.sender; // страница-рамка получает ответ в свою рамку
				if (!to.isDestroyed()) to.send('bm-check-progress', done, list.length);
			}
		};
		await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
		return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'broken' ? -1 : 1));
	} finally {
		bmChecking = false;
	}
});

// ---------- Вкладки ----------

// Размер берём у корневого вида окна: после разворачивания на весь экран getContentSize() в обработчике события может отдавать старое значение
function contentSize() {
	const b = win.contentView.getBounds();
	return [b.width, b.height];
}

// Сколько места вокруг страницы занимают панели. Те же числа заданы в style.css
function insets() {
	const p = panelPlan();
	return {
		top: (p.strip ? uiPx(TITLEBAR_HEIGHT) : 0) + panelsHeight(p.before),
		bottom: panelsHeight(p.after),
		left: (p.side === 'left' ? sideWidth() : 0) + (p.sidebar === 'left' ? sidebarWidth() : 0),
		right: (p.side === 'right' ? sideWidth() : 0) + (p.sidebar === 'right' ? sidebarWidth() : 0),
	};
}

// Верхний край панели инструментов; если она под страницей — её положение от верха окна
function toolbarY() {
	const top = toolbarTop();
	return top !== null ? top : contentSize()[1] - panelsHeight(panelPlan().after.slice(panelPlan().after.indexOf('toolbar')));
}

// Боковая панель расширения (как chrome.sidePanel): страница расширения справа от открытой страницы
const SIDE_PANEL_W = 400;
let sideView = null;
let sideExt = '';
let sideTab = -1; // номер страницы (webContents.id), к которой привязана панель: как в Chrome, панель видна только на своей вкладке
const sideShown = () => {
	const t = sideView && activeTab();
	return !!t && liveWc(t) && t.view.webContents.id === sideTab;
};
const sidePanelWidth = () => (sideShown() ? uiPx(SIDE_PANEL_W) : 0);
function layoutSide() {
	if (!sideView || !win || win.isDestroyed()) return;
	if (!tabs.some((t) => liveWc(t) && t.view.webContents.id === sideTab)) { // вкладка панели закрыта
		closeSidePanel();
		return;
	}
	sideView.setVisible(sideShown());
	const [w, h] = contentSize();
	const i = insets();
	const sw = uiPx(SIDE_PANEL_W);
	sideView.setBounds({ x: Math.max(0, w - i.right - sw), y: i.top, width: sw, height: Math.max(0, h - i.top - i.bottom) });
}
function closeSidePanel() {
	if (!sideView) return;
	const v = sideView;
	sideView = null;
	sideExt = '';
	sideTab = -1;
	try {
		win.contentView.removeChildView(v);
		v.webContents.close();
	} catch (e) { /* окно уже закрывается */ }
	layout();
}
// true — панель открыта или закрыта этим вызовом, false — у расширения нет боковой панели
function toggleSidePanel(id) {
	const at = activeTab();
	if (sideView && sideExt === id && at && at.view.webContents.id === sideTab) {
		closeSidePanel();
		return true;
	}
	const base = id.startsWith('@') ? addons.sidebarUrl(id.slice(1)) : extensions.sidePanelUrl(id);
	if (!base || !win || !at) return false;
	const url = base + (base.includes('?') ? '&' : '?') + 'tabId=' + at.view.webContents.id; // расширение берёт номер вкладки из адреса панели
	closeSidePanel();
	sideTab = at.view.webContents.id;
	sideView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-page.js'), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true } });
	sideExt = id;
	sideView.setBackgroundColor(bgColor());
	win.contentView.addChildView(sideView);
	sideView.webContents.setWindowOpenHandler(({ url: u }) => {
		if (/^(https?|file):\/\//i.test(u)) createTab(u);
		return { action: 'deny' };
	});
	sideView.webContents.loadURL(url).catch((e) => log('боковая панель расширения не открылась', e));
	layout();
	return true;
}

// Рамка claude.ai в боковой панели: ответы расширения на её сообщения в Electron до неё не доходят, поэтому сообщения идут через браузер:
// страница-рамка → браузер → страница панели → канал → фоновый процесс расширения → и обратно
ipcMain.handle('ext:external', async (e, extId, msg) => {
	if (!sideView || e.sender !== sideView.webContents || String(extId) !== sideExt || !e.senderFrame || !/^https:\/\/claude\.ai\//.test(e.senderFrame.url)) throw new Error('Доступ запрещён');
	const text = JSON.stringify(msg === undefined ? null : msg);
	if (text.length > 1000000) throw new Error('Сообщение слишком большое');
	const code = '(function(){return new Promise((resolve)=>{const id=String(Math.random());const ch=new BroadcastChannel("problet-ext");const done=(v)=>{try{ch.close()}catch(e){}resolve(v)};ch.onmessage=(m)=>{if(m.data&&m.data.reply===id)done(m.data.value)};ch.postMessage({ext:{id,msg:' + text + ',origin:"https://claude.ai",url:' + JSON.stringify(e.senderFrame.url) + '}});setTimeout(()=>done(undefined),30000)})})()';
	return sideView.webContents.mainFrame.executeJavaScript(code);
});

function pageBounds() {
	const [w, h] = contentSize();
	const i = insets();
	const wp = webPanelWidth();
	const left = settings().webPanelSide === 'left' ? wp : 0;
	return { x: i.left + left, y: i.top, width: Math.max(0, w - i.left - i.right - sidePanelWidth() - wp), height: Math.max(0, h - i.top - i.bottom) };
}

// ---------- Веб-панели ----------
// Сайт в узкой панели рядом со страницей (например, мессенджер). Видна одна панель за раз; открытые раньше
// живут скрытыми до закрытия браузера, чтобы переписка и вход не терялись. Сессия обычная, как у вкладок

const webPanelViews = new Map(); // id панели → WebContentsView
let webPanelShown = '';
let webPanelLast = '';
const webPanelWidth = () => (webPanelShown && webPanelViews.has(webPanelShown) ? uiPx(Number(settings().webPanelWidth) || 360) : 0);
const webPanelOf = (id) => settings().webPanels.find((x) => x.id === id) || null;
const webPanelName = (p) => p.title || p.url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');

function webPanelView(id) {
	const old = webPanelViews.get(id);
	if (old && !old.webContents.isDestroyed()) return old;
	const p = webPanelOf(id);
	if (!p || !win || win.isDestroyed()) return null;
	const bound = boundContainer(p.url); // сайт панели тоже может быть привязан к контейнеру
	const v = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, ...(bound ? { session: containerSession(bound) } : {}) } });
	v.container = bound;
	v.setBackgroundColor(bgColor());
	v.setVisible(false);
	win.contentView.addChildView(v);
	raiseLayers();
	const wc = v.webContents;
	if (profile) wc.setUserAgent(profile.userAgent);
	wc.setWindowOpenHandler(({ url }) => {
		if (/^(https?|file|gemini|gopher|sernet):\/\//i.test(url)) createTab(url);
		return { action: 'deny' };
	});
	wc.on('before-input-event', hotkeys);
	wc.on('context-menu', (_e, params) => showWebPanelMenu(id, params));
	wc.on('destroyed', () => {
		if (webPanelViews.get(id) !== v) return;
		webPanelViews.delete(id);
		if (webPanelShown === id) webPanelShown = '';
		if (win && !win.isDestroyed()) layout();
	});
	wc.loadURL(p.url).catch(() => {});
	webPanelViews.set(id, v);
	return v;
}

function dropWebPanel(id) {
	const v = webPanelViews.get(id);
	webPanelViews.delete(id);
	if (webPanelShown === id) webPanelShown = '';
	if (webPanelLast === id) webPanelLast = '';
	if (!v) return;
	try {
		win.contentView.removeChildView(v);
		if (!v.webContents.isDestroyed()) v.webContents.close();
	} catch (e) { /* окно уже закрывается */ }
}

function layoutWebPanels() {
	if (!win || win.isDestroyed()) return;
	const [w, h] = contentSize();
	const i = insets();
	const wp = webPanelWidth();
	const x = settings().webPanelSide === 'left' ? i.left : Math.max(0, w - i.right - sidePanelWidth() - wp);
	for (const [id, v] of webPanelViews) {
		const on = id === webPanelShown;
		if (on) v.setBounds({ x, y: i.top, width: wp, height: Math.max(0, h - i.top - i.bottom) });
		v.setVisible(on);
	}
}

// Показать панель; та же панель повторно — скрыть
function toggleWebPanel(id) {
	if (!id || webPanelShown === id) {
		webPanelShown = '';
		layout();
		return;
	}
	if (!webPanelView(id)) return;
	webPanelShown = id;
	webPanelLast = id;
	layout();
}

// Горячая клавиша: скрыть открытую панель или показать последнюю (иначе первую из списка)
function toggleLastWebPanel() {
	if (webPanelShown) return toggleWebPanel('');
	const list = settings().webPanels;
	if (!list.length) return openSettingsSection('Веб-панели');
	toggleWebPanel(webPanelOf(webPanelLast) ? webPanelLast : list[0].id);
}

function addWebPanel(url, title) {
	if (!/^https?:\/\//i.test(url || '')) return;
	const list = settings().webPanels;
	const same = list.find((p) => p.url === url);
	if (same) return toggleWebPanel(webPanelShown === same.id ? '' : same.id);
	const id = crypto.randomBytes(5).toString('hex');
	store.setSettings({ webPanels: [...list, { id, url, title: String(title || '').slice(0, 60) }] });
	store.notify('settings');
	toggleWebPanel(id);
}

// Список панелей поменялся в настройках: удалённые закрываются. Сменился контейнер сайта — тоже: в следующий раз панель откроется в нём
function syncWebPanels() {
	for (const [id, v] of [...webPanelViews]) if (!webPanelOf(id) || v.container !== boundContainer(webPanelOf(id).url)) dropWebPanel(id);
	if (webPanelLast && !webPanelOf(webPanelLast)) webPanelLast = '';
}

function webPanelsMenu() {
	const list = settings().webPanels;
	const items = list.map((p) => ({ label: webPanelName(p), type: 'checkbox', checked: webPanelShown === p.id, click: () => toggleWebPanel(p.id) }));
	if (list.length) items.push({ type: 'separator' });
	const cur = activeTab();
	const url = cur && !cur.view.virtual && liveWc(cur) ? cur.view.webContents.getURL() : '';
	items.push({ label: 'Добавить текущую страницу', enabled: !!cur && !cur.incognito && /^https?:\/\//i.test(url), click: () => addWebPanel(url, cur.title) });
	items.push({ label: 'Настроить веб-панели…', click: () => openSettingsSection('Веб-панели') });
	popupMenu(items);
}

function showWebPanelMenu(id, params) {
	const v = webPanelViews.get(id);
	const p = webPanelOf(id);
	if (!v || !p) return;
	const wc = v.webContents;
	const t = [];
	if (/^(https?|file):\/\//i.test(params.linkURL || '')) {
		t.push({ label: 'Открыть ссылку в новой вкладке', click: () => createTab(params.linkURL) });
		t.push({ label: 'Копировать адрес ссылки', click: () => clipboard.writeText(params.linkURL) });
		t.push({ type: 'separator' });
	}
	if (params.isEditable) {
		const f = params.editFlags;
		t.push({ label: 'Вырезать', role: 'cut', enabled: f.canCut }, { label: 'Копировать', role: 'copy', enabled: f.canCopy }, { label: 'Вставить', role: 'paste', enabled: f.canPaste }, { type: 'separator' });
	} else if (params.selectionText) {
		t.push({ label: 'Копировать', role: 'copy' }, { type: 'separator' });
	}
	const nav = wc.navigationHistory;
	t.push({ label: 'Назад', enabled: nav.canGoBack(), click: () => nav.goBack() });
	t.push({ label: 'Вперёд', enabled: nav.canGoForward(), click: () => nav.goForward() });
	t.push({ label: 'Обновить', click: () => wc.reload() });
	t.push({ label: 'На начальную страницу панели', click: () => wc.loadURL(p.url).catch(() => {}) });
	t.push({ label: 'Открыть во вкладке', click: () => createTab(wc.getURL() || p.url) });
	t.push({ type: 'separator' });
	t.push({ label: 'Скрыть веб-панель', click: () => toggleWebPanel('') });
	popupMenu(t);
}

ipcMain.on('webpanels-menu', (e) => fromToolbar0(e) && webPanelsMenu());

// Разделённый экран: две обычные страницы рядом, a слева, b справа; ratio — доля левой
let split = null;
let splitView = null;
const SPLIT_GAP = 8;
function splitRects() {
	const p = pageBounds();
	const wa = Math.round((p.width - SPLIT_GAP) * split.ratio);
	return {
		a: { x: p.x, y: p.y, width: wa, height: p.height },
		gap: { x: p.x + wa, y: p.y, width: SPLIT_GAP, height: p.height },
		b: { x: p.x + wa + SPLIT_GAP, y: p.y, width: Math.max(0, p.width - wa - SPLIT_GAP), height: p.height },
	};
}
function boundsFor(tab) {
	if (split && (tab.id === split.a || tab.id === split.b)) return splitRects()[tab.id === split.a ? 'a' : 'b'];
	return pageBounds();
}
const splitPartner = (t) => (split && t ? tabs.find((x) => x.id === (t.id === split.a ? split.b : t.id === split.b ? split.a : -1)) || null : null);
function layoutSplit() {
	const on = split && activeTab() && (activeId === split.a || activeId === split.b);
	if (!on) {
		if (splitView) splitView.setVisible(false);
		return;
	}
	if (!splitView) splitView = createLayer('preload-split.js', 'split.html');
	splitView.setBounds(splitRects().gap);
	splitView.setVisible(true);
	win.contentView.addChildView(splitView); // поверх страниц
}
function clearSplit() {
	if (!split) return;
	const old = split;
	split = null;
	scheduleSession();
	for (const id of [old.a, old.b]) {
		const t = tabs.find((x) => x.id === id);
		if (t && t.id !== activeId) t.view.setVisible(false);
	}
	layout();
}
function startSplit(otherId, firstId, ratio) {
	const a = firstId ? tabs.find((t) => t.id === firstId) : activeTab();
	const b = tabs.find((t) => t.id === otherId);
	if (!a || !b || a === b || a.hidden || b.hidden) return false;
	clearSplit();
	split = { a: a.id, b: b.id, ratio: ratio || 0.5 };
	for (const t of [a, b]) {
		if (t.splitFocus || !t.view.webContents) continue;
		t.splitFocus = true;
		t.view.webContents.on('focus', () => {
			if (split && (t.id === split.a || t.id === split.b) && t.id !== activeId && t.view.getVisible()) activateTab(t.id); // адресная строка следует за страницей, на которой фокус
		});
	}
	activateTab(b.id); // выгруженная страница подгружается
	activateTab(a.id);
	layout();
	scheduleSession();
	return true;
}
ipcMain.on('split:move', (e, x) => {
	if (!split || !splitView || e.sender !== splitView.webContents) return;
	if (x === null) split.ratio = 0.5;
	else {
		const p = pageBounds();
		split.ratio = Math.min(0.85, Math.max(0.15, (x - win.getContentBounds().x - p.x - SPLIT_GAP / 2) / Math.max(1, p.width - SPLIT_GAP)));
	}
	layout();
	scheduleSession();
});

ipcMain.on('split:end', (e) => {
	if (splitView && e.sender === splitView.webContents && activeTab()) focusWc(activeTab().view.webContents); // разделитель забрал фокус, возвращаем странице
});

function layout() {
	for (const t of tabs) t.view.setBounds(boundsFor(t));
	layoutSplit();
	layoutSide();
	layoutWebPanels();
	layoutFind();
	layoutPalette();
	if (shotView && activeTab()) shotView.setBounds(boundsFor(activeTab()));
	hideSuggest();
}

function originOf(url) {
	try {
		const u = new URL(url);
		return /^https?:$/.test(u.protocol) ? u.origin : '';
	} catch (e) {
		return '';
	}
}

function persistable(url) {
	return url.length <= 2048 && /^(https?|file|problet|gemini|gopher|sernet):\/\//i.test(url);
}

function saveSession() {
	clearTimeout(sessionTimer);
	sessionTimer = null;
	const kept = tabs.filter((t) => !t.hidden && !t.incognito && persistable(t.pendingUrl || t.url));
	store.setSession({
		tabs: kept.map((t) => ({ url: t.pendingUrl || t.url, title: t.title, icon: t.icon, pinned: t.pinned, space: t.space, ...(t.container ? { container: t.container } : {}) })),
		active: Math.max(0, kept.findIndex((t) => t.id === activeId)),
		spaces,
		space: currentSpace,
		split: split ? { a: kept.findIndex((t) => t.id === split.a), b: kept.findIndex((t) => t.id === split.b), ratio: split.ratio } : null,
	});
}

function scheduleSession() {
	sync.touchTabs();
	clearTimeout(sessionTimer);
	sessionTimer = setTimeout(saveSession, 1000);
}

function setWindowTitle(tab) {
	win.setTitle((tab && tab.title ? tab.title + ' — Problet' : 'Problet') + (safeMode ? ' (' + tr('безопасный режим') + ')' : ''));
}

function onNavigated(tab) {
	if (!tabs.includes(tab)) return;
	tab.url = tab.view.webContents.getURL();
	share.navigated(tab);
	if (!isShareView(tab)) share.unwatch(tab); // гость ушёл со страницы Share — отключаемся от сессии
	sendTabs();
	if (tab.id === activeId) sendState(true);
	scheduleSession();
}

function wireTab(tab) {
	const wc = tab.view.webContents;
	const alive = () => tabs.includes(tab) && tab.view.webContents === wc; // страница заменена при выгрузке: события старой не в счёт

	wc.setWindowOpenHandler(({ url, disposition }) => {
		// window.open с размерами окна (вход через Google и другие всплывающие окна) — настоящее окно: у него есть window.opener,
		// страница получает его из window.open и закрывает сама. С «deny» сайт получал null и писал «всплывающее окно заблокировано»
		if (disposition === 'new-window' && !tab.tor && /^(https?:\/\/|about:blank$)/i.test(url)) {
			return { action: 'allow', overrideBrowserWindowOptions: { parent: win, autoHideMenuBar: true, backgroundColor: bgColor() } };
		}
		if (/^(https?|file|gemini|gopher|sernet):\/\//i.test(url)) createTab(url, { afterId: tab.id });
		return { action: 'deny' };
	});
	wc.on('did-create-window', (child) => {
		// Вложенные окна страницы-всплывашки открываем уже вкладками: окно живёт только для входа/оплаты
		child.setMenuBarVisibility(false);
		child.webContents.setWindowOpenHandler(({ url }) => {
			if (/^(https?|file):\/\//i.test(url)) createTab(url, { afterId: tab.id });
			return { action: 'deny' };
		});
	});
	// Страница закрыла себя сама (window.close(), например всплывающее окно входа через Google) — убираем её вкладку
	wc.once('destroyed', () => {
		if (win && !win.isDestroyed() && tabs.includes(tab) && tab.view.webContents === wc) closeTab(tab.id);
	});
	wc.on('before-input-event', hotkeys);
	if (!tab.view.virtual) {
		if (tab.muted) wc.setAudioMuted(true); // страницу заменили (выгрузка, внутренняя ↔ сайт) — звук остаётся выключенным
		wc.on('audio-state-changed', () => alive() && sendTabs());
	}
	wc.on('enter-html-full-screen', () => { tab.htmlFs = true; });
	wc.on('leave-html-full-screen', () => { tab.htmlFs = false; });
	wc.on('context-menu', (_e, params) => showPageMenu(tab, params));
	extapi.hookNavigation(wc);
	wc.on('found-in-page', (_e, result) => {
		if (tab.id === activeId && findOpen && findView) findView.webContents.send('find-result', { active: result.activeMatchOrdinal, total: result.matches });
	});

	wc.on('did-fail-load', (_e, code, desc, failedUrl, isMain) => {
		if (isMain && code !== -3) log('ошибка загрузки', code, desc, failedUrl);
	});
	wc.on('did-start-loading', () => {
		if (!alive()) return;
		tab.loading = true;
		sendTabs();
		if (tab.id === activeId) sendState();
	});
	wc.on('did-stop-loading', () => {
		if (!alive()) return;
		tab.loading = false;
		sendTabs();
		if (tab.id === activeId) sendState();
	});
	wc.on('zoom-changed', (_e, direction) => {
		if (tab.id === activeId) zoomBy(direction === 'in' ? 1 : -1);
	});
	wc.on('did-navigate', () => {
		const offer = pwOffers.get(tab.id);
		if (offer && Date.now() - offer.at > 120000) pwOffers.delete(tab.id); // после входа часто идут редиректы: предложение живёт, пока человек не ответит (но не вечно)
		restoreZoom(wc);
		// Страница без <title> (404, обычный текст): событие названия не придёт, берём то, что подобрал сам Chromium
		if (!tab.title) tab.title = wc.getTitle();
		onNavigated(tab);
		if (tab.id === activeId) closeFind();
		if (!tab.incognito && !smallWeb.gem.isSensitive(wc.getURL())) store.addVisit(wc.getURL(), wc.getTitle());
	});
	wc.on('did-navigate-in-page', () => onNavigated(tab));
	wc.on('did-start-navigation', (details) => {
		if (!details.isMainFrame || details.isSameDocument) return;
		forgetFillAsked(tab.id); // новая загрузка страницы: окно подстановки пароля снова можно показать
		if (!details.url.startsWith('data:text/html')) tab.failedUrl = '';
		// Если иконка этого сайта уже известна (и кеш иконок включён), показываем её сразу
		tab.icon = (!tab.incognito && settings().cacheIcons && iconByOrigin.get(originOf(details.url))) || '';
		translator.reset(tab);
		tab.title = ''; // старое название не должно переходить на новую страницу, у которой своего может не быть (например, 404)
		sendTabs();
	});
	wc.on('page-title-updated', (_e, title) => {
		if (!alive()) return;
		tab.title = title;
		share.navigated(tab);
		if (!tab.incognito) store.updateVisitTitle(wc.getURL(), title);
		if (tab.id === activeId) setWindowTitle(tab);
		sendTabs();
		scheduleSession();
	});
	wc.on('page-favicon-updated', (_e, icons) => {
		if (!alive()) return;
		// Значок вкладки Tor панель грузила бы напрямую, в обход Tor: такие значки не показываем
		tab.icon = tab.tor && !/^data:/i.test(icons[0] || '') ? '' : icons[0] || '';
		if (!tab.incognito) icons.forEach(cache.addIcon);
		if (tab.icon && !tab.incognito) {
			if (iconByOrigin.size > 3000) iconByOrigin.clear();
			const origin = originOf(tab.view.webContents.getURL());
			if (origin) iconByOrigin.set(origin, tab.icon); // у SerNet и Gemini источника нет: значок одного сайта достался бы всем
			bmicons.fillBookmarkIcons(tab.view.webContents.getURL(), tab.icon);
		}
		sendTabs();
		scheduleSession();
	});
	// DevTools предлагают переключиться на язык «Chrome» и при этом пишут именно «Chrome». Выключаем эту плашку у них же в настройках
	wc.on('devtools-opened', () => {
		const dev = wc.devToolsWebContents;
		if (!dev || dev.isDestroyed()) return;
		const off = () => dev.executeJavaScript(LOCALE_BAR_OFF).catch(() => {});
		off();
		dev.once('dom-ready', off);
	});
	// Ссылка из инструментов разработчика («Открыть в новой вкладке»)
	wc.on('devtools-open-url', (_e, url) => {
		if (/^(https?|file|gemini|gopher|sernet):\/\//i.test(url)) createTab(url, { afterId: tab.id });
	});
	// Страница новой вкладки при загрузке забирает фокус себе: возвращаем его в адресную строку, чтобы можно было сразу печатать
	wc.on('did-finish-load', () => {
		if (settings().pageTranslate && !tab.tor && !tab.translated && !tab.translateOff) translator.start(tab, translateTarget());
		if (!tab.incognito) addons.emit('tabUpdated', { id: tab.id, url: wc.getURL(), title: wc.getTitle() });
		if (tab.id === activeId && isNewTab(wc.getURL()) && !parental.check(wc.getURL()) && Date.now() - tab.created < 5000 && win && win.isFocused()) focusAddress();
	});
	// Фон вида — как у страницы (см. syncPageBg); пока новая страница грузится — снова фон темы, чтобы не мигать белым
	wc.on('did-start-navigation', (e) => {
		if (!e.isMainFrame || e.isSameDocument || tab.view.virtual) return;
		tab.pageBg = '';
		tab.view.setBackgroundColor(bgColor());
	});
	wc.on('dom-ready', () => syncPageBg(tab));
	wc.on('did-finish-load', () => syncPageBg(tab));
	wc.on('dom-ready', () => reapplyDark(tab));
	// Включённый блокировщик прячет остатки рекламы на самой странице
	wc.on('dom-ready', () => {
		if (!/^(https?|file):/i.test(wc.getURL())) return;
		const host = new URL(wc.getURL()).hostname;
		if (settings().adblock && !adblock.isSiteOff(host, settings().adblockSites) && (settings().adblockYoutube || !adblock.isYoutubeHost(host))) {
			wc.insertCSS(adblock.COSMETIC_CSS).catch(() => {});
			const site = adblock.siteCss(host, settings().customHide);
			if (site) wc.insertCSS(site).catch(() => {});
		}
		if (settings().hideCookieBanners) wc.insertCSS(adblock.COOKIE_CSS).catch(() => {});
	});
	// Страницы расширений в Chrome Web Store: добавляем свою кнопку «Установить в Problet»
	const STORE_RE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)\//i;
	const injectStoreButton = () => {
		if (safeMode || !STORE_RE.test(wc.getURL())) return;
		wc.executeJavaScript(extensions.storeButton(curLang(), extensions.storeIds())).catch(() => {});
	};
	wc.on('did-finish-load', injectStoreButton);
	// Страница уже показана, но одна из её картинок или скриптов висит и не даёт загрузке закончиться: через 6 секунд после
	// готовности перестаём крутить индикатор и ставим кнопку магазина (сама загрузка продолжается в фоне)
	wc.on('dom-ready', () => {
		const url = wc.getURL();
		setTimeout(() => {
			if (!alive() || wc.getURL() !== url) return;
			injectStoreButton();
			if (tab.loading) {
				tab.loading = false;
				sendTabs();
				if (tab.id === activeId) sendState();
			}
		}, 6000);
	});
	wc.on('did-navigate-in-page', injectStoreButton);
	wc.on('console-message', (e) => {
		const msg = String(e.message || '');
		if (!msg.startsWith('__problet_install__') || !STORE_RE.test(wc.getURL())) return;
		const id = msg.slice(19);
		if (!/^[a-p]{32}$/.test(id) && !/^amo:[\w.@{}-]{1,100}$/.test(id)) return;
		extensions.installFromStore(id, process.versions.chrome, log).then((ext) => {
			sendExtActions();
			log('магазин: установлено «' + ext.name + '»');
			wc.executeJavaScript('window.__probletStore&&window.__probletStore.done(' + JSON.stringify(id) + ',true)').catch(() => {});
		}).catch((err) => {
			log('магазин: ошибка установки', err);
			wc.executeJavaScript('window.__probletStore&&window.__probletStore.done(' + JSON.stringify(id) + ',false,' + JSON.stringify(String(err.message || err).slice(0, 80)) + ')').catch(() => {});
		});
	});
	// Вход через сайт расширения Chrome заканчивается переходом на chrome-extension://…/oauth_callback.html: отдаём адрес его фоновому процессу
	const handOver = (url) => {
		const page = extensions.callbackPage(url);
		if (!page) return false;
		log('расширение: передаю адрес входа фоновому процессу');
		wc.loadURL(page).catch(() => {});
		setTimeout(() => { if (alive() && tabs.includes(tab)) closeTab(tab.id); }, 1500);
		return true;
	};
	// Обычная страница уходит на внутреннюю (адрес в строке, переход назад, предупреждение о небезопасном сайте): вкладка становится виртуальной
	if (!wc.virtual) {
		const toVirtual = (url) => {
			setImmediate(() => {
				if (alive()) switchView(tab, url, true);
			});
		};
		// Страница, к которой привязана боковая панель расширения, или вкладка, заведённая расширением, остаётся настоящей:
		// иначе у неё сменился бы номер и расширение её потеряло бы
		const keepReal = () => (!!sideView && wc.id === sideTab) || !!tab.extOwned;
		wc.on('did-start-navigation', (d) => {
			if (d.isMainFrame && !d.isSameDocument && isVirtualFor(tab, d.url) && !(keepReal() && vtab.isVirtualUrl(d.url))) toVirtual(d.url);
		});
		wc.on('will-redirect', (e, url) => {
			if (e.isMainFrame === false || !isVirtualFor(tab, url) || (keepReal() && vtab.isVirtualUrl(url))) return;
			e.preventDefault();
			toVirtual(url);
		});
	}
	// Сайт, привязанный к другому контейнеру: вкладка продолжает в нём. did-start-navigation видит любой переход (адрес, ссылка, «назад»),
	// will-redirect — перенаправления сервера. Сам запрос из чужой сессии не уходит: его отменяет sessionGate
	if (!wc.virtual) {
		const toContainer = (url) => {
			const id = wrongContainer(tab, url);
			if (!id) return false;
			setImmediate(() => {
				if (alive()) switchContainer(tab, url, id);
			});
			return true;
		};
		wc.on('did-start-navigation', (d) => {
			if (d.isMainFrame && !d.isSameDocument) toContainer(d.url);
		});
		wc.on('will-redirect', (e, url) => {
			if (e.isMainFrame !== false && !e.defaultPrevented && toContainer(url)) e.preventDefault();
		});
	}
	// Ссылка или перенаправление на .onion из обычной вкладки открывается во вкладке Tor
	const toTor = (e, url) => {
		if (tab.tor || !isOnion(url) || e.isMainFrame === false) return false;
		e.preventDefault();
		setImmediate(() => openTor(url, { afterId: tab.id }));
		return true;
	};
	wc.on('will-redirect', (e, url) => { if (!toTor(e, url) && handOver(url)) e.preventDefault(); });
	wc.on('will-navigate', (e, url) => { if (!toTor(e, url) && handOver(url)) e.preventDefault(); });
	// Переход по ссылке Problet Share на странице: вместо сайта сервера — вкладка гостя
	wc.on('will-navigate', (e, url) => {
		if (e.isMainFrame === false || e.defaultPrevented) return;
		const target = share.linkTarget(url);
		if (!target) return;
		e.preventDefault();
		setImmediate(() => alive() && tab.view.webContents.loadURL(target).catch(() => {}));
	});
	wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
		if (!isMainFrame || code === -3) return;
		if (handOver(url)) return;
		// Tor ещё подключается или упал: вместо ошибки прокси — страница состояния, она сама откроет адрес, когда Tor будет готов
		if (tab.tor && /^https?:/i.test(url) && (!tor.ready || code === -130 || code === -115)) {
			wc.loadURL(torPageUrl(url)).catch(() => {});
			return;
		}
		const insecure = settings().httpsOnly && adblock.httpsFallback(url);
		if (insecure) {
			wc.loadURL(insecure).catch(() => {});
			return;
		}
		tab.failedText = description;
		tab.failedUrl = url; // в адресной строке остаётся адрес, который не открылся: опечатку можно сразу поправить
		wc.loadURL(errorPage(code, description, url)).catch(() => {});
	});
}

// opts: activate (по умолчанию да), lazy (загрузить при первом открытии), afterId, title, icon
function visibleTabs() {
	return tabs.filter((t) => (settings().spacesMerged || t.space === currentSpace) && !t.hidden);
}

// Свойства пространства: incognito — новые вкладки в нём открываются как инкогнито; local — оно не синхронизируется
const spaceFlag = (id, flag) => !!(spaces.find((x) => x.id === id) || {})[flag];

function spaceOf(opts) {
	if (opts.space && spaces.some((x) => x.id === opts.space)) return opts.space;
	const from = !settings().spacesMerged && opts.afterId && tabs.find((t) => t.id === opts.afterId);
	return from ? from.space : currentSpace;
}

const sameUrl = (a, b) => a === b || a.replace(/\/$/, '') === b.replace(/\/$/, '');

// Проводники и терминалы открываются в своих пространствах по умолчанию (настройки spaceFiles и spaceTerminal), пока пространство не названо явно
function defaultSpaceFor(url) {
	const key = /^problet:\/\/files([/?#]|$)/i.test(url || '') ? 'spaceFiles' : /^problet:\/\/terminal([/?#]|$)/i.test(url || '') ? 'spaceTerminal' : '';
	const id = key && settings()[key];
	return id && spaces.some((x) => x.id === id) ? id : '';
}

function createTab(url, opts = {}) {
	if (url) url = share.linkTarget(url) || url;
	if (!opts.space && !opts.afterId) {
		const space = defaultSpaceFor(url);
		if (space) opts = { ...opts, space };
	}
	// Вкладка, открытая из вкладки инкогнито, тоже инкогнито, а из вкладки Tor — тоже Tor
	if (opts.incognito === undefined && opts.afterId) {
		const from = tabs.find((t) => t.id === opts.afterId);
		if (from && from.incognito) opts = { ...opts, incognito: true, tor: from.tor || opts.tor };
	}
	// Вкладка, открытая из вкладки контейнера, остаётся в том же контейнере
	if (opts.container === undefined && opts.afterId) {
		const from = tabs.find((t) => t.id === opts.afterId);
		if (from && from.container) opts = { ...opts, container: from.container };
	}
	if (opts.tor) opts = { ...opts, incognito: true };
	else if (isOnion(url)) opts = { ...opts, incognito: true, tor: true };
	// В пространстве-инкогнито новые вкладки тоже инкогнито
	if (opts.incognito === undefined && !opts.hidden && spaceFlag(spaceOf(opts), 'incognito')) opts = { ...opts, incognito: true };
	if (opts.container && (opts.incognito || !containerOf(opts.container))) opts = { ...opts, container: '' }; // у инкогнито своя сессия, удалённого контейнера нет
	// Сайт, привязанный к контейнеру, открывается только в нём
	const bound = !opts.incognito && boundContainer(url);
	if (bound) opts = { ...opts, container: bound };
	// Свитч «Не открывать вторую идентичную вкладку»: вместо новой переходим в уже открытую с тем же адресом в текущем пространстве (при общем списке — среди всех)
	if (settings().noDuplicateTabs && url && !opts.lazy && !opts.hidden && !opts.duplicate && !startingUp) {
		const same = tabs.find((t) => !t.hidden && (settings().spacesMerged || t.space === currentSpace) && !!t.incognito === !!opts.incognito && !!t.tor === !!opts.tor && (t.container || '') === (opts.container || '') && sameUrl(t.pendingUrl || t.url, url));
		if (same) {
			activateTab(same.id);
			return same;
		}
	}
	const view = !opts.incognito && !opts.real && vtab.isVirtualUrl(url || '') ? new vtab.VirtualView(vhost) : newRealView({ incognito: !!opts.incognito, tor: !!opts.tor, container: opts.container || '' });
	const tab = { id: nextTabId++, view, title: opts.title || '', url: url || '', icon: opts.icon || '', loading: false, pendingUrl: null, pinned: !!opts.pinned, incognito: !!opts.incognito, tor: !!opts.tor, container: opts.container || '', space: spaceOf(opts), hidden: !!opts.hidden, created: Date.now(), lastActive: Date.now(), frozen: false, backSegs: [], fwdSegs: [], extOwned: !!opts.extOwned };

	let index = tabs.length;
	if (opts.afterId) {
		const i = tabs.findIndex((t) => t.id === opts.afterId);
		if (i >= 0) index = i + 1;
	}
	// Закреплённые вкладки всегда идут первыми
	index = tab.pinned ? Math.min(index, pinnedCount()) : Math.max(index, pinnedCount());
	tabs.splice(index, 0, tab);
	if (!view.virtual) {
		win.contentView.addChildView(view);
		raiseLayers();
	}
	view.setBounds(boundsFor(tab));
	wireTab(tab);

	if (!tab.incognito && tab.icon && originOf(tab.url)) iconByOrigin.set(originOf(tab.url), tab.icon);
	if (opts.lazy) {
		tab.pendingUrl = url;
		tab.frozen = 'discarded';
	}
	else if (tab.tor && !tor.ready && /^(https?|gemini|gopher|sernet):/i.test(url || '')) view.webContents.loadURL(torPageUrl(url)).catch(() => {});
	else if (url) view.webContents.loadURL(url).catch(() => {});
	if (tab.tor) startTor();

	log('новая вкладка', tab.id, url, tab.hidden ? 'без панели' : '', 'пространство', tab.space);
	if (!tab.incognito) addons.emit('tabCreated', { id: tab.id, url: url || '' });
	if (opts.activate !== false) {
		activateTab(tab.id);
	} else {
		sendTabs();
		scheduleSession();
	}
	return tab;
}

function activateTab(id) {
	const tab = tabs.find((t) => t.id === id);
	if (!tab) return;
	if (!tab.view.webContents || tab.view.webContents.isDestroyed()) {
		log('вкладка с уничтоженной страницей убрана', id);
		closeTab(id);
		return;
	}
	hideSuggest();
	if (tab.id !== activeId) { closeFind(); closePanel(); closePalette(false); closeShot(); }
	if (!settings().spacesMerged) currentSpace = tab.space;
	if (!tab.hidden) spaceActive[tab.space] = tab.id;
	const prev = activeTab();
	if (prev && prev !== tab) {
		if (splitPartner(prev) !== tab) {
			prev.view.setVisible(false);
			const pp = splitPartner(prev);
			if (pp) pp.view.setVisible(false);
		}
		prev.lastActive = Date.now();
		const pp = splitPartner(prev);
		if (pp) pp.lastActive = Date.now(); // вторая половина разделённого экрана была на виду до этой минуты
	}
	tab.lastActive = Date.now();
	if (tab.id !== activeId && !tab.incognito) addons.emit('tabActivated', { id: tab.id });
	if (tab.frozen === 'cdp') thawTab(tab);
	activeId = tab.id;
	for (const h of tabs.filter((t) => t.hidden && t !== tab)) closeTab(h.id); // страница без вкладки живёт, пока на неё смотрят
	tab.view.setVisible(true);
	const partner = splitPartner(tab);
	if (partner) {
		partner.view.setVisible(true);
		wakeTab(partner); // вторая половина разделённого экрана на виду, спать ей нельзя
	}
	layoutSplit();
	if (sideView) layout(); // боковая панель расширения видна только на своей вкладке
	wakeTab(tab);
	applySpaceFreeze();
	setWindowTitle(tab);
	if (isNewTab(tab.view.webContents.getURL() || tab.url) && !parental.check(tab.view.webContents.getURL() || tab.url)) focusAddress(); // на заблокированной новой вкладке фокус нужен полю пароля
	else focusWc(tab.view.webContents);
	sendTabs();
	sendState(true, true);
	scheduleSession();
}

// ---------- Заморозка вкладок ----------
// Замороженная вкладка либо приостановлена средствами Chromium (память занята, но скрипты не работают),
// либо, если включена выгрузка, закрывает страницу и загружает её заново при открытии

// Вкладка на экране: замороженная размораживается, выгруженная загружается
function wakeTab(tab) {
	if (tab.frozen === 'cdp') thawTab(tab);
	if (tab.pendingUrl) {
		const url = tab.pendingUrl;
		tab.pendingUrl = null;
		tab.frozen = false;
		if (!restoreFrozen(tab)) tab.view.webContents.loadURL(url).catch(() => {});
	}
}

// Вкладка на экране: активная и, если она в разделённом экране, вторая половина
function onScreen(tab) {
	return tab.id === activeId || splitPartner(activeTab()) === tab;
}

async function thawTab(tab) {
	if (tab.frozen !== 'cdp') return;
	tab.frozen = false;
	tab.frozenBy = '';
	const wc = tab.view.webContents;
	try {
		await wc.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' });
	} catch (e) { /* страница уже ушла */ }
	try {
		wc.debugger.detach();
	} catch (e) { /* не была подключена */ }
	sendTabs();
}

function canFreeze(tab) {
	const wc = tab.view.webContents;
	return !onScreen(tab) && !tab.hidden && !tab.frozen && !share.isShared(tab) && !!wc && !wc.isDestroyed() && /^(https?|file):/i.test(wc.getURL()) && !wc.isCurrentlyAudible() && !wc.isLoading() && !wc.debugger.isAttached();
}

async function freezeTab(tab, by) {
	if (!canFreeze(tab)) return;
	const wc = tab.view.webContents;
	if (settings().freezeDiscard) {
		discardTab(tab);
		return;
	}
	try {
		wc.debugger.attach('1.3');
		await wc.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' });
		tab.frozen = 'cdp';
		tab.frozenBy = by;
		log('вкладка заморожена', tab.id, by);
		if (onScreen(tab)) await thawTab(tab); // пока шла команда, вкладку успели открыть
	} catch (e) {
		try {
			wc.debugger.detach();
		} catch (e2) { /* не подключалась */ }
	}
	sendTabs();
}

// Выгрузка: на месте страницы остаётся пустая, которая загрузит адрес при открытии вкладки (как у вкладок прошлой сессии)
function discardTab(tab) {
	const old = tab.view;
	const url = old.webContents.getURL() || tab.url;
	if (!/^(https?|file):/i.test(url)) return; // внутренние страницы дёшевы, их не трогаем
	// Состояние страницы (история, прокрутка, введённое в поля) уходит на диск и возвращается при открытии вкладки.
	// У инкогнито следов на диске быть не должно: такая вкладка при открытии просто загрузится заново
	tab.frozenFile = '';
	if (!tab.incognito) {
		try {
			const nav = old.webContents.navigationHistory;
			const dir = path.join(app.getPath('userData'), 'frozen');
			fs.mkdirSync(dir, { recursive: true });
			tab.frozenFile = path.join(dir, tab.id + '.json');
			fs.writeFileSync(tab.frozenFile, JSON.stringify({ entries: nav.getAllEntries(), index: nav.getActiveIndex() }));
		} catch (e) {
			log('не удалось сохранить состояние вкладки', tab.id, e);
			tab.frozenFile = '';
		}
	}
	tab.pendingUrl = url;
	tab.frozen = 'discarded';
	tab.loading = false;
	swapView(tab, newRealView(tab));
	log('вкладка выгружена', tab.id, url);
	sendTabs();
}

function dropFrozenFile(tab) {
	if (tab.frozenFile) fs.rm(tab.frozenFile, { force: true }, () => {});
	tab.frozenFile = '';
}

// Возвращаем выгруженную страницу из файла: история и состояние страницы восстанавливаются, а не грузятся с нуля
function restoreFrozen(tab) {
	if (!tab.frozenFile) return false;
	try {
		const saved = JSON.parse(fs.readFileSync(tab.frozenFile, 'utf8'));
		dropFrozenFile(tab);
		if (!Array.isArray(saved.entries) || !saved.entries.length) return false;
		tab.view.webContents.navigationHistory.restore({ entries: saved.entries, index: saved.index }).catch(() => {});
		return true;
	} catch (e) {
		log('не удалось вернуть вкладку', tab.id, e);
		dropFrozenFile(tab);
		return false;
	}
}

// Заморозка по пространствам: вкладки пространств, которые не открыты, замораживаются; у открытого размораживаются
function applySpaceFreeze() {
	const s = settings();
	for (const t of tabs) {
		if (s.freezeSpaces && !s.spacesMerged && t.space !== currentSpace) freezeTab(t, 'space');
		else if (t.frozen === 'cdp' && t.frozenBy === 'space' && (!s.freezeSpaces || s.spacesMerged || t.space === currentSpace)) thawTab(t);
	}
}

// Заморозка по времени: вкладку, которую давно не открывали
function freezeIdle() {
	const min = Number(settings().freezeAfter);
	if (!min || !win || win.isDestroyed()) return;
	const limit = Date.now() - min * FREEZE_MINUTE;
	for (const t of tabs) if (t.lastActive < limit) freezeTab(t, 'idle');
}
const FREEZE_MINUTE = Number(process.env.PROBLET_TEST_FREEZE_MINUTE_MS) || 60000; // тесты укорачивают минуту, чтобы не ждать заморозку
setInterval(freezeIdle, Math.min(20000, FREEZE_MINUTE / 3));

function pinnedCount() {
	return tabs.filter((t) => t.pinned).length;
}

function setPinned(id, pinned) {
	const i = tabs.findIndex((t) => t.id === id);
	if (i < 0 || tabs[i].pinned === pinned) return;
	const [tab] = tabs.splice(i, 1);
	if (pinned) {
		// Запоминаем место среди обычных вкладок, чтобы при откреплении вернуть вкладку туда же
		tab.restIndex = tabs.slice(pinnedCount()).filter((t) => t.pinned === false).length ? i - pinnedCount() : 0;
		tab.pinned = true;
		tabs.splice(pinnedCount(), 0, tab); // конец блока закреплённых
	} else {
		tab.pinned = false;
		const start = pinnedCount();
		const rest = tabs.length - start;
		tabs.splice(start + Math.min(Math.max(0, tab.restIndex || 0), rest), 0, tab);
		delete tab.restIndex;
	}
	sendTabs();
	scheduleSession();
}

// to — позиция среди остальных вкладок (без перетаскиваемой)
function moveTab(id, to) {
	const i = tabs.findIndex((t) => t.id === id);
	if (i < 0 || !Number.isInteger(to)) return;
	const [tab] = tabs.splice(i, 1);
	// to считается среди видимых вкладок: переводим в позицию общего списка
	const vis = tabs.filter((t) => (settings().spacesMerged || t.space === tab.space) && !t.hidden);
	const at = Math.min(Math.max(0, to), vis.length);
	const target = vis[at];
	if (target) tabs.splice(tabs.indexOf(target), 0, tab);
	else tabs.splice(vis.length ? tabs.indexOf(vis[vis.length - 1]) + 1 : tabs.length, 0, tab);
	const pinned = tabs.filter((t) => t.pinned);
	const rest = tabs.filter((t) => !t.pinned);
	tabs.splice(0, tabs.length, ...pinned, ...rest);
	sendTabs();
	scheduleSession();
}

const closedTabs = []; // недавно закрытые вкладки, последняя в конце
const CLOSED_LIMIT = 15;

function rememberClosed(tab) {
	const url = tab.pendingUrl || tab.view.webContents.getURL() || tab.url;
	if (!url || url === NEWTAB || url.startsWith('view-source:')) return;
	closedTabs.push({ url, title: tab.title, icon: tab.icon, pinned: tab.pinned, container: tab.container || '' });
	if (closedTabs.length > CLOSED_LIMIT) closedTabs.shift();
}

function reopenTab(index) {
	const i = Number.isInteger(index) ? index : closedTabs.length - 1;
	const [item] = closedTabs.splice(i, 1);
	if (item) createTab(item.url, { title: item.title, icon: item.icon, pinned: item.pinned, container: item.container || '' });
}

function closeTab(id) {
	const index = tabs.findIndex((t) => t.id === id);
	if (index < 0) return;
	log('закрыта вкладка', id, tabs[index].url, tabs[index].view.webContents ? '' : '(страница уже уничтожена)');
	if (tabs.length > 1 && !tabs[index].incognito && !tabs[index].hidden && tabs[index].view.webContents && !tabs[index].view.webContents.isDestroyed()) rememberClosed(tabs[index]); // адреса из инкогнито не запоминаем
	const vIndex = tabs.filter((t) => (settings().spacesMerged || t.space === tabs[index].space) && !t.hidden).indexOf(tabs[index]);
	const [tab] = tabs.splice(index, 1);
	if (split && (tab.id === split.a || tab.id === split.b)) clearSplit();
	if (!tab.incognito) addons.emit('tabClosed', { id: tab.id });
	dropFrozenFile(tab);
	pwOffers.delete(tab.id);
	share.closed(tab);
	if (tab.autoRefresh) clearInterval(tab.autoRefresh.timer);
	const lastIncognito = tab.incognito && !tab.tor && !tabs.some((t) => t.incognito && !t.tor);
	const lastTor = tab.tor && !tabs.some((t) => t.tor);
	if (!tab.view.virtual) win.contentView.removeChildView(tab.view);
	const dying = tab.view.webContents;
	if (dying && !dying.isDestroyed()) dying.close();
	if (lastIncognito) wipeIncognito();
	if (lastTor) stopTor();
	if (!tabs.length) {
		win.close();
		return;
	}
	if (tab.id === activeId) {
		activeId = null;
		const same = tabs.filter((t) => (settings().spacesMerged || t.space === tab.space) && !t.hidden);
		const back = tab.hidden ? same.find((t) => t.id === spaceActive[tab.space]) || (settings().spacesMerged ? tabs.find((t) => t.id === spaceActive[tab.space]) : null) : null;
		if (same.length) activateTab((back || same[Math.min(Math.max(0, vIndex), same.length - 1)]).id);
		else createTab(NEWTAB, { space: tab.space }); // пространство опустело — открываем в нём пустую вкладку
	} else if (!visibleTabs().length) {
		createTab(NEWTAB);
	} else {
		sendTabs();
		scheduleSession();
	}
}

function switchTab(delta) {
	const vis = visibleTabs();
	if (vis.length < 2) return;
	const index = vis.findIndex((t) => t.id === activeId);
	activateTab(vis[(index + delta + vis.length) % vis.length].id);
}

// Внутренние страницы открываются отдельной вкладкой (настройки — если включено в них): если она уже есть, переключаемся на неё
function openInternal(name) {
	if (!INTERNAL_PAGES.has(name)) return;
	const url = 'problet://' + name;
	if (name === 'terminal') return createTab(url + '/'); // кнопка терминала: каждый раз новый терминал, у каждого своя оболочка
	if (name !== 'settings' || settings().settingsAsTab) {
		const existing = tabs.find((t) => (settings().spacesMerged || t.space === currentSpace) && (t.pendingUrl || t.url).startsWith(url) && !(name === 'notepad' && /[?&]f=/.test(t.pendingUrl || t.url))); // блокнот с открытым файлом не считается: нужна страница своего листа
		if (existing) activateTab(existing.id);
		else createTab(url);
		return;
	}
	navigate(url);
}

// Файл, который система передала браузеру (двойной щелчок, «Открыть с помощью»): текстовый открывается в блокноте, если это включено.
// Страницы html открываются как страницы: Problet — браузер по умолчанию для них
// Особые места системы приходят от других программ адресами вроде trash:/// и computer:///: на Linux это обычные папки
function specialFolder(url) {
	let dir = '';
	if (/^trash:/i.test(url)) dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'Trash', 'files'); // корзина: остальное делает проводник Problet
	else if (/^computer:/i.test(url)) dir = '/';
	else if (/^network:/i.test(url)) dir = path.join('/run/user', String(process.getuid()), 'gvfs'); // сетевые папки подключены системой сюда
	else if (/^x-nautilus-desktop:/i.test(url)) dir = app.getPath('desktop');
	else return '';
	if (/^trash:/i.test(url)) fs.mkdirSync(dir, { recursive: true });
	return 'problet://files/?p=' + encodeURIComponent(dir);
}

function externalFileUrl(url) {
	if (process.platform === 'linux') {
		const special = specialFolder(url);
		if (special) return special;
	}
	if (!/^file:/i.test(url)) return url;
	try {
		const p = fileURLToPath(url);
		if (/\.pmd$/i.test(p) || (settings().notepadDefault && ipcFiles.NOTEPAD_FILES.test(p) && !/\.(html?|xhtml)$/i.test(p))) return 'problet://notepad/?f=' + encodeURIComponent(p);
	} catch (e) { /* не файл на диске: остаётся как есть */ }
	return url;
}

let startingUp = false;
function openStartupTabs() {
	fs.rmSync(path.join(app.getPath('userData'), 'frozen'), { recursive: true, force: true }); // файлы выгруженных вкладок живут только до перезапуска
	const s = settings();
	const launch = cli.parse(process.argv.slice(app.isPackaged ? 1 : 2));
	const arg = launch.rest.find((a) => !a.startsWith('-'));
	const saved = store.getSession();
	let list = [];
	let active = 0;
	spaces = saved.spaces;
	currentSpace = saved.space; // пространство, где закрыли браузер, при любом режиме запуска: новые вкладки открываются в нём

	if (s.startup === 'session') {
		list = saved.tabs.map((t) => ({ ...t, restored: true }));
		active = saved.active;
	} else {
		// Закреплённые вкладки возвращаются при любом режиме запуска
		list = saved.tabs.filter((t) => t.pinned).map((t) => ({ ...t, restored: true }));
		active = list.length;
		if (s.startup === 'url' && s.startupUrl) {
			const r = resolveInput(s.startupUrl);
			if (r) list.push({ url: r.url });
		}
	}
	if (arg) {
		const r = resolveInput(arg, true);
		if (r) {
			if (r.search) store.addSearch(r.search);
			list.push({ url: externalFileUrl(r.url) });
			active = list.length - 1;
		}
	}
	// problet --terminal-folder <папка> / --terminal <команда> при первом запуске: терминал открытой вкладкой
	if (launch.terminal && !headless.enabled) {
		list.push({ url: terminalUrl(launch, process.cwd()) });
		active = list.length - 1;
	}
	// Первый запуск на чистом профиле: страница с выбором языка и главных настроек
	if (!s.welcomeDone && !headless.enabled) {
		list.push({ url: 'problet://welcome/' });
		active = list.length - 1;
	}
	if (active >= list.length) list.push({ url: NEWTAB });
	active = Math.min(Math.max(0, active), list.length - 1);

	// Вкладки прошлой сессии, кроме открытой, подгружаются только когда на них перейдут
	startingUp = true;
	const made = list.map((item, i) => createTab(item.url, {
		activate: i === active,
		lazy: !!item.restored && i !== active && s.freezeStart && !vtab.isVirtualUrl(item.url), // внутренние страницы браузера лёгкие и грузятся сразу
		title: item.title,
		icon: item.icon,
		pinned: !!item.pinned,
		space: item.space,
		container: item.container || '',
	}));
	startingUp = false;
	// Тайлинг прошлой сессии: обе вкладки на месте, значит, они снова рядом
	if (s.startup === 'session' && saved.split) {
		const a = made[saved.split.a];
		const b = made[saved.split.b];
		const back = activeId;
		if (a && b) {
			startSplit(b.id, a.id, saved.split.ratio);
			if (back !== activeId && tabs.some((t) => t.id === back)) activateTab(back);
		}
	}
}

// ---------- Обновление открытых страниц браузера при изменении данных ----------

const changedKinds = new Set();
let changeTimer = null;

let lastChannel = null;
store.onChange((kind) => {
	if (kind === 'bookmarks' || kind === 'all') sendBar();
	if (kind === 'settings' || kind === 'all') {
		// Смена потока обновлений: сразу проверяем заново, чтобы статус соответствовал выбранному потоку
		const c = settings().updateChannel;
		if (lastChannel !== null && c !== lastChannel) {
			updater.setChannel(c);
			updater.check();
		}
		lastChannel = c;
	}
	changedKinds.add(kind);
	if (changeTimer) return;
	changeTimer = setTimeout(() => {
		changeTimer = null;
		const kinds = [...changedKinds];
		changedKinds.clear();
		for (const t of tabs) {
			const wc = t.view.webContents;
			if (wc && !wc.isDestroyed() && wc.getURL().startsWith('problet://')) wc.send('data-changed', kinds);
		}
		if (panel && panelOpen) panel.webContents.send('data-changed', kinds);
	}, 250);
});

// Скрипт для DevTools: запоминает «больше не показывать» и закрывает плашку, если она уже успела появиться (при самом первом открытии)
const LOCALE_BAR_OFF = '(' + function () {
	InspectorFrontendHost.setPreference('disable-locale-info-bar', 'true');
	const buttons = (root, out) => {
		if (root.shadowRoot) buttons(root.shadowRoot, out);
		for (const c of root.children || []) {
			if (c.tagName === 'DEVTOOLS-BUTTON') out.push(c);
			buttons(c, out);
		}
		return out;
	};
	const closeBar = () => {
		const all = buttons(document.body, []);
		const match = all.find((b) => /Always match|Switch DevTools/i.test(b.textContent));
		if (!match) return false;
		// Ищем кнопку «Don't show again» в той же плашке, поднимаясь вверх от найденной кнопки
		let node = match;
		for (let i = 0; i < 8 && node; i++) {
			const root = node.getRootNode();
			node = node.parentNode || (root && root.host);
			if (!node || !node.querySelectorAll) continue;
			const hit = buttons(node, []).find((b) => /Don.t show again/i.test(b.textContent));
			if (hit) {
				hit.click();
				return true;
			}
		}
		return false;
	};
	let tries = 0;
	const timer = setInterval(() => {
		if (closeBar() || ++tries > 40) clearInterval(timer);
	}, 250);
}.toString() + ')()';

// ---------- Менеджер паролей ----------

// Пароль, который страница только что отправила и который можно сохранить: { tabId -> { origin, username, password, update } }
const pwOffers = new Map();

function frameOrigin(e) {
	const frame = e.senderFrame;
	if (!frame || frame !== e.sender.mainFrame) return '';
	try {
		const u = new URL(frame.url);
		return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : '';
	} catch (err) {
		return '';
	}
}

function frameOriginOfUrl(url) {
	try {
		return new URL(url).origin;
	} catch (err) {
		return '';
	}
}

const tabOfSender = (e) => tabs.find((t) => t.view.webContents === e.sender) || null;

function offerFor(tab) {
	const o = tab && pwOffers.get(tab.id);
	return o ? { username: o.username, origin: o.origin, update: o.update, unlocked: vault.isUnlocked() } : null;
}

// Страница отправила форму с паролем
ipcMain.on('pw:submit', (e, data) => {
	const tab = tabOfSender(e);
	const origin = frameOrigin(e);
	if (!tab || tab.incognito || !origin || !settings().pwOffer || !data || typeof data !== 'object') return;
	const username = String(data.username || '').slice(0, 300);
	const password = String(data.password || '').slice(0, 1000);
	if (!password) return;
	if (vault.isUnlocked() && vault.has(origin, username, password)) {
		pwOffers.delete(tab.id);
	} else {
		const update = vault.isUnlocked() && vault.hasLogin(origin, username);
		pwOffers.set(tab.id, { origin, username, password, update, at: Date.now() });
	}
	if (tab.id === activeId) {
		sendState();
		if (!panelOpen) openPanel('pwsave', { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8) });
	}
});

// ---------- Ключи доступа (passkeys) ----------

// Окно подтверждения: номер нажатой кнопки или -1 (отмена). В проверках браузера ответ задаёт PROBLET_TEST_PASSKEY
async function askPasskey(options) {
	if (process.env.PROBLET_TEST_PASSKEY) return process.env.PROBLET_TEST_PASSKEY === 'deny' ? -1 : Number(process.env.PROBLET_TEST_PASSKEY) || 0;
	const r = await dialog.showMessageBox(win, { type: 'question', noLink: true, cancelId: options.buttons.length - 1, ...options });
	return r.response === options.buttons.length - 1 ? -1 : r.response;
}

async function passkeyRun(tab, origin, kind, options) {
	const denied = (msg) => new passkeys.PasskeyError('NotAllowedError', msg);
	if (!vault.exists() || !vault.isUnlocked()) {
		const r = await askPasskey({ title: 'Ключ доступа', message: 'Хранилище паролей закрыто', detail: 'Ключи доступа лежат в хранилище паролей. Открой его (нужен мастер-пароль) и повтори вход на сайте.', buttons: ['Открыть хранилище', 'Отмена'] });
		if (r === 0) openInternal('passwords');
		throw denied('Хранилище паролей закрыто');
	}
	if (kind === 'create') {
		const req = passkeys.parseCreate(origin, options);
		if (tab.incognito) throw denied('В окне инкогнито ключи доступа не сохраняются');
		// Отказ, только если сайт сам назвал ключ, который уже есть. Без списка — новый ключ заменит прежний ключ того же пользователя
		if (req.exclude.length && vault.passkeysFor(req.rpId, req.exclude).length) throw new passkeys.PasskeyError('InvalidStateError', 'Ключ для этого аккаунта уже есть');
		const who = req.displayName || req.userName || 'без имени';
		if ((await askPasskey({ title: 'Ключ доступа', message: 'Создать ключ доступа для ' + req.rpId + '?', detail: 'Аккаунт: ' + who + (req.userName && req.displayName && req.userName !== req.displayName ? ' (' + req.userName + ')' : '') + '\n\nКлюч будет храниться в зашифрованном хранилище паролей Problet.', buttons: ['Создать', 'Отмена'] })) !== 0) throw denied('Создание ключа отменено');
		const made = passkeys.create(req);
		vault.passkeyAdd(made.entry);
		return made.response;
	}
	const req = passkeys.parseGet(origin, options);
	const list = vault.passkeysFor(req.rpId, req.allow).slice(0, 5);
	if (!list.length) throw denied('Для этого сайта нет ключей доступа');
	const name = (k) => k.displayName || k.userName || 'без имени';
	const pick = await askPasskey(list.length === 1
		? { title: 'Ключ доступа', message: 'Войти на ' + req.rpId + '?', detail: 'Аккаунт: ' + name(list[0]), buttons: ['Войти', 'Отмена'] }
		: { title: 'Ключ доступа', message: 'Войти на ' + req.rpId + ': выбери аккаунт', buttons: [...list.map(name), 'Отмена'] });
	if (pick < 0 || !list[pick]) throw denied('Вход отменён');
	const done = passkeys.assert(req, list[pick]);
	vault.passkeyUsed(list[pick].credentialId, done.signCount);
	return done.response;
}

ipcMain.handle('passkey:run', async (e, kind, options) => {
	try {
		const tab = tabOfSender(e);
		const origin = frameOrigin(e);
		if (!tab || !origin || (kind !== 'create' && kind !== 'get')) throw new passkeys.PasskeyError('NotAllowedError', 'Ключи доступа доступны только на странице вкладки');
		return { ok: await passkeyRun(tab, origin, kind, options) };
	} catch (err) {
		return { error: err.passkey || 'NotAllowedError', message: String(err.message || err).slice(0, 200) };
	}
});
handle('passkey:list', () => vault.passkeyList());
handle('passkey:remove', (id) => vault.passkeyRemove(String(id)));

handle('pw:offer-current', () => {
	const tab = activeTab();
	const o = offerFor(tab);
	return o ? { ...o, tabId: tab.id, exists: vault.exists(), min: vault.MIN_MASTER } : null;
});

// Человек нажал на поле входа: показываем окно подстановки (с вводом мастер-пароля, если хранилище закрыто), раз на страницу
const fillAsked = new Set();
function forgetFillAsked(tabId) {
	for (const k of fillAsked) if (k.startsWith(tabId + '|')) fillAsked.delete(k);
}
let fillCtx = null; // { tabId, origin }: для какой страницы открыто окно подстановки
// Шаблонные логины делятся сами: со знаком @ — адреса почты, остальные — юзернеймы. Номер в списке сохраняется: по нему подставляют
const isEmailLogin = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const templateItems = (kind) => settings().loginTemplates.map((username, i) => ({ i, username })).filter((x) => (kind === 'email') === isEmailLogin(x.username));

// Надёжный пароль: 20 знаков, буквы обоих регистров и цифры (без символов: их не принимают некоторые сайты)
function generatePassword() {
	const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
	const all = sets.join('');
	const pick = (s) => s[require('crypto').randomInt(s.length)];
	const chars = sets.map(pick);
	while (chars.length < 20) chars.push(pick(all));
	for (let i = chars.length - 1; i > 0; i--) {
		const j = require('crypto').randomInt(i + 1);
		[chars[i], chars[j]] = [chars[j], chars[i]];
	}
	return chars.join('');
}

ipcMain.on('pw:need-fill', (e, hasPass, signup, kind, gen) => {
	const tab = tabOfSender(e);
	const origin = frameOrigin(e);
	if (!tab || !origin || tab.id !== activeId || panelOpen) return;
	kind = kind === 'email' ? 'email' : 'user';
	// Поле нового пароля на форме создания аккаунта: предлагаем придумать пароль
	if (gen) {
		if (!settings().pwGenerate) return;
		const gkey = tab.id + '|' + e.senderFrame.url + '|generate';
		if (fillAsked.has(gkey)) return;
		fillAsked.add(gkey);
		fillCtx = { tabId: tab.id, origin, gen: true, password: generatePassword(), key: gkey };
		openPanel('pwfill', { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8) });
		return;
	}
	// При создании аккаунта предлагаем заготовленные логины (хранилище не нужно), а старые пароли не подставляем
	const templates = !!signup && templateItems(kind).length > 0;
	if (!templates) {
		if (!settings().pwFill || !vault.exists()) return;
		if (vault.isUnlocked() && !vault.forOrigin(origin).length) return;
	}
	const key = tab.id + '|' + e.senderFrame.url + '|' + !!hasPass + '|' + templates + '|' + kind; // на странице входа в два шага спросим ещё раз, когда появится пароль
	if (fillAsked.has(key)) return;
	if (fillAsked.size > 2000) fillAsked.clear();
	fillAsked.add(key);
	fillCtx = { tabId: tab.id, origin, templates, kind, key };
	openPanel('pwfill', { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8) });
});
// Человек нажал на поле одноразового кода: предлагаем код 2FA записей этого сайта
ipcMain.on('pw:need-otp', (e) => {
	const tab = tabOfSender(e);
	const origin = frameOrigin(e);
	if (!tab || !origin || tab.id !== activeId || panelOpen || !settings().pwFill || !vault.exists()) return;
	if (vault.isUnlocked() && !otpEntries(origin).length) return;
	const key = tab.id + '|' + e.senderFrame.url + '|otp';
	if (fillAsked.has(key)) return;
	fillAsked.add(key);
	fillCtx = { tabId: tab.id, origin, otp: true, key };
	openPanel('pwfill', { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8) });
});
const otpEntries = (origin) => vault.forOrigin(origin).filter((x) => x.code);

handle('pw:fill-options', () => {
	if (!fillCtx) return null;
	if (fillCtx.otp) return { host: new URL(fillCtx.origin).hostname, otp: true, unlocked: vault.isUnlocked(), items: vault.isUnlocked() ? otpEntries(fillCtx.origin).map((x, i) => ({ i, username: x.username })) : [] };
	if (fillCtx.gen) return { host: new URL(fillCtx.origin).hostname, gen: true, unlocked: true, password: fillCtx.password, items: [] };
	// Сохранённых записей для сайта нет, а шаблонные логины есть — предлагаем их (скорее всего, это новый аккаунт)
	if (!fillCtx.templates && vault.isUnlocked() && !vault.forOrigin(fillCtx.origin).length && templateItems(fillCtx.kind).length) fillCtx.templates = true;
	if (fillCtx.templates) return { host: new URL(fillCtx.origin).hostname, templates: true, unlocked: true, items: templateItems(fillCtx.kind) };
	const items = vault.isUnlocked() ? vault.forOrigin(fillCtx.origin).map((x, i) => ({ i, username: x.username })) : [];
	// Окно закроется пустым: не считаем, что мы уже спрашивали, иначе на следующем поле (например, почте) ничего не предложим
	if (vault.isUnlocked() && !items.length) fillAsked.delete(fillCtx.key);
	return { host: new URL(fillCtx.origin).hostname, unlocked: vault.isUnlocked(), items };
});
handle('pw:fill-regen', () => {
	if (!fillCtx || !fillCtx.gen) return '';
	fillCtx.password = generatePassword();
	return fillCtx.password;
});
handle('pw:fill-generated', () => {
	const tab = fillCtx && fillCtx.gen && tabs.find((t) => t.id === fillCtx.tabId);
	if (!tab || tab.view.webContents.isDestroyed() || frameOriginOfUrl(tab.view.webContents.getURL()) !== fillCtx.origin) throw new Error('Страница уже другая');
	tab.view.webContents.send('pw:fill', { username: '', password: fillCtx.password, generated: true });
});
handle('pw:fill-pick', (i) => {
	const tab = fillCtx && tabs.find((t) => t.id === fillCtx.tabId);
	if (!tab || tab.view.webContents.isDestroyed() || frameOriginOfUrl(tab.view.webContents.getURL()) !== fillCtx.origin) throw new Error('Страница уже другая');
	if (fillCtx.templates) {
		const login = settings().loginTemplates[Number(i)];
		if (!login) throw new Error('Логин не найден');
		tab.view.webContents.send('pw:fill', { username: login, password: '' });
		return;
	}
	const entry = (fillCtx.otp ? otpEntries(fillCtx.origin) : vault.forOrigin(fillCtx.origin))[Number(i)];
	if (!entry) throw new Error('Запись не найдена');
	if (fillCtx.otp) {
		tab.view.webContents.send('pw:fill-otp', entry.code);
		return;
	}
	tab.view.webContents.send('pw:fill', { username: entry.username, password: entry.password });
});


function acceptOffer(tabId) {
	const o = pwOffers.get(tabId);
	if (!o) return false;
	if (!vault.isUnlocked()) return false;
	vault.add({ origin: o.origin, username: o.username, password: o.password });
	pwOffers.delete(tabId);
	if (tabId === activeId) sendState();
	return true;
}

// Кнопка-ключ в адресной строке: сохранить сразу, а если хранилище закрыто — открыть менеджер паролей
ipcMain.on('pw-offer-accept', (e) => {
	if (!fromToolbar(e) || !activeId) return;
	if (!acceptOffer(activeId)) openInternal('passwords');
});

const pendingList = () => [...pwOffers.entries()].map(([tabId, o]) => ({ tabId, origin: o.origin, username: o.username, update: o.update }));

function checkMasterArg(v) {
	if (typeof v !== 'string') throw new Error('Некорректный пароль');
	return v;
}

handle('pw:status', () => ({ exists: vault.exists(), unlocked: vault.isUnlocked(), pending: pendingList(), min: vault.MIN_MASTER }));
handle('pw:create', (master) => {
	vault.create(checkMasterArg(master));
	vault.setAutoLock(settings().pwLock);
	sendState();
});
handle('pw:unlock', (master) => {
	vault.unlock(checkMasterArg(master));
	vault.setAutoLock(settings().pwLock);
	sendState();
	sync.soon(1000); // пароли синхронизируются, пока хранилище открыто
});
handle('pw:lock', () => {
	vault.lock();
});
handle('pw:list', () => vault.list());
handle('pw:add', (item) => {
	const o = item && typeof item === 'object' ? item : {};
	let origin = '';
	try {
		const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(o.origin)) ? String(o.origin) : 'https://' + String(o.origin));
		if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('x');
		origin = u.origin;
	} catch (err) {
		throw new Error('Некорректный адрес сайта');
	}
	return vault.add({ origin, username: o.username, password: o.password, totp: String(o.totp || '') });
});
handle('pw:update', (id, patch) => vault.update(String(id), patch && typeof patch === 'object' ? { username: patch.username, password: patch.password, totp: patch.totp === undefined ? undefined : String(patch.totp) } : {}));
handle('pw:remove', (id) => vault.remove(String(id)));
// Проверка паролей: утечки (сервис Have I Been Pwned отдаёт список хешей по первым 5 символам SHA-1, сам пароль и его хеш целиком не уходят),
// повторы и короткие пароли (локально). Хранилище должно быть открыто
handle('pw:check', async () => {
	if (!vault.isUnlocked()) throw new Error('Хранилище паролей закрыто: открой его на странице паролей');
	const items = vault.all();
	const base = process.env.PROBLET_TEST_PWNED_URL || 'https://api.pwnedpasswords.com/range/';
	const crypto = require('crypto');
	const ranges = new Map();
	const counts = new Map();
	for (const it of items) if (it.password) counts.set(it.password, (counts.get(it.password) || 0) + 1);
	const found = new Map();
	for (const pw of counts.keys()) {
		const h = crypto.createHash('sha1').update(pw, 'utf8').digest('hex').toUpperCase();
		const prefix = h.slice(0, 5);
		if (!ranges.has(prefix)) {
			const res = await net.fetch(base + prefix, { signal: AbortSignal.timeout(15000), headers: { 'Add-Padding': 'true' } });
			if (!res.ok) throw new Error('Сервис проверки утечек не ответил (' + res.status + ')');
			ranges.set(prefix, await res.text());
		}
		for (const line of ranges.get(prefix).split(/\r?\n/)) {
			const [suffix, n] = line.split(':');
			if (suffix && suffix.trim() === h.slice(5)) {
				const k = Number(n);
				if (k > 0) found.set(pw, k);
			}
		}
	}
	const problems = [];
	for (const it of items) {
		const leaked = found.get(it.password) || 0;
		const reused = (counts.get(it.password) || 0) > 1;
		const weak = String(it.password || '').length < 8;
		if (leaked || reused || weak) problems.push({ id: it.id, origin: it.origin, username: it.username, leaked, reused, weak });
	}
	return { total: items.length, problems };
});
handle('pw:reveal', (id) => vault.reveal(String(id)));
handle('pw:totp-secret', (id) => vault.revealTotp(String(id)));
handle('pw:totp-codes', () => vault.totpCodes());
handle('pw:change-master', (oldMaster, newMaster) => vault.changeMaster(checkMasterArg(oldMaster), checkMasterArg(newMaster)));
// Для выгрузки и загрузки паролей мастер-пароль нужен всегда, даже если хранилище уже открыто
function confirmMaster(master) {
	checkMasterArg(master);
	if (!vault.exists()) throw new Error('Хранилища паролей ещё нет');
	if (vault.isUnlocked()) vault.verify(master);
	else vault.unlock(master);
	vault.setAutoLock(settings().pwLock);
}

handle('pw:export', async (master) => {
	confirmMaster(master);
	const entries = vault.all();
	if (!entries.length) throw new Error('В хранилище пока нет паролей');
	const name = 'problet-passwords-' + dateStamp() + '.csv';
	let target;
	if (process.env.PROBLET_TEST_SAVE_DIR) {
		target = path.join(process.env.PROBLET_TEST_SAVE_DIR, name);
	} else {
		const r = await dialog.showSaveDialog(win, { title: 'Экспорт паролей', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'CSV', extensions: ['csv'] }] });
		if (r.canceled || !r.filePath) return { canceled: true };
		target = r.filePath;
	}
	await fs.promises.writeFile(target, passcsv.toCsv(entries), { encoding: 'utf8', mode: 0o600 });
	return { message: 'Паролей выгружено: ' + entries.length + (entries.some((e) => e.totp) ? ', вместе с ключами 2FA' : '') + '. Файл не зашифрован, не оставляй его лежать: ' + target };
});

handle('pw:import', async (master) => {
	confirmMaster(master);
	let file = process.env.PROBLET_TEST_IMPORT_FILE;
	if (!file) {
		const r = await dialog.showOpenDialog(win, { title: 'Импорт паролей', properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }] });
		if (r.canceled || !r.filePaths[0]) return { canceled: true };
		file = r.filePaths[0];
	}
	const stat = await fs.promises.stat(file);
	if (stat.size > 20 * 1024 * 1024) throw new Error('Файл слишком большой');
	const rows = passcsv.parse(await fs.promises.readFile(file, 'utf8'));
	let added = 0;
	let updated = 0;
	let skipped = 0;
	let badTotp = 0;
	for (const row of rows) {
		let origin = '';
		try {
			const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(row.url) ? row.url : 'https://' + row.url);
			if (u.protocol === 'http:' || u.protocol === 'https:') origin = u.origin;
		} catch (err) { /* адрес не разобрался */ }
		if (!origin || !row.password) {
			skipped++;
			continue;
		}
		let secret = '';
		try {
			secret = totp.normalize(row.totp);
		} catch (err) {
			badTotp++; // сам пароль всё равно нужен
		}
		const existed = vault.hasLogin(origin, row.username);
		if (existed && vault.has(origin, row.username, row.password, secret)) {
			skipped++;
			continue;
		}
		vault.add({ origin, username: row.username, password: row.password, totp: secret });
		if (existed) updated++;
		else added++;
	}
	return { message: 'Добавлено: ' + added + ', обновлено: ' + updated + (skipped ? ', пропущено (повторы и неверные адреса): ' + skipped : '') + (badTotp ? ', ключей 2FA не разобрано: ' + badTotp : '') };
});

handle('pw:pending-save', (tabId) => {
	if (!acceptOffer(Number(tabId))) throw new Error('Сначала открой хранилище');
});
handle('pw:pending-drop', (tabId) => {
	pwOffers.delete(Number(tabId));
	sendState();
});

// ---------- Горячие клавиши (назначаются в настройках, см. pages/accel.js) ----------

let capturingHotkey = false; // пока на странице настроек записывают сочетание, команды не выполняем

// Перевод страниц: целевой язык — из настроек, «авто» берёт язык интерфейса
const translator = pageTranslate.create({ onChange: (tab) => { if (tab.id === activeId) sendState(); }, log });
// Чтение вслух встроенными голосами: звук играет панель браузера
const reader = tts.create({ target: () => (win && !win.isDestroyed() ? win.webContents : null), voice: () => settings().ttsVoice, log });
const translateTarget = () => (settings().translateTo && settings().translateTo !== 'auto' ? settings().translateTo : i18nMain.lang());

// Тёмная тема любой страницы: инверсия цветов, повторный вызов возвращает как было
// Фон вида вкладки = фон самой страницы. Ещё не отрисованные при быстрой прокрутке куски Chromium заливает фоном вида:
// с фоном темы на светлых страницах это чёрные полосы. Цвет считается в отдельном мире, страница его не видит и не подменит.
// Учитываем и «тёмную страницу» (фильтр invert + hue-rotate на <html>)
const PAGE_BG_JS = `(() => {
	const parse = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
	const html = document.documentElement;
	let c = parse(getComputedStyle(html).backgroundColor);
	if (!c || c.a === 0) c = document.body ? parse(getComputedStyle(document.body).backgroundColor) : null;
	const darkCanvas = /dark/.test(getComputedStyle(html).colorScheme) && matchMedia('(prefers-color-scheme: dark)').matches;
	const base = darkCanvas ? { r: 18, g: 18, b: 18 } : { r: 255, g: 255, b: 255 };
	if (!c || c.a === 0) c = { ...base, a: 1 };
	let r = c.r * c.a + base.r * (1 - c.a), g = c.g * c.a + base.g * (1 - c.a), b = c.b * c.a + base.b * (1 - c.a);
	if (/invert/.test(html.style.filter)) {
		r = 255 - r; g = 255 - g; b = 255 - b;
		const m = [[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]]; // hue-rotate(180deg)
		[r, g, b] = m.map((row) => row[0] * r + row[1] * g + row[2] * b);
	}
	const hex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
	return '#' + hex(r) + hex(g) + hex(b);
})()`;
function syncPageBg(tab) {
	if (!tab || !tab.view || tab.view.virtual) return;
	const wc = tab.view.webContents;
	if (wc.isDestroyed()) return;
	// мир 990: ниже миров аддонов (1001 и дальше) и не 999 (мир предзагрузки)
	wc.executeJavaScriptInIsolatedWorld(990, [{ code: PAGE_BG_JS }]).then((hex) => {
		if (!/^#[0-9a-f]{6}$/.test(hex) || !tab.view || tab.view.virtual) return;
		tab.pageBg = hex;
		tab.view.setBackgroundColor(hex);
	}).catch(() => {});
}

// Возвращает true, если тёмная тема страницы теперь включена
const DARK_PAGE_JS = "(document.documentElement.style.filter = document.documentElement.style.filter ? '' : 'invert(1) hue-rotate(180deg)') !== ''";
const DARK_PAGE_ON_JS = "document.documentElement.style.filter = 'invert(1) hue-rotate(180deg)'";
const hostOf = (url) => {
	try {
		return /^https?:$/.test(new URL(url).protocol) ? new URL(url).hostname.toLowerCase() : '';
	} catch (e) {
		return '';
	}
};
// Настройка кнопки «Тёмная тема страницы»: сайт, где её включили, получает её снова после перезагрузки
function rememberDark(url, on) {
	const host = hostOf(url);
	if (!host || !btnOpt('darkpage').remember) return;
	const list = (settings().darkSites || []).filter((h) => h !== host);
	if (on) list.push(host);
	store.setSettings({ darkSites: list });
}
function reapplyDark(tab) {
	const wc = tab.view.webContents;
	const host = hostOf(wc.getURL());
	if (host && btnOpt('darkpage').remember && (settings().darkSites || []).includes(host)) wc.executeJavaScript(DARK_PAGE_ON_JS, true).then(() => syncPageBg(tab)).catch(() => {});
}
// Системный календарь (настройка кнопки «Дата»)
function openSystemCalendar() {
	const { spawn } = require('child_process');
	const fail = () => {
		if (Notification.isSupported()) new Notification({ title: tr('Не нашёл приложение календаря'), silent: true }).show();
	};
	const tryRun = (list) => {
		const [cmd, ...args] = list.shift();
		const p = spawn(cmd, args, { detached: true, stdio: 'ignore' });
		p.on('error', () => (list.length ? tryRun(list) : fail()));
		p.unref();
	};
	if (process.platform === 'win32') shell.openExternal('outlookcal:').catch(fail);
	else if (process.platform === 'darwin') tryRun([['open', '-a', 'Calendar']]);
	else tryRun([['gnome-calendar'], ['merkuro-calendar'], ['kalendar'], ['korganizer'], ['evolution', '-c', 'calendar'], ['thunderbird', '-calendar']]);
}
const ACTION_RUN = {
	darkPage: () => {
		const wc = activeContents();
		if (wc && !wc.getURL().startsWith('problet://')) wc.executeJavaScript(DARK_PAGE_JS, true).then((on) => {
			syncPageBg(activeTab());
			rememberDark(wc.getURL(), !!on);
		}).catch(() => {});
	},
	translate: () => {
		const tab = activeTab();
		if (tab && !tab.tor) translator.toggle(tab, translateTarget()); // перевод идёт мимо Tor, во вкладках Tor его нет
	},
	readAloud: () => {
		if (reader.active()) reader.stop();
		else reader.readPage(activeContents(), 'auto');
	},
	address: () => focusAddress(),
	newTab: () => createTab(NEWTAB),
	closeTab: () => {
		const tab = activeTab();
		if (tab) closeTab(tab.id);
	},
	nextTab: () => switchTab(1),
	prevTab: () => switchTab(-1),
	nextTab2: () => switchTab(1),
	prevTab2: () => switchTab(-1),
	pin: () => {
		const tab = activeTab();
		if (tab) setPinned(tab.id, !tab.pinned);
	},
	back: () => goBack(),
	forward: () => goForward(),
	reload: () => toggleReload(),
	reload2: () => toggleReload(),
	find: () => openFind(),
	bookmark: () => toggleBookmark().catch((e) => log('закладка', e)),
	bookmarks: () => openInternal('bookmarks'),
	history: () => openInternal('history'),
	downloads: () => openInternal('downloads'),
	offlinePage: () => openInternal('offline'),
	saveOffline: () => {
		const tab = activeTab();
		if (tab) saveOfflineNotify(tab);
	},
	notepad: () => openInternal('notepad'),
	fullscreen: () => {
		if (!exitHtmlFullscreen() && win) win.setFullScreen(!win.isFullScreen());
	},
	split: () => {
		if (split) return clearSplit();
		const cur = activeTab();
		// Берём самую недавно открытую вкладку, а не первую в списке — иначе место занимает служебная «Новая вкладка»
		const next = visibleTabs().filter((t) => t !== cur).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))[0];
		if (next) startSplit(next.id);
	},
	passwords: () => openInternal('passwords'),
	settings: () => openInternal('settings'),
	zoomIn: () => zoomBy(1),
	zoomOut: () => zoomBy(-1),
	zoomReset: () => zoomReset(),
	screenshot: () => screenshotPage(),
	shotArea: () => shotArea(),
	incognito: () => openIncognito(),
	torTab: () => openTor(),
	print: () => printPage(),
	pdf: () => pdfPage(),
	reopenTab: () => reopenTab(),
	tabsMenu: () => showTabsMenu(),
	source: () => viewSource(),
	devtools: () => toggleDevTools(),
	taskManager: () => openInternal('tasks'),
	sharedFolders: () => openInternal('sharedfolders'),
	palette: () => openPalette(),
	installApp: () => installWebApp(activeTab()),
	muteTab: () => {
		const tab = activeTab();
		if (tab && !tab.view.virtual) setTabMuted(tab, !tabAudio(tab).muted);
	},
	qrCode: () => openQr(),
	share: () => openPanel('share', null),
	webPanel: () => toggleLastWebPanel(),
};

function hotkeyMap() {
	const custom = settings().hotkeys || {};
	const map = new Map();
	for (const a of [...accel.ACTIONS, ...settings().customButtons.map((c) => ({ id: c.id, key: '' }))]) {
		const key = Object.hasOwn(custom, a.id) ? custom[a.id] : a.key;
		if (key) map.set(key, a.id);
	}
	return map;
}

// Страница вошла в полный экран (видео и т.п.): выйти из него можно клавишами Esc и F11, откуда бы они ни пришли (с самой страницы или из панели)
let winHtmlFs = false;
function exitHtmlFullscreen() {
	let any = false;
	// Встроенная страница в панели браузера (в её окне) тоже может развернуть что-то на весь экран
	if (winHtmlFs && win && !win.isDestroyed()) {
		any = true;
		win.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
	}
	for (const t of tabs) {
		if (!t.htmlFs || t.view.virtual || t.view.webContents.isDestroyed()) continue;
		any = true;
		t.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
	}
	return any;
}

function hotkeys(event, input) {
	if (input.type !== 'keyDown') return;
	if (input.key === 'Escape' && !input.control && !input.alt && !input.meta && exitHtmlFullscreen()) {
		event.preventDefault();
		return;
	}
	if (capturingHotkey) {
		const cur = activeContents();
		if (cur && cur.getURL().startsWith('problet://settings')) return;
		capturingHotkey = false; // страницу настроек уже закрыли
	}
	const combo = accel.fromEvent({ key: input.key, ctrl: input.control, meta: input.meta, alt: input.alt, shift: input.shift });
	if (!combo) return;
	const ctrl = input.control || input.meta;
	let handled = true;
	const id = hotkeyMap().get(combo);
	if (id) {
		if (id.startsWith('cb:')) runCustom(id);
		else ACTION_RUN[id]();
	} else if (addons.hotkey(combo)) {
		// горячая клавиша аддона
	} else if (!safeMode && extapi.hotkey(combo, extTabList().find((x) => x.active) || null)) {
		// команда расширения Chrome
	} else if (ctrl && !input.alt && !input.shift && /^[1-9]$/.test(input.key)) {
		// Ctrl+1…9 — переход к вкладке по номеру, не настраивается
		const vis = visibleTabs();
		const target = vis[input.key === '9' ? vis.length - 1 : Number(input.key) - 1];
		if (target) activateTab(target.id);
	} else {
		handled = false;
	}
	if (handled) event.preventDefault();
}

// ---------- Масштаб ----------

const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
const levelToPercent = (level) => Math.round(Math.pow(1.2, level) * 100);
const percentToLevel = (percent) => Math.log(percent / 100) / Math.log(1.2);

// Масштаб запоминается по сайту (http/https); у внутренних страниц и файлов — только на время работы
function zoomKey(url) {
	try {
		const u = new URL(url);
		return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : '';
	} catch (e) {
		return '';
	}
}

function setZoomPercent(wc, percent) {
	const level = percent === 100 ? 0 : percentToLevel(percent);
	wc.setZoomLevel(level);
	const key = zoomKey(wc.getURL());
	if (key && !tabOfContents(wc).incognito) store.setZoom(key, level);
	sendState();
}

function zoomBy(dir) {
	const wc = activeContents();
	if (!wc) return;
	const cur = levelToPercent(wc.getZoomLevel());
	const next = dir > 0 ? ZOOM_STEPS.find((s) => s > cur) : [...ZOOM_STEPS].reverse().find((s) => s < cur);
	if (next) setZoomPercent(wc, next);
}

function zoomReset() {
	const wc = activeContents();
	if (wc) setZoomPercent(wc, 100);
}

// После перехода на сайт возвращаем запомненный для него масштаб
function restoreZoom(wc) {
	const key = zoomKey(wc.getURL());
	if (!key) return;
	const level = store.getZoom(key);
	if (wc.getZoomLevel() !== level) wc.setZoomLevel(level);
}

// ---------- Скриншот, код страницы, инструменты разработчика ----------

const SHOT_MAX_HEIGHT = 16000; // выше видеокарта страницу уже не отдаёт

function printable() {
	const wc = activeContents();
	if (!wc || !win) return null;
	return /^(https?|file|problet):/i.test(wc.getURL()) ? wc : null;
}

// Системное окно печати; если принтеров нет или окно не открылось, предлагаем сохранить PDF
function printPage() {
	const wc = printable();
	if (!wc) return;
	wc.print({ silent: false, printBackground: true }, (ok, reason) => {
		if (!ok && reason && !/cancel/i.test(reason)) pdfPage();
	});
}

async function pdfPage() {
	const wc = printable();
	if (!wc) return;
	try {
		const buf = await wc.printToPDF({ printBackground: true, preferCSSPageSize: true });
		const host = (() => {
			try {
				return new URL(wc.getURL()).hostname || 'page';
			} catch (e) {
				return 'page';
			}
		})();
		const name = 'Problet-' + host + '-' + dateStamp() + '.pdf';
		let target;
		if (process.env.PROBLET_TEST_SAVE_DIR) {
			target = path.join(process.env.PROBLET_TEST_SAVE_DIR, name);
		} else {
			const r = await dialog.showSaveDialog(win, { title: 'Сохранить как PDF', defaultPath: path.join(downloadDir(), name), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
			if (r.canceled || !r.filePath) return;
			target = r.filePath;
		}
		fs.writeFileSync(target, buf);
	} catch (e) {
		dialog.showErrorBox('PDF', 'Не удалось сохранить PDF: ' + ((e && e.message) || e));
	}
}

async function screenshotPage() {
	let wc = activeContents();
	if (!wc || !win) return;
	const url = wc.getURL();
	if (!/^(https?|file|problet):/i.test(url)) return;
	let attached = false;
	let ghostDone = null;
	try {
		// Внутренняя страница целиком снимается с её копии в скрытом окне
		if (wc.virtual) wc = await withGhost(wc, (g, done) => { ghostDone = done; return g; });
		wc.debugger.attach('1.3');
		attached = true;
		const metrics = await wc.debugger.sendCommand('Page.getLayoutMetrics');
		const size = metrics.cssContentSize || metrics.contentSize;
		const width = Math.max(1, Math.ceil(size.width));
		const height = Math.min(SHOT_MAX_HEIGHT, Math.max(1, Math.ceil(size.height)));
		const shot = await wc.debugger.sendCommand('Page.captureScreenshot', {
			format: 'png',
			captureBeyondViewport: true,
			clip: { x: 0, y: 0, width, height, scale: 1 },
		});
		const host = (() => {
			try {
				return new URL(url).hostname || 'page';
			} catch (e) {
				return 'page';
			}
		})();
		const name = 'Problet-' + host + '-' + dateStamp() + '.png';
		let target;
		if (process.env.PROBLET_TEST_SAVE_DIR) {
			target = path.join(process.env.PROBLET_TEST_SAVE_DIR, name);
		} else {
			const r = await dialog.showSaveDialog(win, { title: 'Скриншот страницы', defaultPath: path.join(downloadDir(), name), filters: [{ name: 'PNG', extensions: ['png'] }] });
			if (r.canceled || !r.filePath) return;
			target = r.filePath;
		}
		fs.writeFileSync(target, Buffer.from(shot.data, 'base64'));
	} catch (e) {
		dialog.showErrorBox('Скриншот', 'Не удалось сделать скриншот: ' + ((e && e.message) || e));
	} finally {
		if (attached) {
			try {
				wc.debugger.detach();
			} catch (e) { /* уже отключён */ }
		}
		if (ghostDone) ghostDone();
	}
}

// ---------- Скриншот области ----------
// Поверх страницы ложится слой с её снимком (shot.html), на нём мышью выделяют кусок, и он уходит в буфер обмена картинкой.
// Снимок делается один раз: видео и подсказки под курсором не успеют измениться, пока человек целится

let shotView = null;
async function shotArea() {
	const tab = activeTab();
	if (!tab || !win || shotView || !tab.view.webContents.getURL()) return;
	hideSuggest();
	closePanel();
	const mine = shotView = createLayer('preload-shot.js', 'shot.html');
	const loaded = new Promise((resolve) => mine.webContents.once('did-finish-load', resolve));
	try {
		// Внутренняя страница — рамка в окне панели: снимаем её место в этом окне
		const image = await (tab.view.virtual ? win.webContents.capturePage(boundsFor(tab)) : tab.view.webContents.capturePage());
		if (image.isEmpty()) throw new Error('страница ещё не показана');
		const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor;
		const png = image.toPNG({ scaleFactor: scale }); // в точках экрана, без уменьшения
		await loaded;
		if (shotView !== mine) return; // пока снимали, перешли на другую вкладку
		mine.setBounds(boundsFor(tab));
		mine.webContents.send('shot:image', png);
	} catch (e) {
		closeShot();
		dialog.showErrorBox('Скриншот', 'Не удалось сделать скриншот: ' + ((e && e.message) || e));
	}
}

function closeShot(refocus) {
	if (!shotView) return;
	const v = shotView;
	shotView = null;
	destroyLayer(v);
	const wc = refocus && activeContents();
	if (wc) focusWc(wc);
}

const fromShot = (e) => !!shotView && e.sender === shotView.webContents;
ipcMain.on('shot:ready', (e) => {
	if (!fromShot(e)) return;
	win.contentView.addChildView(shotView); // поверх страниц и остальных слоёв
	shotView.setVisible(true);
	focusWc(shotView.webContents);
});
ipcMain.on('shot:cancel', (e) => fromShot(e) && closeShot(true));
ipcMain.on('shot:done', (e, png) => {
	if (!fromShot(e) || !(png instanceof ArrayBuffer || ArrayBuffer.isView(png))) return;
	const mine = shotView;
	clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]).then(() => {
		if (shotView !== mine) return;
		mine.webContents.send('shot:copied');
		setTimeout(() => shotView === mine && closeShot(true), 900); // надпись «Скопировано» успевают прочитать
	}, (err) => {
		if (shotView === mine) closeShot(true);
		dialog.showErrorBox('Скриншот', 'Не удалось сделать скриншот: ' + ((err && err.message) || err));
	});
});

function viewSource() {
	const tab = activeTab();
	if (!tab) return;
	const url = tab.view.webContents.getURL();
	if (/^(https?|file):\/\//i.test(url)) createTab('view-source:' + url, { afterId: tab.id });
}

function toggleDevTools() {
	if (isShareView(activeTab())) return; // гостю Problet Share инструменты разработчика не открываются
	const wc = activeContents();
	if (!wc) return;
	if (wc.isDevToolsOpened()) wc.closeDevTools();
	else wc.openDevTools({ mode: 'detach' });
}

// Страница ошибки соединения: с лабиринтом, как у 404. Адрес и описание подставляются в шаблон pages/neterror.html
function errorPage(code, description, url) {
	const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
	const read = (...p) => {
		try {
			return fs.readFileSync(path.join(...p), 'utf8');
		} catch (e) {
			return '';
		}
	};
	let html = read(__dirname, 'pages', 'neterror.html').replace('/*THEME*/', () => read(__dirname, 'theme.css') + read(__dirname, 'pages', 'common.css'));
	if (curLang() === 'en') html = html.replace(/>([^<>]*[А-Яа-яЁё][^<>]*)</g, (_m, t) => '>' + tr(t) + '<').replace('<html lang="ru">', '<html lang="en">');
	const href = /^(https?|file|ftp):/i.test(url) ? url : '';
	html = html.replace('{{url}}', () => esc(url)).replace('{{desc}}', () => esc(description)).replace('{{code}}', () => esc(code)).replace('{{href}}', () => esc(href || 'problet://newtab'));
	html = html.replace('/*MAZE_CSS*/', () => read(__dirname, 'pages', 'maze.css')).replace('/*MAZE_JS*/', () => read(__dirname, 'pages', 'maze.js').replace(/<\/script/gi, '<\\/script'));
	return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

// ---------- Слои поверх страниц ----------

// Список подсказок и панель поиска — отдельные слои поверх страниц, и у каждого свой процесс (около 20 МБ).
// Создаём их при первом обращении, а после паузы закрываем, чтобы они не занимали память впустую
const LAYER_IDLE_MS = 45000;

function createLayer(preload, file) {
	const v = new WebContentsView({ webPreferences: { preload: path.join(__dirname, preload), contextIsolation: true } });
	v.setBackgroundColor(surfaceColor());
	v.setVisible(false);
	win.contentView.addChildView(v);
	v.webContents.on('did-finish-load', () => uiZoom(v.webContents));
	v.webContents.loadFile(file);
	return v;
}

function destroyLayer(v) {
	if (!v) return;
	try {
		win.contentView.removeChildView(v);
	} catch (e) { /* окно уже закрывается */ }
	if (!v.webContents.isDestroyed()) v.webContents.close();
}

let popupTimer = null;
function ensurePopup() {
	clearTimeout(popupTimer);
	if (popup) return;
	const typing = win.webContents.isFocused(); // новый слой забирает фокус у адресной строки: возвращаем
	const keep = () => typing && win && !win.isDestroyed() && !win.webContents.isFocused() && focusWc(win.webContents);
	popup = createLayer('preload-popup.js', 'popup.html');
	popupReady = false;
	keep();
	const mine = popup;
	mine.webContents.once('did-finish-load', () => {
		if (popup !== mine) return;
		popupReady = true;
		keep();
		if (sug.items.length) renderSuggest();
		keep();
		setTimeout(keep, 150);
	});
}

function releasePopup() {
	clearTimeout(popupTimer);
	popupTimer = setTimeout(() => {
		destroyLayer(popup);
		popup = null;
		popupReady = false;
	}, LAYER_IDLE_MS);
}

let findTimer = null;
let findReady = false;

// ---------- Поиск по странице ----------

function layoutFind() {
	if (!findView || !win) return;
	const [w] = contentSize();
	findView.setBounds({ x: Math.max(0, w - uiPx(FIND_WIDTH) - 12 - insets().right), y: insets().top + 6, width: uiPx(FIND_WIDTH), height: uiPx(FIND_HEIGHT) });
}

function showFind() {
	layoutFind();
	win.contentView.addChildView(findView); // поверх страниц
	if (popup) win.contentView.addChildView(popup);
	findView.setVisible(true);
	findView.webContents.send('find-open', findText);
	focusWc(findView.webContents);
}

function openFind() {
	const wc = activeContents();
	if (!wc) return;
	clearTimeout(findTimer);
	findOpen = true;
	if (!findView) {
		findView = createLayer('preload-find.js', 'find.html');
		findReady = false;
		const mine = findView;
		mine.webContents.once('did-finish-load', () => {
			if (findView !== mine) return;
			findReady = true;
			if (findOpen) showFind();
		});
	}
	if (findReady) showFind();
}

function closeFind() {
	if (!findOpen) return;
	findOpen = false;
	if (findView) findView.setVisible(false);
	clearTimeout(findTimer);
	findTimer = setTimeout(() => {
		if (findOpen) return;
		destroyLayer(findView);
		findView = null;
		findReady = false;
	}, LAYER_IDLE_MS);
	const wc = activeContents();
	if (wc) {
		wc.stopFindInPage('clearSelection');
		focusWc(wc);
	}
}

ipcMain.on('find-query', (e, msg) => {
	if (!findView || e.sender !== findView.webContents || !msg || typeof msg.text !== 'string') return;
	const wc = activeContents();
	if (!wc) return;
	findText = msg.text.slice(0, 500);
	if (!findText) {
		wc.stopFindInPage('clearSelection');
		findView.webContents.send('find-result', { active: 0, total: 0 });
		return;
	}
	// В Electron findNext=true начинает новый поиск, а false продолжает текущий
	wc.findInPage(findText, { forward: msg.forward !== false, findNext: !msg.next });
});

ipcMain.on('find-close', (e) => {
	if (findView && e.sender === findView.webContents) closeFind();
});

// ---------- Палитра команд (Ctrl+K) ----------
// Одна строка ищет открытые вкладки всех пространств, веб-приложения, команды браузера (список горячих клавиш и свои кнопки),
// разделы настроек, закладки и историю. Слой поверх страниц, как поиск по странице; подбор результатов — palette-search.js

const PALETTE_WIDTH = 640;
const PALETTE_MIN_HEIGHT = 58;
let paletteOpen = false;
let paletteReady = false;
let paletteTimer = null;
let paletteHeight = 420;
let paletteActions = new Map(); // ключ строки -> что сделать при выборе

// Разделы настроек по порядку, как на странице (номер раздела открывает problet://settings/?cat=N)
let settingsSections = null;
function settingsSectionList() {
	if (!settingsSections) {
		settingsSections = [];
		try {
			const html = fs.readFileSync(path.join(__dirname, 'pages', 'settings.html'), 'utf8');
			for (const m of html.matchAll(/<section[^>]*>\s*<h2>([^<]+)<\/h2>/g)) settingsSections.push(m[1].trim());
		} catch (e) { log('не прочитал разделы настроек', e); }
	}
	return settingsSections;
}

function openSettingsSection(title) {
	openSettingsAt(Math.max(0, settingsSectionList().indexOf(title)));
}

function openSettingsAt(index) {
	const url = 'problet://settings/?cat=' + index;
	if (settings().settingsAsTab) {
		const existing = tabs.find((t) => (settings().spacesMerged || t.space === currentSpace) && (t.pendingUrl || t.url).startsWith('problet://settings'));
		if (existing) {
			activateTab(existing.id);
			loadInActive(url);
		} else createTab(url);
		return;
	}
	navigate(url);
}

// Команды палитры: всё из списка горячих клавиш (кроме самой палитры и запасных сочетаний) и свои кнопки, с текущим сочетанием
const PALETTE_SKIP = new Set(['palette', 'nextTab2', 'prevTab2', 'reload2']);
function paletteCommands() {
	const keys = new Map([...hotkeyMap()].map(([combo, id]) => [id, combo]));
	const list = accel.ACTIONS.filter((a) => !PALETTE_SKIP.has(a.id)).map((a) => ({ id: a.id, title: tr(a.label), keys: keys.get(a.id) || '', icon: 'bolt' }));
	if (!safeMode) for (const c of settings().customButtons) list.push({ id: c.id, title: c.name, sub: tr('своя кнопка'), keys: keys.get(c.id) || '', icon: 'bolt' });
	return list;
}

function paletteSources(query) {
	const spaceName = (id) => (spaces.length > 1 ? (spaces.find((x) => x.id === id) || {}).name || '' : '');
	const shortUrl = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, '').slice(0, 120);
	const iconOf = (url, own) => (own && !/^problet:/.test(own) ? own : internalIcon(url || '') || iconByOrigin.get(originOf(url || '')) || '');
	const src = {
		tabs: tabs.filter((t) => !t.hidden).map((t) => {
			const url = t.pendingUrl || t.url || '';
			const space = spaceName(t.space);
			return { id: t.id, title: (/^problet:/.test(url) ? tr(tabTitle(t)) : tabTitle(t)) || tr('Новая вкладка'), sub: (space ? space + ' · ' : '') + (isNewTab(url) ? '' : shortUrl(url)), img: iconOf(url, t.icon), icon: t.tor ? 'tor' : t.incognito ? 'incognito' : 'globe', lastActive: t.id === activeId ? Infinity : t.lastActive };
		}),
		apps: webapps.list().map((a) => ({ id: a.id, title: a.name, sub: shortUrl(a.url), img: webapps.iconUrl(a), icon: 'globe' })),
		commands: paletteCommands(),
		settings: settingsSectionList().map((title, i) => ({ id: i, title: tr(title), sub: tr('Настройки'), icon: 'settings' })),
		bookmarks: [],
		history: [],
	};
	const q = String(query || '').trim();
	if (q) {
		src.bookmarks = store.bookmarksState().bookmarks.filter((b) => b.url).map((b) => ({ id: b.id, url: b.url, title: b.title || shortUrl(b.url), sub: shortUrl(b.url), img: iconOf(b.url, b.icon), icon: 'star' }));
		// История: кандидаты по словам запроса и по тем же словам в другой раскладке, порядок наводит palette-search
		const seen = new Set();
		for (const v of [...store.searchVisits(q, 40), ...store.searchVisits(paletteSearch.swapLayout(q), 40)]) {
			if (seen.has(v.url)) continue;
			seen.add(v.url);
			src.history.push({ id: 'h' + seen.size, url: v.url, title: v.title || shortUrl(v.url), sub: shortUrl(v.url), img: iconOf(v.url), icon: 'history' });
		}
	}
	return src;
}

function paletteResults(query) {
	const items = paletteSearch.build(paletteSources(query), query);
	paletteActions = new Map();
	const out = items.map((x) => {
		const key = x.kind + ':' + x.id;
		paletteActions.set(key, x);
		return { key, kind: x.kind, group: tr(x.group), title: x.title, sub: x.sub || '', img: x.img || '', icon: x.icon || '', keys: x.keys || '' };
	});
	return out;
}

function runPaletteItem(x) {
	if (x.kind === 'tab') activateTab(x.id);
	else if (x.kind === 'app') openWebApp(x.id);
	else if (x.kind === 'setting') openSettingsAt(x.id);
	else if (x.kind === 'bookmark') openBookmarkUrl(x.url);
	else if (x.kind === 'history') {
		const tab = activeTab();
		if (tab && tab.view.virtual && !isNewTab(tab.url)) createTab(x.url); // внутреннюю страницу не заменяем
		else loadInActive(x.url);
	} else if (x.kind === 'command') {
		if (String(x.id).startsWith('cb:')) runCustom(x.id);
		else if (ACTION_RUN[x.id]) ACTION_RUN[x.id]();
	}
}

function layoutPalette() {
	if (!paletteView || !win) return;
	const [w, h] = contentSize();
	const width = Math.min(uiPx(PALETTE_WIDTH), Math.max(200, w - 24));
	const top = insets().top + uiPx(40);
	const height = Math.max(uiPx(PALETTE_MIN_HEIGHT), Math.min(uiPx(paletteHeight), h - top - 16));
	paletteView.setBounds({ x: Math.round((w - width) / 2), y: top, width, height });
}

function showPalette() {
	hideSuggest();
	closePanel();
	layoutPalette();
	win.contentView.addChildView(paletteView); // поверх страниц и остальных слоёв
	paletteView.setVisible(true);
	paletteView.webContents.send('palette:open');
	focusWc(paletteView.webContents);
}

function openPalette() {
	if (!win) return;
	if (paletteOpen) return closePalette(true); // та же клавиша закрывает
	clearTimeout(paletteTimer);
	paletteOpen = true;
	if (!paletteView) {
		paletteView = createLayer('preload-palette.js', 'palette.html');
		paletteReady = false;
		const mine = paletteView;
		mine.webContents.on('before-input-event', (event, input) => {
			// Сочетание палитры внутри неё самой закрывает её
			if (input.type !== 'keyDown') return;
			const combo = accel.fromEvent({ key: input.key, ctrl: input.control, meta: input.meta, alt: input.alt, shift: input.shift });
			if (combo && hotkeyMap().get(combo) === 'palette') {
				event.preventDefault();
				closePalette(true);
			}
		});
		mine.webContents.once('did-finish-load', () => {
			if (paletteView !== mine) return;
			paletteReady = true;
			if (paletteOpen) showPalette();
		});
	}
	if (paletteReady) showPalette();
}

// refocus: вернуть фокус странице (Esc, выбор строки); при уходе фокуса на другое место его не трогаем
function closePalette(refocus) {
	if (!paletteOpen) return;
	paletteOpen = false;
	if (paletteView) paletteView.setVisible(false);
	clearTimeout(paletteTimer);
	paletteTimer = setTimeout(() => {
		if (paletteOpen) return;
		destroyLayer(paletteView);
		paletteView = null;
		paletteReady = false;
	}, LAYER_IDLE_MS);
	if (refocus) {
		const wc = activeContents();
		if (wc) focusWc(wc);
	}
}

const fromPalette = (e) => !!paletteView && e.sender === paletteView.webContents;
ipcMain.on('palette:query', (e, text) => {
	if (!fromPalette(e) || typeof text !== 'string') return;
	const query = text.slice(0, 200);
	e.sender.send('palette:results', { query: text, items: paletteResults(query) });
});
ipcMain.on('palette:pick', (e, key) => {
	if (!fromPalette(e) || !paletteOpen) return;
	const x = paletteActions.get(String(key));
	if (!x) return;
	closePalette(true);
	try {
		runPaletteItem(x);
	} catch (err) {
		log('палитра: команда не выполнилась', x.kind, x.id, err);
	}
});
ipcMain.on('palette:close', (e, refocus) => {
	if (fromPalette(e)) closePalette(refocus !== false);
});
ipcMain.on('palette:size', (e, h) => {
	if (!fromPalette(e) || !Number.isFinite(h)) return;
	paletteHeight = Math.max(PALETTE_MIN_HEIGHT, Math.min(Math.round(h), 600));
	layoutPalette();
});

// ---------- Веб-приложения ----------
// Сайт ставится отдельным окном без вкладок и адресной строки, со своим значком и ярлыком в системе (webapps.js).
// Адреса того же сайта остаются в окне приложения, остальные открываются вкладкой в обычном окне Problet

const appWins = new Map(); // id приложения -> окно
let appQuitting = false;
app.on('before-quit', () => {
	appQuitting = true;
	share.shutdown(); // сессии Share заканчиваются вместе с браузером, гости видят «хост закрыл»
	ipcMcp.stop();
	ipcFolders.shutdown(); // общие папки закрываются вместе с браузером
});

// Данные для значка и названия: манифест сайта, значки из <link>, название приложения
const APP_INFO_JS = `(() => {
	const abs = (h) => { try { return new URL(h, location.href).href; } catch (e) { return ''; } };
	const icons = [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"], link[rel="shortcut icon"]')]
		.map((l) => ({ href: abs(l.getAttribute('href') || ''), sizes: l.getAttribute('sizes') || '', apple: /apple/.test(l.rel) })).filter((x) => x.href);
	const meta = (n) => { const m = document.querySelector('meta[name="' + n + '"]'); return m ? m.content || '' : ''; };
	const man = document.querySelector('link[rel="manifest"]');
	return { url: location.href, title: document.title, appName: meta('application-name') || meta('apple-mobile-web-app-title'), manifest: man ? abs(man.getAttribute('href') || '') : '', icons };
})()`;

const iconSize = (sizes) => Math.max(0, ...String(sizes || '').split(/\s+/).map((x) => (/^any$/i.test(x) ? 512 : Number((/^(\d+)x\d+$/i.exec(x) || [])[1]) || 0)));

// Картинку любого формата, который понимает Chromium (PNG, ICO, SVG, WebP), рисуем в квадрат 256×256 на панели браузера;
// без картинки — первая буква названия на цветном квадрате
function rasterizeIcon(dataUrl, letter, color) {
	const code = `(async () => {
		const c = document.createElement('canvas');
		c.width = c.height = 256;
		const x = c.getContext('2d');
		const src = ${JSON.stringify(dataUrl || '')};
		if (src) {
			const img = new Image();
			img.src = src;
			try { await img.decode(); } catch (e) { return null; }
			const w = img.naturalWidth || 256, h = img.naturalHeight || 256;
			if (w < 8 || h < 8) return null;
			const k = Math.min(256 / w, 256 / h);
			x.imageSmoothingQuality = 'high';
			x.drawImage(img, (256 - w * k) / 2, (256 - h * k) / 2, w * k, h * k);
			return { png: c.toDataURL('image/png'), size: Math.min(w, h) };
		}
		x.fillStyle = ${JSON.stringify(color || '#5b6fb8')};
		x.beginPath();
		x.roundRect(8, 8, 240, 240, 52);
		x.fill();
		x.fillStyle = '#ffffff';
		x.font = '600 140px system-ui, sans-serif';
		x.textAlign = 'center';
		x.textBaseline = 'middle';
		x.fillText(${JSON.stringify(letter || '?')}, 128, 138);
		return { png: c.toDataURL('image/png'), size: 256 };
	})()`;
	return win.webContents.executeJavaScript(code, true);
}

async function fetchAsDataUrl(ses, url) {
	if (/^data:image\//i.test(url)) return url;
	if (!/^https?:/i.test(url)) return '';
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), 8000);
	try {
		const r = await ses.fetch(url, { signal: ctrl.signal });
		if (!r.ok) return '';
		const buf = Buffer.from(await r.arrayBuffer());
		if (!buf.length || buf.length > 4 * 1024 * 1024) return '';
		let type = (r.headers.get('content-type') || '').split(';')[0].trim();
		if (!/^image\//.test(type)) type = /\.svg(\?|$)/i.test(url) ? 'image/svg+xml' : /\.ico(\?|$)/i.test(url) ? 'image/x-icon' : 'image/png';
		return 'data:' + type + ';base64,' + buf.toString('base64');
	} catch (e) {
		return '';
	} finally {
		clearTimeout(timer);
	}
}

// Название, начальный адрес и значок PNG 256×256 для установки страницы вкладки
async function webAppDraft(tab) {
	const wc = tab.view.webContents;
	const ses = wc.session;
	const info = await wc.executeJavaScriptInIsolatedWorld(990, [{ code: APP_INFO_JS }]).catch(() => null) || { url: wc.getURL(), title: tab.title, icons: [] };
	let name = info.appName || '';
	let start = wc.getURL();
	const cands = [];
	if (info.manifest && /^https?:/i.test(info.manifest)) {
		try {
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), 8000);
			const r = await ses.fetch(info.manifest, { signal: ctrl.signal });
			clearTimeout(timer);
			const m = r.ok ? JSON.parse(await r.text()) : null;
			if (m && typeof m === 'object') {
				name = String(m.short_name || m.name || '').trim() || name;
				if (m.start_url) {
					const su = new URL(String(m.start_url), info.manifest);
					if (su.origin === new URL(start).origin) start = su.href;
				}
				for (const i of Array.isArray(m.icons) ? m.icons : []) {
					if (!i || !i.src) continue;
					const purpose = String(i.purpose || 'any');
					cands.push({ href: new URL(String(i.src), info.manifest).href, size: iconSize(i.sizes), rank: /any/.test(purpose) ? 3 : 1 });
				}
			}
		} catch (e) { log('манифест сайта не прочитан', info.manifest, String(e)); }
	}
	for (const i of info.icons) cands.push({ href: i.href, size: iconSize(i.sizes) || (i.apple ? 180 : 0), rank: 2 });
	if (tab.icon && /^(https?|data):/i.test(tab.icon)) cands.push({ href: tab.icon, size: 0, rank: 0 });
	try {
		cands.push({ href: new URL('/favicon.ico', start).href, size: 0, rank: 0 });
	} catch (e) { /* без адреса */ }
	// Сначала большие значки «для любых целей», маски — после них
	cands.sort((a, b) => (b.size >= 128) - (a.size >= 128) || b.rank - a.rank || b.size - a.size);
	name = (name || info.title || tab.title || new URL(start).hostname).trim();
	let best = null;
	const tried = new Set();
	for (const c of cands) {
		if (tried.has(c.href) || tried.size >= 6) continue;
		tried.add(c.href);
		const data = await fetchAsDataUrl(ses, c.href);
		if (!data) continue;
		const r = await rasterizeIcon(data).catch(() => null);
		if (r && (!best || r.size > best.size)) best = r;
		if (best && best.size >= 128) break;
	}
	if (!best) best = await rasterizeIcon('', (/[\p{L}\p{N}]/u.exec(name) || ['?'])[0].toUpperCase(), accentColor(settings().accent));
	const png = best && best.png ? Buffer.from(best.png.split(',')[1], 'base64') : null;
	return { name: name.slice(0, 60), url: start, png };
}

// Чем ярлык запускает Problet: скрипт AppImage (передаёт команду уже запущенному браузеру), сама программа или Electron с папкой исходников
function appLaunch() {
	const post = process.argv.filter((a) => /^--user-data-dir=/.test(a));
	if (process.platform === 'linux' && process.env.APPIMAGE) {
		const script = require('./desktop').writeOpenScript(process.env.APPIMAGE, app.getPath('userData'), os.homedir());
		return { exe: script, pre: [], post };
	}
	if (app.isPackaged) return { exe: process.execPath, pre: [], post };
	return { exe: process.execPath, pre: [app.getAppPath()], post };
}

function appShortcutEnv(a) {
	const desk = settings().webappDesktop ? app.getPath('desktop') : '';
	if (process.platform === 'win32') {
		const base = nativeImage.createFromPath(webapps.iconPath(a));
		const pngs = base.isEmpty() ? [] : [256, 48, 32, 16].map((size) => ({ size, data: size === 256 ? base.toPNG() : base.resize({ width: size, height: size, quality: 'best' }).toPNG() }));
		return { platform: 'win32', desktopDir: desk, startMenuDir: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'), writeShortcutLink: (p, op, o) => shell.writeShortcutLink(p, op, o), pngs };
	}
	if (process.platform === 'linux') return { platform: 'linux', dataHome: process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), desktopDir: desk };
	return { platform: process.platform };
}

function makeAppShortcuts(a) {
	if (headless.enabled) return [];
	try {
		return webapps.createShortcuts(a, appLaunch(), appShortcutEnv(a));
	} catch (e) {
		log('ярлык приложения не создан', a.id, e);
		return [];
	}
}

let installing = false;
async function installWebApp(tab) {
	const say = (title, body) => {
		if (Notification.isSupported()) new Notification({ title: tr(title), body: body || '', silent: true }).show();
	};
	if (!tab || tab.view.virtual || !/^https?:/i.test(tab.view.webContents.getURL())) return say('Установить как приложение можно только сайт');
	if (tab.incognito) return say('Из режима инкогнито сайт не устанавливается');
	if (installing) return;
	installing = true;
	try {
		const draft = await webAppDraft(tab);
		const same = webapps.list().find((x) => x.url === draft.url);
		if (same) {
			openWebApp(same.id);
			return;
		}
		const a = webapps.add(draft);
		makeAppShortcuts(a);
		log('установлено веб-приложение', a.id, a.url);
		store.notify('webapps');
		openWebApp(a.id);
		say('Сайт установлен как приложение', a.name);
	} catch (e) {
		log('веб-приложение не установлено', e);
		say('Сайт не установлен как приложение', tr(String(e.message || e)));
	} finally {
		installing = false;
	}
}

// Ссылка из окна приложения на другой сайт: вкладка в обычном окне (окно показываем, если оно спрятано)
// Окно браузера могло быть спрятано, пока открыты только приложения: показываем его (без вкладок — с новой вкладкой)
function revealMain(withTab = true) {
	if (!win || win.isDestroyed()) return;
	if (!win.isVisible() && !headless.enabled) showWindow();
	if (win.isMinimized()) win.restore();
	if (withTab && !tabs.length) createTab();
}

// problet --focus: окно браузера на передний план. Свёрнутое разворачивается, спрятанное показывается.
// На Linux оконный менеджер может не отдать фокус чужому запросу: на миг окно встаёт поверх всех, так X11 поднимает его надёжнее
function focusMain() {
	if (!win || win.isDestroyed() || headless.enabled) return;
	revealMain(!tabs.length);
	if (process.platform === 'linux') {
		win.setAlwaysOnTop(true);
		win.show();
		win.focus();
		win.setAlwaysOnTop(false);
	}
	win.moveTop();
	win.focus();
	if (process.platform === 'darwin') app.focus({ steal: true });
}

// Адрес терминала для ключей --terminal-folder и --terminal. Команда не пишется в адрес (его видят история и сессия):
// она лежит в памяти под одноразовым номером, и терминал забирает её при запуске оболочки
const termCommands = new Map();
function terminalUrl(req, cwd) {
	let url = 'problet://terminal/?p=' + encodeURIComponent(cli.folderOf(req, cwd, os.homedir()));
	if (req.command) {
		const token = crypto.randomBytes(16).toString('hex');
		termCommands.set(token, req.command);
		if (termCommands.size > 50) termCommands.delete(termCommands.keys().next().value);
		url += '&run=' + token;
	}
	return url;
}
function takeTermCommand(token) {
	const cmd = typeof token === 'string' ? termCommands.get(token) : undefined;
	termCommands.delete(token);
	return cmd || '';
}

function openInBrowser(url) {
	if (!win || win.isDestroyed()) return;
	revealMain(false);
	createTab(url);
	win.focus();
}

function showAppMenu(a, w, params) {
	const wc = w.webContents;
	const t = [];
	const item = (label, click, enabled = true) => t.push({ label, click, enabled });
	const sep = () => {
		if (t.length && t[t.length - 1].type !== 'separator') t.push({ type: 'separator' });
	};
	if (/^https?:/i.test(params.linkURL || '')) {
		item('Открыть ссылку в Problet', () => openInBrowser(params.linkURL));
		item('Копировать адрес ссылки', () => clipboard.writeText(params.linkURL));
		sep();
	}
	if (params.isEditable) {
		const f = params.editFlags;
		t.push({ label: 'Отменить', role: 'undo', enabled: f.canUndo }, { label: 'Повторить', role: 'redo', enabled: f.canRedo });
		sep();
		t.push({ label: 'Вырезать', role: 'cut', enabled: f.canCut }, { label: 'Копировать', role: 'copy', enabled: f.canCopy }, { label: 'Вставить', role: 'paste', enabled: f.canPaste }, { label: 'Выделить всё', role: 'selectAll', enabled: f.canSelectAll });
		sep();
	} else if (params.selectionText) {
		t.push({ label: 'Копировать', role: 'copy' });
		sep();
	}
	item('Назад', () => wc.navigationHistory.goBack(), wc.navigationHistory.canGoBack());
	item('Вперёд', () => wc.navigationHistory.goForward(), wc.navigationHistory.canGoForward());
	item('Обновить', () => wc.reload());
	sep();
	item('Открыть в Problet', () => openInBrowser(wc.getURL()));
	item('Копировать адрес страницы', () => clipboard.writeText(wc.getURL()));
	sep();
	item('Удалить приложение', () => removeWebApp(a.id));
	Menu.buildFromTemplate(t).popup({ window: w });
}

// Клавиши окна приложения: те же сочетания, что назначены в настройках, для того, что в нём имеет смысл
function appHotkeys(w, event, input) {
	if (input.type !== 'keyDown') return;
	const combo = accel.fromEvent({ key: input.key, ctrl: input.control, meta: input.meta, alt: input.alt, shift: input.shift });
	const id = combo && hotkeyMap().get(combo);
	const wc = w.webContents;
	const run = {
		reload: () => wc.reload(),
		reload2: () => wc.reload(),
		back: () => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack(),
		forward: () => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward(),
		zoomIn: () => wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 9)),
		zoomOut: () => wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -8)),
		zoomReset: () => wc.setZoomLevel(0),
		closeTab: () => w.close(),
		devtools: () => wc.toggleDevTools(),
	}[id];
	if (!run) return;
	event.preventDefault();
	run();
}

function maybeQuitAfterApps() {
	if (appWins.size || !win || win.isDestroyed()) return;
	if (!win.isVisible()) app.quit(); // окно браузера спрятано (или ещё не показывалось): без приложений Problet закрывается
}

function openWebApp(id) {
	const a = webapps.get(id);
	if (!a || !win || win.isDestroyed()) return null;
	const open = appWins.get(id);
	if (open && !open.isDestroyed()) {
		if (open.isMinimized()) open.restore();
		open.show();
		open.focus();
		return open;
	}
	const b = a.bounds;
	const onScreen = b && screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width - 40 && b.x + b.width > d.workArea.x + 40 && b.y >= d.workArea.y - 20 && b.y < d.workArea.y + d.workArea.height - 40);
	const icon = nativeImage.createFromPath(webapps.iconPath(a));
	const w = new BrowserWindow({
		width: b ? b.width : 1100,
		height: b ? b.height : 760,
		...(onScreen ? { x: b.x, y: b.y } : {}),
		minWidth: 360,
		minHeight: 300,
		backgroundColor: bgColor(),
		show: false,
		title: a.name,
		autoHideMenuBar: true,
		...(icon.isEmpty() ? {} : { icon }),
		webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, ...(boundContainer(a.url) ? { session: containerSession(boundContainer(a.url)) } : {}) },
	});
	w.removeMenu();
	if (!icon.isEmpty()) ownIcons.add(w);
	if (!icon.isEmpty()) setImmediate(() => { if (!w.isDestroyed()) w.setIcon(icon); }); // общий обработчик новых окон ставит значок Problet
	if (process.platform === 'win32') {
		try {
			const ico = path.join(path.dirname(webapps.iconPath(a)), a.id + '.ico');
			w.setAppDetails({ appId: 'Problet.App.' + a.id, ...(fs.existsSync(ico) ? { appIconPath: ico, appIconIndex: 0 } : {}), relaunchCommand: [process.execPath, ...appLaunch().pre, '--problet-app=' + a.id, ...appLaunch().post].map((x) => '"' + x + '"').join(' '), relaunchDisplayName: a.name });
		} catch (e) { log('свойства окна приложения', e); }
	}
	appWins.set(id, w);
	const wc = w.webContents;
	const outside = (url) => !webapps.inScope(a, url);
	wc.setWindowOpenHandler(({ url, disposition }) => {
		// Всплывающее окно (вход через другой сайт и т.п.) остаётся окном со связью с приложением; новые вкладки — в браузер
		if (disposition === 'new-window' && /^https?:/i.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: bgColor() } };
		if (/^(https?|mailto|tel):/i.test(url)) openInBrowser(url);
		return { action: 'deny' };
	});
	wc.on('will-navigate', (e, url) => {
		if (!outside(url)) return;
		e.preventDefault();
		if (/^(https?|mailto|tel):/i.test(url)) openInBrowser(url);
	});
	wc.on('context-menu', (_e, params) => showAppMenu(a, w, params));
	wc.on('before-input-event', (event, input) => appHotkeys(w, event, input));
	wc.on('page-title-updated', (e, title) => {
		e.preventDefault();
		w.setTitle(title && title !== a.name ? title + ' — ' + a.name : a.name);
	});
	let boundsTimer = null;
	const keepBounds = () => {
		clearTimeout(boundsTimer);
		boundsTimer = setTimeout(() => {
			if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
			webapps.update(id, { bounds: { ...(w.isMaximized() ? (webapps.get(id) || {}).bounds || w.getNormalBounds() : w.getBounds()), maximized: w.isMaximized() } });
		}, 400);
	};
	for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) w.on(ev, keepBounds);
	w.once('ready-to-show', () => {
		if (b && b.maximized) w.maximize();
		w.show();
	});
	w.on('closed', () => {
		clearTimeout(boundsTimer);
		appWins.delete(id);
		maybeQuitAfterApps();
	});
	wc.loadURL(a.url).catch(() => {});
	log('открыто веб-приложение', id);
	return w;
}

function removeWebApp(id) {
	const w = appWins.get(id);
	if (w && !w.isDestroyed()) w.close();
	const ok = webapps.remove(id);
	if (ok) {
		log('удалено веб-приложение', id);
		store.notify('webapps');
	}
	return ok;
}

handle('webapps:list', () => webapps.list().map((a) => ({ id: a.id, name: a.name, url: a.url, icon: webapps.iconUrl(a), open: appWins.has(a.id), shortcuts: a.shortcuts.length })));
handle('webapps:open', (id) => !!openWebApp(String(id)));
handle('webapps:remove', (id) => removeWebApp(String(id)));
handle('webapps:rename', (id, name) => {
	const a = webapps.update(String(id), { name: String(name || '') });
	if (!a) return false;
	makeAppShortcuts(a); // ярлык называется так же, как приложение
	const w = appWins.get(a.id);
	if (w && !w.isDestroyed()) w.setTitle(a.name);
	store.notify('webapps');
	return true;
});
handle('webapps:shortcuts', () => {
	for (const a of webapps.list()) makeAppShortcuts(a);
	store.notify('webapps');
	return true;
});

// ---------- Контекстные меню ----------

// «Подставить шаблонный юзернейм», «Подставить пароль» и «Подставить код 2FA» в меню полей ввода: один вариант вставляется сразу, несколько — подменю.
// Пароль берётся из открытого хранилища для сайта страницы
function fillMenuItems(wc, params) {
	const origin = originOf(params.frameURL || wc.getURL());
	const make = (label, values, empty) => {
		if (!values.length) return { label, enabled: false, toolTip: empty };
		const entries = values.map((v) => ({ label: v.label, click: () => insertTextInto(wc, v.text) }));
		return entries.length === 1 ? { label, click: entries[0].click } : { label, submenu: entries };
	};
	const logins = settings().loginTemplates.filter((l) => !isEmailLogin(l)).map((l) => ({ label: l, text: l }));
	const emails = settings().loginTemplates.filter(isEmailLogin).map((l) => ({ label: l, text: l }));
	const entries = origin && vault.isUnlocked() ? vault.forOrigin(origin) : [];
	const saved = entries.map((x) => ({ label: x.username || '—', text: x.password }));
	const codes = entries.filter((x) => x.code).map((x) => ({ label: x.username || '—', text: x.code }));
	// Хранилище закрыто (например, само закрылось по времени): пункт открывает окно с вводом мастер-пароля, после него пароль подставляется
	const tab = tabs.find((t) => t.view.webContents === wc);
	const locked = origin && tab && vault.exists() && !vault.isUnlocked();
	return [
		make('Подставить шаблонный юзернейм', logins, 'Шаблонные логины задаются в настройках, раздел «Пароли»'),
		make('Подставить шаблонный емейл', emails, 'Шаблонные логины задаются в настройках, раздел «Пароли»; адрес почты — с @'),
		locked
			? { label: 'Подставить пароль…', toolTip: 'Хранилище паролей закрыто: введи мастер-пароль, и пароль подставится', click: () => {
				fillCtx = { tabId: tab.id, origin, templates: false, kind: 'user', key: tab.id + '|menu' };
				openPanel('pwfill', { x: contentSize()[0] - 12, y: toolbarY() + 4, width: 0, height: panelHeight('toolbar') - uiPx(8) });
			} }
			: make('Подставить пароль', saved, 'Для этого сайта нет сохранённых паролей'),
		...(codes.length ? [make('Подставить код 2FA', codes)] : []),
	];
}

function popupMenu(template) {
	Menu.buildFromTemplate(template).popup({ window: win });
}

function showPageMenu(tab, params) {
	const wc = tab.view.webContents;
	const t = [];
	const item = (label, click, enabled = true) => t.push({ label, click, enabled });
	const sep = () => {
		if (t.length && t[t.length - 1].type !== 'separator') t.push({ type: 'separator' });
	};
	const web = (u) => /^(https?|file|gemini|gopher|sernet):\/\//i.test(u || '');

	if (web(params.linkURL)) {
		item('Открыть ссылку в новой вкладке', () => createTab(params.linkURL, { afterId: tab.id }));
		item('Открыть в фоновой вкладке', () => createTab(params.linkURL, { afterId: tab.id, activate: false }));
		if (!isOnion(params.linkURL)) item('Открыть ссылку в режиме инкогнито', () => openIncognito(params.linkURL));
		if (!tab.tor && !/^file:/i.test(params.linkURL)) item('Открыть ссылку во вкладке Tor', () => openTor(params.linkURL, { afterId: tab.id }));
		if (!tab.incognito && settings().containers.length && !boundContainer(params.linkURL)) t.push(containerSubmenu('Открыть ссылку в контейнере', tab.container || '', (id) => createTab(params.linkURL, { afterId: tab.id, container: id }), true));
		item('Копировать адрес ссылки', () => clipboard.writeText(params.linkURL));
		sep();
	}
	if (params.mediaType === 'image' && web(params.srcURL)) {
		item('Открыть картинку в новой вкладке', () => createTab(params.srcURL, { afterId: tab.id }));
		item('Копировать картинку', () => wc.copyImageAt(params.x, params.y));
		item('Копировать адрес картинки', () => clipboard.writeText(params.srcURL));
		item('Сохранить картинку как…', () => wc.downloadURL(params.srcURL));
		sep();
	}
	if (params.mediaType === 'video') {
		// Видео под курсором (если не нашлось — играющее или первое на странице): включить или выключить «картинку в картинке»
		const script = '(() => { const v = (document.elementFromPoint(' + (Number(params.x) || 0) + ', ' + (Number(params.y) || 0) + ') || document).closest?.("video") || [...document.querySelectorAll("video")].find((x) => !x.paused) || document.querySelector("video"); if (!v) return; if (document.pictureInPictureElement) return document.exitPictureInPicture(); return v.requestPictureInPicture(); })()';
		item('Картинка в картинке', () => { (params.frame || wc.mainFrame).executeJavaScript(script, true).catch(() => {}); });
		sep();
	}
	if (params.isEditable) {
		const f = params.editFlags;
		t.push({ label: 'Отменить', role: 'undo', enabled: f.canUndo });
		t.push({ label: 'Повторить', role: 'redo', enabled: f.canRedo });
		sep();
		t.push({ label: 'Вырезать', role: 'cut', enabled: f.canCut });
		t.push({ label: 'Копировать', role: 'copy', enabled: f.canCopy });
		t.push({ label: 'Вставить', role: 'paste', enabled: f.canPaste });
		t.push({ label: 'Выделить всё', role: 'selectAll', enabled: f.canSelectAll });
		sep();
		t.push(...fillMenuItems(wc, params));
		sep();
	} else if (params.selectionText) {
		const text = params.selectionText.trim().slice(0, 200);
		t.push({ label: 'Копировать', role: 'copy' });
		item('Искать «' + (text.length > 30 ? text.slice(0, 30) + '…' : text) + '»', () => {
			rememberSearch(text, tab);
			createTab(store.searchUrl(text), { afterId: tab.id });
		});
		item('Прочитать вслух', () => reader.start(params.selectionText));
		sep();
	}
	if (!params.isEditable) {
		item('Назад', () => tabBack(tab), canBack(tab));
		item('Вперёд', () => tabForward(tab), canForward(tab));
		item('Обновить', () => wc.reload());
		sep();
		item('Найти на странице', () => openFind());
		if (reader.active()) item('Остановить чтение вслух', () => reader.stop());
		else item('Прочитать страницу вслух', () => reader.readPage(wc, 'page'));
		if (!tab.incognito && /^https?:\/\//i.test(wc.getURL())) item('Установить как приложение', () => installWebApp(tab));
		if (/^(https?|gemini|gopher|sernet):\/\//i.test(wc.getURL())) item('QR-код страницы', () => { if (tab.id === activeId) openQr(); });
		if (!tab.incognito && /^https?:\/\//i.test(wc.getURL())) item('Добавить страницу в веб-панели', () => addWebPanel(wc.getURL(), tab.title));
	}
	const pageUrl = wc.getURL();
	const here = { url: pageUrl, title: tab.title, tabId: tab.id };
	const extra = [
		...(web(params.linkURL) ? addons.menuItems('link', { ...here, linkUrl: params.linkURL, text: params.linkText || '' }) : []),
		...(params.mediaType === 'image' && web(params.srcURL) ? addons.menuItems('image', { ...here, srcUrl: params.srcURL }) : []),
		...(params.selectionText ? addons.menuItems('selection', { ...here, text: params.selectionText.slice(0, 5000) }) : []),
		...(params.isEditable ? [] : addons.menuItems('page', here)),
	];
	if (!tab.incognito && extra.length) {
		sep();
		t.push(...extra);
	}
	if (!tab.incognito && !safeMode) {
		const fromExt = extapi.menuItems(tab, { ...params, pageURL: pageUrl }, (extId, it, p) => extapi.menuClicked(extId, it, p, extTabList().find((x) => x.id === wc.id) || null));
		if (fromExt.length) {
			sep();
			t.push(...fromExt);
		}
	}
	if (settings().adblock && web(pageUrl) && !tab.incognito && !params.isEditable) {
		sep();
		const host = (() => {
			try {
				return new URL(pageUrl).hostname.toLowerCase();
			} catch (e) {
				return '';
			}
		})();
		const off = adblock.isSiteOff(host, settings().adblockSites);
		item('Спрятать элемент на странице', () => wc.send('adblock:pick-start'), !off && !!host);
		item(off ? 'Включить блокировщик на этом сайте' : 'Выключить блокировщик на этом сайте', () => {
			const lines = (settings().adblockSites || '').split('\n').filter((l) => l.trim());
			const next = off ? lines.filter((l) => !(host === l.trim().toLowerCase() || host.endsWith('.' + l.trim().toLowerCase()))) : [...lines, host];
			store.setSettings({ adblockSites: next.join('\n') });
			wc.reload();
		}, !!host);
	}
	sep();
	item('Скриншот страницы', () => screenshotPage());
	item('Скриншот области', () => shotArea());
	item('Печать…', () => printPage());
	item('Сохранить как PDF…', () => pdfPage());
	item('Просмотреть код страницы', () => viewSource(), web(wc.getURL()));
	if (!isShareView(tab)) item('Просмотреть код элемента', () => wc.inspectElement(params.x, params.y));
	popupMenu(t);
}

// Все открытые вкладки списком и недавно закрытые (Ctrl+Shift+A)
function showTabsMenu() {
	const short = (t) => (t.length > 60 ? t.slice(0, 59) + '…' : t);
	const items = visibleTabs().map((t) => ({
		label: short(tabTitle(t) || t.pendingUrl || t.url || tr('Новая вкладка')) + (t.pinned ? ' — ' + tr('закреплена') : ''),
		type: 'checkbox',
		checked: t.id === activeId,
		click: () => activateTab(t.id),
	}));
	items.push({ type: 'separator' });
	items.push({
		label: 'Недавно закрытые',
		enabled: closedTabs.length > 0,
		submenu: closedTabs.map((c, i) => ({ label: short(c.title || c.url), click: () => reopenTab(i) })).reverse(),
	});
	popupMenu(items);
}

function splitMenuItem(tab) {
	const cur = activeTab();
	if (split && (tab.id === split.a || tab.id === split.b)) return [{ label: 'Убрать разделение экрана', click: () => clearSplit() }];
	if (!cur || tab.id === cur.id) return [];
	return [{ label: 'Показать рядом с текущей вкладкой', enabled: !tab.hidden, click: () => startSplit(tab.id) }];
}
// Перенос вкладки в другое пространство: в пространство-инкогнито можно только вкладки инкогнито
function moveTabToSpace(tab, id) {
	if (!spaces.some((x) => x.id === id) || tab.space === id || (spaceFlag(id, 'incognito') && !tab.incognito)) return;
	const from = tab.space;
	tab.space = id;
	if (spaceActive[from] === tab.id) delete spaceActive[from];
	if (!tab.hidden) spaceActive[id] = spaceActive[id] || tab.id;
	if (tab.id === activeId && !settings().spacesMerged) {
		const rest = tabs.filter((t) => t.space === from && !t.hidden);
		if (rest.length) activateTab(rest[rest.length - 1].id);
		else createTab(NEWTAB, { space: from }); // пространство опустело — открываем в нём пустую вкладку
	}
	sendTabs();
	scheduleSession();
	store.notify('spaces');
}

function showTabMenu(id) {
	const tab = tabs.find((x) => x.id === id);
	if (!tab) return;
	const vis = visibleTabs();
	const index = vis.indexOf(tab);
	popupMenu([
		{ label: tab.pinned ? 'Открепить вкладку' : 'Закрепить вкладку', click: () => setPinned(tab.id, !tab.pinned) },
		{ label: 'Открыть закрытую вкладку', enabled: closedTabs.length > 0, click: () => reopenTab() },
		...splitMenuItem(tab),
		...(tab.incognito ? [] : addons.menuItems('tab', { url: tab.pendingUrl || tab.url, title: tab.title, tabId: tab.id })),
		{ label: 'Дублировать', click: () => createTab(tab.pendingUrl || tab.view.webContents.getURL() || tab.url, { duplicate: true, afterId: tab.id, title: tab.title, icon: tab.icon }) },
		{ label: 'Обновить', click: () => tab.view.webContents.reload() },
		{ label: tabAudio(tab).muted ? 'Включить звук на вкладке' : 'Выключить звук на вкладке', enabled: !tab.view.virtual, click: () => setTabMuted(tab, !tabAudio(tab).muted) },
		{ label: 'Автообновление', enabled: !tab.view.virtual, submenu: refreshMenu(tab) },
		{ label: share.isShared(tab) ? 'Problet Share: настроить' : 'Problet Share…', enabled: !tab.view.virtual || share.isShared(tab), click: () => { activateTab(tab.id); setTimeout(() => openPanel('share', null), 50); } },
		...containerMenu(tab),
		{ label: 'Перенести в пространство', enabled: spaces.some((x) => x.id !== tab.space && (tab.incognito || !x.incognito)), submenu: spaces.filter((x) => x.id !== tab.space && (tab.incognito || !x.incognito)).map((x) => ({ label: x.name, click: () => moveTabToSpace(tab, x.id) })) },
		{ label: 'Переименовать вкладку', click: () => win.webContents.send('tab-rename', tab.id) },
		{ label: 'Сохранить для офлайна', enabled: !tab.incognito && pageTranslate.translatable(tab.view.webContents.getURL()) && /^https?:/i.test(tab.view.webContents.getURL()), click: () => saveOfflineNotify(tab) },
		{ type: 'separator' },
		{ label: 'Закрыть вкладку', click: () => closeTab(tab.id) },
		{ label: 'Закрыть вкладки справа', enabled: vis.slice(index + 1).some((x) => !x.pinned), click: () => vis.slice(index + 1).filter((x) => !x.pinned).forEach((x) => closeTab(x.id)) },
		{ label: 'Закрыть остальные', enabled: vis.some((x) => x !== tab && !x.pinned), click: () => vis.filter((x) => x !== tab && !x.pinned).forEach((x) => closeTab(x.id)) },
	]);
}

// ---------- Страницы для офлайна ----------

offline.init(app.getPath('userData'));

// Одна вкладка → один файл .mhtml. Возвращает { ok } или { ok: false, reason }
async function saveOffline(tab) {
	const wc = tab.view.webContents;
	if (tab.incognito) return { ok: false, reason: 'Из приватного окна страницы не сохраняются' };
	const url = wc.isDestroyed() ? '' : wc.getURL();
	if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'Сохраняются только страницы из интернета' };
	if (wc.isLoading()) return { ok: false, reason: 'Страница ещё загружается' };
	const slot = offline.reserve();
	try {
		await wc.savePage(slot.file, 'MHTML');
		offline.commit(slot.id, { url, title: tab.title || wc.getTitle() });
		return { ok: true };
	} catch (e) {
		try {
			fs.rmSync(slot.file, { force: true });
		} catch (err) { /* нечего убирать */ }
		return { ok: false, reason: 'Не удалось сохранить: ' + e.message };
	}
}

async function saveOfflineNotify(tab) {
	const r = await saveOffline(tab);
	if (Notification.isSupported()) new Notification({ title: tr(r.ok ? 'Страница сохранена для офлайна' : 'Страница не сохранена'), body: r.ok ? tab.title || tab.view.webContents.getURL() : tr(r.reason), silent: true }).show();
}

handle('offline:list', () => offline.all());
handle('offline:open', (id) => {
	const file = offline.pathOf(String(id));
	if (!file) throw new Error('Файл удалён');
	createTab(pathToFileURL(file).toString(), { activate: true });
});
handle('offline:delete', (id) => offline.remove(String(id)));
handle('offline:save-all', async () => {
	let saved = 0;
	const failed = [];
	for (const tab of tabs.slice()) {
		const url = tab.view.webContents.isDestroyed() ? '' : tab.view.webContents.getURL();
		if (!/^https?:\/\//i.test(url) || tab.incognito) continue;
		const r = await saveOffline(tab);
		if (r.ok) saved++;
		else failed.push((tab.title || url) + ': ' + tr(r.reason));
	}
	return { saved, failed };
});

// ---------- Загрузки ----------

function uniquePath(dir, name) {
	const safe = path.basename(name) || 'download';
	const ext = path.extname(safe);
	const base = path.basename(safe, ext);
	let candidate = path.join(dir, safe);
	for (let i = 1; fs.existsSync(candidate); i++) candidate = path.join(dir, base + ' (' + i + ')' + ext);
	return candidate;
}

// Идёт прямо сейчас. Приостановленные и прерванные ждут человека, в счётчик на кнопке они не входят
function activeDownloads() {
	return downloads.filter((d) => d.state === 'progressing').length;
}

function notifyDownloads() {
	if (win && !win.isDestroyed()) win.webContents.send('downloads-busy', activeDownloads());
}

// Стандартная папка загрузок: выбранная в настройках, если она есть, иначе системная
function downloadDir() {
	const dir = settings().downloadDir;
	try {
		if (dir && fs.statSync(dir).isDirectory()) return dir;
	} catch (e) { /* папку удалили: используем системную */ }
	return app.getPath('downloads');
}

// Не закончена: идёт, стоит на паузе или прервалась. Такие не убирает «Очистить список», и после перезапуска их можно продолжить
const isUnfinished = (d) => ['progressing', 'paused', 'interrupted'].includes(d.state);

function persistDownloads() {
	store.setDownloads(downloads.filter((d) => !d.incognito).map((d) => ({
		id: d.id, name: d.name, path: d.path, url: d.url, from: d.from, size: d.total || d.received, state: d.state, time: d.time, container: d.container,
		...(isUnfinished(d) ? { etag: d.etag, modified: d.modified, mime: d.mime, part: d.part } : {}),
	})));
}

// Загрузки прошлых запусков. Незаконченные без item продолжаются через createInterruptedDownload
function loadDownloads() {
	for (const d of store.getDownloads()) {
		let received = d.size;
		if (isUnfinished(d)) {
			try {
				received = fs.statSync(d.part ? d.path + '.part' : d.path).size;
			} catch (e) {
				received = 0; // недокачанного файла нет: начнём сначала
			}
		}
		downloads.push({ ...d, received, total: d.size, state: d.state === 'progressing' ? 'interrupted' : d.state, item: null });
	}
}

// Записи, которые ждут свой item: повтор и продолжение после перезапуска. will-download узнаёт их по сессии и адресу
const awaiting = [];

function followDownload(d, item) {
	d.item = item;
	const chain = item.getURLChain();
	d.url = item.getURL();
	d.from = chain[0] || d.url;
	d.etag = item.getETag() || '';
	d.modified = item.getLastModifiedTime() || '';
	d.mime = item.getMimeType() || '';
	const sync = () => {
		d.received = item.getReceivedBytes();
		d.total = item.getTotalBytes();
		const p = item.getSavePath();
		if (p && p !== d.path) {
			d.path = p;
			d.name = path.basename(p);
		}
	};
	item.on('updated', (_e, state) => {
		if (quitting) return;
		sync();
		setDownloadState(d, state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing');
	});
	item.once('done', (_e, state) => {
		if (d.item !== item || quitting) return; // при выходе Chromium отменяет загрузки сам: их состояние уже сохранено
		sync();
		d.total = d.total || d.received;
		d.item = null;
		setDownloadState(d, state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed');
		if (d.state === 'done' && win && !win.isDestroyed()) win.webContents.send('download-done'); // кнопка «Загрузки» может подсветиться
	});
}

function setDownloadState(d, state) {
	if (d.state === state) return;
	d.state = state;
	persistDownloads();
	notifyDownloads();
}

// kind: { incognito, tor, container } — чья это сессия, чтобы повтор пошёл из неё же
function setupDownloads(ses, kind = {}) {
	const incognito = !!kind.incognito;
	ses.on('will-download', (_e, item) => {
		const chain = item.getURLChain();
		const i = awaiting.findIndex((w) => w.ses === ses && (chain.includes(w.url) || item.getURL() === w.url));
		const wait = i >= 0 ? awaiting.splice(i, 1)[0] : null;
		// Продолжение после перезапуска: место файла уже известно, запись та же
		if (wait && wait.resume) {
			followDownload(wait.entry, item);
			item.resume();
			return;
		}
		const d = wait ? wait.entry : { id: crypto.randomUUID(), incognito, tor: !!kind.tor, container: kind.container || '' };
		Object.assign(d, { name: item.getFilename() || 'download', path: '', received: 0, total: item.getTotalBytes(), state: 'progressing', time: Date.now(), part: false });
		if (!settings().askDownload) {
			d.path = uniquePath(downloadDir(), d.name);
			d.name = path.basename(d.path);
			item.setSavePath(d.path); // иначе Electron покажет диалог выбора места
		} else {
			item.setSaveDialogOptions({ defaultPath: path.join(downloadDir(), d.name) });
		}
		// Из инкогнито можно переспросить: файл останется на диске и выдаст, что человек что-то качал
		if (incognito && settings().incognitoAsk) {
			item.pause();
			dialog.showMessageBox(win, {
				type: 'question', buttons: ['Скачать', 'Отмена'], defaultId: 1, cancelId: 1,
				message: 'Скачать файл из режима инкогнито?', detail: d.name + '\nФайл останется на компьютере после закрытия инкогнито.',
			}).then((r) => {
				if (r.response === 0) item.resume();
				else item.cancel();
			}).catch(() => item.cancel());
		}
		const at = downloads.indexOf(d); // повтор поднимает запись наверх списка
		if (at >= 0) downloads.splice(at, 1);
		downloads.unshift(d);
		followDownload(d, item);
		persistDownloads();
		notifyDownloads();
	});
}

// Сессия, из которой качали файл. Контейнер могли удалить: тогда повторить нельзя
function downloadSession(d) {
	if (d.tor) return torSession();
	if (d.incognito) return incognitoSession();
	if (d.container) return containerOf(d.container) ? containerSession(d.container) : null;
	return session.defaultSession;
}

// Повторить можно только то, у чего есть адрес: blob: живёт лишь на своей странице, слишком длинный адрес в файл не сохраняется
const canRetry = (d) => ['failed', 'cancelled'].includes(d.state) && /^(https?|data):/i.test(d.from || '') && (!d.container || !!containerOf(d.container));

function waitDownload(ses, url, entry, resume) {
	const w = { ses, url, entry, resume };
	awaiting.push(w);
	return w;
}

function retryDownload(id) {
	const d = downloads.find((x) => x.id === id);
	if (!d || !canRetry(d)) throw new Error('Эту загрузку повторить нельзя');
	if (awaiting.some((w) => w.entry === d)) return;
	const ses = downloadSession(d);
	const w = waitDownload(ses, d.from, d, false);
	setTimeout(() => { // адрес теперь отдаёт не файл или молчит: запись остаётся прежней, повторить можно ещё раз
		const i = awaiting.indexOf(w);
		if (i >= 0) awaiting.splice(i, 1);
	}, 60000);
	ses.downloadURL(d.from);
}

function pauseDownload(id) {
	const d = downloads.find((x) => x.id === id);
	if (!d || !d.item || d.state !== 'progressing') return;
	d.item.pause();
	setDownloadState(d, 'paused');
}

function resumeDownload(id) {
	const d = downloads.find((x) => x.id === id);
	if (!d || !['paused', 'interrupted'].includes(d.state)) return;
	if (d.item) {
		if (d.item.isPaused() || d.item.canResume()) d.item.resume();
		return;
	}
	if (awaiting.some((w) => w.entry === d)) return;
	const ses = downloadSession(d);
	if (!ses || !/^https?:/i.test(d.url)) throw new Error('Эту загрузку продолжить нельзя');
	// Недокачанный файл: при обычном выходе он отложен под именем .part, после сбоя лежит на своём месте
	const part = d.path + '.part';
	let offset = 0;
	try {
		if (d.part && fs.existsSync(part)) {
			if (fs.existsSync(d.path)) {
				d.path = uniquePath(path.dirname(d.path), path.basename(d.path));
				d.name = path.basename(d.path);
			}
			fs.renameSync(part, d.path);
		}
		d.part = false;
		offset = fs.statSync(d.path).size;
	} catch (e) { /* файл удалили: качаем сначала */ }
	// Без метки версии сервер не подтвердит, что файл тот же: только сначала
	if (!d.etag && !d.modified) offset = 0;
	if (d.total && offset >= d.total) offset = 0;
	waitDownload(ses, d.url, d, true);
	ses.createInterruptedDownload({ path: d.path, urlChain: d.from && d.from !== d.url ? [d.from, d.url] : [d.url], mimeType: d.mime || 'application/octet-stream', offset, length: d.total || 0, eTag: d.etag || '', lastModified: d.modified || '' });
}

function cancelDownload(id) {
	const d = downloads.find((x) => x.id === id);
	if (!d || !isUnfinished(d)) return;
	if (d.item) {
		d.item.cancel();
		return;
	}
	fs.rmSync(d.part ? d.path + '.part' : d.path, { force: true });
	d.part = false;
	setDownloadState(d, 'cancelled');
}

// Выход из браузера: Chromium отменяет незаконченные загрузки и стирает их файлы. Вторая ссылка на файл (.part) остаётся,
// с неё загрузка продолжится в следующий раз. Из инкогнито ничего не остаётся
function parkDownloads() {
	if (quitting) return;
	for (const d of downloads) {
		if (d.incognito || !d.item || !d.path) continue;
		const part = d.path + '.part';
		try {
			d.received = d.item.getReceivedBytes();
			d.total = d.item.getTotalBytes();
			if (!d.received || fs.existsSync(part)) continue;
			try {
				fs.linkSync(d.path, part);
			} catch (e) { // файловая система без жёстких ссылок (флешка): переименовываем, запись идёт в тот же файл
				fs.renameSync(d.path, part);
			}
			d.part = true;
		} catch (e) {
			log('недокачанный файл не сохранён, загрузка начнётся сначала', d.name, e);
		}
	}
	quitting = true;
	persistDownloads();
}

function downloadsView() {
	return downloads.map((d) => ({
		id: d.id, name: d.name, url: d.url.slice(0, 2048), received: d.received, total: d.total, state: d.state, time: d.time, retry: canRetry(d),
		missing: d.state === 'done' && !!d.path && !fs.existsSync(d.path),
	}));
}

// ---------- Маскировка под браузер и Do Not Track ----------

let profile = null;
let plainProfile = null;
let plainSites = new Set();

function loadPlainSites() {
	plainSites = new Set();
	for (const line of fs.readFileSync(path.join(__dirname, 'plain-ua-sites.txt'), 'utf8').split('\n')) {
		const d = line.trim().toLowerCase();
		if (d && !d.startsWith('#')) plainSites.add(d);
	}
}

function isPlainHost(host) {
	let h = String(host).toLowerCase();
	for (;;) {
		if (plainSites.has(h)) return true;
		const dot = h.indexOf('.');
		if (dot < 0) return false;
		h = h.slice(dot + 1);
	}
}

// Профиль для конкретного адреса: на сайтах-определителях под Problet Chrome в UA не показываем
function profileFor(url) {
	if (!profile || profile.kind !== 'problet') return profile;
	try {
		return isPlainHost(new URL(url).hostname) ? plainProfile : profile;
	} catch (e) {
		return profile;
	}
}

function refreshIdentity() {
	const hide = !!settings().hideSystem;
	profile = identity.build(settings().maskAs, app.getVersion(), false, hide);
	plainProfile = identity.build('problet', app.getVersion(), true, hide);
	// Рамки чужих сайтов (например, флажок Cloudflare) и воркеры берут общий User-Agent приложения, а не вкладки: без этого там видно «Electron» и строка не совпадает с заголовком
	app.userAgentFallback = profile.userAgent;
	session.defaultSession.setUserAgent(profile.userAgent);
	if (incSession) incSession.setUserAgent(profile.userAgent);
	for (const ses of containerSessions.values()) ses.setUserAgent(profile.userAgent);
	for (const t of tabs) if (t.view.webContents && liveWc(t)) t.view.webContents.setUserAgent(profile.userAgent);
}

// ---------- Разрешения сайтов ----------

const permTemp = {}; // решения «на время»: из окон инкогнито ничего на диск не пишется
let permQueue = Promise.resolve();
const permPending = new Map();

function permState() {
	return store.getPermissions();
}

// Вопрос о доступе: один диалог за раз, одинаковые запросы с одного сайта делят один ответ
function askPermission(origin, kinds, ephemeral) {
	const key = origin + '|' + kinds.join(',') + '|' + (ephemeral ? 'i' : '');
	if (permPending.has(key)) return permPending.get(key);
	const p = permQueue.then(async () => {
		const names = kinds.map((k) => tr(permissions.NAMES[k])).join(tr(' и '));
		const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : null, {
			type: 'question',
			title: tr('Разрешение'),
			message: tr('Сайт {} запрашивает доступ к {}').replace('{}', origin.replace(/^https?:\/\//, '')).replace('{}', names),
			detail: tr(ephemeral ? 'Решение действует, пока открыты окна инкогнито.' : 'Запомненное решение можно изменить в настройках, раздел «Разрешения сайтов».'),
			buttons: [tr('Разрешить'), tr('Заблокировать')],
			defaultId: 1,
			cancelId: 1,
			checkboxLabel: tr('Запомнить для этого сайта'),
			checkboxChecked: false,
		});
		const allow = r.response === 0;
		if (r.checkboxChecked) {
			for (const k of kinds) {
				if (ephemeral) (permTemp[origin] || (permTemp[origin] = {}))[k] = allow ? 'allow' : 'block';
				else store.setSitePermission(origin, k, allow ? 'allow' : 'block');
			}
		}
		return allow;
	}).finally(() => permPending.delete(key));
	permPending.set(key, p);
	permQueue = p.catch(() => {});
	return p;
}

function installPermissions(ses, ephemeral) {
	const isOwn = (url) => /^(problet|chrome-extension|devtools):/i.test(String(url || ''));
	ses.setPermissionRequestHandler((wc, permission, callback, details) => {
		const kinds = permissions.kindsOf(permission, details);
		const url = (details && details.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : '');
		if (!kinds || isOwn(url)) return callback(true);
		const origin = originOf(url);
		if (!origin) return callback(false);
		const d = permissions.decide(kinds, origin, permState(), ephemeral ? permTemp : null);
		if (d !== 'ask') return callback(d === 'allow');
		askPermission(origin, kinds, ephemeral).then(callback, () => callback(false));
	});
	// Синхронные проверки страницы (например, «уже можно ли показывать уведомления»): спрашивать нельзя, значит разрешено только явно
	ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
		const kinds = permissions.kindsOf(permission, details);
		if (!kinds || isOwn(requestingOrigin)) return true;
		const origin = originOf(requestingOrigin);
		return !!origin && permissions.decide(kinds, origin, permState(), ephemeral ? permTemp : null) === 'allow';
	});
}

function startIdentity(ses) {
	installPermissions(ses, false);
	loadPlainSites();
	refreshIdentity();
	attachIdentity(ses, true);
}

// Запрос не из верхнего окна вкладки (рамка, воркер): preload-page.js подменяет navigator только в верхнем окне, а здесь сайт видит настоящий navigator.userAgentData
function fromNativeFrame(details) {
	if (details.resourceType === 'mainFrame') return false;
	if (details.resourceType === 'subFrame') return true;
	try {
		const f = details.frame;
		return !f || !!f.parent;
	} catch (e) {
		return true;
	}
}

// Единственный обработчик заголовков запроса: кеш (только в обычной сессии), затем маскировка и DNT
function attachIdentity(ses, withCache) {
	ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
		const headers = { ...details.requestHeaders };
		if (withCache) cache.tweakRequest(details, headers);
		identity.applyHeaders(headers, profileFor(details.url), settings().dnt, fromNativeFrame(details));
		netp.requestHeaders(details, headers, settings(), !withCache);
		addons.requestHeaders(details, headers);
		if (!safeMode) extapi.requestHeaders(details, headers);
		callback({ requestHeaders: headers });
	});
}

// Выбор элемента для блокировки: страница присылает селектор, правило запоминается для её сайта и действует сразу
ipcMain.on('adblock:pick-hint', (e) => {
	e.returnValue = tr('Выбери блок, который нужно спрятать. Esc — отмена');
});
ipcMain.on('adblock:pick-done', (e, r) => {
	const tab = tabs.find((t) => !t.view.virtual && t.view.webContents === e.sender);
	if (!tab || tab.incognito || !r || typeof r.selector !== 'string') return;
	const selector = r.selector.trim();
	if (!selector || selector.length > 300 || /[{};\n\r|]/.test(selector)) return;
	let host = '';
	try {
		host = new URL(e.sender.getURL()).hostname.toLowerCase();
	} catch (err) {
		return;
	}
	if (!host) return;
	const line = host + ' | ' + selector;
	const cur = settings().customHide || '';
	if (!cur.split('\n').some((l) => l.trim() === line)) store.setSettings({ customHide: (cur && !cur.endsWith('\n') ? cur + '\n' : cur) + line });
	e.sender.insertCSS(selector + ' { display: none !important; }').catch(() => {});
});

// Заглушка вместо рекламы YouTube: односекундное видео «Реклама заблокирована» (pages/adstub.webm). Страница создаёт из него blob:, поэтому отдаём байты
let adStubB64 = null;
ipcMain.on('adblock:youtube', (e) => {
	if (!(settings().adblock && settings().adblockYoutube)) {
		e.returnValue = null;
		return;
	}
	if (adStubB64 === null) {
		try {
			adStubB64 = fs.readFileSync(path.join(__dirname, 'pages', 'adstub.webm')).toString('base64');
		} catch (err) {
			adStubB64 = '';
		}
	}
	e.returnValue = { stub: adStubB64 };
});

ipcMain.on('identity:get', (e) => {
	const url = (e.senderFrame && e.senderFrame.url) || e.sender.getURL();
	const payload = identity.pagePayload(profileFor(url) || identity.build('problet', app.getVersion(), false, !!settings().hideSystem), settings().dnt, settings().gpc);
	// Сайт Problet видит настоящую систему независимо от маскировки и приватности: по ней он предлагает нужный файл для скачивания
	// Акцентный цвет браузера (problet.mainColor и --problet-main-color): сайтам — если не включено «Скрывать метаданные системы», сайту Problet — всегда
	if (ipcApp.isOwnSite(url) || !settings().hideSystem) payload.mainColor = accentColor(settings().accent);
	if (ipcApp.isOwnSite(url)) payload.realOs = { os: process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux', arch: process.arch };
	e.returnValue = payload;
});

// ---------- Тема и применение настроек ----------

function broadcastTheme() {
	const payload = themeMsg();
	if (win && !win.isDestroyed()) win.webContents.send('theme', payload);
	if (popup) popup.webContents.send('theme', payload);
	if (findView) findView.webContents.send('theme', payload);
	if (panel) panel.webContents.send('theme', payload);
	for (const t of tabs) if (t.view.webContents && liveWc(t)) t.view.webContents.send('theme', payload);
}

// ---------- Пасхалки в таблице символов: 1 апреля все эмодзи плачущие, 31 декабря и 1 января — подарки ----------
// День берётся по местному времени. PROBLET_TEST_DATE (местное время, например 2027-04-01T12:00) сдвигает часы для проверок
const EGG_OFFSET = (() => {
	const d = process.env.PROBLET_TEST_DATE ? new Date(process.env.PROBLET_TEST_DATE) : null;
	return d && !isNaN(d) ? d.getTime() - Date.now() : 0;
})();
const EGGS = {
	april: { emoji: '\u{1F62D}', caption: 'Тебе не нужны другие эмодзи' },
	newyear: { emoji: '\u{1F381}', caption: 'С новым годом' },
};
function eggDay() {
	const d = new Date(Date.now() + EGG_OFFSET);
	if (d.getMonth() === 3 && d.getDate() === 1) return 'april';
	if ((d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() === 1)) return 'newyear';
	return '';
}
// Что получает таблица символов: kind пустой — пасхалки нет (не тот день или выключена в «Теме»)
function eggMsg() {
	const kind = eggDay();
	if (!kind || !settings().easterEggs) return { kind: '' };
	return { kind, emoji: EGGS[kind].emoji, caption: i18nMain.tr(EGGS[kind].caption) };
}
// Сообщение уходит во все рамки: таблица символов бывает и вкладкой, и окошком
let eggSig = '';
function broadcastEgg() {
	const msg = eggMsg();
	const sig = JSON.stringify(msg);
	if (sig === eggSig) return;
	eggSig = sig;
	for (const wc of webContents.getAllWebContents()) {
		if (wc.isDestroyed()) continue;
		try {
			for (const f of wc.mainFrame.framesInSubtree) if (f.url.startsWith('problet://')) f.send('egg', msg);
		} catch (e) { /* страница закрывается */ }
	}
}
// В полночь пасхалка начинается или заканчивается сама; после сна компьютера день проверяется заново
let eggTimer = null;
function scheduleEgg() {
	clearTimeout(eggTimer);
	const now = new Date(Date.now() + EGG_OFFSET);
	const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
	eggTimer = setTimeout(() => {
		broadcastEgg();
		scheduleEgg();
	}, Math.min(next - now, 6 * 3600 * 1000));
}

let mergedWas = null;
function applySettings() {
	const s = settings();
	vault.setAutoLock(s.pwLock);
	refreshIdentity();
	nativeTheme.themeSource = s.darkTheme ? 'dark' : 'light';
	win.setBackgroundColor(bgColor());
	if (popup) popup.setBackgroundColor(surfaceColor());
	if (findView) findView.setBackgroundColor(surfaceColor());
	if (panel) panel.setBackgroundColor(bgColor());
	for (const v of [win, popup, findView, panel, tipView]) if (v) uiZoom(v.webContents);
	for (const t of tabs) {
		t.view.setBackgroundColor(t.pageBg || bgColor());
		if (t.view.virtual) t.view.webContents.refreshZoom(); // масштаб интерфейса делится обратно у внутренних страниц
	}
	vtBounds = '';
	vhost.bounds();
	broadcastTheme();
	broadcastEgg();
	if (mergedWas !== s.spacesMerged) {
		mergedWas = s.spacesMerged;
		const cur = activeTab();
		if (!s.spacesMerged && cur && !cur.hidden) currentSpace = cur.space; // обычный режим: пространство — то, где лежит открытая вкладка
		store.notify('spaces');
	}
	applySpaceFreeze();
	syncWebPanels();
	sendLayout();
	layout();
	sendTabs();
	sendBar(); // значки встроенных страниц на панели закладок рисуются с толщиной линий из темы
	cache.checkRetention();
	applyNetwork(false);
	if (!headless.enabled) ipcMcp.apply();
}

// DNS через HTTPS, прокси, внешние списки блокировки и список фишинга: применяются при запуске и когда меняются их настройки
let netSig = '';
function applyNetwork(first) {
	const s = settings();
	const sig = JSON.stringify([s.doh, s.dohUrl, s.proxyMode, s.proxyType, s.proxyHost, s.proxyPort, s.adblockLists, s.phishWarn]);
	if (sig === netSig) return;
	const prev = netSig ? JSON.parse(netSig) : null;
	netSig = sig;
	const changed = (i) => !prev || prev[i] !== JSON.parse(sig)[i];
	if (first || changed(0) || changed(1)) netp.applyDns(s);
	if (first || [2, 3, 4, 5].some(changed)) netp.applyProxy([session.defaultSession, ...(incSession ? [incSession] : []), ...containerSessions.values()], s).catch(() => {});
	if (first || changed(6)) adlists.sync(s.adblockLists).catch(() => {});
	if (s.phishWarn && (first || changed(7))) phish.update().catch(() => {});
}

ipcMain.on('theme:get', (e) => {
	e.returnValue = themeMsg();
});

// ---------- Подсказки в адресной строке ----------

function buildSuggestions(text) {
	const q = text.trim();
	const items = [];
	const s = settings();
	const max = Number(s.suggestCount) || MAX_SUGGESTIONS;
	// «w кошки» — сначала строка «Искать в Википедии»
	const kw = q ? store.keywordSearch(q) : null;
	if (kw) items.push({ type: 'keyword', text: q, label: kw.keyword.name, query: kw.query });
	const calc = q && s.calcSuggest ? calcSug.cache.get(q) : null;
	if (calc) items.push({ type: 'calc', text: calc, label: q });
	else if (q && s.calcSuggest && !calcSug.cache.has(q)) requestCalcSuggest(q);
	const searches = s.searchSuggest ? store.searchSuggestions(q, max) : [];
	const pages = q && s.urlSuggest ? store.searchVisits(q, 12).filter((p) => !store.isSearchUrl(p.url)).slice(0, Math.max(2, Math.round(max / 2))) : [];
	// Подсказки поисковика приходят позже и встают после истории поиска
	const remote = q && !kw && s.engineSuggest ? (engineSug.cache.get(engineSug.key(q)) || []).filter((t) => t.toLowerCase() !== q.toLowerCase() && !searches.includes(t)) : [];
	const roomForSearches = Math.max(1, max - items.length - pages.length - Math.min(remote.length, Math.ceil(max / 3)));
	for (const h of searches.slice(0, roomForSearches)) items.push({ type: 'history', text: h });
	for (const t of remote.slice(0, Math.max(0, max - items.length - pages.length))) items.push({ type: 'remote', text: t });
	for (const p of pages) items.push({ type: 'page', text: p.url, label: p.title });
	return items.slice(0, max);
}

// ---------- Подсказки поисковика ----------

// Адреса подсказок у поисковиков (формат OpenSearch: [запрос, [подсказки…]])
const SUGGEST_URLS = {
	duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=%s',
	google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
	brave: 'https://search.brave.com/api/suggest?q=%s',
	bing: 'https://api.bing.com/osjson.aspx?query=%s',
	yandex: 'https://suggest.yandex.ru/suggest-ff.cgi?part=%s',
};
// Подсказка калькулятора считается в потоке ядра DarCalc: ответ приходит позже и добавляет строку в уже открытый список
const calcSug = { cache: new Map(), timer: null };
function requestCalcSuggest(q) {
	clearTimeout(calcSug.timer);
	calcSug.timer = setTimeout(async () => {
		const res = await calcEngine.compute(q);
		if (calcSug.cache.size > 200) calcSug.cache.clear();
		calcSug.cache.set(q, res);
		if (res && sug.live && sug.original.trim() === q && sug.selected === -1) {
			sug.items = buildSuggestions(sug.original);
			renderSuggest();
		}
	}, 120);
}

const engineSug = {
	cache: new Map(),
	key: (q) => settings().engine + ' ' + q.trim().toLowerCase(),
	timer: null,
	seq: 0,
};
function requestEngineSuggest(q) {
	clearTimeout(engineSug.timer);
	const s = settings();
	const tpl = SUGGEST_URLS[s.engine];
	const text = q.trim();
	if (!s.engineSuggest || !tpl || !text || text.length > 200 || store.keywordSearch(text) || /^[a-z][a-z0-9+.-]*:/i.test(text)) return;
	const key = engineSug.key(text);
	if (engineSug.cache.has(key)) return;
	const seq = ++engineSug.seq;
	// ждём паузу в наборе, чтобы не слать запрос на каждую букву
	engineSug.timer = setTimeout(async () => {
		const ctl = new AbortController();
		const timeout = setTimeout(() => ctl.abort(), 2500);
		try {
			const res = await net.fetch((process.env.PROBLET_TEST_SUGGEST_URL || tpl).split('%s').join(encodeURIComponent(text)), { signal: ctl.signal, bypassCustomProtocolHandlers: true, headers: { accept: 'application/json' } });
			const buf = Buffer.from(await res.arrayBuffer());
			let body;
			try {
				body = JSON.parse(buf.toString('utf8'));
			} catch (e) {
				body = JSON.parse(new TextDecoder('windows-1251').decode(buf)); // Яндекс иногда отвечает не в UTF-8
			}
			const list = (Array.isArray(body) && Array.isArray(body[1]) ? body[1] : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 200)).slice(0, 10);
			if (engineSug.cache.size > 300) engineSug.cache.clear();
			engineSug.cache.set(key, list);
			// пока ждали ответ, человек мог набрать дальше — тогда подсказки не к месту
			if (seq === engineSug.seq && sug.live && sug.original.trim() === text && sug.selected === -1) {
				sug.items = buildSuggestions(sug.original);
				renderSuggest();
			}
		} catch (e) { /* поисковик недоступен: обходимся без его подсказок */ } finally {
			clearTimeout(timeout);
		}
	}, 180);
}

function renderSuggest() {
	if (!sug.items.length) {
		hideSuggest(true); // набор продолжается: подсказки поисковика ещё могут прийти
		return;
	}
	ensurePopup();
	if (!popupReady) return; // покажем, как только слой загрузится
	const height = uiPx(sug.items.length * ROW_HEIGHT + POPUP_PADDING * 2);
	popup.setBounds({
		x: sug.x,
		y: toolbarTop() !== null ? toolbarTop() + panelHeight('toolbar') - 2 : toolbarY() - height + 2, // сразу под адресной строкой, а если панель инструментов под страницей — над ней
		width: sug.width,
		height,
	});
	popup.setVisible(true);
	popup.webContents.send('render', { items: sug.items, selected: sug.selected });
	win.webContents.send('suggest-visible', true);
}

// typing — окошко прячется, пока подсказок нет, но человек ещё набирает
function hideSuggest(typing) {
	if (typing !== true) sug.live = false; // запоздавшие подсказки поисковика больше не показываем
	sug.items = [];
	sug.selected = -1;
	if (popup) {
		popup.setVisible(false);
		releasePopup();
	}
	if (win && !win.isDestroyed()) win.webContents.send('suggest-visible', false);
}

const fromToolbar = (e) => !!win && e.sender === win.webContents;
const fromPopup = (e) => !!popup && e.sender === popup.webContents;

ipcMain.on('suggest-query', (e, msg) => {
	if (!fromToolbar(e) || !msg || typeof msg.text !== 'string') return;
	if (!Number.isFinite(msg.x) || !Number.isFinite(msg.width)) return;
	sug.original = msg.text;
	sug.live = true;
	sug.x = uiPx(msg.x);
	sug.width = uiPx(msg.width);
	sug.items = buildSuggestions(msg.text);
	sug.selected = -1;
	renderSuggest();
	const t = activeTab();
	if (!t || !t.tor) requestEngineSuggest(msg.text); // из вкладки Tor набранный текст поисковику напрямую не уходит
});

ipcMain.on('suggest-move', (e, dir) => {
	if (!fromToolbar(e) || !sug.items.length) return;
	const n = sug.items.length;
	let i = sug.selected + (dir > 0 ? 1 : -1);
	if (i >= n) i = -1;
	if (i < -1) i = n - 1;
	sug.selected = i;
	win.webContents.send('set-address', { text: i >= 0 ? sug.items[i].text : sug.original, select: false });
	renderSuggest();
});

ipcMain.on('suggest-hide', (e) => {
	if (fromToolbar(e)) hideSuggest();
});

ipcMain.on('popup-pick', (e, i) => {
	if (!fromPopup(e)) return;
	const item = sug.items[i];
	if (!item) return;
	hideSuggest();
	if (item.type === 'page') {
		loadInActive(item.text);
	} else if (item.type === 'keyword') {
		navigate(item.text);
	} else if (item.type === 'calc') {
		// Нажатие открывает калькулятор с этим примером
		navigate('problet://calc/?q=' + encodeURIComponent(item.label));
	} else {
		searchFor(item.text);
	}
});

ipcMain.on('popup-delete', (e, i) => {
	if (!fromPopup(e)) return;
	const item = sug.items[i];
	if (!item || item.type !== 'history') return;
	store.removeSearch(item.text);
	sug.items = buildSuggestions(sug.original);
	sug.selected = -1;
	focusWc(win.webContents);
	win.webContents.send('set-address', { text: sug.original, select: false });
	renderSuggest();
});

// ---------- Команды тулбара ----------

ipcMain.on('go', (e, text) => {
	if (fromToolbar(e) && !isShareView(activeTab())) navigate(text);
});
ipcMain.on('back', (e) => fromToolbar(e) && goBack());
ipcMain.on('forward', (e) => fromToolbar(e) && goForward());
ipcMain.on('reload', (e) => fromToolbar(e) && toggleReload());
ipcMain.on('toggle-bookmark', (e) => fromToolbar(e) && toggleBookmark().catch((err) => log('закладка', err)));
ipcMain.on('open-internal', (e, name) => fromToolbar(e) && openInternal(name));
ipcMain.on('tab-new', (e) => fromToolbar(e) && (btnOpt('newtab').incognito ? openIncognito() : createTab(NEWTAB)));
ipcMain.on('open-calendar', (e) => fromToolbar(e) && openSystemCalendar());
ipcMain.on('tab-activate', (e, id) => fromToolbar(e) && activateTab(id));
ipcMain.on('tab-close', (e, id) => fromToolbar(e) && closeTab(id));
ipcMain.on('tab-menu', (e, id) => fromToolbar(e) && showTabMenu(id));
ipcMain.on('tab-mute', (e, id) => {
	if (!fromToolbar(e)) return;
	const tab = tabs.find((x) => x.id === id);
	if (tab) setTabMuted(tab, !tabAudio(tab).muted);
});
ipcMain.on('tab-rename', (e, id, name) => {
	if (!fromToolbar(e)) return;
	const tab = tabs.find((x) => x.id === id);
	if (!tab) return;
	tab.customTitle = typeof name === 'string' ? name.trim().slice(0, 300) : ''; // пустое имя возвращает название страницы
	sendTabs();
});
// Растягивание панели вкладок мышью
ipcMain.on('tabs-scale', (e, v) => {
	if (!fromToolbar(e) || typeof v !== 'number' || safeMode) return;
	try {
		store.setSettings({ tabsScale: v });
		applySettings();
	} catch (err) { /* значение вне допустимого — оставляем как есть */ }
});
// Свои кнопки: адрес, скрипт на открытой странице или команда браузера из списка горячих клавиш
function runCustom(id) {
	const c = settings().customButtons.find((x) => x.id === id);
	if (!c) return;
	if (c.type === 'url') {
		if (c.newTab) createTab(c.value, { activate: true });
		else loadInActive(c.value);
	} else if (c.type === 'script') {
		const wc = activeContents();
		if (wc && !wc.getURL().startsWith('problet://')) wc.executeJavaScript(c.value, true).catch(() => {});
	} else if (ACTION_RUN[c.value]) {
		ACTION_RUN[c.value]();
	}
}
ipcMain.on('custom-button', (e, id) => fromToolbar(e) && runCustom(id));
ipcMain.on('dark-page', (e) => fromToolbar(e) && ACTION_RUN.darkPage());
ipcMain.on('translate-page', (e) => fromToolbar(e) && ACTION_RUN.translate());
// speechSynthesis для сайтов (preload-page.js): страница сама играет звук, браузер только делит текст и синтезирует куски голосами Problet
const SPEECH_MAX = 32767; // как у Chromium: текст длиннее — ошибка text-too-long
ipcMain.on('speech:voices', (e) => {
	e.returnValue = { voices: ttsEngine.VOICES.map((v) => ({ id: v.id, ru: v.label, en: v.labelEn })), def: ttsEngine.voiceOf(settings().ttsVoice).id, lang: curLang() === 'en' ? 'en' : 'ru' };
});
ipcMain.handle('speech:split', (_e, text) => (typeof text === 'string' && text.length <= SPEECH_MAX ? ttsEngine.splitAt(text) : []));
ipcMain.handle('speech:synth', async (_e, o) => {
	if (!o || typeof o.text !== 'string' || o.text.length > ttsEngine.CHUNK * 2) throw new Error('bad text');
	const lang = o.lang === 'ru' || o.lang === 'en-us' ? o.lang : ttsEngine.langOf(o.text); // язык не задан — по буквам куска
	const r = await ttsEngine.synth({ text: o.text, lang }, ttsEngine.voiceOf(o.voice).id, { rate: Number(o.rate), pitch: Number(o.pitch) });
	return { pcm: r.pcm, rate: r.rate, words: r.words };
});
ipcMain.on('tts:need', (e, sid) => fromToolbar(e) && reader.need(sid));
ipcMain.on('tts:done', (e, sid) => fromToolbar(e) && reader.done(sid));
ipcMain.on('tts:pause', (e) => fromToolbar(e) && reader.togglePause());
ipcMain.on('tts:stop', (e) => fromToolbar(e) && reader.stop());
ipcMain.on('tab-move', (e, id, to) => fromToolbar(e) && moveTab(id, to));

// ---------- Подсказка у иконки обновления ----------
// Обычный title не обновляется, пока на него наведён курсор, поэтому рисуем свою маленькую панельку поверх страниц

let tipView = null;
let tipRect = null;

function tipContent(st) {
	if (!st) return null;
	if (st.status === 'downloading') return { text: 'Скачивается версия ' + st.version + ': ' + st.progress + '%', progress: st.progress };
	if (st.status === 'ready') return { text: st.mode === 'dmg' ? 'Версия ' + st.version + ' скачана: открыть установщик' : 'Обновить до ' + st.version + ' и перезапустить' };
	if (st.status === 'available') return { text: 'Доступна версия ' + st.version + (st.mode === 'page' ? ': открыть страницу загрузки' : ': скачать и установить') };
	return null;
}

let tipTimer = null;
let tipReady = false;
let tipJs = '';
function ensureTip() {
	clearTimeout(tipTimer);
	if (tipView) return;
	const t = themePayload(settings());
	const html = '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}'
		+ 'body{box-sizing:border-box;padding:8px 12px;font:13px system-ui,sans-serif;background:' + t.vars['--surface'] + ';color:' + t.vars['--text'] + ';border:1px solid ' + t.vars['--border-strong'] + ';border-radius:8px}'
		+ '#b{height:4px;margin-top:6px;border-radius:2px;background:rgba(128,128,128,.3);overflow:hidden}#p{height:100%;width:0;background:' + t.accent + ';transition:width .3s}</style>'
		+ '<div id="t"></div><div id="b"><div id="p"></div></div>';
	tipView = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true } });
	tipView.setBackgroundColor('#00000000');
	tipView.setVisible(false);
	win.contentView.addChildView(tipView);
	tipReady = false;
	const mine = tipView;
	mine.webContents.once('did-finish-load', () => {
		if (tipView !== mine) return;
		tipReady = true;
		if (tipJs) mine.webContents.executeJavaScript(tipJs).catch(() => {});
	});
	tipView.webContents.on('did-finish-load', () => uiZoom(tipView && tipView.webContents));
	tipView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

function refreshTip() {
	if (!tipRect || !win || win.isDestroyed()) return;
	const c = tipContent(updater.getState());
	if (!c) return hideTip();
	ensureTip();
	const [cw, ch] = contentSize();
	const w = uiPx(270);
	const h = uiPx(c.progress === undefined ? 34 : 50);
	const below = tipRect.y + tipRect.height + 6;
	tipView.setBounds({ x: Math.round(Math.min(Math.max(8, tipRect.x + tipRect.width / 2 - w / 2), cw - w - 8)), y: Math.round(below + h <= ch ? below : Math.max(0, tipRect.y - h - 6)), width: w, height: h });
	win.contentView.addChildView(tipView);
	tipView.setVisible(true);
	const js = 'document.getElementById("t").textContent=' + JSON.stringify(c.text) + ';document.getElementById("b").style.display=' + (c.progress === undefined ? '"none"' : '"block"') + ';document.getElementById("p").style.width="' + (c.progress || 0) + '%"';
	tipJs = js;
	if (tipReady) tipView.webContents.executeJavaScript(js).catch(() => {});
}

function hideTip() {
	tipRect = null;
	if (!tipView) return;
	tipView.setVisible(false);
	clearTimeout(tipTimer);
	tipTimer = setTimeout(() => {
		destroyLayer(tipView);
		tipView = null;
		tipReady = false;
	}, LAYER_IDLE_MS);
}

ipcMain.on('update-tip', (e, rect) => {
	if (!fromToolbar0(e)) return;
	if (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y)) {
		tipRect = uiRect({ x: rect.x, y: rect.y, width: Number(rect.width) || 0, height: Number(rect.height) || 0 });
		refreshTip();
	} else hideTip();
});

// ---------- Пространства и всплывающие апплеты ----------

let panel = null;
let panelOpen = false;
let panelKind = '';
let panelReturn = 'tab';
let panelClosedAt = 0;
let panelOpenedAt = 0;
const PANEL_SIZE = { qr: [300, 400], share: [360, 500], bmstar: [340, 250], chars: [352, 460], pwsave: [340, 290], pwfill: [340, 260], folder: [320, 0], ext: [380, 440] };
let panelArg = '';

let panelTimer = null;
function ensurePanel() {
	clearTimeout(panelTimer);
	if (panel && panel.webContents.isDestroyed()) {
		panel = null; // страница расширения закрыла своё окошко сама (window.close)
		panelOpen = false;
	}
	if (panel) return;
	panel = new WebContentsView({
		webPreferences: { preload: path.join(__dirname, 'preload-page.js'), contextIsolation: true, sandbox: true },
	});
	panel.setBackgroundColor(bgColor());
	panel.setVisible(false);
	win.contentView.addChildView(panel);
	const made = panel;
	panel.webContents.on('did-finish-load', () => uiZoom(made.webContents)); // масштаб хранится по адресу страницы: у новой страницы окошка его надо выставить заново
	panel.webContents.on('destroyed', () => {
		if (panel !== made) return;
		try {
			win.contentView.removeChildView(made);
		} catch (e) { /* окно уже закрывается */ }
		panel = null;
		panelOpen = false;
	});
	// Потеря фокуса закрывает панель, но не пока она грузится: при загрузке страницы фокус на миг сбрасывается
	panel.webContents.on('blur', () => {
		if (!panelOpen || panel.webContents.isLoading() || Date.now() - panelOpenedAt < (panelKind === 'pwsave' ? 5000 : 500)) return; // предложение сохранить пережить редирект после входа
		closePanel();
	});
	panel.webContents.on('did-finish-load', () => {
		if (panelOpen && panelKind !== 'pwsave') focusWc(panel.webContents);
	});
}

function closePanel() {
	if (!panelOpen) return;
	panelOpen = false;
	panelClosedAt = Date.now();
	panel.setVisible(false);
	clearTimeout(panelTimer);
	panelTimer = setTimeout(() => {
		if (panelOpen) return;
		destroyLayer(panel);
		panel = null;
	}, LAYER_IDLE_MS);
	const back = panelReturn === 'toolbar' ? win.webContents : activeContents();
	if (back && !back.isDestroyed() && !win.webContents.isFocused() && !(back === win.webContents)) focusWc(back);
}

// rect — положение кнопки в окне; без неё панель встаёт у верхнего края
function openPanel(kind, rect, arg = '') {
	if (!PANEL_SIZE[kind] || !win || win.isDestroyed()) return;
	if (panelOpen && panelKind === kind && panelArg === arg) {
		closePanel();
		return;
	}
	if (kind === panelKind && panelArg === arg && Date.now() - panelClosedAt < 300) return; // клик по кнопке закрыл панель потерей фокуса
	ensurePanel();
	// Куда вернуть фокус и вставить символ: в адресную строку, только если курсор стоял в ней, иначе в страницу (кнопка на панели сама забирает фокус окна)
	panelReturn = rect && typeof rect.addr === 'boolean' ? (rect.addr ? 'toolbar' : 'tab') : win.webContents.isFocused() ? 'toolbar' : 'tab';
	const [w0, h0] = PANEL_SIZE[kind];
	const w = uiPx(w0);
	const h = uiPx(kind === 'folder' ? Math.min(440, 112 + Math.max(1, folderItems(arg).length) * 36) : h0); // шапка и подвал плюс строки закладок
	const place = (pw, ph) => {
		const [cw, ch] = contentSize();
		const r = rect && Number.isFinite(rect.x) ? rect : { x: cw / 2 - pw / 2, y: insets().top - 4, width: 0, height: 0 };
		const x = Math.round(Math.min(Math.max(8, r.x + r.width / 2 - pw / 2), Math.max(8, cw - pw - 8)));
		const below = ch - (r.y + r.height + 4) - 8; // место под кнопкой
		const above = r.y - 4 - 8; // место над кнопкой: панель закладок может стоять внизу окна
		if (ph > below && above > below) {
			// Под кнопкой не помещается, а над ней места больше (панель закладок внизу): окошко раскрывается вверх
			const hh = Math.round(Math.min(ph, Math.max(160, above)));
			panel.setBounds({ x, y: Math.max(0, Math.round(r.y - 4 - hh)), width: pw, height: hh });
		} else {
			const y = Math.round(Math.min(r.y + r.height + 4, Math.max(0, ch - 120)));
			panel.setBounds({ x, y, width: pw, height: Math.min(ph, Math.max(160, ch - y - 8)) });
		}
		uiZoom(panel.webContents);
	};
	place(w, h);
	panelKind = kind;
	panelArg = arg;
	panelOpen = true;
	panelOpenedAt = Date.now();
	win.contentView.addChildView(panel);
	panel.setVisible(true);
	if (kind === 'ext') {
		// окошко расширения само не сообщает размер: меряем страницу после загрузки
		const mine = panel;
		mine.webContents.once('did-finish-load', async () => {
			await new Promise((r) => setTimeout(r, 400));
			if (!panelOpen || panel !== mine || panelArg !== arg) return;
			try {
				const d = await mine.webContents.executeJavaScript('[document.documentElement.scrollWidth, document.documentElement.scrollHeight]');
				place(uiPx(Math.min(720, Math.max(280, d[0]))), uiPx(Math.min(600, Math.max(120, d[1]))));
			} catch (e) { /* остаётся прежний размер */ }
		});
		// В Electron у расширений нет chrome.runtime.openOptionsPage: подставляем своё, оно открывает страницу настроек вкладкой
		const options = extPage(arg, 'options');
		mine.webContents.setWindowOpenHandler(({ url }) => {
			if (/^(chrome-extension|problet-addon|https?):\/\//.test(url)) {
				createTab(url, { activate: true });
				closePanel();
			}
			return { action: 'deny' };
		});
		mine.webContents.once('dom-ready', () => {
			if (!options || arg.startsWith('@') || mine.webContents.isDestroyed()) return;
			mine.webContents.executeJavaScript('try{chrome.runtime.openOptionsPage=(cb)=>{window.open(' + JSON.stringify(options) + ');if(typeof cb==="function")cb();return Promise.resolve()}}catch(e){}').catch(() => {});
		});
		panel.webContents.loadURL(extPage(arg, 'popup')).catch(() => {});
	} else panel.webContents.loadURL('problet://' + kind + '/?popup=1' + (arg ? '&id=' + encodeURIComponent(arg) : '')).catch(() => {});
	if (kind !== 'pwsave') focusWc(panel.webContents);
}

ipcMain.on('applet-open', (e, kind, rect) => {
	if (!fromToolbar0(e)) return;
	if (kind === 'spaces') openSpacesApplet();
	else openPanel(kind, uiRect(rect));
});

// ---------- QR-код страницы ----------
// Код рисует qrcode.js прямо в браузере, адрес никуда не отправляется. Окошко показывает код адреса открытой вкладки
const qrUrlOf = (tab) => (tab ? tab.pendingUrl || (liveWc(tab) ? tab.view.webContents.getURL() : '') || tab.url || '' : '');
function openQr(rect) {
	openPanel('qr', rect || null);
}
handle('qr:get', () => {
	const url = qrUrlOf(activeTab());
	if (!/^(https?|gemini|gopher|sernet):\/\//i.test(url)) return { url: '', error: 'QR-код делается только для адресов сайтов' };
	const code = qrcode.encode(url, 'M') || qrcode.encode(url, 'L');
	if (!code) return { url, error: 'Адрес слишком длинный для QR-кода' };
	return { url, svg: qrcode.toSvg(code), size: code.size };
});

// ---------- Problet Share ----------
// Вкладку видят другие люди через сервер Problet (share.js). Хост может менять адрес и открывать DevTools, не выключая Share;
// у гостя адрес только для чтения, DevTools и «Просмотреть код» не открываются
const isShareView = (tab) => !!tab && /^problet:\/\/shareview\//i.test(tab.pendingUrl || tab.url || '');
function shareNotify(title, body, onClick) {
	if (!Notification.isSupported()) return;
	const n = new Notification({ title: tr(title), body: body || '', silent: false });
	if (onClick) n.on('click', onClick);
	n.show();
}
function openShareInvite(id) {
	if (!/^[A-Za-z0-9_-]{12}$/.test(String(id))) return;
	const url = 'problet://shareview/?id=' + id;
	const open = tabs.find((t) => (t.pendingUrl || t.url || '') === url);
	if (open) activateTab(open.id);
	else createTab(url);
	if (win && !win.isDestroyed()) {
		if (win.isMinimized()) win.restore();
		win.focus();
	}
}
const share = shareMod.create({
	pageOf: (tab) => ({ title: tab.title || '', url: liveWc(tab) ? tab.view.webContents.getURL() : tab.url || '' }),
	realWc: (tab) => (tabs.includes(tab) && !tab.view.virtual && liveWc(tab) ? tab.view.webContents : null),
	sizeOf: (tab) => {
		const b = tab.view.getBounds();
		return b.width > 0 && b.height > 0 ? b : null;
	},
	changed: () => {
		if (!win || win.isDestroyed()) return;
		sendState();
		store.notify('share');
	},
	post: (tab, ev, data) => {
		if (tabs.includes(tab) && liveWc(tab)) tab.view.webContents.send('share:event', ev, data);
	},
	guestState: (tab) => {
		if (tab.id === activeId) sendState();
	},
	invited: (inv) => shareNotify('Приглашение в Problet Share', inv.host + ': ' + (inv.title || inv.url || ''), () => openShareInvite(inv.id)),
	folders: (list) => ipcFolders.gotInvites(list),
	notify: (title, body) => shareNotify(title, body),
	tr,
});
// Вкладка, о которой спрашивает окошко Share: открытая сейчас
handle('share:get', () => {
	const tab = activeTab();
	const h = tab ? share.hostOf(tab) : null;
	return {
		logged: share.loggedIn(),
		nick: share.nick(),
		can: !!tab && !tab.view.virtual && /^(https?|file|gemini|gopher|sernet):/i.test(tab.view.webContents.getURL()),
		guest: isShareView(tab),
		title: tab ? tab.title || '' : '',
		url: tab ? (tab.view.virtual ? tab.pendingUrl || tab.url : tab.view.webContents.getURL()) || '' : '',
		host: h ? h.view() : null,
		invites: share.invites(),
		folderInvites: ipcFolders.invites(),
	};
});
handle('share:set', async (opts) => {
	const tab = activeTab();
	if (!tab) throw new Error('Нет вкладки');
	const o = opts && typeof opts === 'object' ? opts : {};
	return share.share(tab, { users: Array.isArray(o.users) ? o.users.map(String) : [], link: o.link === true, interact: o.interact === true });
});
handle('share:stop', async () => {
	const tab = activeTab();
	if (tab) await share.unshare(tab);
	return true;
});
handle('share:copy-link', () => {
	const tab = activeTab();
	const h = tab ? share.hostOf(tab) : null;
	if (!h || !h.linkUrl) return false;
	clipboard.writeText(h.linkUrl);
	return true;
});
handle('share:open-invite', (id) => {
	closePanel();
	openShareInvite(String(id));
	return true;
});
// Страница гостя problet://shareview/?id=… подключается к сессии и шлёт мышь и клавиатуру
ipcMain.handle('share:watch', (e) => {
	guard(e);
	const tab = senderTab(e);
	if (!tab || !/^problet:\/\/shareview\//i.test(senderPageUrl(e))) throw new Error('Доступ запрещён'); // адрес вкладки при переходе обновляется позже, чем грузится сама страница
	let id = '';
	try {
		id = new URL(senderPageUrl(e)).searchParams.get('id') || '';
	} catch (err) { /* неверный адрес */ }
	return share.watch(tab, id);
});
ipcMain.handle('share:input', async (e, events) => {
	guard(e);
	const tab = senderTab(e);
	if (!tab || !/^problet:\/\/shareview\//i.test(senderPageUrl(e))) throw new Error('Доступ запрещён');
	return share.input(tab, events);
});

// ---------- Новости ----------
// Сервер отдаёт один HTML по /news (news.js); вкладка problet://news показывает сохранённую копию
const news = newsMod.create({
	dir: app.getPath('userData'),
	show: () => {
		if (!win || win.isDestroyed()) return;
		const open = tabs.find((t) => /^problet:\/\/news\b/i.test(t.pendingUrl || t.url || ''));
		if (open) {
			open.view.webContents.reload();
			activateTab(open.id);
		} else createTab('problet://news/');
	},
	log,
});
handle('news:get', () => ({ html: news.html() }));

// Апплет пространств: страница; если так выбрано в настройках, у неё нет вкладки в панели
function openSpacesApplet() {
	const url = 'problet://spaces';
	const existing = tabs.find((t) => (settings().spacesMerged || t.space === currentSpace) && (t.pendingUrl || t.url).startsWith(url));
	if (existing) activateTab(existing.id);
	else createTab(url, { hidden: settings().spacesPopup });
}

function spacesState() {
	return { spaces: spaces.map((x) => ({ ...x, count: tabs.filter((t) => t.space === x.id).length })), current: currentSpace };
}

function spacesChanged() {
	sendTabs();
	scheduleSession();
	store.notify('spaces');
}

function switchSpace(id) {
	if (!spaces.some((x) => x.id === id) || id === currentSpace) return;
	if (settings().spacesMerged) {
		currentSpace = id; // вкладки видны все, пространство лишь выбирает, где создаются новые
		sendTabs();
		scheduleSession();
		store.notify('spaces');
		return;
	}
	const list = tabs.filter((t) => t.space === id);
	const remembered = list.find((t) => t.id === spaceActive[id]);
	if (remembered || list.length) activateTab((remembered || list[list.length - 1]).id);
	else {
		currentSpace = id;
		createTab(NEWTAB, { space: id });
	}
	applySpaceFreeze();
	store.notify('spaces');
}

// Синхронизация вкладок: обычные вкладки пространств, которые не инкогнито и не локальные
function syncedTabsGet() {
	return tabs.filter((t) => !t.hidden && !t.incognito && persistable(t.pendingUrl || t.url) && !spaceFlag(t.space, 'local') && !spaceFlag(t.space, 'incognito')).map((t) => ({ url: t.pendingUrl || t.url, title: tabTitle(t), space: (spaces.find((x) => x.id === t.space) || {}).name || '' }));
}

// Синхронизация пространств: уходят только id и названия, вкладки остаются на своих устройствах
function syncedSpacesGet() {
	return spaces.filter((x) => !x.local).map((x) => ({ id: x.id, name: x.name, ...(x.incognito ? { incognito: true } : {}) }));
}

// mode: 'merge' — недостающие пространства добавляются; 'replace' — список становится таким же, как в аккаунте (вкладки удалённых уходят в основное)
function syncedSpacesApply(list, mode) {
	if (!Array.isArray(list)) return;
	const remote = [];
	for (const x of list) {
		const id = x && typeof x.id === 'string' ? x.id.slice(0, 40) : '';
		const name = cleanSpaceName(x && x.name);
		if (id && name && !remote.some((r) => r.id === id) && !spaceFlag(id, 'local')) remote.push({ id, name, ...(x.incognito === true ? { incognito: true } : {}) });
	}
	let next;
	if (mode === 'merge') {
		next = spaces.map((x) => ({ ...x }));
		for (const x of next) {
			const r = remote.find((y) => y.id === x.id);
			if (r && !x.local) x.name = r.name; // переименование на другом устройстве
		}
		for (const r of remote) if (!next.some((x) => x.id === r.id) && next.length < store.SPACES_LIMIT) next.push(r);
	} else {
		next = [...remote, ...spaces.filter((x) => x.local)].slice(0, store.SPACES_LIMIT); // локальные пространства остаются как есть
		if (!next.length) next = [spaces.find((x) => x.id === store.DEFAULT_SPACE) || spaces[0] || { id: store.DEFAULT_SPACE, name: 'Основное' }];
	}
	const same = next.length === spaces.length && next.every((x, i) => spaces[i].id === x.id && spaces[i].name === x.name && !spaces[i].incognito === !x.incognito && !spaces[i].local === !x.local);
	if (same) return;
	const gone = spaces.filter((x) => !next.some((y) => y.id === x.id));
	for (const x of gone) delete spaceActive[x.id];
	spaces = next;
	for (const t of tabs) if (!spaces.some((x) => x.id === t.space)) t.space = spaces[0].id;
	if (!spaces.some((x) => x.id === currentSpace)) {
		currentSpace = spaces[0].id;
		const list = tabs.filter((t) => t.space === currentSpace && !t.hidden);
		if (list.length && !settings().spacesMerged) activateTab(list[list.length - 1].id);
	}
	spacesChanged();
}

const cleanSpaceName = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40);

// ---------- API для внутренних страниц (настройки, закладки, новая вкладка) ----------

function guard(e) {
	const frame = e.senderFrame;
	if (win && e.sender === win.webContents && vtabOfFrame(frame) && frame.url.startsWith(vtab.FRAME_BASE)) return; // рамка внутренней страницы в окне панели
	const isTab = tabs.some((t) => t.view.webContents === e.sender) || (!!panel && e.sender === panel.webContents) || ghosts.has(e.sender);
	if (!isTab || !frame || frame !== e.sender.mainFrame || !frame.url.startsWith('problet://')) {
		throw new Error('Доступ запрещён');
	}
}

function handle(channel, fn) {
	ipcMain.handle(channel, async (e, ...args) => {
		guard(e);
		try {
			return await fn(...args);
		} catch (err) {
			// Ошибки в самом коде (а не понятные сообщения вроде «файл слишком большой») показываются окном ошибки
			if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) showError('Ошибка', channel + '\n' + (err.stack || err));
			throw err;
		}
	});
}
// Необработанные ошибки скриптов встроенных страниц: страница присылает их сюда
ipcMain.on('page:error', (e, text) => {
	try {
		if (!/^problet:/.test(e.sender.getURL())) return;
	} catch (err) { return; }
	showError('Ошибка страницы', String(text).slice(0, 4000));
});

function dateStamp() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// Меняет закладки и сразу обновляет звёздочку в тулбаре
function bookmarksAction(fn) {
	fn();
	sendState();
	return store.bookmarksState();
}

handle('folder:open', (url, newTab) => {
	const b = store.bookmarksState().bookmarks.find((x) => x.url === url);
	if (!b) return;
	closePanel();
	openBookmarkUrl(b.url, !!newTab);
});
handle('folder:open-all', (id) => {
	closePanel();
	openFolderAll(String(id));
});
handle('folder:delete', (id) => removeFolderAsk(String(id)));
handle('folders:color', (id, color) => bookmarksAction(() => store.setFolderColor(id, color)));
handle('hotkeys:capture', (on) => {
	capturingHotkey = !!on;
});
ipcMain.on('zoom-reset', (e) => fromToolbar(e) && zoomReset());
// Меню отладки на странице problet://version/: действия вызываются только оттуда
const DEBUG_ASK = {
	'reset-settings': 'Сбросить все настройки к значениям по умолчанию? Закладки, история и пароли останутся.',
	'remove-extensions': 'Удалить все расширения вместе с их файлами?',
	'clear-site-data': 'Удалить все данные сайтов (куки, локальные хранилища, базы, кеш сервис-воркеров)? Придётся входить на сайты заново.',
	'clear-cookies': 'Удалить все куки? Придётся входить на сайты заново.',
};
const ipcParental = require('./ipc-parental')(m);
const ipcDebug = require('./ipc-debug')(m);

// Вход на другом устройстве ждёт подтверждения здесь: окно с кодом, который должен совпасть с кодом на новом устройстве
const ipcSync = require('./ipc-sync')(m);
handle('update:apply', () => updater.apply());
ipcMain.on('update-apply', (e) => fromToolbar(e) && updater.apply());
ipcMain.on('update-get', (e) => {
	e.returnValue = fromToolbar(e) ? updater.getState() : null;
});

handle('calc:core', () => calcEngine.ensure());
handle('settings:get', () => ({
	settings: store.rawSettings(),
	safeMode,
	engines: store.engineList(),
	defaultKeywords: store.DEFAULT_KEYWORDS,
	accents: accentList(),
	themes: { presets: PRESETS, tints: TINTS, contrasts: CONTRASTS, scales: UI_SCALES, iconWeights: Object.fromEntries(Object.entries(ICON_WEIGHTS).map(([k, v]) => [k, v.name])), keys: THEME_KEYS, palettes: PALETTES },
	arrowSets: store.ARROWS,
	searchCount: store.searchCount(),
	version: app.getVersion(),
	eggDay: eggDay(), // выключатель пасхалок в «Теме» есть только в её дни
	egg: eggMsg(), // что показывает таблица символов вместо эмодзи
}));
handle('safe:set', (on) => setSafeMode(on));
ipcMain.on('safe-exit', (e) => {
	if (fromToolbar(e)) setSafeMode(false);
});
handle('settings:set', (patch) => {
	const result = store.setSettings(patch);
	applySettings();
	return result;
});
handle('adlists:status', () => adlists.status());
handle('adlists:update', async () => {
	await adlists.sync(settings().adblockLists, true);
	return adlists.status();
});
handle('dir:pick', async () => {
	const r = await dialog.showOpenDialog(win, { title: 'Папка для загрузок', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] });
	if (r.canceled || !r.filePaths[0]) return { canceled: true };
	return { path: r.filePaths[0] };
});
handle('history:clear', () => {
	store.clearSearches();
});
handle('cache:size', () => cache.size());
handle('cache:dir-pick', async () => {
	const r = await dialog.showOpenDialog(win, { title: 'Папка кеша', defaultPath: settings().cacheDir || app.getPath('userData'), properties: ['openDirectory', 'createDirectory'] });
	if (r.canceled || !r.filePaths[0]) return { canceled: true };
	return { path: r.filePaths[0] };
});
handle('cache:clear', async () => {
	await cache.clearNow();
	return { message: 'Кеш очищен' };
});

// Поле на странице новой вкладки: «Всё» работает как адресная строка, «Только поиск» всегда ищет, «Только URL» всегда переходит по адресу.
// Искать или переходить, решает настройка, а не страница; поисковик берётся из настройки поля. Запрос идёт в ту вкладку, откуда он пришёл
ipcMain.handle('search:run', (e, text) => {
	guard(e);
	const tab = senderTab(e);
	const q = String(text || '').trim().slice(0, 500);
	if (!tab || !q) return;
	const s = settings();
	if (!s.ntSearch) return;
	let url = '';
	if (s.ntSearchMode === 'url') {
		// Поиска нет: введённое — адрес. Без схемы это https://, а то, что на адрес не похоже, не открывается
		const r = resolveInput(q, false, s.ntEngine);
		if (r && !r.search) url = r.url;
		else if (/^[^\s/]+(:\d+)?([/?#]\S*)?$/.test(q)) url = 'https://' + q;
	} else if (s.ntSearchMode === 'all') {
		const r = resolveInput(q, false, s.ntEngine);
		if (r) {
			url = r.url;
			if (r.search) rememberSearch(q, tab);
		}
	} else {
		rememberSearch(q, tab);
		url = store.searchUrl(q, s.ntEngine);
	}
	if (!url) return;
	tab.pendingUrl = null;
	tab.view.webContents.loadURL(url).catch(() => {});
});

// Открыть внутреннюю страницу (историю, закладки…) в новой вкладке
// Проводник (problet://files): список папки, боковая панель, операции с файлами — в filemanager.js.
// Изменять файлы может только сама страница проводника
const ipcFiles = require('./ipc-files')(m);
require('./ipc-terminal')(m);

handle('phishing:proceed', (url) => {
	const u = new URL(String(url));
	if (!/^https?:$/.test(u.protocol)) throw new Error('Неверный адрес');
	phish.allow(u.hostname);
	const tab = tabs.find((t) => t.id === activeId);
	if (tab && liveWc(tab)) tab.view.webContents.loadURL(u.href);
});
handle('insecure:proceed', (url) => {
	const u = new URL(String(url));
	if (u.protocol !== 'http:') throw new Error('Неверный адрес');
	adblock.allowInsecure(u.hostname);
	const tab = tabs.find((t) => t.id === activeId);
	if (tab && liveWc(tab)) tab.view.webContents.loadURL(u.href);
});
// Ссылка на локальный файл со страницы браузера: в той же вкладке или в новой
ipcMain.handle('page:open-file', (e, url, newTab) => {
	guard(e);
	const u = new URL(String(url));
	if (u.protocol !== 'file:') throw new Error('Неверный адрес');
	const tab = senderTab(e);
	if (newTab || !tab) createTab(u.href, { afterId: tab ? tab.id : undefined });
	else tab.view.webContents.loadURL(u.href).catch(() => {});
});
// Главная страница настроек: сайт и документация браузера
const ipcApp = require('./ipc-app')(m);
const ipcSpaces = require('./ipc-spaces')(m);
handle('chars:pick', (ch) => {
	if (typeof ch !== 'string' || !ch || ch.length > 8) return;
	const toolbar = panelReturn === 'toolbar';
	const keep = !!((settings().btnOptions || {}).chars || {}).keep;
	if (!keep) closePanel();
	const wc = toolbar ? win.webContents : activeContents();
	if (!wc || wc.isDestroyed()) return;
	if (!keep) focusWc(wc);
	insertTextInto(wc, ch);
});

const ipcCookies = require('./ipc-cookies')(m);

const ipcHistory = require('./ipc-history')(m);
const ipcMcp = require('./ipc-mcp')(m);
const ipcFolders = require('./ipc-folders')(m);

// У закладок на встроенные страницы значок свой, из набора иконок; в данных он не хранится
handle('bookmarks:state', () => {
	const st = store.bookmarksState();
	return { ...st, bookmarks: st.bookmarks.map((b) => (b.icon || !/^problet:/i.test(b.url) ? b : { ...b, icon: internalIcon(b.url) })) };
});
handle('bookmarks:add', (b) => bookmarksAction(() => store.addBookmark(b)));
handle('bookmarks:update', (id, patch) => bookmarksAction(() => store.updateBookmark(id, patch)));
handle('bookmarks:remove', (id) => bookmarksAction(() => store.removeBookmark(id)));
handle('bookmarks:hide', (id) => bookmarksAction(() => store.hideBookmark(String(id))));
handle('bookmarks:unhide', (id) => bookmarksAction(() => store.unhideBookmark(String(id))));
handle('bookmarks:restore', (b) => bookmarksAction(() => store.restoreBookmark(b)));
handle('folders:add', (name) => bookmarksAction(() => store.addFolder(name)));
handle('folders:rename', (id, name) => bookmarksAction(() => store.renameFolder(id, name)));
handle('folders:remove', (id) => bookmarksAction(() => store.removeFolder(id)));

const bmicons = require('./bmicons')(m);

handle('bookmarks:import-items', (items) => {
	const r = store.importBookmarkItems(items);
	bmicons.queueBookmarkIcons(r.ids);
	sendState();
	return { message: 'Добавлено закладок: ' + r.added + ', новых папок: ' + r.folders + (r.skipped ? '. Пропущено (повторы и неподходящие адреса): ' + r.skipped : '') };
});

handle('import:detect', () => importer.detect().map((s) => ({ id: s.id, name: s.name })));
handle('import:run', (id) => {
	const items = importer.read(String(id));
	if (!items.length) throw new Error('В этом браузере не найдено закладок');
	const r = store.importBookmarkItems(items);
	bmicons.queueBookmarkIcons(r.ids);
	sendState();
	return { message: 'Добавлено закладок: ' + r.added + ', новых папок: ' + r.folders + (r.skipped ? '. Пропущено (повторы и неподходящие адреса): ' + r.skipped : '') };
});

handle('ext:list', () => [...extensions.list(), ...addons.list()]);
handle('ext:add', async () => {
	let dir;
	if (process.env.PROBLET_TEST_EXT_DIR) {
		dir = process.env.PROBLET_TEST_EXT_DIR;
	} else {
		const r = await dialog.showOpenDialog(win, { title: 'Папка с распакованным расширением', properties: ['openDirectory'] });
		if (r.canceled || !r.filePaths[0]) return { canceled: true };
		dir = r.filePaths[0];
	}
	const e = await extensions.add(dir);
	sendExtActions();
	return { message: 'Расширение «' + e.name + '» добавлено' };
});
handle('ext:store', async (input) => {
	try {
		const e = await extensions.installFromStore(String(input || ''), process.versions.chrome, log);
		sendExtActions();
		return { message: 'Расширение «' + e.name + '» установлено' };
	} catch (err) {
		log('магазин: ошибка установки', err);
		throw err;
	}
});
handle('ext:remove', async (p) => {
	const gone = extensions.list().find((x) => x.path === String(p));
	await extensions.remove(String(p));
	if (gone && gone.id) extapi.forget(gone.id);
	sendExtActions();
});
// Кнопки расширений на панели инструментов
// Каждое расширение с кнопкой получает свою кнопку на панели инструментов, у удалённых кнопки пропадают
let extReady = false;

// ---------- Безопасный режим ----------
// Включается без перезапуска: стандартные панели, без своих кнопок и их клавиш, без расширений и аддонов,
// без автообновления, перевода страниц, блокировщика и скрытия баннеров, масштаб интерфейса 100%.
// Сохранённые настройки не меняются: после выхода всё возвращается как было
let safeMode = false;
async function setSafeMode(on) {
	on = !!on;
	if (on === safeMode) return safeMode;
	safeMode = on;
	log(on ? 'безопасный режим включён' : 'безопасный режим выключен');
	store.setSafe(on);
	addons.setSafe(on);
	if (win && !win.isDestroyed()) {
		applySettings();
		// Раскладку с кнопками расширений не пересчитываем, пока расширения загружаются заново: иначе их кнопки
		// посчитаются удалёнными, выпадут из раскладки и вернутся уже в конец панели (sendExtActions ниже, после загрузки)
		if (extReady) syncRelays();
		sendLayout();
		sendState();
		setWindowTitle(activeTab());
	}
	try {
		await extensions.setSafe(on);
	} catch (e) {
		log('расширения в безопасном режиме', e);
	}
	if (win && !win.isDestroyed()) sendExtActions();
	return safeMode;
}
// У закрытой страницы Electron отдаёт webContents = undefined: вкладку с такой страницей пропускаем
function liveWc(t) {
	return !!(t && t.view && t.view.webContents && !t.view.webContents.isDestroyed());
}

// Вкладки для расширений (chrome.tabs в ext-shim.js): номер вкладки — номер её страницы, окно одно
function extTabList() {
	return tabs.filter((t) => liveWc(t)).map((t, index) => {
		const wc = t.view.webContents;
		const active = t.id === activeId;
		const b = pageBounds();
		return {
			id: wc.id, index, windowId: 1, active, highlighted: active, selected: active, pinned: !!t.pinned, incognito: !!t.incognito,
			audible: wc.isCurrentlyAudible(), mutedInfo: { muted: !!(wc.isAudioMuted && wc.isAudioMuted()) }, discarded: !!t.frozen, autoDiscardable: true,
			url: t.pendingUrl || wc.getURL() || t.url, title: t.title || t.pendingUrl || wc.getURL() || t.url,
			status: t.loading ? 'loading' : 'complete', favIconUrl: t.icon || undefined, width: b.width, height: b.height,
			groupId: -1, openerTabId: undefined,
		};
	});
}

// События chrome.tabs.on*: сравниваем с прошлым состоянием при каждом обновлении полосы вкладок
let extTabsPrev = new Map();
let extActivePrev = null;
function sendTabEvents() {
	if (!extRelays.size) return;
	const send = (ev) => {
		for (const w of extRelays.values()) if (!w.isDestroyed()) w.webContents.send('tab:event', ev);
	};
	const now = new Map(extTabList().map((t) => [t.id, t]));
	for (const [id, t] of now) {
		const old = extTabsPrev.get(id);
		if (!old) {
			send({ type: 'created', tab: t });
			continue;
		}
		const change = {};
		for (const k of ['status', 'url', 'title', 'pinned', 'favIconUrl', 'audible', 'discarded']) if (old[k] !== t[k]) change[k] = t[k];
		if (Object.keys(change).length) send({ type: 'updated', tab: t, change });
	}
	for (const id of extTabsPrev.keys()) if (!now.has(id)) send({ type: 'removed', tabId: id });
	const act = [...now.values()].find((t) => t.active);
	if (act && act.id !== extActivePrev) send({ type: 'activated', tabId: act.id });
	extActivePrev = act ? act.id : null;
	extTabsPrev = now;
}

// Скрытые страницы-посредники расширений из магазина (problet-relay.html, см. extensions.js): id расширения → окно
const extRelays = new Map();
function syncRelays() {
	const want = new Map();
	if (!safeMode) for (const e of extensions.list()) {
		if (e.id && !e.error && fs.existsSync(path.join(e.path, 'problet-relay.html'))) want.set(e.id, e);
	}
	for (const [id, w] of extRelays) {
		if (want.has(id) && !w.isDestroyed()) continue;
		if (!w.isDestroyed()) w.destroy();
		extRelays.delete(id);
	}
	for (const id of want.keys()) {
		if (extRelays.has(id)) continue;
		const w = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { preload: PAGE_PRELOAD, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
		extRelays.set(id, w);
		w.on('closed', () => {
			if (extRelays.get(id) === w) extRelays.delete(id);
		});
		w.webContents.on('render-process-gone', () => setTimeout(() => {
			// Процесс расширения упал: поднимаем посредника заново
			if (extRelays.get(id) === w && !w.isDestroyed()) w.webContents.reload();
		}, 1000));
		w.loadURL('chrome-extension://' + id + '/problet-relay.html').catch((err) => log('посредник расширения не открылся', err));
	}
}
const relayExt = (wc) => {
	for (const [id, w] of extRelays) if (!w.isDestroyed() && w.webContents === wc) return id;
	return '';
};

function sendExtActions() {
	if (extReady) syncRelays();
	if (extReady && !safeMode) { // в безопасном режиме раскладка стандартная, сохранённую не трогаем
		const ids = [...extensions.actions(), ...addons.actions()].map((x) => 'x:' + x.id);
		const L = settings().btnLayout;
		const has = new Set([...L.tabs, ...L.toolbar, ...L.bmbar, ...L.extra, ...L.side]);
		const off = settings().extOff || [];
		const next = { tabs: [...L.tabs], toolbar: [...L.toolbar], bmbar: [...L.bmbar], extra: [...L.extra], side: [...L.side] };
		let changed = false;
		for (const key of Object.keys(next)) {
			const keep = next[key].filter((id) => !store.EXT_BTN.test(id) || ids.includes(id));
			if (keep.length !== next[key].length) changed = true;
			next[key] = keep;
		}
		// Вернувшаяся кнопка (расширение снова загрузилось) встаёт на прежнее место — по памяти расположения
		// (сразу после прежней соседки); новая — в конец панели инструментов
		const mem = settings().btnMemory || {};
		for (const id of ids) {
			if (has.has(id) || off.includes(id)) continue; // убранную пользователем кнопку не возвращаем
			changed = true;
			const panel = ['toolbar', 'bmbar', 'tabs', 'extra', 'side'].find((k) => (mem[k] || []).includes(id));
			if (!panel) {
				next.toolbar.push(id);
				continue;
			}
			const list = next[panel];
			const order = mem[panel];
			let put = 0;
			for (let j = order.indexOf(id) - 1; j >= 0; j--) {
				const k = list.indexOf(order[j]);
				if (k >= 0) {
					put = k + 1;
					break;
				}
			}
			list.splice(put, 0, id);
		}
		if (changed) {
			try {
				store.setSettings({ btnLayout: next });
			} catch (e) { /* расположение останется прежним */ }
		}
	}
	sendLayout();
}
// Страницы кнопки и настроек: id расширения Chrome или @id аддона Problet
function extPage(id, kind) {
	return id.startsWith('@') ? addons.pageUrl(id.slice(1), kind) : extensions.pageUrl(id, kind);
}
// chrome.debugger для расширений: в Electron его нет, а инструменты Claude (скриншоты, клики, чтение страницы) работают через него.
// Запросы идут из фонового процесса расширения по каналу в страницу боковой панели, а оттуда сюда: отладчик Electron на нужной вкладке
// Страница-посредник расширения передаёт запросы его фонового процесса браузеру
ipcMain.on('ext:is-relay', (e) => {
	const ext = relayExt(e.sender);
	e.returnValue = !!ext && !!e.senderFrame && e.senderFrame.url === 'chrome-extension://' + ext + '/problet-relay.html';
});
const dbgHooked = new WeakSet();
let offscreenWin = null; // скрытая страница расширения (chrome.offscreen)
const dbgTab = (id) => {
	const t = tabs.find((x) => !x.view.webContents.isDestroyed() && x.view.webContents.id === id);
	return t ? t.view.webContents : null;
};
const dbgOwner = new Map(); // номер вкладки → расширение, которое подключило к ней отладчик
// События отладчика идут в служебную страницу того расширения, которое подключило отладчик, а она передаёт их фоновому процессу
const dbgSend = (ev) => {
	const r = extRelays.get(dbgOwner.get(ev.tabId));
	if (r && !r.isDestroyed()) r.webContents.send('dbg:event', ev);
};
ipcMain.handle('ext:dbg', async (e, req) => {
	const ext = relayExt(e.sender);
	if (!ext || !e.senderFrame || e.senderFrame.url !== 'chrome-extension://' + ext + '/problet-relay.html' || !req || typeof req !== 'object') throw new Error('Доступ запрещён');
	return extDbg(req, ext);
});

// Вкладки, которые завело расширение: остаются настоящими страницами, чтобы номер вкладки у расширения не менялся
async function extDbg(req, extId) {
	const viaApi = await extapi.handle(req, extId);
	if (viaApi !== undefined) return viaApi;
	if (req.op === 'tab-list') return extTabList();
	if (req.op === 'tab-update' || req.op === 'tab-reload') {
		const t = tabs.find((x) => !x.view.webContents.isDestroyed() && x.view.webContents.id === Number(req.tabId));
		if (!t) throw new Error('No tab with id: ' + req.tabId + '.');
		if (req.op === 'tab-reload') {
			t.view.webContents.reload();
			return null;
		}
		const p = req.props && typeof req.props === 'object' ? req.props : {};
		if (typeof p.url === 'string' && p.url) {
			if (!/^(https?:|problet:|chrome-extension:|about:blank|data:|file:)/.test(p.url)) throw new Error('Unsupported URL: ' + p.url);
			t.pendingUrl = null;
			t.frozen = false;
			t.view.webContents.loadURL(p.url).catch(() => {});
		}
		if (p.pinned !== undefined) setPinned(t.id, !!p.pinned);
		if (p.active || p.highlighted) activateTab(t.id);
		if (p.muted !== undefined && !t.view.virtual) setTabMuted(t, !!p.muted);
		return extTabList().find((x) => x.id === Number(req.tabId)) || null;
	}
	if (req.op === 'tab-capture') {
		const t = activeTab();
		if (!t || t.view.webContents.isDestroyed()) throw new Error('No active tab');
		const img = await t.view.webContents.capturePage();
		return req.format === 'jpeg' ? 'data:image/jpeg;base64,' + img.toJPEG(Math.min(100, Math.max(0, Number(req.quality) || 92))).toString('base64') : img.toDataURL();
	}
	if (req.op === 'tab-create') {
		let u = String(req.url || '');
		if (!u || /^chrome:\/\/newtab/.test(u)) u = NEWTAB;
		if (!/^(https?:|problet:|chrome-extension:|about:blank)/.test(u)) throw new Error('Unsupported URL: ' + u);
		const t = createTab(u, { activate: req.active !== false, real: true, extOwned: true });
		return { id: t.view.webContents.id, url: u, title: '', active: req.active !== false, tab: extTabList().find((x) => x.id === t.view.webContents.id) };
	}
	if (req.op === 'tab-remove') {
		for (const wid of [].concat(req.ids || [])) {
			const t = tabs.find((x) => !x.view.webContents.isDestroyed() && x.view.webContents.id === wid);
			if (t) closeTab(t.id);
		}
		return null;
	}
	if (req.op === 'tab-nav') {
		const wc = req.tabId === undefined ? (activeTab() || {}).view && activeTab().view.webContents : dbgTab(Number(req.tabId));
		if (!wc || wc.isDestroyed()) throw new Error('No tab with id: ' + req.tabId + '.');
		const h = wc.navigationHistory;
		if (req.dir < 0 ? h.canGoBack() : h.canGoForward()) req.dir < 0 ? h.goBack() : h.goForward();
		return null;
	}
	if (req.op === 'win-get' || req.op === 'win-set') {
		if (!win || win.isDestroyed()) throw new Error('No window');
		if (req.op === 'win-set') {
			const p = req.props && typeof req.props === 'object' ? req.props : {};
			const num = (v) => (typeof v === 'number' && isFinite(v) ? Math.round(v) : undefined);
			if (p.state === 'maximized') win.maximize();
			else if (p.state === 'minimized') win.minimize();
			else if (p.state === 'fullscreen') win.setFullScreen(true);
			else if (p.state === 'normal' || num(p.width) || num(p.height) || num(p.left) !== undefined || num(p.top) !== undefined) {
				if (win.isFullScreen()) win.setFullScreen(false);
				if (win.isMaximized()) win.unmaximize();
				if (win.isMinimized()) win.restore();
				const b = win.getBounds();
				win.setBounds({ x: num(p.left) ?? b.x, y: num(p.top) ?? b.y, width: num(p.width) || b.width, height: num(p.height) || b.height });
			}
			if (p.focused) win.focus();
		}
		const b = win.getBounds();
		return { id: 1, focused: win.isFocused(), incognito: false, alwaysOnTop: win.isAlwaysOnTop(), left: b.x, top: b.y, width: b.width, height: b.height, type: 'normal', state: win.isFullScreen() ? 'fullscreen' : win.isMinimized() ? 'minimized' : win.isMaximized() ? 'maximized' : 'normal' };
	}
	if (req.op === 'offscreen-has') return !!offscreenWin && !offscreenWin.isDestroyed();
	if (req.op === 'offscreen-close') {
		if (offscreenWin && !offscreenWin.isDestroyed()) offscreenWin.destroy();
		offscreenWin = null;
		return null;
	}
	if (req.op === 'offscreen-create') {
		if (offscreenWin && !offscreenWin.isDestroyed()) throw new Error('Only a single offscreen document may be created.');
		const u = new URL(String(req.url || ''), 'chrome-extension://' + extId + '/');
		if (!extId || u.protocol !== 'chrome-extension:' || u.hostname !== extId) throw new Error('Unsupported URL');
		offscreenWin = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { preload: path.join(__dirname, 'preload-page.js'), contextIsolation: true, sandbox: true } });
		await offscreenWin.loadURL(u.href);
		return null;
	}
	if (req.op === 'targets') {
		return tabs.filter((t) => liveWc(t)).map((t) => {
			const wc = t.view.webContents;
			return { type: 'page', id: String(wc.id), tabId: wc.id, title: wc.getTitle(), url: wc.getURL(), attached: wc.debugger.isAttached() };
		});
	}
	const wc = dbgTab(Number(req.tabId));
	if (!wc) throw new Error('No tab with id: ' + req.tabId + '.');
	const dbg = wc.debugger;
	if (req.op === 'attach') {
		if (dbg.isAttached()) throw new Error('Another debugger is already attached to the tab with id: ' + wc.id + '.');
		dbg.attach(typeof req.version === 'string' ? req.version : '1.3');
		dbgOwner.set(wc.id, extId);
		if (!dbgHooked.has(wc)) {
			dbgHooked.add(wc);
			dbg.on('message', (ev, method, params, sessionId) => dbgSend({ tabId: wc.id, method, params, sessionId }));
			dbg.on('detach', (ev, reason) => dbgSend({ tabId: wc.id, detach: true, reason }));
		}
		return null;
	}
	if (req.op === 'detach') {
		if (!dbg.isAttached()) throw new Error('Debugger is not attached to the tab with id: ' + wc.id + '.');
		dbg.detach();
		return null;
	}
	if (req.op === 'send') {
		if (!dbg.isAttached()) throw new Error('Debugger is not attached to the tab with id: ' + wc.id + '.');
		if (typeof req.method !== 'string') throw new Error('Неверный запрос');
		return dbg.sendCommand(req.method, req.params || {}, typeof req.sessionId === 'string' ? req.sessionId : undefined);
	}
	throw new Error('Неверный запрос');
}
ipcMain.on('ext:shim', (e) => {
	try {
		const shim = fs.readFileSync(path.join(__dirname, 'ext-shim.js'), 'utf8');
		// Боковая панель в Chrome не вкладка: у неё chrome.tabs.getCurrent() ничего не возвращает, и расширение по этому её узнаёт
		e.returnValue = /^chrome-extension:\/\//.test(e.senderFrame.url) ? (sideView && e.sender === sideView.webContents ? 'window.__probletSidePanel = true;\n' : '') + shim : '';
	} catch (err) {
		e.returnValue = '';
	}
});
ipcMain.on('bar:ext', (e, id, rect) => {
	if (!fromToolbar0(e)) return;
	id = String(id);
	const url = extPage(id, 'popup');
	if (url) openPanel('ext', folderRect(rect), id);
	else if (id.startsWith('@')) addons.click(id.slice(1)); // кнопка без окошка: нажатие получает фон аддона
	else if (toggleSidePanel(id)) { /* боковая панель расширения */ } else {
		const options = extPage(id, 'options');
		if (options) createTab(options, { activate: true });
	}
});

// ---------- Аддоны Problet ----------

// API для фона и страниц аддона
ipcMain.handle('addon:call', (e, method, args) => {
	if (e.senderFrame !== e.sender.mainFrame) throw new Error('Доступ запрещён');
	return addons.call(e.sender, String(method), args);
});
ipcMain.on('addon:reply', (e, id, value) => addons.reply(e.sender, id, value));
// Прелоад вкладки спрашивает, какие скрипты аддонов вставить в загружающуюся страницу
ipcMain.on('addon:content-get', (e, url) => {
	const tab = tabs.find((t) => t.view.webContents === e.sender);
	try {
		e.returnValue = tab && !tab.incognito && e.senderFrame === e.sender.mainFrame ? addons.contentFor(String(url)) : [];
	} catch (err) {
		e.returnValue = [];
	}
});
ipcMain.handle('addon:content', (e, id, kind, args) => {
	const tab = tabs.find((t) => t.view.webContents === e.sender);
	if (!tab) throw new Error('Доступ запрещён');
	return addons.fromContent(e.sender, String(id), String(kind), Array.isArray(args) ? args : [], { id: tab.id, url: e.sender.getURL(), title: tab.title, incognito: tab.incognito });
});
// Настройки: установка и удаление
handle('addon:catalog', () => addons.catalog());
handle('addon:install-catalog', (id) => addons.installFromCatalog(String(id)));
handle('addon:install-url', (url) => addons.installFromUrl(String(url)));
handle('addon:install-zip', async () => {
	let file = process.env.PROBLET_TEST_ADDON_ZIP;
	if (!file) {
		const r = await dialog.showOpenDialog(win, { title: 'Архив с аддоном Problet', properties: ['openFile'], filters: [{ name: 'Архив ZIP', extensions: ['zip'] }] });
		if (r.canceled || !r.filePaths[0]) return { canceled: true };
		file = r.filePaths[0];
	}
	return addons.installFromZip(file);
});
handle('addon:config-set', (id, patch) => addons.configSet(String(id).replace(/^@/, ''), patch));
handle('addon:remove', (id) => addons.remove(String(id).replace(/^@/, '')));
handle('addon:reset', (id) => addons.resetPermissions(String(id).replace(/^@/, '')));
handle('addon:devtools', (id) => addons.devtools(String(id).replace(/^@/, '')));
handle('addon:options', (id) => {
	const u = addons.pageUrl(String(id).replace(/^@/, ''), 'options');
	if (u) createTab(u, { activate: true });
});

async function saveToFile(title, defaultName, filters, content) {
	const res = await dialog.showSaveDialog(win, { title, defaultPath: defaultName, filters });
	if (res.canceled || !res.filePath) return { canceled: true };
	await fs.promises.writeFile(res.filePath, content, 'utf8');
	return { message: 'Сохранено: ' + res.filePath };
}

handle('data:export', () => saveToFile(
	'Экспорт данных', 'problet-backup-' + dateStamp() + '.json', [{ name: 'JSON', extensions: ['json'] }],
	JSON.stringify(store.exportData(), null, '\t'),
));

// Экспорт и импорт браузера целиком: данные, пароли (в виде хранилища), аддоны, офлайн-страницы и, если задан пароль файла, вход в аккаунт
handle('data:export-all', async (password) => {
	password = String(password || '');
	saveSession();
	const loggedIn = sync.status().logged;
	let account = null;
	if (password && loggedIn) account = await sync.exportAccount();
	const r = backup.create({ userData: app.getPath('userData'), data: store.exportAll(), account, password, version: app.getVersion() });
	let target = process.env.PROBLET_TEST_BACKUP_FILE;
	if (!target) {
		const res = await dialog.showSaveDialog(win, { title: 'Экспорт браузера', defaultPath: 'problet-export-' + dateStamp() + '.problet', filters: [{ name: 'Экспорт Problet', extensions: ['problet'] }] });
		if (res.canceled || !res.filePath) return { canceled: true };
		target = res.filePath;
	}
	await fs.promises.writeFile(target, r.buffer);
	const acc = !loggedIn ? '' : r.hasAccount ? ' Вход в аккаунт добавлен и защищён паролем файла.' : ' Вход в аккаунт не добавлен: задай пароль файла, чтобы он попал в экспорт.';
	return { message: 'Сохранено: ' + target + (r.skipped ? '. Не поместилось файлов: ' + r.skipped : '') + acc };
});

handle('data:import-all', async (password) => {
	password = String(password || '');
	let source = process.env.PROBLET_TEST_BACKUP_FILE;
	if (!source) {
		const res = await dialog.showOpenDialog(win, { title: 'Импорт браузера', properties: ['openFile'], filters: [{ name: 'Экспорт Problet', extensions: ['problet'] }] });
		if (res.canceled || !res.filePaths[0]) return { canceled: true };
		source = res.filePaths[0];
	}
	const stat = await fs.promises.stat(source);
	if (stat.size > backup.LIMIT) throw new Error('Файл слишком большой');
	const buffer = await fs.promises.readFile(source);
	const info = backup.inspect(buffer);
	if (!process.env.PROBLET_TEST_BACKUP_FILE) {
		const choice = await dialog.showMessageBox(win, {
			type: 'warning',
			title: 'Импорт браузера',
			message: 'Заменить все данные браузера данными из файла?',
			detail: 'Настройки, закладки, история, пространства, вкладки, пароли (хранилище), аддоны и офлайн-страницы будут заменены. Прежний файл данных останется рядом как data.json.before-import. После импорта Problet перезапустится.',
			buttons: ['Заменить', 'Отмена'],
			defaultId: 1,
			cancelId: 1,
		});
		if (choice.response !== 0) return { canceled: true };
	}
	const r = backup.restore(buffer, app.getPath('userData'), password);
	let account = '';
	if (r.account) account = sync.writeImportedAccount(r.account) ? ' Вход в аккаунт восстановлен.' : '';
	else if (r.hadAccount) account = ' Вход в аккаунт не восстановлен: нужен пароль файла. Войди в аккаунт в настройках.';
	store.stop();
	if (!process.env.PROBLET_TEST_BACKUP_FILE) setTimeout(ipcParental.restartApp, 1500);
	return { message: 'Импортировано файлов: ' + r.files + '.' + account + (process.env.PROBLET_TEST_BACKUP_FILE ? '' : ' Перезапускаюсь…'), restart: true, version: info.appVersion };
});

handle('bookmarks:export-html', () => saveToFile(
	'Экспорт закладок', 'bookmarks-' + dateStamp() + '.html', [{ name: 'HTML', extensions: ['html'] }],
	store.exportBookmarksHtml(),
));

handle('data:import', async () => {
	const res = await dialog.showOpenDialog(win, {
		title: 'Импорт данных',
		properties: ['openFile'],
		filters: [{ name: 'JSON', extensions: ['json'] }],
	});
	if (res.canceled || !res.filePaths[0]) return { canceled: true };

	const stat = await fs.promises.stat(res.filePaths[0]);
	if (stat.size > 50 * 1024 * 1024) throw new Error('Файл слишком большой для резервной копии');
	let parsed;
	try {
		parsed = JSON.parse(await fs.promises.readFile(res.filePaths[0], 'utf8'));
	} catch (e) {
		throw new Error('Не удалось прочитать файл: это не JSON');
	}
	if (!store.looksLikeBackup(parsed)) throw new Error('Файл не похож на резервную копию браузера');

	const choice = await dialog.showMessageBox(win, {
		type: 'question',
		title: 'Импорт',
		message: 'Как импортировать данные?',
		detail: 'Объединить: добавить к текущим закладкам и истории, повторяющиеся закладки пропускаются, настройки остаются как есть.\n\n'
			+ 'Заменить: полностью заменить текущие закладки, папки, историю и настройки данными из файла.',
		buttons: ['Объединить', 'Заменить', 'Отмена'],
		defaultId: 0,
		cancelId: 2,
	});
	if (choice.response === 2) return { canceled: true };

	const mode = choice.response === 1 ? 'replace' : 'merge';
	const s = store.importData(parsed, mode);
	applySettings();
	sendExtActions();
	sendState();
	const base = 'закладок ' + s.bookmarks + ', папок ' + s.folders + ', запросов ' + s.searches;
	return { message: mode === 'replace' ? 'Данные заменены: ' + base : 'Добавлено: ' + base + (s.skipped ? '. Пропущено повторов: ' + s.skipped : '') };
});

// ---------- Окно ----------

// Страница 404 для несуществующих адресов problet://: стили вшиваем в неё, ведь у неизвестного адреса своих файлов нет
function notFoundResponse(request, shownUrl) {
	const read = (...p) => {
		try {
			return fs.readFileSync(path.join(...p), 'utf8');
		} catch (e) {
			return '';
		}
	};
	const dest = request.headers.get('sec-fetch-dest');
	if (dest && dest !== 'document' && dest !== 'iframe') return new Response('Not found', { status: 404 });
	let html = read(__dirname, 'pages', '404.html')
		.replace('/*THEME*/', read(__dirname, 'theme.css') + read(__dirname, 'pages', 'common.css'))
		.replace('{{url}}', (shownUrl || request.url).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]));
	if (curLang() === 'en') html = html.replace(/>([^<>]*[А-Яа-яЁё][^<>]*)</g, (_m, t) => '>' + tr(t) + '<').replace('<html lang="ru">', '<html lang="en">'); // у неизвестного адреса нет своих скриптов: переводим сразу
	// Мини-игра «Лабиринт» — после перевода, чтобы он не трогал код игры (у неё свои строки на двух языках)
	html = html.replace('/*MAZE_CSS*/', () => read(__dirname, 'pages', 'maze.css')).replace('/*MAZE_JS*/', () => read(__dirname, 'pages', 'maze.js').replace(/<\/script/gi, '<\\/script'));
	return new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

const fileResponse = (filePath, request, shownUrl) => (fs.existsSync(filePath) ? net.fetch(pathToFileURL(filePath).toString()) : notFoundResponse(request, shownUrl));

// Файл внутренней страницы host с путём pathname
function pageResponse(host, pathname, request, shownUrl) {
	const root = path.join(__dirname, 'pages');
	// Родительский контроль: вместо запрещённой страницы Problet (и вместо «Не найдено») — страница блокировки по тому же адресу
	if (parental.isOn() && host !== 'parental' && (pathname === '/' || pathname === '' || /\.html$/.test(pathname) || /^\/debug\/?$/.test(pathname))) {
		const shown = shownUrl || 'problet://' + host + (pathname || '/');
		const why = parental.check(shown);
		if (why) {
			parental.recordAttempt(shown, why);
			return fileResponse(path.join(root, 'parental.html'), request, shownUrl);
		}
	}
	if (!INTERNAL_PAGES.has(host)) return notFoundResponse(request, shownUrl);
	// Ядро калькулятора лежит не в pages, а в папке данных: оно скачивается и обновляется само
	if (host === 'calc' && pathname === '/calc-core.js') return calcEngine.has() ? fileResponse(calcEngine.file(), request, shownUrl) : notFoundResponse(request, shownUrl);
	const name = pathname === '/' || pathname === '' || (host === 'version' && /^\/debug\/?$/.test(pathname)) ? (pathname === '/' || pathname === '' ? host : 'debug') + '.html' : path.posix.basename(pathname);
	if (!/^[\w-]+\.(html|js|css)$/.test(name)) return notFoundResponse(request, shownUrl);
	return fileResponse(name === 'theme.css' ? path.join(__dirname, 'theme.css') : path.join(root, name), request, shownUrl); // тема общая для всех окон
}

// Окно панели (problet://ui/) и рамки внутренних страниц в нём (problet://ui/<страница>/…)
const UI_FILES = new Set(['renderer.js', 'style.css', 'theme.css']);
function uiResponse(url, request) {
	const p = url.pathname;
	if (p === '/') return fileResponse(path.join(__dirname, 'index.html'), request);
	const own = /^\/([\w-]+\.(?:js|css))$/.exec(p);
	if (own) return UI_FILES.has(own[1]) ? fileResponse(path.join(__dirname, own[1]), request) : notFoundResponse(request);
	const lib = /^\/pages\/([\w-]+\.js)$/.exec(p);
	if (lib) return fileResponse(path.join(__dirname, 'pages', lib[1]), request);
	const m = /^\/([^/]+)(\/.*)?$/.exec(p);
	if (!m) return notFoundResponse(request);
	return pageResponse(m[1], m[2] || '/', request, vtab.fromFrameUrl(request.url));
}

function internalHandler(request) {
	const url = new URL(request.url);
	if (url.hostname === 'ui') return uiResponse(url, request);
	return pageResponse(url.hostname, url.pathname, request);
}

function registerInternalPages() {
	protocol.handle('problet', internalHandler);
	protocol.handle(addons.SCHEME, addons.handler);
	handleSmallWeb(session.defaultSession);
}

// ---------- Режим инкогнито ----------
// Все вкладки инкогнито делят одну сессию в памяти: куки, кеш и хранилища живут, пока открыта хоть одна такая вкладка

let incSession = null;

function incognitoSession() {
	if (incSession) return incSession;
	incSession = session.fromPartition('incognito'); // без префикса persist: данные только в памяти
	incSession.protocol.handle('problet', internalHandler);
	handleSmallWeb(incSession);
	adblock.start(incSession, store);
	attachIdentity(incSession, false);
	incSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
		const headers = { ...(details.responseHeaders || {}) };
		callback(netp.responseHeaders(details, headers, settings(), true) ? { responseHeaders: headers } : {});
	});
	netp.applyProxy([incSession], settings());
	installPermissions(incSession, true);
	setupDownloads(incSession, { incognito: true });
	if (profile) incSession.setUserAgent(profile.userAgent);
	return incSession;
}

function wipeIncognito() {
	if (!incSession) return;
	incSession.clearStorageData().catch(() => {});
	incSession.clearCache().catch(() => {});
	incSession.closeAllConnections().catch(() => {});
}

function openIncognito(url) {
	createTab(url || NEWTAB, { incognito: true });
}

// ---------- Контейнеры ----------
// Вкладка контейнера живёт в своей постоянной сессии persist:container-<id>: свои куки, хранилище и кеш,
// поэтому на одном сайте можно быть в двух аккаунтах сразу. Расширения Chrome подключены только к обычной сессии

const containerSessions = new Map();
const containerOf = (id) => (id ? settings().containers.find((c) => c.id === id) || null : null);
const CONTAINER_COLOR = { blue: '#5b9cff', turquoise: '#3fc8c0', green: '#5ccf6a', yellow: '#e8c547', orange: '#f29a3f', red: '#ef5b5b', pink: '#ee6fb4', purple: '#a774f2' };

function containerSession(id) {
	let ses = containerSessions.get(id);
	if (ses) return ses;
	ses = session.fromPartition('persist:container-' + id);
	ses.protocol.handle('problet', internalHandler);
	handleSmallWeb(ses);
	adblock.start(ses, store);
	attachIdentity(ses, false);
	ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
		const headers = { ...(details.responseHeaders || {}) };
		callback(netp.responseHeaders(details, headers, settings(), false) ? { responseHeaders: headers } : {});
	});
	netp.applyProxy([ses], settings()).catch(() => {});
	installPermissions(ses, false);
	setupDownloads(ses, { container: id });
	if (profile) ses.setUserAgent(profile.userAgent);
	containerSessions.set(id, ses);
	return ses;
}

// Метка контейнера на вкладке: название и цвет
function containerMark(t) {
	const c = !t.incognito && containerOf(t.container);
	return c ? { container: { name: c.name, color: CONTAINER_COLOR[c.color] || CONTAINER_COLOR.blue } } : {};
}

function openInContainer(url, id, opts = {}) {
	if (!containerOf(id)) return null;
	return createTab(url || NEWTAB, { ...opts, container: id, incognito: false, tor: false });
}

// Контейнер, к которому привязан адрес, или ''
const boundContainer = (url) => {
	const m = containerSites.match(settings().containerSites, url);
	return m && containerOf(m.id) ? m.id : '';
};

// Вкладка открывает адрес не в том контейнере: id нужного или ''. Инкогнито и Tor живут в своих сессиях, их привязка не касается.
// Два привязанных сайта могут гонять вкладку друг к другу перенаправлениями: после пяти переездов за 10 секунд остаёмся где есть
function wrongContainer(tab, url) {
	if (!tab || tab.incognito || tab.tor) return '';
	const id = boundContainer(url);
	if (!id || id === tab.container) return '';
	return (tab.moves || []).filter((x) => Date.now() - x < 10000).length >= 5 ? '' : id;
}

function switchContainer(tab, url, id) {
	if (!tabs.includes(tab)) return;
	tab.moves = [...(tab.moves || []).slice(-4), Date.now()];
	const snap = snapshotView(tab);
	if (snap) {
		// Страницы этого же сайта, открытые до привязки, в историю не берём: «Назад» вернуло бы сюда же
		const past = snap.entries.slice(0, snap.index + 1);
		while (past.length && ![snap.container, ''].includes(boundContainer(past[past.length - 1].url))) past.pop();
		if (past.length) tab.backSegs.push({ ...snap, entries: past, index: past.length - 1 });
	}
	tab.fwdSegs = [];
	tab.container = id;
	swapView(tab, newRealView(tab));
	tab.view.webContents.loadURL(url).catch(() => {});
	if (tab.id === activeId) focusWc(tab.view.webContents);
	sendTabs();
	scheduleSession();
}

const sessionGate = (details) => {
	const tab = tabs.find((t) => !t.view.virtual && liveWc(t) && t.view.webContents.id === details.webContentsId);
	return !!wrongContainer(tab, details.url);
};

function bindSite(site, id) {
	const next = { ...settings().containerSites };
	if (id) next[site] = id;
	else delete next[site];
	store.setSettings({ containerSites: next });
	applySettings();
}

// Меню вкладки: привязать сайт к контейнеру. Открытая вкладка переезжает сразу
function bindMenu(tab, url) {
	const now = containerSites.match(settings().containerSites, url);
	const site = now ? now.site : containerSites.cleanHost(url);
	const current = now ? now.id : '';
	return { label: 'Всегда открывать ' + site + ' в контейнере', submenu: [
		{ label: 'Не привязывать', type: 'radio', checked: !current, click: () => bindSite(site, '') },
		...settings().containers.map((c) => ({ label: c.name, type: 'radio', checked: current === c.id, click: () => {
			bindSite(site, c.id);
			const to = tabs.includes(tab) && wrongContainer(tab, url);
			if (to && !tab.view.virtual) switchContainer(tab, url, to);
		} })),
	] };
}

// Пункт меню: подменю контейнеров. pick(id) получает id контейнера или '' — «без контейнера».
// Разделитель внутри группы radio ставить нельзя: Electron отметит первый пункт каждой половины
function containerSubmenu(label, current, pick, withNone) {
	const list = settings().containers;
	const items = list.map((c) => (withNone ? { label: c.name, type: 'radio', checked: current === c.id, click: () => pick(c.id) } : { label: c.name, click: () => pick(c.id) }));
	if (withNone) items.unshift({ label: 'Без контейнера', type: 'radio', checked: !current, click: () => pick('') });
	if (list.length) items.push({ type: 'separator' });
	items.push({ label: 'Настроить контейнеры…', click: () => openSettingsSection('Контейнеры') });
	return { label, submenu: items };
}

// Меню вкладки: открыть её адрес в другом контейнере (вкладка-копия встаёт рядом)
function containerMenu(tab) {
	if (tab.incognito || tab.view.virtual && isNewTab(tab.pendingUrl || tab.url)) return [];
	const url = tab.pendingUrl || (tab.view.webContents.isDestroyed() ? '' : tab.view.webContents.getURL()) || tab.url;
	const bind = settings().containers.length && /^https?:/i.test(url) ? [bindMenu(tab, url)] : [];
	if (boundContainer(url)) return bind; // привязанный сайт в другом контейнере не открывается
	return [containerSubmenu('Открыть в контейнере', tab.container || '', (id) => {
		if (id === (tab.container || '')) return;
		createTab(url, { afterId: tab.id, container: id, duplicate: true, title: tab.title, icon: tab.icon });
	}, true), ...bind];
}

// Удаление контейнера: его вкладки закрываются, куки и хранилище стираются
async function removeContainer(id) {
	const list = settings().containers;
	if (!list.some((c) => c.id === id)) throw new Error('Контейнер не найден');
	for (const t of tabs.filter((x) => x.container === id)) closeTab(t.id);
	store.setSettings({ containers: list.filter((c) => c.id !== id) });
	const ses = containerSessions.get(id) || session.fromPartition('persist:container-' + id);
	await ses.clearStorageData().catch(() => {});
	await ses.clearCache().catch(() => {});
	applySettings();
	return settings().containers;
}

// ---------- Диспетчер задач ----------

// Кто живёт на странице wc; null — решит taskman.js по адресу (страницы расширений и аддонов)
function taskOwners(wc) {
	const asTab = (t) => ({ kind: 'tab', title: tabTitle(t) || t.url, sub: hostOf(t.pendingUrl || t.url), tab: t.id });
	if (win && wc === win.webContents) return [{ kind: 'ui', title: 'Интерфейс Problet', own: true }, ...tabs.filter((t) => t.view.virtual && !t.hidden).map((t) => ({ ...asTab(t), own: !t.customTitle }))];
	const tab = tabs.find((t) => t.view.webContents === wc);
	if (tab) return [asTab(tab)];
	for (const [id, v] of webPanelViews) if (v.webContents === wc) return [{ kind: 'webpanel', title: webPanelName(webPanelOf(id)) }];
	for (const [id, w] of appWins) if (!w.isDestroyed() && w.webContents === wc) return [{ kind: 'app', title: (webapps.get(id) || {}).name || wc.getTitle() }];
	if (/^devtools:/.test(wc.getURL())) return [{ kind: 'window', title: 'Инструменты разработчика', own: true }];
	return null;
}

handle('tasks:list', () => {
	const exts = safeMode ? [] : extensions.list().filter((x) => x.id && !x.error);
	const adds = safeMode ? [] : addons.list().filter((x) => !x.error).map((x) => ({ id: x.id.slice(1), name: x.name }));
	const nameIn = (list, id) => (list.find((x) => x.id === id) || {}).name || id;
	return taskman.snapshot({
		describe: taskOwners,
		extension: (id) => nameIn(exts, id),
		addon: (id) => nameIn(adds, id),
		sessions: () => [session.defaultSession, ...containerSessions.values(), ...(incSession ? [incSession] : []), ...(torSes ? [torSes] : [])],
		idle: () => ({ extensions: exts, addons: adds, tabs: tabs.filter((t) => t.frozen === 'discarded').length }),
	});
});
handle('tasks:go', (id) => activateTab(Number(id)));

handle('containers:remove', (id) => removeContainer(String(id)));
handle('containers:open', (id) => {
	if (!openInContainer(NEWTAB, String(id))) throw new Error('Контейнер не найден');
});

// ---------- Gemini, Gopher и SerNet ----------
// Свои протоколы малого интернета: страницы Gemini и Gopher собирает главный процесс (gemini.js, gopher.js) и отдаёт как обычный HTML,
// файлы сайтов SerNet (sernet.js) отдаёт как есть

const smallWeb = {
	gem: gemini.create({ dir: () => app.getPath('userData'), tr, lang: () => i18nMain.lang() }),
	gph: gopher.create({ tr, lang: () => i18nMain.lang() }),
	ser: sernet.create({ tr, lang: () => i18nMain.lang() }),
};
// proxyOf: { host, port } — через SOCKS (Tor), false — Tor ещё не готов; без него — напрямую
function handleSmallWeb(ses, proxyOf) {
	ses.protocol.handle('gemini', smallWeb.gem.handler(proxyOf));
	ses.protocol.handle('gopher', smallWeb.gph.handler(proxyOf));
	ses.protocol.handle('sernet', smallWeb.ser.handler(proxyOf, ses));
}

// ---------- Tor ----------
// Вкладки Tor — это вкладки инкогнито со своей сессией в памяти: всё, включая имена сайтов, идёт через SOCKS-порт запущенного tor.
// tor берётся из установщика (resources/tor), из системы или из пути в настройках; работающая служба Tor (порт 9050/9150) тоже подходит

const tor = new torMod.Tor();
let torSes = null;
const DEAD_PROXY = 'socks5://127.0.0.1:9'; // пока Tor не готов, сессия смотрит в закрытый порт: мимо Tor ничего не уйдёт

const isOnion = (url) => {
	try {
		const u = new URL(String(url || ''));
		return /^(https?|wss?|gemini|gopher):$/.test(u.protocol) && /\.onion$/i.test(u.hostname);
	} catch (e) {
		return false;
	}
};
const torPageUrl = (target) => 'problet://tor/' + (target ? '?u=' + encodeURIComponent(target) : '');

let torRules = '';
function applyTorProxy() {
	const rules = tor.ready ? 'socks5://127.0.0.1:' + tor.status.port : DEAD_PROXY;
	if (!torSes || rules === torRules) return Promise.resolve();
	torRules = rules;
	return torSes.setProxy({ mode: 'fixed_servers', proxyRules: rules, proxyBypassRules: '<-loopback>' })
		.then(() => torSes.closeAllConnections())
		.catch((e) => log('tor: не удалось задать прокси', e && e.message));
}

function torSession() {
	if (torSes) return torSes;
	torSes = session.fromPartition('tor'); // без persist: всё только в памяти
	torSes.protocol.handle('problet', internalHandler);
	handleSmallWeb(torSes, () => (tor.ready ? { host: '127.0.0.1', port: tor.status.port } : false));
	adblock.start(torSes, store);
	attachIdentity(torSes, false);
	torSes.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
		const headers = { ...(details.responseHeaders || {}) };
		callback(netp.responseHeaders(details, headers, settings(), true) ? { responseHeaders: headers } : {});
	});
	installPermissions(torSes, true);
	setupDownloads(torSes, { incognito: true, tor: true });
	if (profile) torSes.setUserAgent(profile.userAgent);
	applyTorProxy();
	return torSes;
}

function torState() {
	const st = tor.status;
	return { ...st, file: st.file ? path.basename(st.file) : '', tabs: tabs.filter((t) => t.tor).length, customPath: settings().torPath || '' };
}

tor.on('change', (st) => {
	applyTorProxy().then(() => {
		if (st.state !== 'ready') return;
		// Вкладки, которые ждали подключения на странице состояния, открывают свои адреса сами
		for (const t of tabs) {
			const wc = t.tor && t.view.webContents;
			if (!wc || wc.isDestroyed()) continue;
			let target = '';
			try {
				const u = new URL(wc.getURL());
				if (u.protocol === 'problet:' && u.hostname === 'tor') target = u.searchParams.get('u') || '';
			} catch (e) {}
			if (/^(https?|gemini|gopher|sernet):/i.test(target)) wc.loadURL(target).catch(() => {});
		}
	});
	store.notify('tor');
});

function startTor() {
	if (tor.status.state === 'starting' || tor.ready) return;
	torSession();
	log('tor: запуск');
	tor.start({ dataDir: path.join(app.getPath('userData'), 'tor'), customPath: settings().torPath || '' })
		.then((st) => log('tor:', st.state, st.source, st.port || '', st.error || ''))
		.catch((e) => log('tor: ошибка запуска', e && e.message));
}

function stopTor() {
	tor.stop();
	if (!torSes) return;
	torSes.clearStorageData().catch(() => {});
	torSes.clearCache().catch(() => {});
	torSes.closeAllConnections().catch(() => {});
}

function openTor(url, opts = {}) {
	createTab(url || torPageUrl(''), { ...opts, incognito: true, tor: true });
}
app.on('will-quit', () => tor.stop());

// here — страница состояния открыта во вкладке Tor (а не в обычной)
ipcMain.handle('tor:state', (e) => {
	guard(e);
	return { ...torState(), here: tabs.some((t) => t.tor && t.view.webContents === e.sender) };
});
handle('tor:start', () => {
	startTor();
	return torState();
});
handle('tor:restart', () => {
	tor.stop();
	startTor();
	return torState();
});
handle('tor:open', (url) => {
	const u = String(url || '');
	openTor(/^(https?|gemini|gopher|sernet):\/\//i.test(u) ? u : '');
});
handle('smallweb:state', () => ({ hosts: smallWeb.gem.hosts(), identities: smallWeb.gem.identities() }));
handle('smallweb:forget-host', (key) => {
	smallWeb.gem.forgetHost(String(key));
	store.notify('smallweb');
});
handle('smallweb:remove-identity', (id) => {
	smallWeb.gem.removeIdentity(String(id));
	store.notify('smallweb');
});

// Окно панели и рамки внутренних страниц в нём
function wireToolbarFrames() {
	const wc = win.webContents;
	wc.on('will-frame-navigate', (d) => {
		if (d.isMainFrame) {
			if (!d.url.startsWith(vtab.FRAME_BASE)) d.preventDefault(); // сама панель никуда не уходит (например, если на неё бросили ссылку)
			return;
		}
		const vt = vtabOfFrame(d.frame);
		if (vt && vt.view.webContents.pageNavigate(d.url)) d.preventDefault();
	});
	// Ссылка в новой вкладке (средняя кнопка, target=_blank) со страницы браузера
	wc.setWindowOpenHandler(({ url, disposition }) => {
		if (/^(https?|file|problet|gemini|gopher|sernet):/i.test(url)) createTab(url, { afterId: activeId || undefined, activate: disposition !== 'background-tab' });
		return { action: 'deny' };
	});
	wc.on('console-message', (e) => {
		const vt = vtabOfFrame(e.frame);
		if (vt) vt.view.webContents.emit('console-message', e);
	});
	// Ctrl+колесо над внутренней страницей
	wc.on('zoom-changed', (_e, direction) => {
		const t = activeTab();
		if (t && t.view.virtual) zoomBy(direction === 'in' ? 1 : -1);
	});
	// Окно панели перезагрузилось (например, из инструментов разработчика): рамки пропали, открываем их заново
	wc.on('did-finish-load', () => {
		vtBounds = '';
		vhost.bounds();
		for (const t of tabs) {
			if (!t.view.virtual || t.pendingUrl) continue;
			const vc = t.view.webContents;
			if (!vc.opened) continue;
			vc.opened = false;
			vc.load(vc.getURL());
			if (t.view.visible) vhost.send({ op: 'show', id: vc.id });
		}
	});
}

ipcMain.on('vt:loaded', (e, title) => {
	const vt = vtabOfFrame(e.senderFrame);
	if (vt) vt.view.webContents.loaded(e.senderFrame, title);
});
// Щелчок или фокус внутри рамки: в разделённом экране адресная строка следует за этой страницей
ipcMain.on('vt:focus', (e) => {
	const vt = vtabOfFrame(e.senderFrame);
	if (vt) vt.view.webContents.emit('focus');
});
ipcMain.on('vt:title', (e, title) => {
	const vt = vtabOfFrame(e.senderFrame);
	if (vt) vt.view.webContents.titled(title);
});

// Место и режим окна переживают перезапуск: сохраняем при каждом изменении и перед перезапуском в новую версию
function savedBounds() {
	const w = store.getWindow();
	if (w.width === undefined) return { width: 1200, height: 800 };
	// Окно должно хоть частью попадать на один из экранов: монитор могли отключить
	const visible = screen.getAllDisplays().some((d) => {
		const a = d.workArea;
		return w.x < a.x + a.width - 50 && w.x + w.width > a.x + 50 && w.y < a.y + a.height - 50 && w.y + 30 > a.y;
	});
	return visible ? { x: w.x, y: w.y, width: w.width, height: w.height } : { width: w.width, height: w.height };
}
function saveWindow(quiet = false) {
	if (headless.enabled || !win || win.isDestroyed()) return;
	const b = win.getNormalBounds();
	// У свёрнутого окна режим не узнать надёжно: оставляем прежний
	const mode = win.isMinimized() ? store.getWindow().mode : win.isFullScreen() ? 'fullscreen' : win.isMaximized() ? 'maximized' : 'normal';
	store.setWindow({ ...b, mode, minimized: win.isMinimized(), quiet });
}
let winSaveTimer = null;
function scheduleWindowSave() {
	clearTimeout(winSaveTimer);
	winSaveTimer = setTimeout(() => saveWindow(), 500);
}
// Перезапуск в новую версию: окно в фоне или свёрнуто — новое тоже не должно забирать фокус
// Ядро калькулятора обновляется вместе с каждой проверкой обновлений; на старте скачивается, если его ещё нет
updater.hooks.onCheck = () => calcEngine.update().catch(() => {});
setTimeout(() => calcEngine.ensure().catch(() => {}), 6000);
updater.hooks.beforeRestart = () => {
	clearTimeout(winSaveTimer);
	saveWindow(!!win && !win.isDestroyed() && (!win.isFocused() || win.isMinimized()));
	saveSession();
	parkDownloads();
	store.flush();
	parental.flush();
};
// Тихий запуск: пока человек сам не переключится в окно, не переводим фокус внутрь него — на Linux и Windows это поднимает окно поверх остальных
let holdFocus = false;
function focusWc(wc) {
	if (holdFocus && win && !win.isDestroyed() && !win.isFocused()) return;
	wc.focus();
}
function showWindow() {
	const w = store.getWindow();
	if (w.quiet) {
		holdFocus = true;
		win.once('focus', () => {
			holdFocus = false;
			const tab = activeTab();
			if (tab && isNewTab(tab.view.webContents.getURL() || tab.url) && !parental.check(tab.view.webContents.getURL() || tab.url)) focusAddress();
			else if (tab) focusWc(tab.view.webContents);
		});
	}
	if (w.quiet) store.setWindow({ ...w, quiet: false });
	if (w.mode === 'fullscreen') {
		if (w.quiet) win.showInactive();
		win.setFullScreen(true);
	} else if (w.mode === 'maximized') {
		if (w.quiet) win.showInactive(); // maximize() на скрытом окне в некоторых оконных менеджерах отдаёт ему фокус
		win.maximize();
		if (!w.quiet) win.focus();
	} else if (w.quiet) win.showInactive();
	else win.show();
	if (w.quiet && w.minimized) win.minimize();
}

function createWindow() {
	win = new BrowserWindow({
		...(headless.enabled ? { width: 1200, height: 800 } : savedBounds()),
		minWidth: 480,
		minHeight: 320,
		backgroundColor: bgColor(),
		show: false,
		icon: appIcon(),
		autoHideMenuBar: true,
		frame: false, // заголовок окна рисуем сами: панель вкладок и кнопки окна лежат в нём
		title: 'Problet',
		webPreferences: {
			preload: PAGE_PRELOAD,
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			nodeIntegrationInSubFrames: true, // прелоад нужен и рамкам внутренних страниц
		},
	});
	win.removeMenu();
	win.loadURL(vtab.FRAME_BASE);
	win.on('page-title-updated', (e) => e.preventDefault());
	wireToolbarFrames();

	win.webContents.on('context-menu', (_e, params) => {
		const vt = vtabOfFrame(params.frame);
		if (vt) {
			vt.view.webContents.emit('context-menu', _e, params);
			return;
		}
		if (!params.isEditable) return;
		const f = params.editFlags;
		popupMenu([
			{ label: 'Вырезать', role: 'cut', enabled: f.canCut },
			{ label: 'Копировать', role: 'copy', enabled: f.canCopy },
			{ label: 'Вставить', role: 'paste', enabled: f.canPaste },
			{ label: 'Выделить всё', role: 'selectAll', enabled: f.canSelectAll },
		]);
	});

	// Страницы должны подстраиваться под окно при любом изменении размера: перетаскивание, разворачивание, полный экран
	for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);
	win.on('leave-full-screen', exitHtmlFullscreen);
	win.webContents.on('enter-html-full-screen', () => { winHtmlFs = true; });
	win.webContents.on('leave-html-full-screen', () => { winHtmlFs = false; });
	win.contentView.on('bounds-changed', layout);
	win.on('resize', closePanel);
	win.on('close', saveSession);
	if (!headless.enabled) {
		for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, scheduleWindowSave);
		win.on('close', () => {
			clearTimeout(winSaveTimer);
			saveWindow();
		});
		if (!startApp) showWindow(); // запуск ярлыком веб-приложения: окно браузера появится, только когда понадобится
	}
	// Пока открыты веб-приложения, закрытие окна браузера его только прячет: приложения работают в том же процессе
	win.on('close', (e) => {
		if (appQuitting || !appWins.size) return;
		e.preventDefault();
		win.hide();
	});
	// Скрытые окна-посредники расширений не дают сработать window-all-closed: без главного окна браузер выходит сам
	win.on('closed', () => app.quit());
	win.on('maximize', sendLayout);
	win.on('unmaximize', sendLayout);
	win.webContents.on('before-input-event', hotkeys);
	win.webContents.on('did-finish-load', () => uiZoom(win.webContents));
	win.webContents.on('did-finish-load', sendExtActions);
	win.webContents.on('did-finish-load', () => {
		if (started) return;
		started = true;
		openStartupTabs();
		if (startApp) openWebApp(startApp);
		for (const [arg, cwd] of incomingEarly.splice(0)) openIncoming(arg, cwd);
		for (const [c, cwd] of cliEarly.splice(0)) createTab(terminalUrl(c, cwd));
	});
}

// Второй запуск (например, «открыть ссылку в Problet» из системы) открывает адрес в новой вкладке уже запущенного окна
const gotLock = headless.enabled || (global.probletLock !== undefined ? global.probletLock : app.requestSingleInstanceLock()); // без окна можно запускать сколько угодно копий; обычно замок уже взял boot.js
// Ссылка из системы (второй запуск или ярлык): показываем окно и открываем адрес в новой вкладке
let startApp = null; // Problet запущен ярлыком веб-приложения (--problet-app=<id>)
let incomingEarly = []; // ссылки, пришедшие до появления окна (macOS присылает их событием ещё при запуске)
function openIncoming(arg, cwd) {
	if (win && win.isDestroyed()) return; // окно уже закрыто, браузер выходит
	if (!started) {
		if (arg) incomingEarly.push([arg, cwd]);
		return;
	}
	const appId = arg ? webapps.appArg([arg]) : null; // ярлык веб-приложения (через open.sh у AppImage или второй запуск)
	if (appId) {
		if (!openWebApp(appId)) revealMain();
		return;
	}
	revealMain(!arg);
	win.focus();
	let r = null;
	if (arg && cwd && !path.isAbsolute(arg) && !/^[a-z][a-z0-9+.-]*:/i.test(arg) && fs.existsSync(path.resolve(cwd, arg))) r = { url: pathToFileURL(path.resolve(cwd, arg)).href };
	else if (arg) r = resolveInput(arg, true);
	if (r) createTab(externalFileUrl(r.url));
}
// Ключи второго запуска: --terminal-folder и --terminal открывают терминал, --focus только поднимает окно
let cliEarly = [];
function openLaunch(args, cwd) {
	const c = cli.parse(args);
	const appId = webapps.appArg(c.rest);
	if (appId) return openIncoming('--problet-app=' + appId, cwd);
	const url = c.rest.find((x) => !x.startsWith('-'));
	if (!c.terminal) {
		openIncoming(url, cwd);
		if (c.focus && started) focusMain();
		return;
	}
	if (win && win.isDestroyed()) return;
	if (!started) {
		cliEarly.push([c, cwd]);
		return;
	}
	if (url) openIncoming(url, cwd);
	revealMain(false);
	createTab(terminalUrl(c, cwd));
	focusMain();
}
app.on('second-instance', (_e, argv, cwd, data) => {
	// boot.js второго запуска передаёт свои аргументы и папку как есть; argv события — запасной путь (ключи в нём переставлены)
	if (data && Array.isArray(data.argv)) return openLaunch(data.argv.slice(app.isPackaged ? 1 : 2), typeof data.cwd === 'string' ? data.cwd : cwd);
	openLaunch(argv.slice(app.isPackaged ? 1 : 2), cwd);
});
// macOS передаёт ссылки и файлы не аргументами, а событиями
app.on('open-url', (e, url) => {
	e.preventDefault();
	openIncoming(url);
});
app.on('open-file', (e, file) => {
	e.preventDefault();
	openIncoming(file);
});

app.whenReady().then(() => {
	if (!gotLock) {
		app.quit();
		return;
	}
	updater.loadCache(); // до первого окна и ярлыка: по кешу видно, бета это или stable
	if (process.platform === 'linux' && (process.env.APPIMAGE || app.isPackaged) && !headless.enabled) { // без окна профиль временный: ярлык и приём ссылок остаются у обычного Problet
		try {
			const desktop = require('./desktop');
			// Ярлык, записанный старой версией, запускал AppImage напрямую (и без FUSE не работал): переписываем его на скрипт, который передаёт ссылку запущенному браузеру
			if (process.env.APPIMAGE && fs.existsSync(path.join(os.homedir(), '.local', 'share', 'applications', 'problet.desktop'))) desktop.writeLauncher(process.env.APPIMAGE, appIcon(), os.homedir(), app.getPath('userData'));
			// Папка inbox: ссылки от ярлыка AppImage и ключи --focus, --terminal-folder, --terminal от команды problet (она не запускает вторую копию браузера)
			desktop.startInbox(app.getPath('userData'), openIncoming, (args, cwd) => openLaunch(args, cwd));
		} catch (e) { log('не удалось подготовить приём ссылок из системы', e); }
	}
	if (app.isPackaged && !headless.enabled && (process.platform === 'linux' || process.platform === 'win32')) { // команда problet в терминале
		try {
			require('./desktop').installCommand(process.env.APPIMAGE || process.execPath, os.homedir(), process.platform, process.env, app.getPath('userData'));
		} catch (e) { log('не удалось записать команду problet', e); }
	}
	// macOS: стандартное меню Electron перезагружало бы саму панель браузера по Cmd+R и закрывало окно по Cmd+W, когда фокус в поиске или окошке.
	// Оставляем только нужное системе: меню приложения, правку (копирование и вставка работают через него) и окно
	if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Окно', submenu: [{ role: 'minimize' }, { role: 'zoom' }] }]));
	store.init(app.getPath('userData'));
	fm.init(app.getPath('userData'), log);
	webapps.init(app.getPath('userData'), { log });
	scheduleEgg();
	powerMonitor.on('resume', () => {
		broadcastEgg();
		scheduleEgg();
	});
	const askedApp = webapps.appArg(process.argv);
	if (askedApp && webapps.get(askedApp) && !headless.enabled) startApp = askedApp;
	// Запуск сразу в безопасном режиме: problet --safe-mode
	if (process.argv.includes('--safe-mode')) {
		safeMode = true;
		store.setSafe(true);
		addons.setSafe(true);
		extensions.setSafe(true);
		log('запуск в безопасном режиме');
	}
	vault.init(app.getPath('userData'), { onLock: () => sendState() });
	vault.setAutoLock(settings().pwLock);
	nativeTheme.themeSource = settings().darkTheme ? 'dark' : 'light';
	registerInternalPages();
	cache.setResponseHook((d, h) => {
		const ext = !safeMode && extapi.responseHeaders(d, h);
		return netp.responseHeaders(d, h, settings(), false) || ext;
	});
	cache.start(session.defaultSession, store);
	adblock.setGate(ipcParental.parentalGate);
	adblock.setSessionGate(sessionGate);
	adblock.setAddonRules((d) => addons.beforeRequest(d) || extapi.beforeRequest(d));
	adblock.start(session.defaultSession, store);
	adlists.init(app.getPath('userData'));
	phish.init(app.getPath('userData'));
	applyNetwork(true);
	startIdentity(session.defaultSession);
	loadDownloads();
	setupDownloads(session.defaultSession);
	extensions.setLog(log);
	session.defaultSession.serviceWorkers.on('console-message', (_e, d) => { if (/^chrome-extension:/.test(d.sourceUrl || '') && d.level >= 2) log('фон расширения:', d.message, d.sourceUrl, d.lineNumber); });
	extapi.start({ session: () => session.defaultSession, relays: () => extRelays, dataDir: () => app.getPath('userData'), tabById: (id) => dbgTab(id) });
	extensions.init(session.defaultSession, app.getPath('userData')).then(() => {
		extReady = true;
		sendExtActions();
	}).catch(() => {});
	try {
		addons.init(app.getPath('userData'), {
			log,
			lang: curLang,
			window: () => win,
			store,
			tabs: () => tabs.filter((t) => !t.hidden).map((t) => ({ id: t.id, url: t.view.webContents && liveWc(t) ? t.view.webContents.getURL() || t.pendingUrl || t.url : t.url, title: t.title, active: t.id === activeId, incognito: !!t.incognito })),
			contents: (id) => {
				const t = tabs.find((x) => x.id === id);
				if (!t || !t.view.webContents || t.view.webContents.isDestroyed()) throw new Error('Нет такой вкладки');
				return t.view.webContents;
			},
			openTab: (url, active) => createTab(url, { activate: active }).id,
			closeTab: (id) => closeTab(id),
			activateTab: (id) => activateTab(id),
			changed: () => sendState(),
			buttonsChanged: () => sendExtActions(),
			setSettings: (patch) => {
				store.setSettings(patch);
				applySettings();
			},
			toggleSidebar: (id) => toggleSidePanel(id),
		});
	} catch (e) {
		log('аддоны не загрузились', e);
	}
	createWindow();
	if (headless.enabled) startHeadless();
	refreshIcon();
	updater.onChange((st) => {
		refreshIcon();
		if (win && !win.isDestroyed()) win.webContents.send('update-state', st);
		refreshTip();
	});
	// Старая история удаляется по сроку хранения: при запуске и раз в час
	store.pruneVisits();
	setInterval(() => store.pruneVisits(), 3600000);
	// Копия закладок: при запуске и раз в час проверяем, не пора ли
	setTimeout(backupIfDue, 30000);
	setInterval(backupIfDue, 3600000);
	updater.setChannel(settings().updateChannel);
	sync.init({ store, vault, settings, off: () => safeMode, spaces: { get: syncedSpacesGet, apply: syncedSpacesApply }, tabs: { get: syncedTabsGet }, onApprovals: ipcSync.showApprovals });
	if (!headless.enabled) {
		share.start(); // приглашения Problet Share приходят, пока аккаунт вошёл
		news.start();
		ipcMcp.start();
	}
	// Разовый запуск --fetch живёт секунды и не обновляется; управляемый headless работает долго и обновляется сам: нажать «Перезапустить» там некому, поэтому после загрузки он перезапускается сам с теми же параметрами
	if (!headless.opt('fetch')) updater.schedule(() => ({ every: settings().updateEvery, enabled: settings().autoUpdate, restart: headless.enabled || settings().autoRestart, faster: settings().updateFaster, off: safeMode }));
});
function startHeadless() {
	if (headless.flag('adblock')) store.setSettings({ adblock: true, blockTrackers: true });
	adblock.observe(headless.record);
	win.webContents.once('did-finish-load', () => {
		setTimeout(() => headless.start({
			dir: LOG_DIR,
			tabs: () => tabs,
			createTab,
			closeTab: (id) => {
				if (tabs.length > 1) closeTab(id);
			},
			activeTab,
			log,
			quit: () => app.quit(),
			readLog: (n) => {
				try {
					return fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-n).join('\n');
				} catch (e) {
					return '';
				}
			},
			clearSite: async () => {
				await session.defaultSession.clearStorageData();
				await session.defaultSession.clearCache();
			},
		}), 600); // стартовая вкладка успевает открыться
	});
}

// Очистка данных при выходе: закрытие откладывается, пока стираются выбранные данные
let exitCleared = false;
app.on('before-quit', (e) => {
	if (!exitCleared && netp.needsClear(settings())) {
		e.preventDefault();
		exitCleared = true;
		netp.clearOnExit(settings(), [session.defaultSession, ...(incSession ? [incSession] : []), ...containerSessions.values()], store).finally(() => app.quit());
		return;
	}
	parkDownloads();
	store.flush();
	parental.flush();
	reader.shutdown();
});
app.on('window-all-closed', () => app.quit());
