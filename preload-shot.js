const { contextBridge, ipcRenderer } = require('electron');

function applyTheme(t) {
	const root = document.documentElement;
	if (!root) return;
	root.dataset.theme = t.dark ? 'dark' : 'light';
	root.dataset.lang = t.lang === 'en' ? 'en' : 'ru'; // язык интерфейса: по нему pages/i18n.js переводит надписи
	root.style.setProperty('--accent', t.accent);
	for (const [k, v] of Object.entries(t.vars || {})) root.style.setProperty(k, v); // оттенок фона и контраст
}
const theme = ipcRenderer.sendSync('theme:get');
if (document.documentElement) applyTheme(theme);
else new MutationObserver((_m, obs) => { if (document.documentElement) { obs.disconnect(); applyTheme(theme); } }).observe(document, { childList: true });

contextBridge.exposeInMainWorld('problet', {
	onImage: (cb) => ipcRenderer.on('shot:image', (_e, png) => cb(png)),
	onCopied: (cb) => ipcRenderer.on('shot:copied', () => cb()),
	ready: () => ipcRenderer.send('shot:ready'),
	done: (png) => ipcRenderer.send('shot:done', png),
	cancel: () => ipcRenderer.send('shot:cancel'),
});
