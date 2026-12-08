// Расширения Firefox (WebExtensions) в Problet: манифест v2 переводится в v3, добавляется общий объект browser,
// фоновые скрипты запускаются как сервис-воркер. Поддержка базовая: то, чего в Chromium нет (например, blocking в webRequest), не работает.

const fs = require('fs');
const path = require('path');

const BROWSER_JS = "if (typeof globalThis.browser === 'undefined' && typeof chrome !== 'undefined') globalThis.browser = chrome;\n";
const isHost = (p) => typeof p === 'string' && (p === '<all_urls>' || /^(\*|https?|file|ftp|wss?):\/\//.test(p));
const DROP_PERMISSIONS = new Set(['webRequestBlocking', 'webRequestFilterResponse', 'webRequestFilterResponse.serviceWorkerScript', 'menus', 'menus.overrideContext', 'tabHide', 'theme', 'browserSettings', 'captivePortal', 'dns', 'find', 'geckoProfiler', 'identity.email', 'pkcs11', 'privacy', 'proxy', 'sessions']);

// Адрес на странице Firefox Add-ons → имя дополнения (slug) или ''
function amoSlug(input) {
	const m = /^https:\/\/addons\.mozilla\.org\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?(?:firefox\/)?addon\/([^/?#]+)/i.exec(String(input || '').trim());
	if (!m) return '';
	try {
		return decodeURIComponent(m[1]);
	} catch (e) {
		return '';
	}
}

// Манифест Firefox → манифест Chromium. Возвращает новый объект и пометку, нужен ли фоновый сервис-воркер из scripts
function convertManifest(src) {
	const m = JSON.parse(JSON.stringify(src));
	delete m.browser_specific_settings;
	delete m.applications;
	delete m.browser_action;
	delete m.page_action;
	delete m.sidebar_action;
	delete m.chrome_settings_overrides;
	delete m.chrome_url_overrides;
	delete m.theme;
	if (m.manifest_version === 2) {
		m.manifest_version = 3;
		const act = src.action || src.browser_action || src.page_action;
		if (act) m.action = act;
		const perms = [];
		const hosts = Array.isArray(m.host_permissions) ? m.host_permissions.slice() : [];
		for (const p of Array.isArray(m.permissions) ? m.permissions : []) {
			if (isHost(p)) hosts.push(p);
			else if (typeof p === 'string' && !DROP_PERMISSIONS.has(p)) perms.push(p);
		}
		for (const p of Array.isArray(m.optional_permissions) ? m.optional_permissions : []) if (isHost(p)) hosts.push(p);
		delete m.optional_permissions;
		m.permissions = perms;
		if (hosts.length) m.host_permissions = [...new Set(hosts)];
		if (Array.isArray(m.web_accessible_resources) && typeof m.web_accessible_resources[0] === 'string') {
			m.web_accessible_resources = [{ resources: m.web_accessible_resources, matches: ['<all_urls>'] }];
		}
		if (typeof m.content_security_policy === 'string') delete m.content_security_policy;
	} else {
		if (Array.isArray(m.permissions)) m.permissions = m.permissions.filter((p) => !DROP_PERMISSIONS.has(p));
	}
	m.permissions = (m.permissions || []).filter((p) => !isHost(p));
	return m;
}

function htmlFiles(dir, out = [], depth = 0) {
	if (depth > 6 || out.length > 200) return out;
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) htmlFiles(p, out, depth + 1);
		else if (/\.html?$/i.test(e.name)) out.push(p);
	}
	return out;
}

// Перерабатывает распакованное дополнение Firefox на месте. Возвращает список того, что не удалось перенести
function patchDir(dir) {
	const mf = path.join(dir, 'manifest.json');
	const src = JSON.parse(fs.readFileSync(mf, 'utf8'));
	const notes = [];
	const m = convertManifest(src);
	fs.writeFileSync(path.join(dir, 'problet-browser.js'), BROWSER_JS);
	for (const cs of Array.isArray(m.content_scripts) ? m.content_scripts : []) {
		if (Array.isArray(cs.js) && cs.js.length) cs.js = ['problet-browser.js', ...cs.js];
	}
	const bg = src.background;
	delete m.background;
	if (bg && Array.isArray(bg.scripts) && bg.scripts.length) {
		const code = 'importScripts(' + ['problet-browser.js', ...bg.scripts].map((s) => JSON.stringify(String(s).replace(/^\/+/, ''))).join(', ') + ');\n';
		fs.writeFileSync(path.join(dir, 'problet-fx-sw.js'), code);
		m.background = { service_worker: 'problet-fx-sw.js' };
	} else if (bg && bg.service_worker) {
		m.background = { service_worker: bg.service_worker };
	} else if (bg && bg.page) {
		notes.push('фоновая страница');
	}
	for (const f of htmlFiles(dir)) {
		let h = fs.readFileSync(f, 'utf8');
		if (h.includes('problet-browser.js')) continue;
		const tag = '<script src="/problet-browser.js"></script>';
		h = /<head[^>]*>/i.test(h) ? h.replace(/<head[^>]*>/i, (x) => x + tag) : tag + h;
		fs.writeFileSync(f, h);
	}
	fs.writeFileSync(mf, JSON.stringify(m, null, '\t'));
	return notes;
}

// Дополнение Firefox, если в манифесте есть его признаки
function isFirefox(m) {
	return !!(m && (m.browser_specific_settings || m.applications || (m.background && Array.isArray(m.background.scripts) && !m.background.service_worker) || m.browser_action || m.page_action));
}

module.exports = { amoSlug, convertManifest, patchDir, isFirefox };
