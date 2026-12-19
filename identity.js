// «Маскироваться под браузер», «Скрывать метаданные системы» и Do Not Track.
// Меняем: заголовок User-Agent, заголовки Sec-CH-UA*, а для страниц ещё navigator.userAgentData и несколько полей navigator (см. preload-page.js).
// Маскировка отвечает только за то, каким браузером представляться; система и железо — отдельная настройка hide

const PROFILES = ['chrome', 'problet', 'firefox'];

const platform = {
	linux: { ua: 'X11; Linux x86_64', name: 'Linux' },
	win32: { ua: 'Windows NT 10.0; Win64; x64', name: 'Windows' },
	darwin: { ua: 'Macintosh; Intel Mac OS X 10_15_7', name: 'macOS' },
}[process.platform] || { ua: 'X11; Linux x86_64', name: 'Linux' };

// Chrome: версия настоящего движка (Chromium из Electron), поэтому заявленное совпадает с реальным.
// Firefox: актуальная стабильная версия, движок при этом всё равно Chromium
const CHROME_FULL = /^\d+\.\d+\.\d+\.\d+$/.test(process.versions.chrome || '') ? process.versions.chrome : '156.0.0.0';
const FIREFOX = '159.0';
const chromeFull = CHROME_FULL;
const chromeMajor = chromeFull.split('.')[0];
// Бренд-«шум» (GREASE) и порядок брендов — как их выводит сам Chromium из своей версии. Тогда Sec-CH-UA и navigator.userAgentData
// совпадают с тем, что видят рамки чужих сайтов и воркеры (туда подмена не доходит), а проверки вроде Cloudflare не находят расхождений
const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const GREASE_VERSIONS = ['8', '99', '24'];
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const seed = Number(chromeMajor) || 0;
const GREASE = { brand: 'Not' + GREASE_CHARS[seed % 11] + 'A' + GREASE_CHARS[(seed + 1) % 11] + 'Brand', version: GREASE_VERSIONS[seed % 3] };
// Список из трёх брендов: шум, Chromium и свой бренд — в порядке Chromium для этой версии
function ordered(grease, chromium, own) {
	const list = [];
	const order = ORDERS[seed % 6];
	list[order[0]] = grease;
	list[order[1]] = chromium;
	list[order[2]] = own;
	return list;
}
const brandsWith = (name, version) => ordered(GREASE, { brand: 'Chromium', version: chromeMajor }, { brand: name, version });
const fullBrandsWith = (name, version) => ordered({ brand: GREASE.brand, version: GREASE.version + '.0.0.0' }, { brand: 'Chromium', version: chromeFull }, { brand: name, version });

const fmt = (list) => list.map((b) => '"' + b.brand + '";v="' + b.version + '"').join(', ');

// appVersion передаём снаружи, чтобы не тянуть electron в тесты
// plain: для сайтов-определителей браузера — в строке только Problet (без Chrome и движка).
// hide: «Скрывать метаданные системы» — вместо настоящей системы и железа у всех одно и то же, самое частое: Windows 10, x64.
// Совсем пустые значения не годятся: без системы в строке Google и другие сайты отдают упрощённую «старую» версию
const COMMON = { ua: 'Windows NT 10.0; Win64; x64', name: 'Windows' };
function build(kind, appVersion, plain, hide) {
	const appMajor = String(appVersion || '0').split('.')[0];
	const sysUa = hide ? COMMON.ua : platform.ua;
	const sys = '(' + sysUa + ') ';
	const platformName = hide ? COMMON.name : platform.name;
	const chromeUa = 'Mozilla/5.0 ' + sys + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + chromeMajor + '.0.0.0 Safari/537.36';
	if (kind === 'firefox') {
		const ff = FIREFOX;
		const os = hide ? COMMON.ua : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : platform.ua;
		return {
			kind,
			userAgent: 'Mozilla/5.0 (' + os + '; rv:' + ff + ') Gecko/20100101 Firefox/' + ff,
			brands: null, // у Firefox нет Client Hints
			fullBrands: null,
			platform: platformName,
			full: ff,
			hide: !!hide,
		};
	}
	if (kind === 'chrome') {
		return {
			kind,
			userAgent: chromeUa,
			brands: brandsWith('Google Chrome', chromeMajor),
			fullBrands: fullBrandsWith('Google Chrome', chromeFull),
			platform: platformName,
			full: chromeFull,
			hide: !!hide,
		};
	}
	if (plain) {
		return {
			kind: 'problet',
			userAgent: 'Problet/' + (appVersion || '0'),
			brands: [{ brand: 'Problet', version: appMajor }],
			fullBrands: [{ brand: 'Problet', version: appVersion || '0' }],
			platform: platformName,
			full: appVersion || '0',
			plain: true,
			hide: !!hide,
		};
	}
	return {
		kind: 'problet',
		userAgent: chromeUa + ' Problet/' + (appVersion || '0'),
		brands: brandsWith('Problet', appMajor),
		fullBrands: fullBrandsWith('Problet', appVersion || '0'),
		platform: platformName,
		full: chromeFull,
		hide: !!hide,
	};
}

// Client Hints при «Скрывать метаданные системы»: самые частые значения, а не настоящие
const HIDDEN_CH = { 'sec-ch-ua-platform': '"Windows"', 'sec-ch-ua-platform-version': '"10.0.0"', 'sec-ch-ua-arch': '"x86"', 'sec-ch-ua-bitness': '"64"', 'sec-ch-ua-model': '""', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-wow64': '?0' };

// Подменяет заголовки запроса (headers изменяется на месте).
// nativeBrands: запрос из рамки чужого сайта или воркера — там navigator.userAgentData настоящий, поэтому бренды в Sec-CH-UA тоже оставляем настоящими
function applyHeaders(headers, profile, dnt, nativeBrands) {
	for (const key of Object.keys(headers)) {
		const l = key.toLowerCase();
		if (l === 'user-agent') {
			headers[key] = profile.userAgent;
		} else if (l.startsWith('sec-ch-ua')) {
			if (!profile.brands) delete headers[key];
			else if (profile.hide && HIDDEN_CH[l] !== undefined) headers[key] = HIDDEN_CH[l]; // система и железо — одинаковые у всех
			else if (profile.hide && !['sec-ch-ua', 'sec-ch-ua-full-version-list', 'sec-ch-ua-full-version'].includes(l)) delete headers[key];
			else if (nativeBrands) continue;
			else if (l === 'sec-ch-ua') headers[key] = fmt(profile.brands);
			else if (l === 'sec-ch-ua-full-version-list') headers[key] = fmt(profile.fullBrands);
			else if (l === 'sec-ch-ua-full-version') headers[key] = '"' + profile.full + '"';
		}
	}
	if (dnt) headers.DNT = '1';
	return headers;
}

// Что страница увидит в navigator (preload подставляет это в основной мир)
function pagePayload(profile, dnt, gpc) {
	return { kind: profile.kind, brands: profile.brands, fullBrands: profile.fullBrands, platform: profile.platform, full: profile.full, dnt: !!dnt, gpc: !!gpc, userAgent: profile.plain || profile.hide ? profile.userAgent : null, hide: !!profile.hide };
}

module.exports = { PROFILES, build, applyHeaders, pagePayload, fmt };
