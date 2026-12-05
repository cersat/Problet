// Сеть и приватность: DNS через HTTPS, прокси, Global Privacy Control, политика Referer, блокировка сторонних кук и очистка данных при выходе.
// Заголовки правятся в тех же обработчиках запросов и ответов, что и маскировка (main.js, cache.js)
'use strict';

const DOH = {
	cloudflare: 'https://cloudflare-dns.com/dns-query',
	google: 'https://dns.google/dns-query',
	quad9: 'https://dns.quad9.net/dns-query',
};

// Серверы DNS через HTTPS для текущих настроек; пустой список — обычный DNS
function dohServers(s) {
	if (s.doh === 'custom') return s.dohUrl ? [s.dohUrl] : [];
	return DOH[s.doh] ? [DOH[s.doh]] : [];
}

function applyDns(s) {
	const servers = dohServers(s);
	// Режим secure без отката на обычный DNS: иначе при сбое сервера имена тихо уходили бы провайдеру
	require('electron').app.configureHostResolver(servers.length ? { secureDnsMode: 'secure', secureDnsServers: servers } : { secureDnsMode: 'off' });
}

// Настройки прокси для сессии: system — как в системе, manual — свой, off — напрямую
function proxyConfig(s) {
	if (s.proxyMode === 'off') return { mode: 'direct' };
	if (s.proxyMode === 'manual' && s.proxyHost && s.proxyPort) {
		const host = s.proxyHost.includes(':') && !s.proxyHost.startsWith('[') ? '[' + s.proxyHost + ']' : s.proxyHost;
		return { mode: 'fixed_servers', proxyRules: (s.proxyType === 'socks5' ? 'socks5://' : 'http://') + host + ':' + s.proxyPort, proxyBypassRules: '<local>' };
	}
	return { mode: 'system' };
}

async function applyProxy(sessions, s) {
	const cfg = proxyConfig(s);
	await Promise.all(sessions.map((ses) => ses.setProxy(cfg).catch(() => {})));
}

// «Сайт» по приближённому правилу: два последних звена имени, а для co.uk, com.au и подобных — три
const SECOND = /^(co|com|org|net|gov|edu|ac|or|ne)$/;
function siteOf(host) {
	const h = String(host).toLowerCase().replace(/\.$/, '');
	if (/^[\d.]+$/.test(h) || h.includes(':')) return h;
	const p = h.split('.');
	if (p.length <= 2) return h;
	if (p[p.length - 1].length === 2 && SECOND.test(p[p.length - 2])) return p.slice(-3).join('.');
	return p.slice(-2).join('.');
}

// Адрес страницы, с которой идёт запрос; пусто — запрос не со страницы (расширения, служебные)
function topHost(details) {
	try {
		const wc = details.webContents;
		if (wc && !wc.isDestroyed()) {
			const u = new URL(wc.getURL());
			if (/^https?:$/.test(u.protocol)) return u.hostname;
		}
	} catch (e) { /* адрес не разобрался */ }
	return '';
}

function isThirdParty(details) {
	if (details.resourceType === 'mainFrame') return false;
	try {
		const top = topHost(details);
		return !!top && siteOf(top) !== siteOf(new URL(details.url).hostname);
	} catch (e) {
		return false;
	}
}

const blocksCookies = (s, incognito) => s.thirdCookies === 'block' || (s.thirdCookies === 'incognito' && incognito);

function findKey(headers, name) {
	return Object.keys(headers).find((k) => k.toLowerCase() === name);
}

// Заголовки запроса: Global Privacy Control, политика Referer, куки сторонних запросов
function requestHeaders(details, headers, s, incognito) {
	if (s.gpc) headers['Sec-GPC'] = '1';
	if (s.referrer !== 'default') {
		const key = findKey(headers, 'referer');
		if (key) {
			try {
				const ref = new URL(headers[key]);
				if (siteOf(ref.hostname) !== siteOf(new URL(details.url).hostname)) {
					if (s.referrer === 'none') delete headers[key];
					else headers[key] = ref.origin + '/';
				}
			} catch (e) { /* адрес не разобрался — оставляем как есть */ }
		}
	}
	if (blocksCookies(s, incognito) && isThirdParty(details)) {
		const key = findKey(headers, 'cookie');
		if (key) delete headers[key];
	}
	return headers;
}

// Заголовки ответа: сторонний запрос не может поставить куку. Возвращает true, если заголовки изменены
function responseHeaders(details, headers, s, incognito) {
	if (!blocksCookies(s, incognito) || !isThirdParty(details)) return false;
	const key = findKey(headers, 'set-cookie');
	if (!key) return false;
	delete headers[key];
	return true;
}

// Что стереть при выходе; выполняется один раз перед закрытием
async function clearOnExit(s, sessions, store) {
	const storages = [];
	if (s.clearExitCookies) storages.push('cookies');
	if (s.clearExitSites) storages.push('filesystem', 'indexdb', 'localstorage', 'shadercache', 'websql', 'serviceworkers', 'cachestorage');
	for (const ses of sessions) {
		if (storages.length) await ses.clearStorageData({ storages }).catch(() => {});
		if (s.clearExitCache) await ses.clearCache().catch(() => {});
	}
	if (s.clearExitHistory) store.clearVisits();
}

const needsClear = (s) => !!(s.clearExitCookies || s.clearExitCache || s.clearExitHistory || s.clearExitSites);

module.exports = { applyDns, applyProxy, proxyConfig, dohServers, siteOf, isThirdParty, requestHeaders, responseHeaders, clearOnExit, needsClear };
