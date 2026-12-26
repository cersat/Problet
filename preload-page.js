const { contextBridge, ipcRenderer, webFrame } = require('electron');

function applyTheme(t) {
	const root = document.documentElement;
	if (!root) return;
	root.dataset.theme = t.dark ? 'dark' : 'light';
	root.dataset.lang = t.lang === 'en' ? 'en' : 'ru'; // язык интерфейса: по нему pages/i18n.js переводит надписи
	root.style.setProperty('--accent', t.accent);
	root.style.setProperty('--accent-soft', t.accentSoft);
	root.style.setProperty('--on-accent', t.onAccent);
	root.style.setProperty('--icon-k', String(t.iconK || 1)); // «Толщина иконок»: во сколько раз линии значков толще обычных
	for (const [k, v] of Object.entries(t.vars || {})) root.style.setProperty(k, v); // оттенок фона и контраст
}
function watchTheme() {
	let current = ipcRenderer.sendSync('theme:get');
	const apply = () => applyTheme(current);
	if (document.documentElement) apply();
	else new MutationObserver((_m, obs) => { if (document.documentElement) { obs.disconnect(); apply(); } }).observe(document, { childList: true });
	ipcRenderer.on('theme', (_e, t) => { current = t; apply(); });
}

// Окно панели браузера (вкладки, адресная строка): problet://ui/. Рамки внутренних страниц в нём получают API страниц ниже
const isToolbar = location.protocol === 'problet:' && location.host === 'ui' && window === window.top;
if (isToolbar) {
	watchTheme();
	contextBridge.exposeInMainWorld('problet', {
		go: (text) => ipcRenderer.send('go', text),
		back: () => ipcRenderer.send('back'),
		forward: () => ipcRenderer.send('forward'),
		reload: () => ipcRenderer.send('reload'),
		toggleBookmark: () => ipcRenderer.send('toggle-bookmark'),
		openInternal: (name) => ipcRenderer.send('open-internal', name),
		newTab: () => ipcRenderer.send('tab-new'),
		activateTab: (id) => ipcRenderer.send('tab-activate', id),
		closeTab: (id) => ipcRenderer.send('tab-close', id),
		tabMenu: (id) => ipcRenderer.send('tab-menu', id),
		tabMute: (id) => ipcRenderer.send('tab-mute', id),
		webPanelsMenu: () => ipcRenderer.send('webpanels-menu'),
		tabRename: (id, name) => ipcRenderer.send('tab-rename', id, name),
		onTabRename: (cb) => ipcRenderer.on('tab-rename', (_e, id) => cb(id)),
		tabsScale: (v) => ipcRenderer.send('tabs-scale', v),
		customButton: (id) => ipcRenderer.send('custom-button', id),
		barMenu: (id) => ipcRenderer.send('bar:menu', id),
		moveTab: (id, to) => ipcRenderer.send('tab-move', id, to),
		suggestQuery: (msg) => ipcRenderer.send('suggest-query', msg),
		suggestMove: (dir) => ipcRenderer.send('suggest-move', dir),
		suggestHide: () => ipcRenderer.send('suggest-hide'),
		onState: (cb) => ipcRenderer.on('state', (_e, state) => cb(state)),
		pwOfferAccept: () => ipcRenderer.send('pw-offer-accept'),
		zoomReset: () => ipcRenderer.send('zoom-reset'),
		updateTip: (rect) => ipcRenderer.send('update-tip', rect),
		updateApply: () => ipcRenderer.send('update-apply'),
		updateState: () => ipcRenderer.sendSync('update-get'),
		darkPage: () => ipcRenderer.send('dark-page'),
		translatePage: () => ipcRenderer.send('translate-page'),
		ttsNeed: (sid) => ipcRenderer.send('tts:need', sid),
		ttsDone: (sid) => ipcRenderer.send('tts:done', sid),
		ttsPause: () => ipcRenderer.send('tts:pause'),
		ttsStop: () => ipcRenderer.send('tts:stop'),
		onTts: (cb) => {
			ipcRenderer.on('tts:state', (_e, st) => cb('state', st));
			ipcRenderer.on('tts:audio', (_e, a) => cb('audio', a));
		},
		extClick: (id, rect) => ipcRenderer.send('bar:ext', id, rect),
		onUpdate: (cb) => ipcRenderer.on('update-state', (_e, st) => cb(st)),
		onDownloadsBusy: (cb) => ipcRenderer.on('downloads-busy', (_e, n) => cb(n)),
		onDownloadDone: (cb) => ipcRenderer.on('download-done', () => cb()),
		openCalendar: () => ipcRenderer.send('open-calendar'),
		onTabs: (cb) => ipcRenderer.on('tabs', (_e, data) => cb(data)),
		onFocusAddress: (cb) => ipcRenderer.on('focus-address', () => cb()),
		onSetAddress: (cb) => ipcRenderer.on('set-address', (_e, msg) => cb(msg)),
		layout: () => ipcRenderer.sendSync('layout:get'),
		onLayout: (cb) => ipcRenderer.on('layout', (_e, l) => cb(l)),
		bar: () => ipcRenderer.sendSync('bar:get'),
		onBar: (cb) => ipcRenderer.on('bar', (_e, b) => cb(b)),
		barOpen: (id, newTab) => ipcRenderer.send('bar:open', id, !!newTab),
		barFolder: (id, rect) => ipcRenderer.send('bar:folder', id, rect),
		barFolderMenu: (id, rect) => ipcRenderer.send('bar:folder-menu', id, rect),
		newTabMenu: () => ipcRenderer.send('newtab-menu'),
		openApplet: (kind, rect) => ipcRenderer.send('applet-open', kind, rect),
		winMinimize: () => ipcRenderer.send('win:minimize'),
		winMaximize: () => ipcRenderer.send('win:maximize'),
		winClose: () => ipcRenderer.send('win:close'),
		safeExit: () => ipcRenderer.send('safe-exit'),
		onSuggestVisible: (cb) => ipcRenderer.on('suggest-visible', (_e, visible) => cb(visible)),
		onVt: (cb) => ipcRenderer.on('vt', (_e, msg) => cb(msg)),
	});
}

// Рамка внутренней страницы в окне панели (виртуальная вкладка): сообщаем браузеру, что загрузилась, и её название
if (location.protocol === 'problet:' && location.host === 'ui' && window !== window.top && window.parent === window.top) {
	let lastTitle = null;
	const sendTitle = () => {
		if (document.title === lastTitle) return;
		lastTitle = document.title;
		ipcRenderer.send('vt:title', document.title);
	};
	window.addEventListener('focus', () => ipcRenderer.send('vt:focus'));
	window.addEventListener('pointerdown', () => ipcRenderer.send('vt:focus'), true);
	window.addEventListener('load', () => {
		lastTitle = document.title;
		ipcRenderer.send('vt:loaded', document.title);
		new MutationObserver(sendTitle).observe(document.head || document.documentElement, { subtree: true, childList: true, characterData: true });
	});
}

// Этот прелоад подключён к любой странице, поэтому API и тему выдаём только внутренним адресам problet://
if (location.protocol === 'problet:' && !isToolbar) {
	watchTheme();
	const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
	// Необработанные ошибки скриптов страницы показываются окном ошибки: слушатели ставятся в мире страницы, а сообщают через problet.reportError
	webFrame.executeJavaScript(`(() => {
		const rep = (t) => { try { problet.reportError(location.href + '\\n' + t); } catch (e) { /* API ещё не выдан */ } };
		addEventListener('error', (ev) => rep(ev.error && ev.error.stack ? ev.error.stack : ev.message));
		addEventListener('unhandledrejection', (ev) => rep(ev.reason && ev.reason.stack ? ev.reason.stack : String(ev.reason)));
	})()`).catch(() => {});
	contextBridge.exposeInMainWorld('problet', {
		reportError: (text) => ipcRenderer.send('page:error', String(text)),
		getSettings: () => call('settings:get'),
		calcCore: () => call('calc:core'),
		setSettings: (patch) => call('settings:set', patch),
		adlistsStatus: () => call('adlists:status'),
		adlistsUpdate: () => call('adlists:update'),
		setSafeMode: (on) => call('safe:set', !!on),
		clearSearchHistory: () => call('history:clear'),
		clearCache: () => call('cache:clear'),
		cacheSize: () => call('cache:size'),
		cacheDirPick: () => call('cache:dir-pick'),
		pwExport: (master) => call('pw:export', master),
		pwImport: (master) => call('pw:import', master),
		onChange: (cb) => ipcRenderer.on('data-changed', (_e, kinds) => cb(kinds)),
		onEgg: (cb) => ipcRenderer.on('egg', (_e, msg) => cb(msg)), // пасхалки в таблице символов: день начался или закончился, выключатель в «Теме»
		webappsList: () => call('webapps:list'),
		qrGet: () => call('qr:get'),
		shareGet: () => call('share:get'),
		shareSet: (opts) => call('share:set', opts),
		shareStop: () => call('share:stop'),
		shareCopyLink: () => call('share:copy-link'),
		shareOpenInvite: (id) => call('share:open-invite', String(id)),
		shareWatch: () => call('share:watch'),
		foldersState: () => call('folders:state'),
		foldersPick: () => call('folders:pick'),
		foldersShare: (dir, opts) => call('folders:share', dir, opts),
		foldersUpdate: (id, opts) => call('folders:update', id, opts),
		foldersStop: (id) => call('folders:stop', id),
		foldersCopyLink: (id) => call('folders:copy-link', id),
		foldersOpenInvite: (id) => call('folders:open-invite', String(id)),
		foldersPage: (dir) => call('folders:page', dir),
		shareInput: (events) => call('share:input', events),
		onShare: (cb) => ipcRenderer.on('share:event', (_e, ev, data) => cb(ev, data)),
		mcpState: () => call('mcp:state'),
		mcpKey: () => call('mcp:key'),
		mcpNewKey: () => call('mcp:new-key'),
		mcpCopy: (what) => call('mcp:copy', String(what)),
		newsGet: () => call('news:get'),
		containerRemove: (id) => call('containers:remove', id),
		containerOpen: (id) => call('containers:open', id),
		webappOpen: (id) => call('webapps:open', id),
		webappRename: (id, name) => call('webapps:rename', id, name),
		webappRemove: (id) => call('webapps:remove', id),
		webappShortcuts: () => call('webapps:shortcuts'),
		torState: () => call('tor:state'),
		torStart: () => call('tor:start'),
		torRestart: () => call('tor:restart'),
		torOpen: (url) => call('tor:open', url),
		smallwebState: () => call('smallweb:state'),
		smallwebForgetHost: (key) => call('smallweb:forget-host', key),
		smallwebRemoveIdentity: (id) => call('smallweb:remove-identity', id),
		adblockStats: () => call('adblock:stats'),
		versionInfo: () => call('version:info'),
		parentalStatus: () => call('parental:status'),
		parentalSetOn: (on, pw) => call('parental:set-on', on, pw),
		parentalSetAdmin: (on) => call('parental:set-admin', on),
		parentalUnlock: (pw) => call('parental:unlock', pw),
		parentalGet: () => call('parental:get'),
		parentalSet: (patch) => call('parental:set', patch),
		parentalStats: () => call('parental:stats'),
		parentalBlocked: () => call('parental:blocked'),
		parentalEnter: (url, pw) => call('parental:enter', url, pw),
		pwStatus: () => call('pw:status'),
		pwCreate: (master) => call('pw:create', master),
		pwUnlock: (master) => call('pw:unlock', master),
		pwLock: () => call('pw:lock'),
		pwList: () => call('pw:list'),
		pwAdd: (item) => call('pw:add', item),
		pwUpdate: (id, patch) => call('pw:update', id, patch),
		pwRemove: (id) => call('pw:remove', id),
		passkeyList: () => call('passkey:list'),
		passkeyRemove: (id) => call('passkey:remove', id),
		pwReveal: (id) => call('pw:reveal', id),
		pwTotpSecret: (id) => call('pw:totp-secret', id),
		pwTotpCodes: () => call('pw:totp-codes'),
		pwChangeMaster: (oldMaster, newMaster) => call('pw:change-master', oldMaster, newMaster),
		pwFillOptions: () => call('pw:fill-options'),
		pwFillPick: (i) => call('pw:fill-pick', i),
		pwFillRegen: () => call('pw:fill-regen'),
		pwFillGenerated: () => call('pw:fill-generated'),
		pwOfferCurrent: () => call('pw:offer-current'),
		pwPendingSave: (tabId) => call('pw:pending-save', tabId),
		pwPendingDrop: (tabId) => call('pw:pending-drop', tabId),
		captureHotkeys: (on) => call('hotkeys:capture', on),
		updateState: () => call('update:state'),
		checkUpdate: () => call('update:check'),
		syncStatus: () => call('sync:status'),
		syncRegister: (nick, pass, repeat) => call('sync:register', nick, pass, repeat),
		syncLogin: (nick, pass) => call('sync:login', nick, pass),
		syncLogout: () => call('sync:logout'),
		syncCancelLogin: () => call('sync:cancel-login'),
		syncTwoFactor: (on) => call('sync:two-factor', on),
		syncApprove: (id, allow) => call('sync:approve', id, allow),
		supportSend: (data) => call('support:send', data),
		exportAll: (password) => call('data:export-all', password),
		importAll: (password) => call('data:import-all', password),
		permsGet: () => call('perms:get'),
		permsSetDefault: (type, value) => call('perms:set-default', type, value),
		permsSetSite: (origin, type, value) => call('perms:set-site', origin, type, value),
		permsClear: () => call('perms:clear'),
		syncNow: () => call('sync:now'),
		syncDevices: () => call('sync:devices'),
		syncRemoveDevice: (id) => call('sync:device-remove', id),
		syncRemoteTabs: () => call('sync:remote-tabs'),
		applyUpdate: () => call('update:apply'),
		search: (text) => call('search:run', text),
		filesOpen: (p, asIs) => call('files:open', p, asIs),
		filesList: (dir) => call('files:list', dir),
		filesPlaces: () => call('files:places'),
		filesThumb: (p) => call('files:thumb', p),
		filesPin: (dir, on) => call('files:pin', dir, on),
		filesOp: (kind, args) => call('files:op', kind, args),
		filesTab: (dir) => call('files:tab', dir),
		filesClip: (mode, paths) => (mode === undefined ? call('files:clip') : call('files:clip', mode, paths)),
		filesLaunch: (p, how) => call('files:launch', p, how),
		filesDefault: () => call('files-default:get'),
		setFilesDefault: (on) => call('files-default:set', !!on),
		termStart: (opts) => call('term:start', opts),
		termWrite: (id, text) => call('term:write', id, text),
		termResize: (id, cols, rows) => call('term:resize', id, cols, rows),
		termKill: (id) => call('term:kill', id),
		onTerm: (cb) => {
			ipcRenderer.on('term:data', (_e, id, text) => cb('data', id, text));
			ipcRenderer.on('term:exit', (_e, id, code) => cb('exit', id, code));
		},
		svgRead: (p) => call('svg:read', p),
		bmIconGet: (id) => call('bm:icon-get', id),
		bmIconSet: (id, svg) => call('bm:icon-set', id, svg),
		svgWrite: (p, text) => call('svg:write', p, text),
		pngRead: (p) => call('png:read', p),
		pngWrite: (p, dataUrl) => call('png:write', p, dataUrl),
		svgSavePng: (dataUrl, name) => call('svg:save-png', dataUrl, name),
		svgSaveAs: (text) => call('svg:save-as', text),
		svgCopyPng: (dataUrl) => call('svg:copy-png', dataUrl),
		debug: (action) => call('debug:run', action),
		restart: () => call('app:restart'),
		insecureProceed: (url) => call('insecure:proceed', url),
		phishingProceed: (url) => call('phishing:proceed', url),
		openInNewTab: (name) => call('page:open-tab', name),
		homeOpen: (what) => call('home:open', what),
		welcomeDone: () => call('welcome:done'),
		canUninstall: () => call('app:can-uninstall'),
		uninstallApp: () => call('app:uninstall'),
		spaces: () => call('spaces:state'),
		spacesSwitch: (id) => call('spaces:switch', id),
		spacesAdd: (name) => call('spaces:add', name),
		spacesRename: (id, name) => call('spaces:rename', id, name),
		spacesSetFlag: (id, flag, on) => call('spaces:set-flag', id, flag, !!on),
		spacesRemove: (id) => call('spaces:remove', id),
		openSpacesApplet: () => call('spaces:open-applet'),
		panelClose: () => call('panel:close'),
		charPick: (ch) => call('chars:pick', ch),
		pwCheck: () => call('pw:check'),
		cookiesList: () => call('cookies:list'),
		cookiesRemove: (domain, path, name, secure) => call('cookies:remove', domain, path, name, !!secure),
		cookiesRemoveSite: (site) => call('cookies:remove-site', site),
		cookiesClear: () => call('cookies:clear'),
		visits: () => call('visits:list'),
		removeVisit: (id) => call('visits:remove', id),
		clearVisits: () => call('visits:clear'),
		clearVisitsSince: (period) => call('visits:clear-since', period),
		topSites: () => call('visits:top'),
		recentVisits: () => call('visits:recent'),
		downloads: () => call('downloads:list'),
		notepadRead: (p) => call('notepad:read', p),
		notepadOpen: () => call('notepad:open'),
		notepadImage: () => call('notepad:image'),
		notepadWrite: (p, text) => call('notepad:write', p, text),
		offlineList: () => call('offline:list'),
		offlineOpen: (id) => call('offline:open', id),
		offlineDelete: (id) => call('offline:delete', id),
		offlineSaveAll: () => call('offline:save-all'),
		openDownload: (id) => call('downloads:open', id),
		showDownload: (id) => call('downloads:show', id),
		taskList: () => call('tasks:list'),
		taskGo: (id) => call('tasks:go', id),
		pauseDownload: (id) => call('downloads:pause', id),
		resumeDownload: (id) => call('downloads:resume', id),
		retryDownload: (id) => call('downloads:retry', id),
		cancelDownload: (id) => call('downloads:cancel', id),
		removeDownload: (id) => call('downloads:remove', id),
		clearDownloads: () => call('downloads:clear'),
		exportData: () => call('data:export'),
		importData: () => call('data:import'),
		exportBookmarksHtml: () => call('bookmarks:export-html'),
		pickDownloadDir: () => call('dir:pick'),
		importSources: () => call('import:detect'),
		importFrom: (id) => call('import:run', id),
		makeDefaultBrowser: () => call('default-browser:set'),
		extList: () => call('ext:list'),
		extAdd: () => call('ext:add'),
		extStore: (input) => call('ext:store', input),
		extRemove: (p) => call('ext:remove', p),
		addonCatalog: () => call('addon:catalog'),
		addonInstallCatalog: (id) => call('addon:install-catalog', id),
		addonInstallUrl: (url) => call('addon:install-url', url),
		addonInstallZip: () => call('addon:install-zip'),
		addonRemove: (id) => call('addon:remove', id),
		addonReset: (id) => call('addon:reset', id),
		addonOptions: (id) => call('addon:options', id),
		addonConfigSet: (id, patch) => call('addon:config-set', id, patch),
		addonDevtools: (id) => call('addon:devtools', id),
		importBookmarkItems: (items) => call('bookmarks:import-items', items),
		bookmarks: () => call('bookmarks:state'),
		bmStarGet: (id) => call('bm:star-get', id),
		bmStarSave: (id, p) => call('bm:star-save', id, p),
		bmStarRemove: (id) => call('bm:star-remove', id),
		bmBackupList: () => call('bm:backup-list'),
		bmBackupNow: () => call('bm:backup-now'),
		bmBackupRestore: (name) => call('bm:backup-restore', name),
		bmBackupDirPick: () => call('bm:backup-dir-pick'),
		bmBackupOpen: () => call('bm:backup-open'),
		bmCheck: () => call('bm:check'),
		onBmCheckProgress: (cb) => ipcRenderer.on('bm-check-progress', (_e, done, total) => cb(done, total)),
		addBookmark: (b) => call('bookmarks:add', b),
		updateBookmark: (id, patch) => call('bookmarks:update', id, patch),
		removeBookmark: (id) => call('bookmarks:remove', id),
		hideBookmark: (id) => call('bookmarks:hide', id),
		unhideBookmark: (id) => call('bookmarks:unhide', id),
		restoreBookmark: (b) => call('bookmarks:restore', b),
		addFolder: (name) => call('folders:add', name),
		renameFolder: (id, name) => call('folders:rename', id, name),
		removeFolder: (id) => call('folders:remove', id),
		setFolderColor: (id, color) => call('folders:color', id, color),
		folderOpen: (url, newTab) => call('folder:open', url, newTab),
		folderOpenAll: (id) => call('folder:open-all', id),
		folderDelete: (id) => call('folder:delete', id),
	});
	// Ссылку на локальный файл (закладка, запись истории) страница problet:// сама открыть не может: Chromium запрещает такой переход. Открывает главный процесс
	const openFile = (e) => {
		const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
		if (!a || e.defaultPrevented || !/^file:/i.test(a.href) || (e.type === 'auxclick' && e.button !== 1)) return;
		e.preventDefault();
		call('page:open-file', a.href, e.type === 'auxclick' || a.target === '_blank' || e.ctrlKey || e.metaKey).catch(() => {});
	};
	document.addEventListener('click', openFile);
	document.addEventListener('auxclick', openFile);
}

// Ключи доступа (WebAuthn): в Electron своего окна и хранилища ключей нет, поэтому Problet сам выступает аутентификатором.
// Страница вызывает navigator.credentials как обычно, запрос уходит в главный процесс (passkeys.js), ключи лежат в хранилище паролей
if (location.protocol !== 'problet:') {
	try {
		contextBridge.exposeInMainWorld('__probletPasskey', (kind, options) => ipcRenderer.invoke('passkey:run', kind, options));
		webFrame.executeJavaScript('(' + function () {
			const bridge = window.__probletPasskey;
			try {
				delete window.__probletPasskey;
			} catch (e) { /* останется доступной */ }
			const creds = navigator.credentials;
			if (!creds || !bridge || typeof PublicKeyCredential === 'undefined') return;
			const toB64 = (buf) => {
				const bytes = ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf); // буфер может быть и из чужого окна (iframe), instanceof его не узнаёт
				let s = '';
				for (const b of bytes) s += String.fromCharCode(b);
				return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
			};
			const fromB64 = (s) => {
				const t = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
				const out = new Uint8Array(t.length);
				for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
				return out.buffer;
			};
			const descriptors = (list) => (Array.isArray(list) ? list.map((c) => ({ type: c.type, id: toB64(c.id) })) : undefined);
			const fail = (r) => new DOMException(r.message, r.error);
			const credential = (r, attestation, extensions) => {
				const rawId = fromB64(r.id);
				const response = Object.create(attestation ? AuthenticatorAttestationResponse.prototype : AuthenticatorAssertionResponse.prototype);
				const own = { clientDataJSON: fromB64(r.clientDataJSON) };
				if (attestation) {
					own.attestationObject = fromB64(r.attestationObject);
					Object.assign(response, { getTransports: () => r.transports.slice(), getAuthenticatorData: () => fromB64(r.authenticatorData), getPublicKey: () => fromB64(r.publicKey), getPublicKeyAlgorithm: () => r.publicKeyAlgorithm });
				} else {
					own.authenticatorData = fromB64(r.authenticatorData);
					own.signature = fromB64(r.signature);
					own.userHandle = r.userHandle ? fromB64(r.userHandle) : null;
				}
				for (const [k, v] of Object.entries(own)) Object.defineProperty(response, k, { value: v, enumerable: true });
				const cred = Object.create(PublicKeyCredential.prototype);
				const json = () => {
					const out = { id: r.id, rawId: r.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: extensions, response: { clientDataJSON: r.clientDataJSON } };
					if (attestation) Object.assign(out.response, { attestationObject: r.attestationObject, transports: r.transports, authenticatorData: r.authenticatorData, publicKey: r.publicKey, publicKeyAlgorithm: r.publicKeyAlgorithm });
					else Object.assign(out.response, { authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle || undefined });
					return out;
				};
				Object.defineProperties(cred, {
					id: { value: r.id, enumerable: true },
					rawId: { value: rawId, enumerable: true },
					type: { value: 'public-key', enumerable: true },
					response: { value: response, enumerable: true },
					authenticatorAttachment: { value: 'platform', enumerable: true },
					// Методы, как и у настоящего ответа, можно перезаписать: @github/webauthn-json (им пользуется GitHub) присваивает ответу свой toJSON
					getClientExtensionResults: { value: () => extensions, writable: true, configurable: true },
					toJSON: { value: json, writable: true, configurable: true },
				});
				return cred;
			};
			const origCreate = creds.create.bind(creds);
			const origGet = creds.get.bind(creds);
			creds.create = async function (options) {
				const pk = options && options.publicKey;
				if (!pk) return origCreate(options);
				if (options.signal && options.signal.aborted) throw options.signal.reason || new DOMException('Отменено', 'AbortError');
				const r = await bridge('create', { rp: pk.rp, user: pk.user && { id: toB64(pk.user.id), name: pk.user.name, displayName: pk.user.displayName }, challenge: toB64(pk.challenge), pubKeyCredParams: pk.pubKeyCredParams, excludeCredentials: descriptors(pk.excludeCredentials), authenticatorSelection: pk.authenticatorSelection });
				if (r.error) throw fail(r);
				return credential(r.ok, true, pk.extensions && pk.extensions.credProps ? { credProps: { rk: true } } : {}); // ключ всегда хранится в Problet, сайту это сообщается, если он спросил
			};
			creds.get = async function (options) {
				const pk = options && options.publicKey;
				if (!pk) return origGet(options);
				if (options.signal && options.signal.aborted) throw options.signal.reason || new DOMException('Отменено', 'AbortError');
				const r = await bridge('get', { rpId: pk.rpId, challenge: toB64(pk.challenge), allowCredentials: descriptors(pk.allowCredentials) });
				if (r.error) throw fail(r);
				return credential(r.ok, false, {});
			};
			// Платформенный ключ доступен; подсказка в поле логина (conditional mediation) не поддерживается: сайт покажет обычную кнопку входа
			PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
			PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
			// Общий список возможностей должен говорить то же самое: у Chromium в нём подсказка в поле логина есть, а платформенного ключа нет
			const origCapabilities = PublicKeyCredential.getClientCapabilities;
			if (origCapabilities) {
				const supported = ['passkeyPlatformAuthenticator', 'userVerifyingPlatformAuthenticator', 'extension:credProps'];
				PublicKeyCredential.getClientCapabilities = async () => Object.fromEntries(Object.keys(await origCapabilities.call(PublicKeyCredential)).map((k) => [k, supported.includes(k)]));
			}
		}.toString() + ')()');
	} catch (e) { /* без этого сайт просто не увидит ключей доступа */ }
}

// speechSynthesis для сайтов и внутренних страниц: вместо системных голосов (в Linux их обычно нет) — встроенные голоса Problet.
// Страница получает стандартные speechSynthesis и SpeechSynthesisUtterance, звук играет сама. Браузер только делит текст и синтезирует куски,
// мост к нему есть только у этого кода. Код ставится до скриптов страницы; голоса запрашиваются, только когда сайт обратился к речи
if (!isToolbar) {
	try {
		// Мост передаётся аргументом функции, а не через свойство окна: так странице его не найти
		contextBridge.executeInMainWorld({ args: [{
			voices: () => ipcRenderer.sendSync('speech:voices'),
			split: (text) => ipcRenderer.invoke('speech:split', text),
			synth: (o) => ipcRenderer.invoke('speech:synth', o),
		}], func: function (bridge) {
			const AC = window.AudioContext || window.webkitAudioContext;
			if (!bridge || !AC) return;
			const ET = EventTarget;
			const Ev = Event;
			const addL = ET.prototype.addEventListener;
			const removeL = ET.prototype.removeEventListener;
			const dispatch = ET.prototype.dispatchEvent;
			const apply = Reflect.apply;
			const later = setTimeout.bind(window);
			const unlater = clearTimeout.bind(window);
			const MAX = 32767;
			const token = Symbol('problet');
			const illegal = () => new TypeError('Illegal constructor');

			// ---------- Голоса ----------
			const vdata = new WeakMap();
			class SpeechSynthesisVoice {
				constructor(t, d) {
					if (t !== token) throw illegal();
					vdata.set(this, d);
				}
				get voiceURI() { return vdata.get(this).uri; }
				get name() { return vdata.get(this).name; }
				get lang() { return vdata.get(this).lang; }
				get localService() { return true; }
				get default() { return vdata.get(this).def; }
			}
			let voices = null;
			let defVoice = 'male';
			function loadVoices() {
				if (voices) return voices;
				let r = null;
				try {
					r = bridge.voices();
				} catch (e) { /* без голосов */ }
				voices = [];
				if (!r || !Array.isArray(r.voices)) return voices;
				defVoice = r.def;
				// Голоса языка интерфейса — первыми
				const langs = r.lang === 'en' ? ['en-US', 'ru-RU'] : ['ru-RU', 'en-US'];
				for (const lang of langs) {
					for (const v of r.voices) {
						const ru = lang === 'ru-RU';
						voices.push(new SpeechSynthesisVoice(token, {
							id: v.id,
							lang,
							uri: 'problet:' + v.id + ':' + lang,
							name: 'Problet ' + (ru ? v.ru + ' (русский)' : v.en + ' (English)'),
							def: v.id === r.def && lang === langs[0],
						}));
					}
				}
				later(() => apply(dispatch, synth, [new Ev('voiceschanged')]), 0);
				return voices;
			}

			// Свойства onstart, onend и т.п.: один обработчик на событие, поверх обычных addEventListener
			const handlers = (proto, names) => {
				for (const n of names) {
					const store = new WeakMap();
					Object.defineProperty(proto, 'on' + n, {
						configurable: true,
						enumerable: true,
						get() {
							const s = store.get(this);
							return s ? s.fn : null;
						},
						set(fn) {
							const s = store.get(this);
							if (s) apply(removeL, this, [n, s.wrap]);
							store.delete(this);
							if (typeof fn !== 'function' && (typeof fn !== 'object' || fn === null)) return;
							const wrap = function (ev) {
								return typeof fn === 'function' ? apply(fn, this, [ev]) : undefined;
							};
							store.set(this, { fn, wrap });
							apply(addL, this, [n, wrap]);
							if (n === 'voiceschanged') loadVoices();
						},
					});
				}
			};

			// ---------- Фраза ----------
			const udata = new WeakMap();
			const num = (name, v) => {
				const n = Number(v);
				if (!Number.isFinite(n)) throw new TypeError("Failed to set the '" + name + "' property on 'SpeechSynthesisUtterance': The provided float value is non-finite.");
				return n;
			};
			class SpeechSynthesisUtterance extends ET {
				constructor(text) {
					super();
					udata.set(this, { text: text === undefined ? '' : String(text), lang: '', voice: null, volume: 1, rate: 1, pitch: 1 });
				}
				get text() { return udata.get(this).text; }
				set text(v) { udata.get(this).text = String(v); }
				get lang() { return udata.get(this).lang; }
				set lang(v) { udata.get(this).lang = String(v); }
				get voice() { return udata.get(this).voice; }
				set voice(v) {
					if (v !== null && v !== undefined && !vdata.has(v)) throw new TypeError("Failed to set the 'voice' property on 'SpeechSynthesisUtterance': The provided value is not of type 'SpeechSynthesisVoice'.");
					udata.get(this).voice = v || null;
				}
				get volume() { return udata.get(this).volume; }
				set volume(v) { udata.get(this).volume = Math.min(1, Math.max(0, num('volume', v))); }
				get rate() { return udata.get(this).rate; }
				set rate(v) { udata.get(this).rate = Math.min(10, Math.max(0.1, num('rate', v))); }
				get pitch() { return udata.get(this).pitch; }
				set pitch(v) { udata.get(this).pitch = Math.min(2, Math.max(0, num('pitch', v))); }
			}
			handlers(SpeechSynthesisUtterance.prototype, ['start', 'end', 'error', 'pause', 'resume', 'mark', 'boundary']);

			// ---------- События ----------
			const edata = new WeakMap();
			class SpeechSynthesisEvent extends Ev {
				constructor(type, init) {
					if (arguments.length < 2) throw new TypeError("Failed to construct 'SpeechSynthesisEvent': 2 arguments required, but only " + arguments.length + ' present.');
					if (!init || !udata.has(init.utterance)) throw new TypeError("Failed to construct 'SpeechSynthesisEvent': Failed to read the 'utterance' property from 'SpeechSynthesisEventInit': Required member is undefined.");
					super(type, init);
					edata.set(this, { utterance: init.utterance, charIndex: init.charIndex >>> 0, charLength: init.charLength >>> 0, elapsedTime: Number(init.elapsedTime) || 0, name: init.name === undefined ? '' : String(init.name), error: '' });
				}
				get utterance() { return edata.get(this).utterance; }
				get charIndex() { return edata.get(this).charIndex; }
				get charLength() { return edata.get(this).charLength; }
				get elapsedTime() { return edata.get(this).elapsedTime; }
				get name() { return edata.get(this).name; }
			}
			class SpeechSynthesisErrorEvent extends SpeechSynthesisEvent {
				constructor(type, init) {
					super(type, init);
					edata.get(this).error = String(init.error);
				}
				get error() { return edata.get(this).error; }
			}

			// ---------- Очередь и звук ----------
			let synth = null;
			const queue = [];
			let cur = null;
			let paused = false;
			let ctx = null;
			let idle = 0;

			const fire = (u, type, extra = {}) => {
				const init = { utterance: u, charIndex: 0, charLength: 0, elapsedTime: 0, name: '', ...extra };
				const ev = type === 'error' ? new SpeechSynthesisErrorEvent(type, init) : new SpeechSynthesisEvent(type, init);
				apply(dispatch, u, [ev]);
			};
			const audio = () => {
				unlater(idle);
				if (!ctx) {
					ctx = new AC();
					if (paused) ctx.suspend().catch(() => {});
				}
				return ctx;
			};
			// Звуковое устройство освобождается, когда говорить нечего
			const release = () => {
				unlater(idle);
				idle = later(() => {
					if (cur || queue.length || !ctx) return;
					ctx.close().catch(() => {});
					ctx = null;
				}, 3000);
			};
			const elapsed = (c) => (c.begun && ctx ? Math.max(0, (Math.min(ctx.currentTime, c.playAt) - c.t0) * 1000) : 0);

			// События слов и начала идут по часам звука: на паузе часы стоят, и события ждут
			function tick(c) {
				unlater(c.timer);
				if (cur !== c || !ctx) return;
				while (c.events.length && c.events[0].t <= ctx.currentTime + 0.005) {
					const e = c.events.shift();
					fire(c.u, e.type, { ...e.extra, elapsedTime: Math.max(0, (e.t - c.t0) * 1000) });
					if (cur !== c) return; // обработчик события мог отменить речь
				}
				if (c.events.length && ctx.state === 'running') c.timer = later(() => tick(c), Math.max(0, (c.events[0].t - ctx.currentTime) * 1000));
			}

			function finish(c, error) {
				unlater(c.timer);
				for (const src of c.sources) {
					src.onended = null;
					try {
						src.stop();
					} catch (e) { /* ещё не запущен */ }
				}
				c.sources.clear();
				if (c.gain) c.gain.disconnect();
				const time = elapsed(c);
				cur = null;
				if (error) {
					later(() => fire(c.u, 'error', { error, elapsedTime: time }), 0);
				} else {
					// Слова, которые ещё не успели объявить, объявляются до конца фразы
					for (const e of c.events) fire(c.u, e.type, { ...e.extra, elapsedTime: Math.max(0, (e.t - c.t0) * 1000) });
					fire(c.u, 'end', { charIndex: c.text.length, elapsedTime: time });
				}
				pump();
				if (!cur && !queue.length) release();
			}

			function play(c, chunk, r) {
				const ac = audio();
				if (!c.gain) {
					c.gain = ac.createGain();
					c.gain.gain.value = c.volume;
					c.gain.connect(ac.destination);
				}
				const buf = ac.createBuffer(1, Math.max(1, r.pcm.length), r.rate);
				const ch = buf.getChannelData(0);
				for (let i = 0; i < r.pcm.length; i++) ch[i] = r.pcm[i] / 32768;
				const src = ac.createBufferSource();
				src.buffer = buf;
				src.connect(c.gain);
				const at = Math.max(c.playAt, ac.currentTime + 0.03);
				src.start(at);
				c.playAt = at + buf.duration;
				c.sources.add(src);
				if (!c.begun) {
					c.begun = true;
					c.t0 = at;
					c.events.push({ t: at, type: 'start', extra: {} });
				}
				for (const w of r.words || []) c.events.push({ t: at + w.ms / 1000, type: 'boundary', extra: { name: 'word', charIndex: chunk.at + w.at, charLength: w.len } });
				src.onended = () => {
					c.sources.delete(src);
					if (cur !== c) return;
					more(c);
				};
				tick(c);
			}

			// Синтезируется не больше двух кусков вперёд: длинный текст не грузит браузер целиком, а между кусками нет пауз
			function more(c) {
				if (cur !== c || c.busy) return;
				if (c.next >= c.chunks.length) {
					if (!c.sources.size) finish(c);
					return;
				}
				if (c.sources.size >= 2) return;
				const chunk = c.chunks[c.next++];
				c.busy = true;
				bridge.synth({ text: c.text.substr(chunk.at, chunk.len), voice: c.voice, lang: c.lang, rate: c.rate, pitch: c.pitch }).then((r) => {
					c.busy = false;
					if (cur !== c) return;
					play(c, chunk, r);
					more(c);
				}, () => {
					c.busy = false;
					if (cur === c) finish(c, 'synthesis-failed');
				});
			}

			function pump() {
				if (cur || paused || !queue.length) return;
				const u = queue.shift();
				const d = udata.get(u);
				loadVoices();
				const v = d.voice ? vdata.get(d.voice) : null;
				const lang = v ? v.lang : d.lang;
				const c = {
					u,
					text: d.text,
					voice: v ? v.id : defVoice,
					lang: /^ru/i.test(lang) ? 'ru' : /^en/i.test(lang) ? 'en-us' : '', // язык не задан — по буквам каждого куска
					rate: d.rate,
					pitch: d.pitch,
					volume: d.volume,
					chunks: null,
					next: 0,
					busy: true,
					sources: new Set(),
					events: [],
					begun: false,
					t0: 0,
					playAt: 0,
					timer: 0,
					gain: null,
				};
				cur = c;
				if (c.text.length > MAX) {
					finish(c, 'text-too-long');
					return;
				}
				bridge.split(c.text).then((chunks) => {
					c.busy = false;
					if (cur !== c) return;
					c.chunks = chunks;
					if (!chunks.length) {
						// Нечего произносить: фраза сразу начинается и заканчивается
						fire(u, 'start');
						if (cur === c) finish(c);
						return;
					}
					more(c);
				}, () => {
					c.busy = false;
					if (cur === c) finish(c, 'synthesis-failed');
				});
			}

			// ---------- speechSynthesis ----------
			class SpeechSynthesis extends ET {
				constructor(t) {
					if (t !== token) throw illegal();
					super();
				}
				get pending() { return queue.length > 0; }
				get speaking() { return !!cur; }
				get paused() { return paused; }
				getVoices() { return loadVoices().slice(); }
				speak(u) {
					if (!udata.has(u)) throw new TypeError("Failed to execute 'speak' on 'SpeechSynthesis': parameter 1 is not of type 'SpeechSynthesisUtterance'.");
					queue.push(u);
					pump();
				}
				cancel() {
					for (const u of queue.splice(0)) later(() => fire(u, 'error', { error: 'canceled' }), 0);
					if (cur) finish(cur, 'interrupted');
				}
				pause() {
					if (paused) return;
					paused = true;
					if (ctx) ctx.suspend().catch(() => {});
					const c = cur;
					if (c) {
						unlater(c.timer);
						if (c.begun) later(() => fire(c.u, 'pause', { elapsedTime: elapsed(c) }), 0);
					}
				}
				resume() {
					if (!paused) return;
					paused = false;
					const c = cur;
					if (ctx) ctx.resume().then(() => c && tick(c), () => {});
					if (c && c.begun) later(() => fire(c.u, 'resume', { elapsedTime: elapsed(c) }), 0);
					pump();
				}
				addEventListener(type, ...rest) {
					if (type === 'voiceschanged') loadVoices();
					return apply(addL, this, [type, ...rest]);
				}
			}
			handlers(SpeechSynthesis.prototype, ['voiceschanged']);
			synth = new SpeechSynthesis(token);

			try {
				Object.defineProperty(window, 'speechSynthesis', { get: () => synth, set: undefined, configurable: true, enumerable: true });
			} catch (e) { /* остаётся системный */ }
			for (const [name, value] of Object.entries({ SpeechSynthesis, SpeechSynthesisUtterance, SpeechSynthesisVoice, SpeechSynthesisEvent, SpeechSynthesisErrorEvent })) {
				try {
					Object.defineProperty(window, name, { value, configurable: true, writable: true, enumerable: false });
				} catch (e) { /* остаётся системный */ }
			}
		} });
	} catch (e) { /* без этого сайты говорят системными голосами */ }
}

// ---------- Аддоны Problet ----------

// Фон аддона и его страницы (окошко кнопки, настройки) получают объект problet. Всё опасное проверяет и спрашивает главный процесс
// Рамка claude.ai в боковой панели расширения: сообщения расширению идут через браузер, потому что ответы напрямую до рамки не доходят
if (window !== window.top && location.protocol === 'https:' && location.hostname === 'claude.ai') {
	try {
		contextBridge.exposeInMainWorld('__probletExternal', (id, msg) => ipcRenderer.invoke('ext:external', id, msg));
		webFrame.executeJavaScript('(' + function () {
			const ask = window.__probletExternal;
			delete window.__probletExternal;
			const c = window.chrome || (window.chrome = {});
			c.runtime = c.runtime || {};
			const orig = c.runtime.sendMessage;
			c.runtime.sendMessage = function (id, msg, opts, cb) {
				if (typeof id !== 'string' || typeof msg === 'function' || msg === undefined) return orig ? orig.apply(this, arguments) : undefined;
				if (typeof opts === 'function') cb = opts;
				const p = ask(id, msg);
				if (typeof cb === 'function') {
					p.then((v) => { c.runtime.lastError = undefined; cb(v); }, (e) => { c.runtime.lastError = { message: String((e && e.message) || e) }; cb(undefined); c.runtime.lastError = undefined; });
					return undefined;
				}
				return p;
			};
		}.toString() + ')()');
	} catch (e) { /* без этого рамка работает как раньше */ }
}

// Страницы расширений Chrome (окна настроек и входа): в Electron нет chrome.tabs.create, а расширения открывают им страницу входа
if (location.protocol === 'chrome-extension:') {
	try {
		// Те же заплатки для недостающих chrome.*, что и у фонового процесса: страницы расширений без них падают
		const shim = ipcRenderer.sendSync('ext:shim');
		if (shim) webFrame.executeJavaScript(shim);
		// Скрытая страница-посредник (problet-relay.html) передаёт браузеру запросы фонового процесса расширения (вкладки, окно, chrome.debugger из ext-shim.js)
		if (ipcRenderer.sendSync('ext:is-relay')) {
			const dch = new BroadcastChannel('problet-dbg');
			dch.onmessage = (m) => {
				const d = m.data;
				if (!d || !d.req || !d.rid) return;
				ipcRenderer.invoke('ext:dbg', d.req).then(
					(value) => dch.postMessage({ rid: d.rid, ok: true, value: value === undefined ? null : value }),
					(err) => dch.postMessage({ rid: d.rid, ok: false, error: String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, '') })
				);
			};
			ipcRenderer.on('dbg:event', (e, ev) => dch.postMessage({ ev }));
			ipcRenderer.on('tab:event', (e, tabEv) => dch.postMessage({ tabEv }));
			ipcRenderer.on('api:event', (e, apiEv) => dch.postMessage({ apiEv }));
			dch.postMessage({ relayReady: true }); // запросы, отправленные до запуска посредника, уйдут заново
		}
		webFrame.executeJavaScript('(' + function () {
			const c = window.chrome;
			if (!c || !c.tabs) return;
			// Боковая панель — не вкладка: getCurrent у неё должен отвечать «ничего», иначе расширение решит, что страница открыта не там
			if (/\/sidepanel[^/]*\.html$/i.test(location.pathname)) {
				c.tabs.getCurrent = function (cb) {
					if (typeof cb === 'function') {
						setTimeout(() => cb(undefined), 0);
						return undefined;
					}
					return Promise.resolve(undefined);
				};
			}
			if (c.tabs.create) return;
			c.tabs.create = function (props, cb) {
				const url = props && typeof props.url === 'string' ? props.url : '';
				if (url) window.open(url, '_blank');
				const tab = { id: -1, url, active: !props || props.active !== false, windowId: 1, index: 0 };
				if (typeof cb === 'function') {
					setTimeout(() => cb(tab), 0);
					return undefined;
				}
				return Promise.resolve(tab);
			};
		}.toString() + ')()');
	} catch (e) { /* без этого вход через расширение не откроется */ }
}

if (location.protocol === 'problet-addon:') {
	const call = (method, ...args) => ipcRenderer.invoke('addon:call', method, args);
	const listeners = new Map();
	ipcRenderer.on('addon:event', async (_e, name, data, id) => {
		let result;
		for (const cb of listeners.get(name) || []) {
			try {
				const r = await cb(data);
				if (r !== undefined && result === undefined) result = r;
			} catch (e) {
				console.error(e);
			}
		}
		if (id) ipcRenderer.send('addon:reply', id, result === undefined ? null : result);
	});
	const m = (name) => (...args) => call(name, ...args);
	contextBridge.exposeInMainWorld('problet', {
		lang: ipcRenderer.sendSync('theme:get').lang === 'en' ? 'en' : 'ru', // язык интерфейса браузера: на нём аддон показывает свои надписи
		mainColor: ipcRenderer.sendSync('theme:get').accent, // акцентный цвет браузера, #rrggbb
		info: m('info'),
		on: (name, cb) => {
			if (typeof cb !== 'function') return;
			if (!listeners.has(name)) listeners.set(name, []);
			listeners.get(name).push(cb);
		},
		storage: { get: m('storage.get'), set: m('storage.set'), remove: m('storage.remove') },
		tabs: { list: m('tabs.list'), active: m('tabs.active'), open: m('tabs.open'), close: m('tabs.close'), activate: m('tabs.activate'), navigate: m('tabs.navigate'), reload: m('tabs.reload'), eval: m('tabs.eval'), send: m('tabs.send') },
		notify: m('notify'),
		fetch: m('fetch'),
		bookmarks: { list: m('bookmarks.list'), add: m('bookmarks.add') },
		history: { list: m('history.list') },
		clipboard: { read: m('clipboard.read'), write: m('clipboard.write') },
		files: { pick: m('files.pick'), read: m('files.read'), write: m('files.write'), list: m('files.list'), reveal: m('files.reveal') },
		exec: m('exec'),
		button: { setTitle: m('button.setTitle') },
		settings: { get: m('settings.get'), set: m('settings.set') },
		requests: { setRules: m('requests.setRules') },
		sidebar: { toggle: m('sidebar.toggle') },
		config: { get: m('config.get'), set: m('config.set') },
		windows: { open: m('windows.open'), close: m('windows.close') },
		openOptions: m('options.open'),
	});
}

// Скрипты аддонов на страницах сайтов: у каждого аддона свой изолированный мир, страница их не видит
if (/^(https?|file):$/.test(location.protocol) && window === window.top) {
	let list = [];
	try {
		list = ipcRenderer.sendSync('addon:content-get', location.href) || [];
	} catch (e) { /* без аддонов */ }
	if (list.length) {
		const handlers = new Map();
		ipcRenderer.on('addon:to-content', (_e, id, msg) => {
			for (const cb of handlers.get(id) || []) {
				try {
					cb(msg);
				} catch (e) { /* ошибка в скрипте аддона */ }
			}
		});
		const lang = ipcRenderer.sendSync('theme:get').lang === 'en' ? 'en' : 'ru';
		for (const x of list) {
			// Своя политика безопасности (CSP) у мира аддона: без неё на мир действует CSP сайта, и стили и картинки, которые вставляет аддон, сайт блокирует.
			// Источник мира — сам сайт, поэтому запросы скрипта аддона к сайту остаются запросами того же источника
			try {
				webFrame.setIsolatedWorldInfo(x.world, { securityOrigin: location.origin === 'null' ? 'file://' : location.origin, csp: "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'", name: 'Problet: ' + x.id });
			} catch (e) { /* остаётся CSP сайта */ }
			const send = (kind, args) => ipcRenderer.invoke('addon:content', x.id, kind, args);
			contextBridge.exposeInIsolatedWorld(x.world, 'problet', {
				id: x.id,
				lang,
				mainColor: ipcRenderer.sendSync('theme:get').accent,
				send: (msg) => send('send', [msg]),
				onMessage: (cb) => {
					if (typeof cb !== 'function') return;
					if (!handlers.has(x.id)) handlers.set(x.id, []);
					handlers.get(x.id).push(cb);
				},
				stored: x.data,
				config: x.config,
				storage: x.storage ? { get: (k) => send('storage.get', [k]), set: (k, v) => send('storage.set', [k, v]) } : undefined,
			});
			for (const css of x.css) webFrame.insertCSS(css);
			const run = (arr) => {
				if (arr.length) webFrame.executeJavaScriptInIsolatedWorld(x.world, arr).catch((e) => console.error('Аддон ' + x.id + ':', e));
			};
			run(x.js.start);
			if (x.js.end.length) document.addEventListener('DOMContentLoaded', () => run(x.js.end), { once: true });
			if (x.js.idle.length) window.addEventListener('load', () => run(x.js.idle), { once: true });
		}
	}
}

// Для внешних сайтов подменяем то, что видно из JavaScript: navigator.userAgentData, vendor и т.п., чтобы совпадало с выбранной маскировкой.
// Заголовки (User-Agent, Sec-CH-UA, DNT) подменяет главный процесс. В iframe других сайтов эта подмена не действует.
if (location.protocol !== 'problet:' && window === window.top) {
	try {
		const id = ipcRenderer.sendSync('identity:get');
		const code = '(' + function (id) {
			const def = (obj, name, get) => {
				try {
					Object.defineProperty(obj, name, { get, configurable: true, enumerable: true });
				} catch (e) { /* не получилось — оставляем как есть */ }
			};
			const nav = Navigator.prototype;
			if (id.dnt) def(nav, 'doNotTrack', () => '1');
			if (id.gpc) def(nav, 'globalPrivacyControl', () => true);
			if (id.userAgent) {
				def(nav, 'userAgent', () => id.userAgent);
				def(nav, 'appVersion', () => id.userAgent.replace('Mozilla/', ''));
			}
			// «Скрывать метаданные системы»: вместо настоящих системы и железа — одинаковые у всех значения (Windows 10, x64)
			if (id.hide) {
				def(nav, 'platform', () => 'Win32');
				def(nav, 'vendor', () => (id.kind === 'firefox' ? '' : 'Google Inc.'));
				def(nav, 'oscpu', () => (id.kind === 'firefox' ? 'Windows NT 10.0; Win64; x64' : undefined));
				def(nav, 'hardwareConcurrency', () => 4); // число нужно сайтам для пулов воркеров, поэтому одинаковое у всех, а не настоящее
				def(nav, 'deviceMemory', () => undefined);
				def(nav, 'cpuClass', () => undefined);
				// Видеокарта через WebGL
				for (const G of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
					if (!G) continue;
					const orig = G.prototype.getParameter;
					G.prototype.getParameter = function (p) {
						if (p === 0x9245 || p === 0x9246) return 'Google Inc.'; // UNMASKED_VENDOR_WEBGL, UNMASKED_RENDERER_WEBGL: настоящую видеокарту не называем
						return orig.call(this, p);
					};
				}
			}
			if (id.kind === 'firefox') {
				try {
					delete nav.userAgentData;
				} catch (e) { /* ничего */ }
				def(nav, 'vendor', () => '');
				def(nav, 'productSub', () => '20100101');
				return;
			}
			const brands = id.brands.map((b) => ({ brand: b.brand, version: b.version }));
			const data = {
				brands,
				mobile: false,
				platform: id.platform,
				// С «Скрывать метаданные системы» архитектура и версия системы — одинаковые у всех
				getHighEntropyValues: (hints) => Promise.resolve({
					brands,
					mobile: false,
					platform: id.platform,
					...(id.hide ? { architecture: 'x86', bitness: '64', model: '', platformVersion: '10.0.0', wow64: false, formFactors: ['Desktop'] } : {}),
					fullVersionList: id.fullBrands.map((b) => ({ brand: b.brand, version: b.version })),
					uaFullVersion: id.full,
				}),
				toJSON: () => ({ brands, mobile: false, platform: id.platform }),
			};
			def(nav, 'userAgentData', () => data);
		}.toString() + ')(' + JSON.stringify(id) + ')';
		// Объект problet виден сайтам всегда, даже при маскировке под другой браузер; window.isProblet — только без маскировки.
		// Свой сайт получает в нём ещё и настоящую систему (problet.os, problet.arch), и она не зависит от маскировки.
		// Через contextBridge, а не через executeJavaScript: так объект есть уже у первого скрипта страницы
		const info = { isProblet: true };
		if (id.mainColor) {
			// Акцентный цвет браузера: problet.mainColor при загрузке, CSS-переменная --problet-main-color и событие probletmaincolor при смене цвета
			info.mainColor = id.mainColor;
			let cssKey = webFrame.insertCSS(':root{--problet-main-color:' + id.mainColor + '}');
			ipcRenderer.on('theme', (_e, t) => {
				if (!t || !/^#[0-9a-f]{6}$/i.test(t.accent || '')) return;
				webFrame.removeInsertedCSS(cssKey);
				cssKey = webFrame.insertCSS(':root{--problet-main-color:' + t.accent + '}');
				webFrame.executeJavaScript('dispatchEvent(new CustomEvent("probletmaincolor",{detail:' + JSON.stringify(t.accent) + '}))');
			});
		}
		if (id.realOs) Object.assign(info, { os: id.realOs.os, arch: id.realOs.arch });
		contextBridge.exposeInMainWorld('problet', info);
		if (id.kind === 'problet') contextBridge.exposeInMainWorld('isProblet', true);
		webFrame.executeJavaScript(code);
	} catch (e) { /* без подмены страница всё равно работает */ }
}

// Выбор элемента для блокировки: пункт меню страницы включает режим, клик по блоку прячет его и запоминает правило для этого сайта
if (/^https?:$/.test(location.protocol) && window === window.top) {
	let stop = null;
	const cssPath = (el) => {
		const ok = (sel) => {
			try {
				return document.querySelectorAll(sel).length === 1;
			} catch (e) {
				return false;
			}
		};
		const esc = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v.replace(/[^\w-]/g, '\\$&'));
		const steady = (v) => v && v.length <= 40 && !/\d{3,}/.test(v) && !/^[a-f0-9]{8,}$/i.test(v); // имена из случайных цифр у сайтов меняются при каждой загрузке
		const parts = [];
		for (let cur = el; cur && cur.nodeType === 1 && cur !== document.documentElement; cur = cur.parentElement) {
			let part = cur.tagName.toLowerCase();
			if (steady(cur.id)) {
				parts.unshift('#' + esc(cur.id));
				if (ok(parts.join(' > '))) break;
				continue;
			}
			const classes = [...cur.classList].filter(steady).slice(0, 3);
			if (classes.length) part += classes.map((c) => '.' + esc(c)).join('');
			const same = cur.parentElement ? [...cur.parentElement.children].filter((x) => x.tagName === cur.tagName) : [];
			if (same.length > 1 && !classes.length) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
			parts.unshift(part);
			if (ok(parts.join(' > '))) break;
		}
		return parts.join(' > ');
	};
	const start = () => {
		if (stop) stop();
		const box = document.createElement('div');
		box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #e5484d;background:rgba(229,72,77,.18);display:none;box-sizing:border-box';
		const tip = document.createElement('div');
		tip.textContent = ipcRenderer.sendSync('adblock:pick-hint');
		tip.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);padding:8px 14px;border-radius:8px;background:#20202b;color:#e8e8f0;font:14px system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 12px rgba(0,0,0,.4)';
		document.documentElement.append(box, tip);
		let target = null;
		const at = (x, y) => {
			const el = document.elementFromPoint(x, y);
			return el && el !== document.documentElement && el !== document.body ? el : null;
		};
		const move = (e) => {
			target = at(e.clientX, e.clientY);
			if (!target) {
				box.style.display = 'none';
				return;
			}
			const r = target.getBoundingClientRect();
			box.style.cssText += ';display:block;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
		};
		const swallow = (e) => {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
		};
		const click = (e) => {
			swallow(e);
			const el = target;
			stop();
			if (!el) return;
			const selector = cssPath(el);
			if (selector) ipcRenderer.send('adblock:pick-done', { selector });
		};
		const key = (e) => {
			if (e.key !== 'Escape') return;
			swallow(e);
			stop();
		};
		document.addEventListener('mousemove', move, true);
		document.addEventListener('click', click, true);
		for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu']) document.addEventListener(type, swallow, true);
		document.addEventListener('keydown', key, true);
		stop = () => {
			document.removeEventListener('mousemove', move, true);
			document.removeEventListener('click', click, true);
			for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu']) document.removeEventListener(type, swallow, true);
			document.removeEventListener('keydown', key, true);
			box.remove();
			tip.remove();
			stop = null;
		};
	};
	ipcRenderer.on('adblock:pick-start', start);
}

// Реклама YouTube приходит с тех же адресов, что и видео, поэтому по доменам её не отрезать: вырезаем её из ответов плеера, прячем рекламные блоки и пропускаем то, что всё же показалось
let yt = null;
if (/^https?:$/.test(location.protocol) && /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname) && (yt = ipcRenderer.sendSync('adblock:youtube'))) {
	try {
		webFrame.executeJavaScript('(' + function (stubB64) {
			const KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
			// Вместо вырезанной рекламы плеер на секунду показывает «Реклама заблокирована» (видео из страницы, сети оно не касается)
			let stubUrl = null;
			let lastStub = 0;
			const showStub = (tries) => {
				if (!stubB64) return;
				const player = document.querySelector('.html5-video-player');
				const main = player && player.querySelector('video.html5-main-video');
				if (!main) {
					if (tries < 40) setTimeout(() => showStub(tries + 1), 250);
					return;
				}
				if (main.currentTime > 1 || Date.now() - lastStub < 3000) return; // только начало ролика, и не чаще раза в 3 секунды
				lastStub = Date.now();
				if (!stubUrl) {
					const bin = atob(stubB64);
					const bytes = new Uint8Array(bin.length);
					for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
					stubUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
				}
				// Играющее видео ставим на паузу и потом продолжаем; ещё не начавшее играть не трогаем (пауза отменила бы его автозапуск), а только глушим на время заставки
				const wasPlaying = !main.paused;
				const wasMuted = main.muted;
				main.muted = true;
				if (wasPlaying) main.pause();
				const box = document.createElement('div');
				box.id = 'problet-adstub';
				box.style.cssText = 'position:absolute;inset:0;z-index:60;background:#16161d;display:flex;align-items:center;justify-content:center';
				const v = document.createElement('video');
				v.muted = true;
				v.playsInline = true;
				v.src = stubUrl;
				v.style.cssText = 'width:100%;height:100%;object-fit:contain';
				box.appendChild(v);
				player.appendChild(box);
				let done = false;
				const finish = () => {
					if (done) return;
					done = true;
					box.remove();
					main.muted = wasMuted;
					if (wasPlaying) main.play().catch(() => {});
				};
				v.addEventListener('ended', finish);
				v.addEventListener('error', finish);
				setTimeout(finish, 1800);
				v.play().catch(finish);
			};
			const strip = (o) => {
				if (o && typeof o === 'object') {
					for (const k of KEYS) {
						if (!(k in o)) continue;
						if (k === 'adPlacements' || k === 'playerAds') {
							if (Array.isArray(o[k]) ? o[k].length : o[k]) showStub(0);
						}
						delete o[k];
					}
					if (o.playerResponse) strip(o.playerResponse);
					if (o.response) strip(o.response);
					if (Array.isArray(o)) o.forEach(strip);
				}
				return o;
			};
			// Первый ответ плеера лежит прямо в странице
			let initial;
			try {
				Object.defineProperty(window, 'ytInitialPlayerResponse', { configurable: true, get: () => initial, set: (v) => { initial = strip(v); } });
			} catch (e) { /* останется очистка ниже */ }
			// Остальные приходят запросами и разбираются через JSON.parse / Response.json
			const parse = JSON.parse;
			JSON.parse = function () {
				return strip(parse.apply(this, arguments));
			};
			const json = Response.prototype.json;
			Response.prototype.json = function () {
				return json.apply(this, arguments).then(strip);
			};
			// То, что всё же показалось: нажимаем «Пропустить» и домотываем ролик до конца
			const skip = () => {
				const player = document.querySelector('.html5-video-player.ad-showing');
				if (!player) return;
				const video = player.querySelector('video');
				if (video && isFinite(video.duration) && video.duration > 0) {
					video.muted = true;
					video.currentTime = video.duration;
				}
				const btn = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-overlay-close-button');
				if (btn) btn.click();
			};
			setInterval(skip, 300);
			const css = document.createElement('style');
			css.textContent = '#masthead-ad, #player-ads, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-display-ad-renderer, ytd-promoted-sparkles-web-renderer, ytd-banner-promo-renderer, ytd-statement-banner-renderer, .ytp-ad-overlay-container, .ytp-ad-module, ytd-merch-shelf-renderer, ytd-companion-slot-renderer { display: none !important; }';
			const put = () => (document.head || document.documentElement).appendChild(css);
			if (document.documentElement) put();
			else document.addEventListener('readystatechange', put, { once: true });
		}.toString() + ')(' + JSON.stringify(yt.stub) + ')');
	} catch (e) { /* без этого реклама просто останется */ }
}

// Пароли на обычных сайтах: замечаем отправку формы с паролем и подставляем сохранённое, когда на поле нажимает сам человек
if (location.protocol !== 'problet:' && window === window.top) {
	const isField = (el) => el instanceof HTMLInputElement;
	const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
	const TEXT_TYPES = ['text', 'email', 'tel', ''];

	// Логин — ближайшее перед паролем текстовое поле в той же форме (или на странице)
	function loginFieldFor(pass) {
		const scope = pass.form || document;
		const inputs = [...scope.querySelectorAll('input')];
		const at = inputs.indexOf(pass);
		const before = inputs.slice(0, at).reverse().filter((el) => TEXT_TYPES.includes(el.type) && visible(el) && !el.disabled);
		// В регистрации перед паролем часто стоят имя и фамилия: берём ближайшее поле, похожее на логин, а не на имя
		return before.find((el) => el.type === 'email' || el.type === 'tel' || /username|email/i.test(el.autocomplete) || LOGINISH.test(el.name + ' ' + el.id) && !isPersonName(el))
			|| before.find((el) => !isPersonName(el)) || before[0] || null;
	}

	document.addEventListener('submit', (e) => {
		try {
			const form = e.target;
			if (!(form instanceof HTMLFormElement)) return;
			const passes = [...form.querySelectorAll('input[type=password]')].filter((p) => p.value);
			if (!passes.length) return;
			// В форме регистрации или смены пароля берём последнее поле: там новый пароль
			const pass = passes[passes.length - 1];
			const login = loginFieldFor(pass);
			if (filled && pass.value === filled) return; // подставили мы, сохранять нечего
			ipcRenderer.send('pw:submit', { username: login ? login.value : '', password: pass.value });
		} catch (err) { /* сайт всё равно должен работать */ }
	}, true);

	// Сайты без <form> (поля и кнопка на скриптах): отправкой считаем Enter в поле пароля или нажатие кнопки при заполненном поле
	function reportLoose(pass) {
		try {
			if (!pass || pass.form || !pass.value || (filled && pass.value === filled)) return;
			const login = loginFieldFor(pass);
			ipcRenderer.send('pw:submit', { username: login ? login.value : '', password: pass.value });
		} catch (err) { /* сайт всё равно должен работать */ }
	}
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && e.isTrusted && e.target instanceof HTMLInputElement && e.target.type === 'password') reportLoose(e.target);
	}, true);
	document.addEventListener('click', (e) => {
		if (!e.isTrusted || !(e.target instanceof Element) || !e.target.closest('button, input[type=submit], input[type=button], [role=button]')) return;
		const loose = [...document.querySelectorAll('input[type=password]')].filter((p) => !p.form && p.value && visible(p));
		if (loose.length) reportLoose(loose[loose.length - 1]);
	}, true);

	const setValue = (el, value) => {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
		setter.call(el, value);
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
	};

	let filled = ''; // пароль, который подставили мы: его отправка не повод предлагать сохранение
	let lastField = null;
	// Похоже на логин. Голого name здесь нет: имя и фамилия (firstName, fullname) — не логин, а username ловит user
	const LOGINISH = /user|login|email|e-mail|mail|phone|account|acc|identifier|логин|почт|телефон/i;
	const PERSON_NAME = /(first|last|full|given|family|sur|middle|display|real)[-_ ]?name|^name$|имя|фамил/i;
	const isPersonName = (el) => el.type !== 'email' && el.type !== 'tel' && (PERSON_NAME.test(el.name) || PERSON_NAME.test(el.id) || /name/i.test(el.autocomplete) && !/username/i.test(el.autocomplete));
	const fieldsFor = (el) => {
		const scope = el.form || document;
		const pass = el.type === 'password' ? el : [...scope.querySelectorAll('input[type=password]')].find(visible) || null;
		if (pass && !visible(pass)) return null;
		if (el.type === 'password') return { pass, login: loginFieldFor(pass) };
		if (!TEXT_TYPES.includes(el.type) || !visible(el) || el.disabled) return null;
		if (pass) {
			const login = loginFieldFor(pass);
			if (el === login) return { pass, login };
			// В форме создания аккаунта почта и юзернейм — два разных поля: шаблонные логины предлагаются в любом из них
			const hint2 = el.type + ' ' + el.autocomplete + ' ' + el.name + ' ' + el.id;
			return !isPersonName(el) && (el.type === 'email' || el.type === 'tel' || LOGINISH.test(hint2)) && isSignup({ login: el }) ? { pass, login: el } : null;
		}
		// Вход в два шага: пароля на странице ещё нет, но поле похоже на логин
		const hint = el.type + ' ' + el.autocomplete + ' ' + el.name + ' ' + el.id;
		if (isPersonName(el)) return null;
		return el.type === 'email' || el.type === 'tel' || LOGINISH.test(hint) ? { pass: null, login: el } : null;
	};
	// Форма создания аккаунта: поле нового пароля, два поля пароля или адрес страницы регистрации
	const SIGNUP_URL = /sign.?up|regist|join|create.?(account|user)|new.?account|reg(\/|$|\?)|зарегистр/i;
	const isSignup = (f) => {
		if (!f) return false;
		const scope = (f.login && f.login.form) || document;
		const passes = [...scope.querySelectorAll('input[type=password]')].filter(visible);
		if (passes.some((p) => /new-password/i.test(p.autocomplete))) return true;
		if (passes.length >= 2) return true;
		return SIGNUP_URL.test(location.pathname + location.search + location.hash);
	};
	ipcRenderer.on('pw:fill', (_e, entry) => {
		const f = lastField && document.contains(lastField) && fieldsFor(lastField);
		if (!f) return;
		if (entry.generated) {
			// Придуманный пароль идёт во все поля пароля формы (новый и повтор); сохранить его предложим после отправки, поэтому filled не ставим
			const scope = (f.pass && f.pass.form) || document;
			for (const p of scope.querySelectorAll('input[type=password]')) if (visible(p) && !p.disabled) setValue(p, entry.password);
			return;
		}
		if (f.login && entry.username) setValue(f.login, entry.username);
		if (f.pass && entry.password) {
			setValue(f.pass, entry.password);
			filled = entry.password;
		}
	});
	// Поле одноразового кода: по autocomplete="one-time-code" или по названию. Код карты (CVC) и промокод сюда не попадают
	const OTP_WORD = /(^|[^a-z])(otp|totp|2fa|mfa|tfa)([^a-z]|$)|one.?time|two.?factor|(auth|authentication|authenticator|verification|verify|2.?step)[-_ ]?(code|pin)|одноразов|код (подтверждения|из приложения|аутентификации)/i;
	const isOtp = (el) => {
		if (!['text', 'tel', 'number', 'password', ''].includes(el.type) || !visible(el) || el.disabled || el.readOnly || /cc-csc/i.test(el.autocomplete)) return false;
		if (/one-time-code/i.test(el.autocomplete)) return true;
		return OTP_WORD.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label') || ''].join(' | ').replace(/([a-z])([A-Z])/g, '$1 $2'));
	};
	let otpField = null;
	ipcRenderer.on('pw:fill-otp', (_e, code) => {
		const el = otpField;
		if (!el || !document.contains(el) || !/^\d{6,8}$/.test(code)) return;
		if (el.type === 'password') filled = code; // не предлагать сохранить код как новый пароль
		if (el.maxLength !== 1) return setValue(el, code);
		// Шесть отдельных клеточек: по цифре в каждую
		const cells = [...(el.form || document).querySelectorAll('input')].filter((x) => x.maxLength === 1 && x.type === el.type && visible(x) && !x.disabled);
		if (cells.length === code.length) cells.forEach((x, i) => setValue(x, code[i]));
	});
	const onUserFocus = (e) => {
		const el = e.target;
		if (isField(el) && e.isTrusted && navigator.userActivation.isActive && isOtp(el)) {
			otpField = el;
			ipcRenderer.send('pw:need-otp');
			return;
		}
		// Только настоящее нажатие человека, не скрипт страницы
		const f = isField(el) && e.isTrusted && navigator.userActivation.isActive ? fieldsFor(el) : null;
		if (!f) return;
		lastField = el;
		// Подсказка с шаблонными логинами нужна только на поле логина, а не пароля
		const signup = isSignup(f);
		const email = el.type === 'email' || /e-?mail|почт/i.test(el.autocomplete + ' ' + el.name + ' ' + el.id);
		ipcRenderer.send('pw:need-fill', !!f.pass, el !== f.pass && signup, email ? 'email' : 'user', el === f.pass && signup);
	};
	// click нужен для поля, которое уже в фокусе (например, autofocus): новое focusin тогда не придёт
	document.addEventListener('focusin', onUserFocus, true);
	document.addEventListener('click', onUserFocus, true);
}
