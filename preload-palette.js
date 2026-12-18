const { contextBridge, ipcRenderer } = require('electron');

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
watchTheme();

contextBridge.exposeInMainWorld('problet', {
	query: (text) => ipcRenderer.send('palette:query', String(text)),
	pick: (key) => ipcRenderer.send('palette:pick', String(key)),
	close: (refocus) => ipcRenderer.send('palette:close', refocus !== false),
	resize: (h) => ipcRenderer.send('palette:size', Number(h) || 0),
	onOpen: (cb) => ipcRenderer.on('palette:open', () => cb()),
	onResults: (cb) => ipcRenderer.on('palette:results', (_e, r) => cb(r)),
});
