// Хранилище: настройки, закладки, папки, история поиска. Всё лежит в одном data.json

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ACCENTS, HEX, TINTS, CONTRASTS, UI_SCALES, ICON_WEIGHTS, PRESETS } = require('./theme');
const accel = require('./pages/accel');
const containerSites = require('./containersites');
const permissions = require('./permissions');

// Папка «Скрытые»: есть всегда, не удаляется, её закладок нет на панели закладок и новой вкладке
const HIDDEN_FOLDER = 'hidden';

const ENGINES = {
	duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
	google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
	brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
	bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
	yandex: { name: 'Яндекс', url: 'https://yandex.com/search/?text=%s' },
};
// Префиксы поисковиков: «w кошки» ищет в Википедии. Ключ — слово до пробела
const DEFAULT_KEYWORDS = [
	{ key: 'g', name: 'Google', url: 'https://www.google.com/search?q=%s' },
	{ key: 'd', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
	{ key: 'y', name: 'Яндекс', url: 'https://yandex.com/search/?text=%s' },
	{ key: 'w', name: 'Википедия', url: 'https://ru.wikipedia.org/w/index.php?search=%s' },
	{ key: 'yt', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
	{ key: 'gh', name: 'GitHub', url: 'https://github.com/search?q=%s' },
	{ key: 'map', name: 'Карты', url: 'https://www.openstreetmap.org/search?query=%s' },
	{ key: 'tr', name: 'Переводчик', url: 'https://translate.google.com/?sl=auto&tl=ru&text=%s' },
];
const KEYWORD_RE = /^[\p{L}\p{N}!.-]{1,12}$/u;
const KEYWORDS_LIMIT = 50;
// Сколько дней хранить историю посещений; 0 — всегда
const HISTORY_KEEP = ['0', '365', '180', '90', '30', '7'];

// Панель вкладок можно растянуть до двойного размера; вкладки в два слоя — когда она растянута хотя бы настолько
const TWO_ROWS_MIN = 1.8;

// Стрелки «назад» и «вперёд» (в панели, в настройках перемещения кнопок)
const ARROWS = require('./pages/icons').ARROWS; // наборы стрелок «назад/вперёд» (SVG)

// Панели в порядке сверху вниз; page — окно со страницей. Всё, что выше page, находится над страницей, ниже — под ней
const PANELS = ['tabs', 'toolbar', 'bmbar', 'extra', 'side']; // extra — четвёртая панель: пока на ней нет кнопок, её не видно; side — боковая панель (вертикальная), её порядок среди остальных не задаётся
const DEFAULT_ORDER = ['tabs', 'toolbar', 'bmbar', 'extra', 'page'];
// Кнопки на панелях. m:… — главный элемент панели (вкладки, адресная строка, закладки): его можно двигать по панели, но нельзя убрать или переселить на другую панель
const MAIN_OF = { 'm:tabs': 'tabs', 'm:address': 'toolbar', 'm:bookmarks': 'bmbar' };
// x:<id расширения> — кнопка расширения, у каждого своя
const EXT_BTN = /^x:([a-p]{32}|@[a-z0-9][a-z0-9-]{0,39})$/; // расширение Chrome или @аддон Problet
// Кнопок нет «скрытых»: что на панели, то и есть, остальные добавляются из меню. Одна на окно — пока их нельзя размножить (у них свой элемент в окне)
const BTN_SINGLE = ['spaces', 'winctl', 'update'];
// Остальные можно ставить по несколько раз: первая зовётся по имени типа, копии — тип~номер (clock~2)
// flex — переменный промежуток (занимает свободное место), gap — промежуток в одну кнопку, text — надпись, icon — значок без действия
const BTN_MULTI = ['newtab', 'back', 'forward', 'reload', 'translate', 'darkpage', 'clock', 'date', 'chars', 'bookmarks', 'passwords', 'notepad', 'calc', 'terminal', 'qr', 'share', 'webpanels', 'history', 'downloads', 'settings', 'flex', 'gap', 'text', 'icon', 'winclose'];
// Копий до 99; кнопку «Закрыть окно» можно ставить сколько угодно раз: у неё номер копии любой и она не считается в предел панели
const BTN_UNLIMITED = ['winclose'];
const BTN_COPY = /^([a-z]+)~([2-9]|[1-9]\d+)$/;
const PANEL_LIMIT = 80; // кнопок на одной панели не больше
// Прежние переменные промежутки sp1–sp5 стали промежутками flex
const LEGACY_SP = { sp1: 'flex', sp2: 'flex~2', sp3: 'flex~3', sp4: 'flex~4', sp5: 'flex~5' };
function btnType(id) {
	const m = BTN_COPY.exec(id);
	return m && (m[2].length <= 2 || BTN_UNLIMITED.includes(m[1])) ? m[1] : id;
}
function validBtn(id, key, customIds) {
	if (Object.hasOwn(MAIN_OF, id)) return MAIN_OF[id] === key;
	if (customIds.includes(id) || EXT_BTN.test(id)) return true;
	return BTN_SINGLE.includes(id) || BTN_MULTI.includes(btnType(id));
}
function defaultButtons() {
	return {
		tabs: ['spaces', 'm:tabs', 'newtab', 'flex', 'winctl'],
		toolbar: ['back', 'forward', 'reload', 'm:address', 'update', 'chars', 'bookmarks', 'passwords', 'history', 'downloads', 'settings'],
		bmbar: ['m:bookmarks', 'flex~2'],
		extra: [],
		side: [],
	};
}
// Расположение по умолчанию в версиях со скрытыми кнопками: по нему возвращаются кнопки, которых в старом файле нет нигде
const LEGACY_DEFAULT = { tabs: ['spaces', 'm:tabs', 'newtab', 'flex', 'winctl'], toolbar: ['back', 'forward', 'reload', 'm:address', 'update', 'chars', 'bookmarks', 'passwords', 'history', 'downloads', 'settings'], bmbar: ['m:bookmarks', 'flex~3'] };

// Свои кнопки: название, значок и действие (адрес, скрипт на странице или команда браузера)
const CUSTOM_LIMIT = 20;
const CUSTOM_TYPES = ['url', 'script', 'action'];
// Память о положении кнопок: порядок на панели с учётом тех, кого там сейчас нет (они остаются на своих местах)
function cleanMemory(raw) {
	const out = { tabs: [], toolbar: [], bmbar: [], extra: [], side: [] };
	const r = raw && typeof raw === 'object' ? raw : {};
	for (const key of PANELS) {
		for (const id of Array.isArray(r[key]) ? r[key] : []) {
			if (typeof id === 'string' && id.length <= 60 && !out[key].includes(id)) out[key].push(id);
			if (out[key].length >= 200) break;
		}
	}
	return out;
}

// Вливает текущий порядок panel в память: кого нет в списке, тот остаётся после своей прежней соседки
function mergeMemory(old, list) {
	const out = [...list];
	for (let i = 0; i < old.length; i++) {
		const id = old[i];
		if (out.includes(id)) continue;
		let at = 0;
		for (let j = i - 1; j >= 0; j--) {
			const k = out.indexOf(old[j]);
			if (k >= 0) {
				at = k + 1;
				break;
			}
		}
		out.splice(at, 0, id);
	}
	return out;
}

// Шаблонные логины: до 20 непустых строк без повторов, каждая до 100 знаков
function cleanLogins(raw) {
	const out = [];
	for (const v of Array.isArray(raw) ? raw : []) {
		const s = typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100) : '';
		if (s && !out.includes(s)) out.push(s);
		if (out.length >= 20) break;
	}
	return out;
}

function cleanCustom(raw) {
	const out = [];
	const used = new Set();
	for (const c of Array.isArray(raw) ? raw.slice(0, CUSTOM_LIMIT) : []) {
		if (!c || typeof c !== 'object' || !CUSTOM_TYPES.includes(c.type)) continue;
		const id = typeof c.id === 'string' && /^cb:[a-z0-9]{6,16}$/.test(c.id) && !used.has(c.id) ? c.id : '';
		if (!id) continue;
		let value = '';
		if (c.type === 'url') value = cleanUrl(c.value);
		else if (c.type === 'script') value = str(c.value, 20000).trim();
		else value = accel.ACTIONS.some((a) => a.id === c.value) ? c.value : '';
		if (!value) continue;
		used.add(id);
		const name = str(c.name, 40).trim() || 'Кнопка';
		out.push({ id, name, icon: str(c.icon, 4).trim() || name[0].toUpperCase(), svg: cleanCustomIcon(c.svg), type: c.type, value, newTab: c.type === 'url' && c.newTab === true });
	}
	return out;
}

// Контейнеры вкладок: id — только латиница и цифры (из него имя хранилища persist:container-id)
const CONTAINER_COLORS = ['blue', 'turquoise', 'green', 'yellow', 'orange', 'red', 'pink', 'purple'];
const CONTAINER_LIMIT = 20;
function cleanContainers(raw) {
	const out = [];
	const used = new Set();
	for (const c of Array.isArray(raw) ? raw.slice(0, CONTAINER_LIMIT) : []) {
		if (!c || typeof c !== 'object') continue;
		const id = typeof c.id === 'string' && /^[a-z0-9]{4,16}$/.test(c.id) && !used.has(c.id) ? c.id : '';
		const name = str(c.name, 40).trim();
		if (!id || !name) continue;
		used.add(id);
		out.push({ id, name, color: CONTAINER_COLORS.includes(c.color) ? c.color : 'blue' });
	}
	return out;
}

// Веб-панели: сайт в узкой панели рядом со страницей. Только http и https
const WEBPANEL_LIMIT = 20;
function cleanWebPanels(raw) {
	const out = [];
	const used = new Set();
	for (const w of Array.isArray(raw) ? raw.slice(0, WEBPANEL_LIMIT) : []) {
		if (!w || typeof w !== 'object') continue;
		const id = typeof w.id === 'string' && /^[a-z0-9]{4,16}$/.test(w.id) && !used.has(w.id) ? w.id : '';
		const url = cleanUrl(w.url);
		if (!id || !/^https?:/i.test(url)) continue;
		used.add(id);
		out.push({ id, url, title: str(w.title, 60).trim() });
	}
	return out;
}

// Порядок панелей: перестановка из tabs, toolbar, bmbar, extra, page; что угодно другое — порядок по умолчанию.
// Порядок из старых версий (без четвёртой панели) сохраняется: extra встаёт сразу после панели закладок
function cleanOrder(raw) {
	const old = DEFAULT_ORDER.filter((k) => k !== 'extra');
	if (Array.isArray(raw) && raw.length === old.length && old.every((k) => raw.includes(k))) {
		const next = [...raw];
		next.splice(next.indexOf('bmbar') + 1, 0, 'extra');
		return next;
	}
	if (Array.isArray(raw) && raw.length === DEFAULT_ORDER.length && DEFAULT_ORDER.every((k) => raw.includes(k))) return [...raw];
	return [...DEFAULT_ORDER];
}

// Настройки отдельных кнопок (карточки кнопок в «Панелях»): для каждой кнопки — свои ключи с проверкой и значением по умолчанию
const DATE_FORMATS = ['short', 'day', 'long', 'full'];
// Часовой пояс для часов: пусто (местное время) или смещение от UTC: +4, -3:30, UTC+5:45, UTC или 0 (нулевое смещение)
function cleanTz(v) {
	const raw = String(v == null ? '' : v).trim();
	const s = raw.replace(/^(utc|gmt)\s*/i, '').replace('−', '-');
	if (!s) return raw ? '+0' : ''; // «UTC» без смещения — это UTC+0, а не местное время; пусто — местное
	const m = /^([+-]?)(\d{1,2})(?::(\d{2}))?$/.exec(s);
	if (!m) return null;
	const h = Number(m[2]);
	const min = m[3] ? Number(m[3]) : 0;
	const total = (m[1] === '-' ? -1 : 1) * (h * 60 + min);
	if (min >= 60 || total < -12 * 60 || total > 14 * 60) return null;
	return (total < 0 ? '-' : '+') + Math.floor(Math.abs(total) / 60) + (min ? ':' + String(min).padStart(2, '0') : '');
}
// Кнопки окна: вид, порядок (system — как в системе, иначе порядок перечислением) и размер в процентах
const WIN_STYLES = ['system', 'problet', 'circles', 'flat'];
const WIN_ORDERS = ['system', 'min,max,close', 'close,min,max', 'min,close,max', 'max,min,close', 'max,close,min', 'close,max,min'];
function cleanWinSize(v) {
	const n = Math.round(Number(v));
	return String(v).trim() !== '' && Number.isFinite(n) && n >= 50 && n <= 200 ? n : null;
}
// Надпись кнопки «Текст»: до 60 знаков, не пустая
function cleanBtnText(v) {
	const t = typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) : '';
	return t || null;
}
// Рисунок кнопки «Значок»: svg-картинка или пусто (тогда стоит значок по умолчанию)
function cleanBtnSvg(v) {
	return typeof v === 'string' && (v === '' || cleanCustomIcon(v)) ? v : null;
}
const BTN_OPTIONS = {
	winctl: { style: ['system', WIN_STYLES], order: ['system', WIN_ORDERS], size: [100, cleanWinSize] },
	darkpage: { remember: [false, 'bool'] },
	clock: { ampm: [false, 'bool'], seconds: [false, 'bool'], tz: ['', cleanTz] },
	date: { calendar: [false, 'bool'], format: ['short', DATE_FORMATS] },
	downloads: { highlight: [false, 'bool'], count: [false, 'bool'] },
	reload: { hard: [false, 'bool'] },
	newtab: { incognito: [false, 'bool'] },
	chars: { names: [false, 'bool'], keep: [false, 'bool'] },
	text: { text: ['Текст', cleanBtnText] },
	icon: { svg: ['', cleanBtnSvg] },
};
// У этих кнопок настройки у каждой копии свои (они действуют только в окне панелей); у остальных — общие на тип
const BTN_OWN_OPTIONS = ['clock', 'date', 'text', 'icon'];
// Настройки нужны у каждого типа и у копий из layout (clock~2), если у типа они свои
function cleanBtnOptions(raw, strict, layout) {
	const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
	const ids = Object.keys(BTN_OPTIONS);
	if (layout) for (const key of PANELS) for (const id of layout[key] || []) if (BTN_COPY.test(id) && BTN_OWN_OPTIONS.includes(btnType(id)) && !ids.includes(id)) ids.push(id);
	const out = {};
	for (const id of ids) {
		const type = btnType(id);
		const src = r[id] && typeof r[id] === 'object' ? r[id] : {};
		out[id] = {};
		for (const [k, [def, rule]] of Object.entries(BTN_OPTIONS[type])) {
			let v = def;
			if (src[k] !== undefined) {
				const ok = rule === 'bool' ? typeof src[k] === 'boolean' : Array.isArray(rule) ? rule.includes(src[k]) : rule(src[k]) !== null;
				if (ok) v = typeof rule === 'function' ? rule(src[k]) : src[k];
				else if (strict) throw new Error(type === 'clock' && k === 'tz' ? 'Часовой пояс пишется как смещение от UTC: +4, -3:30, UTC+5:45' : type === 'winctl' && k === 'size' ? 'Размер кнопок окна: число от 50 до 200 процентов' : type === 'text' ? 'Надпись кнопки: от 1 до 60 знаков' : 'Некорректная настройка кнопки');
			}
			out[id][k] = v;
		}
	}
	return out;
}
// Кнопки расширений, убранные с панелей: сами они сюда не возвращаются, пока их не добавят из меню
function cleanExtOff(raw) {
	const out = [];
	for (const id of Array.isArray(raw) ? raw : []) {
		if (typeof id === 'string' && EXT_BTN.test(id) && !out.includes(id)) out.push(id);
		if (out.length >= 200) break;
	}
	return out;
}
// Сайты, где пользователь включил тёмную тему страницы (для «запоминать между перезагрузками»)
function cleanHosts(raw) {
	const out = [];
	for (const h of Array.isArray(raw) ? raw : []) {
		const s = String(h || '').toLowerCase().trim();
		if (/^[a-z0-9.-]{1,253}$/.test(s) && !out.includes(s)) out.push(s);
		if (out.length >= 2000) break;
	}
	return out;
}

// Расположение кнопок: каждая кнопка ровно на одной панели, главные элементы на своих панелях
function cleanButtons(raw, customIds = []) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const out = { tabs: [], toolbar: [], bmbar: [], extra: [], side: [] };
	const seen = new Set();
	for (const key of PANELS) {
		if (!Array.isArray(r[key])) continue;
		let counted = 0;
		for (let id of r[key]) {
			if (typeof id !== 'string') continue;
			if (Object.hasOwn(LEGACY_SP, id)) id = LEGACY_SP[id];
			const free = BTN_UNLIMITED.includes(btnType(id));
			if (seen.has(id) || !validBtn(id, key, customIds) || (!free && counted >= PANEL_LIMIT)) continue;
			if (!free) counted++;
			seen.add(id);
			out[key].push(id);
		}
	}
	for (const [id, key] of Object.entries(MAIN_OF)) {
		if (seen.has(id)) continue;
		seen.add(id);
		out[key].unshift(id);
	}
	// Файл из версии со скрытыми кнопками: скрытые теперь просто убраны, а те, кого не было нигде, встают на прежнее место по умолчанию
	if (Array.isArray(r.hidden)) {
		for (const id of r.hidden) if (typeof id === 'string') seen.add(Object.hasOwn(LEGACY_SP, id) ? LEGACY_SP[id] : id);
		for (const key of Object.keys(LEGACY_DEFAULT)) {
			LEGACY_DEFAULT[key].forEach((id, i) => {
				if (seen.has(id)) return;
				seen.add(id);
				for (let j = i - 1; j >= 0; j--) {
					const at = out[key].indexOf(LEGACY_DEFAULT[key][j]);
					if (at >= 0) {
						out[key].splice(at + 1, 0, id);
						return;
					}
				}
				out[key].push(id);
			});
		}
	}
	for (const id of customIds) if (!seen.has(id)) out.toolbar.push(id); // новая своя кнопка встаёт в конец панели инструментов
	return out;
}

const DEFAULT_SPACE = 'main';
const SPACES_LIMIT = 30;
const HISTORY_LIMIT = 500;
const BOOKMARKS_LIMIT = 50000;
const VISITS_LIMIT = 5000;
const DOWNLOADS_LIMIT = 200;
const VISIT_PROTOCOLS = /^(https?|file|gemini|gopher|sernet):/i;
const ALLOWED_PROTOCOLS = ['http:', 'https:', 'file:', 'problet:', 'gemini:', 'gopher:', 'sernet:'];
const BAD_URL = 'Некорректный адрес. Допустимы http://, https:// и file://';

// Остальные настройки проверяются по схеме: переключатели и списки допустимых значений
const SETTING_DEFAULTS = {
	engine: 'duckduckgo',
	customTemplate: '',
	showUrlInTabs: false,
	showTabIcons: true,
	startup: 'newtab',
	startupUrl: '',
	tabOverflow: 'shrink',
	settingsAsTab: true,
	darkTheme: true,
	accent: 'default', // имя готового цвета или свой цвет #rrggbb
	bgTint: 'neutral',
	contrast: 'normal',
	uiScale: 100, // масштаб панелей и окошек браузера, %
	iconWeight: 'medium', // толщина линий у значков браузера: thin, medium, thick
	themePresets: [], // свои наборы тем
	cacheKeep: 'always',
	cacheIcons: true,
	cachePages: true,
	cacheImages: true,
	cacheFonts: true,
	cacheMedia: true, // видео и звук
	cacheScripts: true,
	cacheDir: '', // папка кеша; пустая — стандартная, меняется после перезапуска
	askDownload: false,
	saveHistory: true,
	adblock: false, // блокировать рекламу
	blockTrackers: false, // блокировать трекеры
	adblockYoutube: true,
	adblockStub: true,
	hideCookieBanners: false,
	calcSuggest: true,
	searchSuggest: true,
	engineSuggest: false, // подсказки поисковика: каждая набранная буква уходит поисковику, поэтому по умолчанию выключено
	suggestCount: '7',
	searchKeywords: DEFAULT_KEYWORDS,
	historyKeep: '0',
	topSites: true, // плитки часто посещаемых сайтов на новой вкладке
	ntTitle: true, // название браузера на новой вкладке
	ntSearch: true, // поле поиска на новой вкладке
	ntSearchMode: 'search', // all — как адресная строка, search — только поиск, url — только переход по адресу
	ntEngine: 'default', // поисковик поля: default — выбранный для адресной строки
	ntBookmarks: true, // плитки закладок на новой вкладке
	ntBmHidden: [], // id закладок, которые не показываются на новой вкладке (по умолчанию показаны все)
	ntRecent: false, // недавно открытые страницы на новой вкладке
	welcomeDone: false, // страница первого запуска уже показана (у профилей, созданных до неё, сразу true)
	ntRecentCount: 8,
	dnt: false,
	gpc: false, // Global Privacy Control: заголовок Sec-GPC: 1 и navigator.globalPrivacyControl
	referrer: 'default', // Referer на другие сайты: default — как у сайта, origin — только адрес сайта, none — не отправлять
	doh: 'off', // DNS через HTTPS: off, cloudflare, google, quad9, custom
	dohUrl: '', // шаблон своего сервера DNS через HTTPS (https://…/dns-query)
	proxyMode: 'system', // system — как в системе, manual — свой прокси, off — без прокси
	proxyType: 'http', // http или socks5
	proxyHost: '',
	proxyPort: '',
	thirdCookies: 'allow', // сторонние куки: allow — разрешены, incognito — блокируются в инкогнито, block — всегда
	clearExitCookies: false, // при выходе стирать куки
	clearExitCache: false, // кеш
	clearExitHistory: false, // историю посещений
	clearExitSites: false, // остальные данные сайтов (localStorage, IndexedDB и т.д.)
	phishWarn: false, // предупреждать о страницах из списка фишинговых сайтов
	webappDesktop: false, // веб-приложения: ярлык ещё и на рабочем столе
	torPath: '', // свой файл tor; пустой — встроенный в Problet, затем системный
	adblockSites: '', // сайты, где блокировщик выключен: по домену на строку
	customHide: '', // свои спрятанные элементы: «домены | селектор» на строку
	adblockLists: '', // адреса внешних списков блокировки, по одному на строку
	hideSystem: false,
	syncBookmarks: false, // синхронизировать закладки с аккаунтом Problet
	syncSettings: false, // синхронизировать настройки
	syncPasswords: false, // синхронизировать пароли (в зашифрованном виде)
	syncSpaces: false, // синхронизировать пространства (названия, без вкладок)
	syncTabs: false, // синхронизировать открытые вкладки (список для просмотра на других устройствах)
	notepadDefault: false, // текстовые файлы из проводника открываются в блокноте Problet
	calcFormulas: [], // свои формулы калькулятора (problet://calc)
	notepadAuto: {}, // автосохранение блокнота по файлам: путь (у своего листа пустой) -> включено
	autoUpdate: true,
	updateEvery: '360',
	updateChannel: 'stable', // stable — версия на 0.1.0 ниже последней, beta — самая свежая сборка
	updateFaster: false,
	autoRestart: false,
	pwOffer: true,
	pwFill: true,
	pwGenerate: true, // на форме создания аккаунта предлагать сгенерированный пароль
	loginTemplates: [],
	pwLock: '15',
	maskAs: 'problet',
	urlSuggest: true,
	incognitoAsk: true,
	downloadDir: '',
	tabsPos: 'row',
	sidebar: 'off', // боковая панель: off, left или right
	tabsScale: 1,
	tabsTwoRows: false,
	tabsAlign: 'bottom',
	panelOrder: [...DEFAULT_ORDER],
	btnLayout: defaultButtons(),
	btnMemory: { tabs: [], toolbar: [], bmbar: [], extra: [], side: [] }, // где кнопка стояла на каждой панели, даже когда её там нет
	btnOptions: null, // заполняется cleanBtnOptions
	extOff: [], // кнопки расширений, которые убрали с панелей
	darkSites: [],
	customButtons: [],
	containers: [], // контейнеры вкладок: { id, name, color }, у каждого свои куки и хранилище
	containerSites: {}, // сайты, которые всегда открываются в своём контейнере: { адрес: id контейнера }
	webPanels: [], // веб-панели: { id, url, title }
	webPanelSide: 'left',
	webPanelWidth: '360',
	arrows: 'tri',
	bmOnlyIcons: false,
	bookmarksBar: true,
	spacesPopup: false,
	spacesMerged: false,
	noDuplicateTabs: false,
	freezeStart: true,
	freezeSpaces: false,
	freezeDiscard: false,
	freezeAfter: '0',
	warnInsecure: false,
	httpsOnly: false,
	customBlock: '',
	bmNewTab: false,
	bmDefaultFolder: '', // куда класть новую закладку: '' — без папки, 'last' — в последнюю выбранную, иначе id папки
	spaceFiles: '', // пространство, в котором открываются проводники: '' — текущее
	spaceTerminal: '', // то же для терминалов
	bmLastFolder: '', // последняя папка, выбранная в окошке закладки
	bmStar: 'dialog', // что делает ☆: dialog — добавить и показать окошко, toggle — молча добавить или убрать
	bmBackup: 'week', // автоматическая резервная копия закладок: off, day, week
	bmBackupDir: '', // папка для копий; пустая — папка данных браузера
	language: 'auto', // язык интерфейса: auto — как в системе, ru, en
	pageTranslate: false, // переводить каждую открытую страницу через Google Переводчик
	translateTo: 'auto', // на какой язык: auto — язык интерфейса
	ttsVoice: 'male', // голос «Прочитать вслух» (tts-engine.js)
	bmBackupKeep: '10', // сколько последних копий хранить
	easterEggs: true, // пасхалки 1 апреля и на Новый год; выключатель в «Теме» виден только в эти дни
	mcpEnabled: false, // MCP: нейросети на этом компьютере могут работать с браузером
	mcpPort: '9427',
	mcpRead: true, // что им разрешено: читать вкладки
	mcpTabs: true, // открывать, закрывать, переходить по адресам
	mcpAct: false, // нажимать и печатать на страницах
	mcpScript: false, // выполнять свои скрипты на страницах
	mcpData: false, // закладки и история
	hotkeys: {}, // только изменённые: { действие: 'Ctrl+Shift+X' }, пустая строка — клавиша отключена
};
const BOOL_SETTINGS = ['pageTranslate', 'showUrlInTabs', 'showTabIcons', 'settingsAsTab', 'darkTheme', 'cacheIcons', 'cachePages', 'cacheImages', 'cacheFonts', 'cacheMedia', 'cacheScripts', 'askDownload', 'saveHistory', 'adblock', 'blockTrackers', 'adblockYoutube', 'adblockStub', 'hideCookieBanners', 'calcSuggest', 'searchSuggest', 'dnt', 'autoUpdate', 'updateFaster', 'autoRestart', 'pwOffer', 'pwFill', 'pwGenerate', 'urlSuggest', 'incognitoAsk', 'bmOnlyIcons', 'bookmarksBar', 'tabsTwoRows', 'spacesPopup', 'spacesMerged', 'noDuplicateTabs', 'freezeStart', 'freezeSpaces', 'freezeDiscard', 'warnInsecure', 'httpsOnly', 'hideSystem', 'bmNewTab', 'engineSuggest', 'topSites', 'ntTitle', 'ntSearch', 'ntBookmarks', 'ntRecent', 'notepadDefault', 'welcomeDone', 'syncBookmarks', 'syncSettings', 'syncPasswords', 'syncSpaces', 'syncTabs', 'gpc', 'clearExitCookies', 'clearExitCache', 'clearExitHistory', 'clearExitSites', 'phishWarn', 'webappDesktop', 'easterEggs', 'mcpEnabled', 'mcpRead', 'mcpTabs', 'mcpAct', 'mcpScript', 'mcpData'];
const ENUM_SETTINGS = {
	startup: ['newtab', 'url', 'session'],
	tabOverflow: ['shrink', 'scroll'],
	bgTint: Object.keys(TINTS),
	contrast: Object.keys(CONTRASTS),
	iconWeight: Object.keys(ICON_WEIGHTS),
	cacheKeep: ['always', 'month', 'week', 'day', 'hour', 'restart'],
	maskAs: ['chrome', 'problet', 'firefox'],
	referrer: ['default', 'origin', 'none'],
	doh: ['off', 'cloudflare', 'google', 'quad9', 'custom'],
	proxyMode: ['system', 'manual', 'off'],
	proxyType: ['http', 'socks5'],
	thirdCookies: ['allow', 'incognito', 'block'],
	sidebar: ['off', 'left', 'right'],
	tabsPos: ['row', 'left', 'right'], // row — панель вкладок в ряду остальных панелей, left/right — сбоку от страницы
	tabsAlign: ['bottom', 'center', 'top'], // где на растянутой панели вкладок стоят кнопки и прочие элементы, которые не растягиваются
	arrows: Object.keys(ARROWS),
	freezeAfter: ['1', '2', '5', '10', '30', '60', '120', '300', '600', '1440', '0'], // через сколько минут без просмотра вкладка замораживается; 0 — никогда
	updateEvery: ['15', '30', '60', '180', '360', '720', '1440'], // период авто-проверки обновлений в минутах
	pwLock: ['5', '15', '60', '0'],
	bmStar: ['dialog', 'toggle'],
	updateChannel: ['stable', 'beta'],
	ntSearchMode: ['all', 'search', 'url'],
	ntEngine: ['default', ...Object.keys(ENGINES), 'custom'],
	suggestCount: ['5', '7', '10', '12'],
	historyKeep: HISTORY_KEEP,
	bmBackup: ['off', 'day', 'week'],
	language: ['auto', 'ru', 'en'],
	translateTo: ['auto', 'ru', 'en', 'uk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'tr', 'zh-CN', 'ja', 'ko'],
	ttsVoice: ['male', 'male2', 'female', 'female2'],
	webPanelSide: ['left', 'right'],
	webPanelWidth: ['300', '360', '420', '480', '560'],
	bmBackupKeep: ['3', '5', '10', '30'], // через сколько минут бездействия хранилище паролей запирается; 0 — никогда
};

let file = null;
let data = defaults();
let timer = null;

function defaults() {
	return {
		settings: { ...SETTING_DEFAULTS },
		folders: [{ id: HIDDEN_FOLDER, name: 'Скрытые', color: '', system: true }],
		bookmarks: [],
		searchHistory: [],
		session: sanitizeSession({}),
		cacheClearedAt: 0,
		visits: [],
		downloads: [],
		zoom: {},
		permissions: { defaults: {}, sites: {} },
		blockedTotal: 0,
	};
}

function newId() {
	return crypto.randomUUID();
}

// Свой сервер DNS через HTTPS: адрес https:// без пробелов
function cleanDohUrl(v) {
	const t = typeof v === 'string' ? v.trim() : '';
	return t.length <= 300 && /^https:\/\/[^\s]+$/.test(t) ? t : '';
}

// Прокси: имя хоста или адрес без схемы и пути
function cleanProxyHost(v) {
	const t = typeof v === 'string' ? v.trim() : '';
	return t.length <= 253 && /^[A-Za-z0-9.\-_:[\]]+$/.test(t) ? t : '';
}

// Порт MCP: ниже 1024 системе нужны права администратора
function cleanMcpPort(v) {
	const p = cleanProxyPort(v);
	return Number(p) >= 1024 ? p : '';
}

function cleanProxyPort(v) {
	const n = Number(typeof v === 'string' ? v.trim() : v);
	return Number.isInteger(n) && n >= 1 && n <= 65535 ? String(n) : '';
}

// Внешние списки блокировки: только https-адреса, не больше 20, без повторов
function cleanLists(v) {
	const seen = new Set();
	const out = [];
	for (const line of String(typeof v === 'string' ? v : '').split('\n')) {
		const t = line.trim();
		if (!/^https:\/\/[^\s]+$/.test(t) || t.length > 500 || seen.has(t)) continue;
		seen.add(t);
		out.push(t);
		if (out.length >= 20) break;
	}
	return out.join('\n');
}

function str(v, max) {
	return typeof v === 'string' ? v.slice(0, max) : '';
}

function cleanUrl(v) {
	const s = str(v, 2048).trim();
	try {
		return ALLOWED_PROTOCOLS.includes(new URL(s).protocol) ? s : '';
	} catch (e) {
		return '';
	}
}

function cleanIcon(v) {
	const s = cleanUrl(v);
	return /^https?:/i.test(s) ? s : '';
}

// Своя иконка закладки — svg в виде data-адреса
function cleanCustomIcon(v) {
	return typeof v === 'string' && v.length <= 300000 && v.startsWith('data:image/svg+xml;') ? v : '';
}

function validTemplate(t) {
	return typeof t === 'string' && t.length <= 500 && /^https?:\/\/\S+$/i.test(t.trim()) && t.includes('%s');
}

// Оставляем только известные действия с допустимыми сочетаниями, без повторов
// customIds — свои кнопки: у них по умолчанию нет клавиши, но её можно назначить
function cleanHotkeys(raw, customIds = []) {
	const out = {};
	if (!raw || typeof raw !== 'object') return out;
	const all = [...accel.ACTIONS, ...customIds.map((id) => ({ id, key: '' }))];
	const known = new Map(all.map((a) => [a.id, a.key]));
	const used = new Set();
	for (const a of all) {
		const v = Object.hasOwn(raw, a.id) ? raw[a.id] : undefined;
		if (typeof v !== 'string' || !accel.valid(v) || v === known.get(a.id)) continue;
		out[a.id] = v;
	}
	// Сочетание не должно назначаться двум действиям сразу
	for (const a of all) {
		const eff = Object.hasOwn(out, a.id) ? out[a.id] : a.key;
		if (!eff) continue;
		if (used.has(eff)) {
			if (Object.hasOwn(out, a.id)) delete out[a.id];
			continue;
		}
		used.add(eff);
	}
	return out;
}

// true, если у настроек есть горячая клавиша (своя или по умолчанию)
function settingsReachableByKey(hotkeys) {
	const h = hotkeys || {};
	return !!(Object.hasOwn(h, 'settings') ? h.settings : accel.ACTIONS.find((a) => a.id === 'settings').key);
}

// Кнопку настроек нельзя убрать, пока у настроек нет горячей клавиши: иначе до них не добраться
function keepSettingsButton(st) {
	if (settingsReachableByKey(st.hotkeys) || PANELS.some((k) => st.btnLayout[k].some((id) => btnType(id) === 'settings'))) return;
	st.btnLayout = { ...st.btnLayout, toolbar: [...st.btnLayout.toolbar, 'settings'] };
}

function cleanScale(v) {
	const n = Number(v);
	return Number.isFinite(n) ? Math.round(Math.min(2, Math.max(1, n)) * 100) / 100 : 1;
}

// Цвет акцента: готовый по имени или свой #rrggbb
function cleanAccent(v) {
	if (typeof v !== 'string') return '';
	if (Object.hasOwn(ACCENTS, v)) return v;
	return HEX.test(v) ? v.toLowerCase() : '';
}

// Набор темы: все параметры раздела «Тема». Чего нет или что записано неверно — берётся из стандартного набора
const PRESET_LIMIT = 40;
function cleanTheme(t) {
	const base = PRESETS[0].theme;
	const r = t && typeof t === 'object' ? t : {};
	return {
		darkTheme: typeof r.darkTheme === 'boolean' ? r.darkTheme : base.darkTheme,
		accent: cleanAccent(r.accent) || base.accent,
		bgTint: Object.hasOwn(TINTS, r.bgTint) ? r.bgTint : base.bgTint,
		contrast: Object.hasOwn(CONTRASTS, r.contrast) ? r.contrast : base.contrast,
		uiScale: UI_SCALES.includes(r.uiScale) ? r.uiScale : base.uiScale,
		arrows: Object.hasOwn(ARROWS, r.arrows) ? r.arrows : base.arrows,
		iconWeight: Object.hasOwn(ICON_WEIGHTS, r.iconWeight) ? r.iconWeight : base.iconWeight,
	};
}
function cleanPresets(list) {
	const out = [];
	const seen = new Set();
	for (const p of Array.isArray(list) ? list : []) {
		if (!p || typeof p !== 'object') continue;
		const name = str(p.name, 40).trim();
		const id = typeof p.id === 'string' && /^t:[a-z0-9]{1,16}$/.test(p.id) ? p.id : '';
		if (!name || !id || seen.has(id)) continue;
		seen.add(id);
		out.push({ id, name, theme: cleanTheme(p.theme) });
		if (out.length >= PRESET_LIMIT) break;
	}
	return out;
}

function cleanKeywords(list) {
	const out = [];
	const keys = new Set();
	for (const k of list) {
		if (!k || typeof k !== 'object') continue;
		const key = typeof k.key === 'string' ? k.key.trim().toLowerCase() : '';
		const name = str(k.name, 40).trim();
		const url = typeof k.url === 'string' ? k.url.trim() : '';
		if (!KEYWORD_RE.test(key) || keys.has(key) || !name || !validTemplate(url)) continue;
		keys.add(key);
		out.push({ key, name, url });
		if (out.length >= KEYWORDS_LIMIT) break;
	}
	return out;
}

// Ссылка на папку закладок в настройках: '' (без папки), 'last' (последняя выбранная) или id папки
function cleanFolderRef(v, allowLast) {
	if (typeof v !== 'string' || v.length > 64) return '';
	if (v === 'last') return allowLast ? 'last' : '';
	return /^[\w-]+$/.test(v) ? v : '';
}

// Список id (закладок): только строки допустимого вида, без повторов
function cleanIdList(v) {
	if (!Array.isArray(v)) return [];
	return [...new Set(v.filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))].slice(0, 5000);
}
// Целое число в пределах 1…30 (сколько недавних страниц показывать)
function cleanCount(v, fallback) {
	const n = Math.floor(Number(v));
	return Number.isFinite(n) && n >= 1 && n <= 30 ? n : fallback;
}

function sanitizeSettings(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const out = { ...SETTING_DEFAULTS };
	for (const key of BOOL_SETTINGS) {
		if (typeof r[key] === 'boolean') out[key] = r[key];
	}
	if (typeof r.blockTrackers !== 'boolean' && r.adblock === true) out.blockTrackers = true; // раньше один переключатель блокировал и рекламу, и трекеры
	for (const [key, values] of Object.entries(ENUM_SETTINGS)) {
		if (values.includes(r[key])) out[key] = r[key];
	}
	out.loginTemplates = cleanLogins(r.loginTemplates);
	out.btnMemory = cleanMemory(r.btnMemory);
	// Прежняя общая настройка «названия символов» теперь у кнопки таблицы символов
	const rawOpts = r.btnOptions && typeof r.btnOptions === 'object' && !Array.isArray(r.btnOptions) ? r.btnOptions : {};
	const oldNames = r.charNames === true && !(rawOpts.chars && rawOpts.chars.names !== undefined);
	const optsSrc = oldNames ? { ...rawOpts, chars: { ...(rawOpts.chars || {}), names: true } } : rawOpts;
	out.darkSites = cleanHosts(r.darkSites);
	out.ntBmHidden = cleanIdList(r.ntBmHidden);
	out.ntRecentCount = cleanCount(r.ntRecentCount, out.ntRecentCount);
	out.customButtons = cleanCustom(r.customButtons);
	out.containers = cleanContainers(r.containers);
	out.containerSites = containerSites.clean(r.containerSites, out.containers.map((c) => c.id));
	out.webPanels = cleanWebPanels(r.webPanels);
	const customIds = out.customButtons.map((c) => c.id);
	// Файлы старых версий: положение вкладок и закладок и переключатели кнопок
	const legacy = !Object.hasOwn(r, 'btnLayout') && !Object.hasOwn(r, 'panelOrder');
	if (legacy) {
		if (r.tabsPos === 'left' || r.tabsPos === 'right') out.tabsPos = r.tabsPos;
		const tabsBottom = r.tabsPos === 'bottom';
		const bmBottom = r.bmPos === 'bottom';
		const rest = bmBottom ? ['toolbar', 'page', 'bmbar'] : ['toolbar', 'bmbar', 'page'];
		out.panelOrder = cleanOrder(tabsBottom ? [...rest, 'tabs'] : ['tabs', ...rest]);
		const hide = [['appSpaces', 'spaces'], ['tabsNewButton', 'newtab'], ['winButtons', 'winctl'], ['appUpdate', 'update'], ['appChars', 'chars'], ['appBookmarks', 'bookmarks'], ['appPasswords', 'passwords'], ['appHistory', 'history'], ['appDownloads', 'downloads'], ['appSettings', 'settings']];
		const b = defaultButtons();
		for (const [old, id] of hide) {
			if (r[old] !== false) continue;
			for (const key of PANELS) b[key] = b[key].filter((x) => x !== id);
		}
		out.btnLayout = cleanButtons(b, customIds);
	} else {
		out.panelOrder = cleanOrder(r.panelOrder);
		out.btnLayout = cleanButtons(r.btnLayout, customIds);
	}
	out.btnOptions = cleanBtnOptions(optsSrc, false, out.btnLayout);
	out.extOff = cleanExtOff(r.extOff).filter((id) => !PANELS.some((k) => out.btnLayout[k].includes(id)));
	out.tabsScale = cleanScale(r.tabsScale);
	out.accent = cleanAccent(r.accent) || 'default';
	out.uiScale = UI_SCALES.includes(r.uiScale) ? r.uiScale : 100;
	out.themePresets = cleanPresets(r.themePresets);
	out.hotkeys = cleanHotkeys(r.hotkeys, customIds);
	out.startupUrl = str(r.startupUrl, 2048).trim();
	out.customBlock = str(r.customBlock, 200000);
	out.adblockSites = str(r.adblockSites, 20000);
	out.customHide = str(r.customHide, 200000);
	out.adblockLists = cleanLists(r.adblockLists);
	out.dohUrl = cleanDohUrl(r.dohUrl);
	out.proxyHost = cleanProxyHost(r.proxyHost);
	out.proxyPort = cleanProxyPort(r.proxyPort);
	out.mcpPort = cleanMcpPort(r.mcpPort) || SETTING_DEFAULTS.mcpPort;
	out.searchKeywords = Array.isArray(r.searchKeywords) ? cleanKeywords(r.searchKeywords) : DEFAULT_KEYWORDS.map((k) => ({ ...k }));
	out.torPath = typeof r.torPath === 'string' && r.torPath.length <= 1024 && path.isAbsolute(r.torPath) ? r.torPath : '';
	out.cacheDir = typeof r.cacheDir === 'string' && r.cacheDir.length <= 1024 && path.isAbsolute(r.cacheDir) ? r.cacheDir : '';
	out.bmBackupDir = typeof r.bmBackupDir === 'string' && r.bmBackupDir.length <= 1024 && path.isAbsolute(r.bmBackupDir) ? r.bmBackupDir : '';
	out.bmDefaultFolder = cleanFolderRef(r.bmDefaultFolder, true);
	out.bmLastFolder = cleanFolderRef(r.bmLastFolder, false);
	out.spaceFiles = str(r.spaceFiles, 40);
	out.spaceTerminal = str(r.spaceTerminal, 40);
	out.downloadDir = typeof r.downloadDir === 'string' && r.downloadDir.length <= 1024 && path.isAbsolute(r.downloadDir) ? r.downloadDir : '';
	keepSettingsButton(out);
	out.customTemplate = validTemplate(r.customTemplate) ? r.customTemplate.trim() : '';
	let engine = typeof r.engine === 'string' ? r.engine : 'duckduckgo';
	if (engine === 'custom' ? !out.customTemplate : !Object.hasOwn(ENGINES, engine)) engine = 'duckduckgo';
	out.engine = engine;
	return out;
}

// Вкладки прошлого запуска: только безопасные адреса, не больше 200 штук
function sanitizeSession(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const tabs = [];
	for (const t of (Array.isArray(r.tabs) ? r.tabs : []).slice(0, 200)) {
		if (!t || typeof t !== 'object') continue;
		const url = cleanUrl(t.url);
		if (url) tabs.push({ url, title: str(t.title, 300), icon: cleanIcon(t.icon), pinned: t.pinned === true, space: str(t.space, 40), ...(typeof t.container === 'string' && /^[a-z0-9]{4,16}$/.test(t.container) ? { container: t.container } : {}) });
	}
	const active = Math.min(Math.max(0, Math.floor(Number(r.active)) || 0), Math.max(0, tabs.length - 1));
	// Пространства: хотя бы одно есть всегда (основное можно удалить, если есть другие)
	const spaces = [];
	for (const sp of (Array.isArray(r.spaces) ? r.spaces : []).slice(0, SPACES_LIMIT)) {
		if (!sp || typeof sp !== 'object') continue;
		const id = str(sp.id, 40);
		const name = str(sp.name, 40).trim();
		if (id && name && !spaces.some((x) => x.id === id)) spaces.push({ id, name, ...(sp.incognito === true ? { incognito: true } : {}), ...(sp.local === true ? { local: true } : {}) });
	}
	if (!spaces.length) spaces.push({ id: DEFAULT_SPACE, name: 'Основное' });
	for (const t of tabs) if (!spaces.some((x) => x.id === t.space)) t.space = spaces[0].id;
	const space = spaces.some((x) => x.id === r.space) ? r.space : spaces[0].id;
	// Тайлинг: номера двух вкладок в списке и доля ширины первой
	const sp = r.split && typeof r.split === 'object' ? r.split : null;
	const ia = sp ? Math.floor(Number(sp.a)) : -1;
	const ib = sp ? Math.floor(Number(sp.b)) : -1;
	const ok = (i) => Number.isInteger(i) && i >= 0 && i < tabs.length;
	const split = ok(ia) && ok(ib) && ia !== ib ? { a: ia, b: ib, ratio: Math.min(0.85, Math.max(0.15, Number(sp.ratio) || 0.5)) } : null;
	return { tabs, active, spaces, space, split };
}

// Окно: место, размер (в обычном режиме) и режим; quiet — запуститься без захвата фокуса (перезапуск после обновления, когда окно было в фоне)
function sanitizeWindow(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const n = (v) => (Number.isFinite(v) ? Math.round(v) : null);
	const out = { mode: ['normal', 'maximized', 'fullscreen'].includes(r.mode) ? r.mode : 'normal', minimized: r.minimized === true, quiet: r.quiet === true };
	const b = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) };
	if (b.x !== null && b.y !== null && b.width >= 100 && b.height >= 100) Object.assign(out, b);
	return out;
}

// История посещений: новые сверху, только http/https/file
function sanitizeVisits(raw) {
	const out = [];
	for (const v of (Array.isArray(raw) ? raw : []).slice(0, VISITS_LIMIT)) {
		if (!v || typeof v !== 'object') continue;
		const url = cleanUrl(v.url);
		if (!url || !VISIT_PROTOCOLS.test(url)) continue;
		out.push({ id: str(v.id, 64) || newId(), url, title: str(v.title, 300), time: Number.isFinite(v.time) ? v.time : 0 });
	}
	return out;
}

// Список загрузок. У незаконченных хранится и то, по чему сервер узнаёт файл при продолжении (ETag, дата изменения)
const DOWNLOAD_URL_MAX = 8192;
function sanitizeDownloads(raw) {
	const out = [];
	for (const d of (Array.isArray(raw) ? raw : []).slice(0, DOWNLOADS_LIMIT)) {
		if (!d || typeof d !== 'object') continue;
		const name = str(d.name, 300);
		const filePath = str(d.path, 1024);
		if (!name || !filePath) continue;
		const url = str(d.url, DOWNLOAD_URL_MAX + 1);
		// from — адрес, с которого всё началось (до перенаправлений): по нему загрузку повторяют. В записях до 10.0.7 его нет, а длинный адрес там обрезан
		const from = str(d.from === undefined && url.length < 2048 ? url : d.from, DOWNLOAD_URL_MAX + 1);
		const whole = url.length <= DOWNLOAD_URL_MAX && from.length <= DOWNLOAD_URL_MAX;
		const open = whole && !!from && ['progressing', 'paused', 'interrupted'].includes(d.state);
		out.push({
			id: str(d.id, 64) || newId(),
			name,
			path: filePath,
			url: whole ? url : url.slice(0, 2048),
			from: whole ? from : '',
			size: Math.max(0, Number(d.size) || 0),
			state: open || ['done', 'cancelled', 'failed'].includes(d.state) ? d.state : 'failed',
			time: Number.isFinite(d.time) ? d.time : 0,
			container: typeof d.container === 'string' && /^[a-z0-9]{4,16}$/.test(d.container) ? d.container : '',
			...(open ? { etag: str(d.etag, 300), modified: str(d.modified, 100), mime: str(d.mime, 200), part: d.part === true } : {}),
		});
	}
	return out;
}

function sanitizeBookmark(b, folderIds, usedIds) {
	if (!b || typeof b !== 'object') return null;
	const url = cleanUrl(b.url);
	if (!url) return null;
	let id = str(b.id, 64);
	if (!id || usedIds.has(id)) id = newId();
	usedIds.add(id);
	return {
		id,
		title: str(b.title, 300).trim() || url,
		url,
		icon: cleanIcon(b.icon),
		iconTone: ICON_TONES.has(b.iconTone) ? b.iconTone : undefined, // см. setBookmarkTones
		customIcon: cleanCustomIcon(b.customIcon),
		folder: folderIds.has(b.folder) ? b.folder : null,
		// из какой папки закладку скрыли: «Показать» вернёт её туда
		prevFolder: b.folder === HIDDEN_FOLDER && folderIds.has(b.prevFolder) && b.prevFolder !== HIDDEN_FOLDER ? b.prevFolder : undefined,
		added: Number.isFinite(b.added) ? b.added : Date.now(),
	};
}

// Масштаб по сайтам: { хост: уровень Electron }, уровень 0 — это 100% и не хранится
const ZOOM_LIMIT = 500;

function sanitizeZoom(raw) {
	const out = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [host, level] of Object.entries(raw).slice(0, ZOOM_LIMIT)) {
		if (typeof host === 'string' && host.length <= 253 && Number.isFinite(level) && level !== 0 && Math.abs(level) <= 9) out[host] = level;
	}
	return out;
}

// Разрешения сайтов: значения по умолчанию и исключения { источник: { вид: 'allow' | 'block' } }; вид и значения — см. permissions.js
const PERM_SITES_LIMIT = 500;

function sanitizePermissions(raw) {
	const out = { defaults: {}, sites: {} };
	const r = raw && typeof raw === 'object' ? raw : {};
	for (const type of permissions.TYPES) {
		const v = r.defaults && r.defaults[type];
		if (permissions.VALUES.includes(v) && v !== 'ask') out.defaults[type] = v;
	}
	for (const [origin, perms] of Object.entries(r.sites && typeof r.sites === 'object' ? r.sites : {}).slice(0, PERM_SITES_LIMIT)) {
		if (!/^https?:\/\//.test(origin) || origin.length > 300 || !perms || typeof perms !== 'object') continue;
		const own = {};
		for (const type of permissions.TYPES) if (perms[type] === 'allow' || perms[type] === 'block') own[type] = perms[type];
		if (Object.keys(own).length) out.sites[origin] = own;
	}
	return out;
}

const getPermissions = () => data.permissions;

function setPermissionDefault(type, value) {
	if (!permissions.TYPES.includes(type) || !permissions.VALUES.includes(value)) return;
	if (value === 'ask') delete data.permissions.defaults[type];
	else data.permissions.defaults[type] = value;
	scheduleSave();
}

// value: 'allow' | 'block' | 'ask' (убрать исключение)
function setSitePermission(origin, type, value) {
	if (!/^https?:\/\//.test(origin) || origin.length > 300 || !permissions.TYPES.includes(type)) return;
	const sites = data.permissions.sites;
	if (value === 'allow' || value === 'block') {
		if (!sites[origin] && Object.keys(sites).length >= PERM_SITES_LIMIT) return;
		(sites[origin] || (sites[origin] = {}))[type] = value;
	} else if (sites[origin]) {
		delete sites[origin][type];
		if (!Object.keys(sites[origin]).length) delete sites[origin];
	}
	scheduleSave();
}

function clearSitePermissions() {
	data.permissions.sites = {};
	scheduleSave();
}

// Сколько рекламных запросов заблокировано за всё время
function addBlocked() {
	data.blockedTotal++;
	scheduleSave(5000); // на страницах с рекламой счётчик растёт десятки раз в секунду: ради него файл пишется не чаще раза в 5 секунд
}

const blockedTotal = () => data.blockedTotal;

function getZoom(host) {
	return Object.hasOwn(data.zoom, host) ? data.zoom[host] : 0;
}

function setZoom(host, level) {
	if (!host || host.length > 253) return;
	if (!level) delete data.zoom[host];
	else if (Object.keys(data.zoom).length < ZOOM_LIMIT || Object.hasOwn(data.zoom, host)) data.zoom[host] = level;
	scheduleSave();
}

// Приводит что угодно (файл с диска, импорт) к безопасному виду
function sanitize(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const out = {
		settings: sanitizeSettings(r.settings),
		folders: [],
		bookmarks: [],
		searchHistory: [],
		session: sanitizeSession(r.session),
		window: sanitizeWindow(r.window),
		cacheClearedAt: Number.isFinite(r.cacheClearedAt) ? r.cacheClearedAt : 0,
		visits: sanitizeVisits(r.visits),
		downloads: sanitizeDownloads(r.downloads),
		zoom: sanitizeZoom(r.zoom),
		permissions: sanitizePermissions(r.permissions),
		blockedTotal: Number.isSafeInteger(r.blockedTotal) && r.blockedTotal > 0 ? r.blockedTotal : 0,
	};

	const folderIds = new Set();
	for (const f of Array.isArray(r.folders) ? r.folders : []) {
		if (!f || typeof f !== 'object') continue;
		const name = str(f.name, 100).trim();
		if (!name) continue;
		let id = str(f.id, 64);
		if (id === HIDDEN_FOLDER) continue; // системная папка добавляется ниже
		if (!id || folderIds.has(id)) id = newId();
		folderIds.add(id);
		out.folders.push({ id, name, color: cleanFolderColor(f.color) });
	}
	folderIds.add(HIDDEN_FOLDER);
	out.folders.push({ id: HIDDEN_FOLDER, name: 'Скрытые', color: '', system: true });

	const usedIds = new Set();
	for (const b of (Array.isArray(r.bookmarks) ? r.bookmarks : []).slice(0, BOOKMARKS_LIMIT)) {
		const bm = sanitizeBookmark(b, folderIds, usedIds);
		if (bm) out.bookmarks.push(bm);
	}

	const seen = new Map();
	for (const h of (Array.isArray(r.searchHistory) ? r.searchHistory : []).slice(0, HISTORY_LIMIT * 4)) {
		if (!h || typeof h !== 'object') continue;
		const q = str(h.q, 200).trim();
		if (!q) continue;
		const count = Math.max(1, Math.floor(Number(h.count)) || 1);
		const last = Number.isFinite(h.last) ? h.last : 0;
		const cur = seen.get(q.toLowerCase());
		if (cur) {
			cur.count += count;
			cur.last = Math.max(cur.last, last);
		} else {
			seen.set(q.toLowerCase(), { q, count, last });
		}
	}
	out.searchHistory = [...seen.values()];
	return out;
}

function init(dir) {
	file = path.join(dir, 'data.json');
	let raw = null;
	try {
		raw = JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		if (fs.existsSync(file)) {
			try {
				fs.copyFileSync(file, file + '.broken'); // не затираем повреждённый файл молча
			} catch (e2) { /* ничего не поделаешь */ }
		}
	}
	data = sanitize(raw);
	if (raw && raw.settings && raw.settings.welcomeDone === undefined) data.settings.welcomeDone = true; // профиль старше страницы первого запуска
	trimHistory();
}

function save() {
	clearTimeout(timer);
	timer = null;
	if (!file) return;
	try {
		const tmp = file + '.tmp';
		fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
		fs.renameSync(tmp, file);
	} catch (e) {
		console.error('Не удалось сохранить данные:', e.message);
	}
}

// Подписчики на изменения данных: главный процесс по ним обновляет открытые страницы браузера
const listeners = [];

function onChange(cb) {
	listeners.push(cb);
}

function changed(kind) {
	for (const cb of listeners) cb(kind);
}

let saveAt = 0; // когда сработает уже назначенное сохранение
function scheduleSave(delay = 300) {
	const at = Date.now() + delay;
	if (timer && saveAt <= at) return;
	clearTimeout(timer);
	saveAt = at;
	timer = setTimeout(save, delay);
}

function flush() {
	if (timer) save();
}

// ---------- Сессия и служебные отметки ----------

function getSession() {
	return data.session;
}

function setSession(raw) {
	data.session = sanitizeSession(raw);
	scheduleSave();
}

function getWindow() {
	return data.window;
}

function setWindow(raw) {
	data.window = sanitizeWindow(raw);
	scheduleSave(1000);
}

function getCacheClearedAt() {
	return data.cacheClearedAt;
}

function setCacheClearedAt(time) {
	data.cacheClearedAt = time;
	scheduleSave();
}

// ---------- История посещений и загрузки ----------

function addVisit(url, title) {
	if (!data.settings.saveHistory) return;
	const u = cleanUrl(url);
	if (!u || !VISIT_PROTOCOLS.test(u)) return;
	const now = Date.now();
	const last = data.visits[0];
	if (last && last.url === u && now - last.time < 30000) {
		last.time = now; // обновление страницы не плодит записи
	} else {
		data.visits.unshift({ id: newId(), url: u, title: str(title, 300), time: now });
		if (data.visits.length > VISITS_LIMIT) data.visits.length = VISITS_LIMIT;
	}
	pruneVisits();
	scheduleSave();
	changed('visits');
}

function updateVisitTitle(url, title) {
	const t = str(title, 300);
	if (!t) return;
	const v = data.visits.slice(0, 20).find((x) => x.url === url);
	if (v && v.title !== t) {
		v.title = t;
		scheduleSave();
		changed('visits');
	}
}

// Старше срока хранения записи удаляются (при каждом посещении и раз в час)
function pruneVisits() {
	const days = Number(data.settings.historyKeep) || 0;
	if (!days) return 0;
	const since = Date.now() - days * 864e5;
	const before = data.visits.length;
	data.visits = data.visits.filter((v) => v.time >= since);
	const n = before - data.visits.length;
	if (n) {
		scheduleSave();
		changed('visits');
	}
	return n;
}

// Удалить записи за последние ms миллисекунд (0 — всю историю)
function clearVisitsSince(ms) {
	const before = data.visits.length;
	if (!ms) data.visits = [];
	else {
		const since = Date.now() - ms;
		data.visits = data.visits.filter((v) => v.time < since);
	}
	scheduleSave();
	changed('visits');
	return before - data.visits.length;
}

// Часто посещаемые сайты: число посещений по сайтам, адрес и название — самой посещаемой страницы сайта
function topSites(limit) {
	const sites = new Map();
	for (const v of data.visits) {
		let origin;
		try {
			const u = new URL(v.url);
			if (!/^https?:$/.test(u.protocol)) continue;
			origin = u.origin;
		} catch (e) {
			continue;
		}
		let s = sites.get(origin);
		if (!s) {
			s = { origin, count: 0, pages: new Map() };
			sites.set(origin, s);
		}
		s.count++;
		const p = s.pages.get(v.url) || { url: v.url, title: v.title, n: 0 };
		p.n++;
		if (!p.title && v.title) p.title = v.title;
		s.pages.set(v.url, p);
	}
	return [...sites.values()]
		.filter((s) => s.count >= 2)
		.sort((a, b) => b.count - a.count)
		.slice(0, limit)
		.map((s) => {
			const top = [...s.pages.values()].sort((a, b) => b.n - a.n)[0];
			return { origin: s.origin, url: top.url, title: top.title || new URL(s.origin).hostname, host: new URL(s.origin).hostname, count: s.count };
		});
}

function visitsList() {
	return data.visits.map((v) => ({ ...v }));
}

function removeVisit(id) {
	data.visits = data.visits.filter((v) => v.id !== id);
	scheduleSave();
	changed('visits');
}

function clearVisits() {
	data.visits = [];
	scheduleSave();
	changed('visits');
}

// Для подсказок адресной строки: страницы, в названии или адресе которых есть все слова запроса
function searchVisits(query, limit) {
	const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	const seen = new Set();
	const out = [];
	for (const v of data.visits) {
		if (seen.has(v.url)) continue;
		const hay = (v.title + ' ' + v.url).toLowerCase();
		if (!words.every((w) => hay.includes(w))) continue;
		seen.add(v.url);
		out.push({ url: v.url, title: v.title });
		if (out.length >= limit) break;
	}
	return out;
}

function getDownloads() {
	return data.downloads;
}

function setDownloads(list) {
	data.downloads = sanitizeDownloads(list);
	scheduleSave();
}

// ---------- Настройки и поиск ----------

function resetSettings() {
	data.settings = sanitizeSettings({ welcomeDone: true }); // приветствие после сброса настроек не возвращается
	scheduleSave();
	changed('settings');
	return rawSettings();
}

// Безопасный режим: браузер работает со стандартными значениями этих настроек, а сохранённые не трогает
let safe = false;
function safeOverrides() {
	return {
		tabsPos: 'row', tabsScale: 1, tabsTwoRows: false, tabsAlign: 'bottom', panelOrder: [...DEFAULT_ORDER], btnLayout: defaultButtons(),
		customButtons: [], bmOnlyIcons: false, bookmarksBar: true, spacesPopup: false, hotkeys: {}, uiScale: 100,
		autoUpdate: false, autoRestart: false, pageTranslate: false, adblock: false, blockTrackers: false, hideCookieBanners: false,
	};
}
function setSafe(on) {
	safe = !!on;
}
const isSafe = () => safe;

// Настройки, с которыми работает браузер
function getSettings() {
	return safe ? { ...data.settings, ...safeOverrides() } : { ...data.settings };
}
// Сохранённые настройки как есть (страница настроек показывает и меняет их)
function rawSettings() {
	return { ...data.settings };
}

function engineList() {
	return [...Object.entries(ENGINES).map(([id, e]) => ({ id, name: e.name })), { id: 'custom', name: 'Свой' }];
}

function setSettings(patch) {
	const next = { ...data.settings };
	if (patch && patch.engine !== undefined) {
		if (patch.engine !== 'custom' && !Object.hasOwn(ENGINES, patch.engine)) throw new Error('Неизвестный поисковик');
		next.engine = patch.engine;
	}
	if (patch && patch.customTemplate !== undefined) {
		const t = String(patch.customTemplate).trim();
		if (t && !validTemplate(t)) throw new Error('Шаблон должен начинаться с http:// или https:// и содержать %s');
		next.customTemplate = t;
	}
	const p = patch && typeof patch === 'object' ? patch : {};
	for (const key of BOOL_SETTINGS) {
		if (p[key] === undefined) continue;
		if (typeof p[key] !== 'boolean') throw new Error('Некорректное значение настройки: ' + key);
		next[key] = p[key];
	}
	for (const [key, values] of Object.entries(ENUM_SETTINGS)) {
		if (p[key] === undefined) continue;
		if (!values.includes(p[key])) throw new Error('Некорректное значение настройки: ' + key);
		next[key] = p[key];
	}
	if (p.ntRecentCount !== undefined) {
		const n = cleanCount(p.ntRecentCount, 0);
		if (!n) throw new Error('Сколько недавних показывать: число от 1 до 30');
		next.ntRecentCount = n;
	}
	if (p.calcFormulas !== undefined) {
		if (!Array.isArray(p.calcFormulas) || p.calcFormulas.some((f) => typeof f !== 'string')) throw new Error('Некорректное значение настройки: calcFormulas');
		next.calcFormulas = [...new Set(p.calcFormulas.map((f) => f.trim().slice(0, 300)).filter(Boolean))].slice(-100);
	}
	if (p.notepadAuto !== undefined) {
		if (!p.notepadAuto || typeof p.notepadAuto !== 'object' || Array.isArray(p.notepadAuto)) throw new Error('Некорректное значение настройки: notepadAuto');
		const auto = {};
		for (const [k, v] of Object.entries(p.notepadAuto).slice(-500)) if (typeof v === 'boolean') auto[String(k).slice(0, 1024)] = v;
		next.notepadAuto = auto;
	}
	if (p.ntBmHidden !== undefined) next.ntBmHidden = cleanIdList(p.ntBmHidden);
	if (p.accent !== undefined) {
		const a = cleanAccent(p.accent);
		if (!a) throw new Error('Некорректный цвет: нужен вид #rrggbb');
		next.accent = a;
	}
	if (p.uiScale !== undefined) {
		if (!UI_SCALES.includes(p.uiScale)) throw new Error('Некорректный масштаб интерфейса');
		next.uiScale = p.uiScale;
	}
	if (p.themePresets !== undefined) {
		if (!Array.isArray(p.themePresets)) throw new Error('Некорректные наборы тем');
		const clean = cleanPresets(p.themePresets);
		if (clean.length !== Math.min(p.themePresets.length, PRESET_LIMIT)) throw new Error(p.themePresets.length > PRESET_LIMIT ? 'Слишком много наборов тем' : 'У набора темы нужно название');
		next.themePresets = clean;
	}
	if (p.hotkeys !== undefined) {
		if (!p.hotkeys || typeof p.hotkeys !== 'object' || Array.isArray(p.hotkeys)) throw new Error('Некорректные горячие клавиши');
		const ids = next.customButtons.map((c) => c.id);
		const all = [...accel.ACTIONS, ...ids.map((id) => ({ id, key: '' }))];
		const clean = cleanHotkeys(p.hotkeys, ids);
		const given = Object.keys(p.hotkeys).filter((k) => all.some((a) => a.id === k) && p.hotkeys[k] !== all.find((a) => a.id === k).key);
		if (given.some((k) => !Object.hasOwn(clean, k))) throw new Error('Такое сочетание уже занято или записано неверно');
		next.hotkeys = clean;
	}
	if (p.tabsScale !== undefined) {
		if (typeof p.tabsScale !== 'number' || !Number.isFinite(p.tabsScale)) throw new Error('Некорректный размер панели вкладок');
		next.tabsScale = cleanScale(p.tabsScale);
	}
	if (p.tabsTwoRows && next.tabsScale < TWO_ROWS_MIN) throw new Error('Сначала растяни панель вкладок почти вдвое: потяни её за край');
	if (p.panelOrder !== undefined) {
		if (cleanOrder(p.panelOrder).join() !== (Array.isArray(p.panelOrder) ? p.panelOrder.join() : null)) throw new Error('Некорректный порядок панелей');
		next.panelOrder = [...p.panelOrder];
	}
	if (p.loginTemplates !== undefined) {
		if (!Array.isArray(p.loginTemplates)) throw new Error('Некорректные шаблонные логины');
		next.loginTemplates = cleanLogins(p.loginTemplates);
	}
	if (p.darkSites !== undefined) {
		if (!Array.isArray(p.darkSites)) throw new Error('Некорректный список сайтов');
		next.darkSites = cleanHosts(p.darkSites);
	}
	if (p.customButtons !== undefined) {
		if (!Array.isArray(p.customButtons)) throw new Error('Некорректные свои кнопки');
		const clean = cleanCustom(p.customButtons);
		if (clean.length !== Math.min(p.customButtons.length, CUSTOM_LIMIT)) throw new Error(p.customButtons.length > CUSTOM_LIMIT ? 'Слишком много своих кнопок' : 'Заполни название и действие кнопки: адрес должен начинаться с http:// или https://');
		next.customButtons = clean;
		next.hotkeys = cleanHotkeys(next.hotkeys, clean.map((c) => c.id)); // клавиши убранных кнопок пропадают
		next.btnLayout = cleanButtons(next.btnLayout, clean.map((c) => c.id)); // убранные кнопки уходят с панелей, новые встают в конец панели инструментов
	}
	if (p.containers !== undefined) {
		if (!Array.isArray(p.containers)) throw new Error('Некорректный список контейнеров');
		const clean = cleanContainers(p.containers);
		if (clean.length !== p.containers.length) {
			const noName = p.containers.some((c) => !c || typeof c.name !== 'string' || !c.name.trim());
			throw new Error(p.containers.length > CONTAINER_LIMIT ? 'Слишком много контейнеров' : noName ? 'У контейнера должно быть название' : 'Некорректный список контейнеров');
		}
		next.containers = clean;
	}
	if (p.containerSites !== undefined || p.containers !== undefined) next.containerSites = containerSites.clean(p.containerSites === undefined ? next.containerSites : p.containerSites, next.containers.map((c) => c.id), true); // привязки к удалённому контейнеру пропадают вместе с ним
	if (p.webPanels !== undefined) {
		if (!Array.isArray(p.webPanels)) throw new Error('Некорректный список веб-панелей');
		const clean = cleanWebPanels(p.webPanels);
		if (clean.length !== p.webPanels.length) {
			const badUrl = p.webPanels.some((x) => !x || !/^https?:\/\//i.test(String(x.url || '').trim()));
			throw new Error(p.webPanels.length > WEBPANEL_LIMIT ? 'Слишком много веб-панелей' : badUrl ? 'Адрес веб-панели должен начинаться с http:// или https://' : 'Некорректный список веб-панелей');
		}
		next.webPanels = clean;
	}
	if (p.btnLayout !== undefined) {
		const clean = cleanButtons(p.btnLayout, next.customButtons.map((c) => c.id));
		const same = p.btnLayout && typeof p.btnLayout === 'object' && PANELS.every((k) => Array.isArray(p.btnLayout[k]) && p.btnLayout[k].join() === clean[k].join());
		if (!same) throw new Error('Некорректное расположение кнопок');
		const mem = cleanMemory(next.btnMemory);
		const cur = data.settings;
		for (const key of PANELS) mem[key] = mergeMemory(mergeMemory(mem[key], cur.btnLayout[key]), clean[key]).slice(0, 200);
		next.btnMemory = mem;
		next.btnLayout = clean;
		next.extOff = next.extOff.filter((id) => !PANELS.some((k) => clean[k].includes(id)));
	}
	if (p.extOff !== undefined) {
		if (!Array.isArray(p.extOff)) throw new Error('Некорректный список кнопок расширений');
		next.extOff = cleanExtOff(p.extOff).filter((id) => !PANELS.some((k) => next.btnLayout[k].includes(id)));
	}
	if (p.btnOptions !== undefined) {
		// Можно прислать только часть: остальные кнопки и ключи остаются как есть
		const merged = cleanBtnOptions(next.btnOptions, false, next.btnLayout); // с настройками копий, которые только что встали на панели
		if (!p.btnOptions || typeof p.btnOptions !== 'object') throw new Error('Некорректная настройка кнопки');
		for (const [id, v] of Object.entries(p.btnOptions)) {
			if (!Object.hasOwn(merged, id) || !v || typeof v !== 'object') throw new Error('Некорректная настройка кнопки');
			merged[id] = { ...(merged[id] || {}), ...v };
		}
		next.btnOptions = cleanBtnOptions(merged, true, next.btnLayout);
	}
	next.btnOptions = cleanBtnOptions(next.btnOptions, false, next.btnLayout); // у убранных копий настроек не остаётся
	if (p.startupUrl !== undefined) {
		const u = str(p.startupUrl, 2048).trim();
		if (/^(javascript|vbscript):/i.test(u)) throw new Error('Некорректный адрес стартовой страницы');
		next.startupUrl = u;
	}
	if (p.customBlock !== undefined) {
		if (typeof p.customBlock !== 'string' || p.customBlock.length > 200000) throw new Error('Список слишком длинный');
		next.customBlock = p.customBlock;
	}
	for (const key of ['adblockSites', 'customHide']) {
		if (p[key] === undefined) continue;
		if (typeof p[key] !== 'string' || p[key].length > 200000) throw new Error('Список слишком длинный');
		next[key] = p[key];
	}
	if (p.adblockLists !== undefined) {
		if (typeof p.adblockLists !== 'string') throw new Error('Некорректный список адресов');
		const bad = p.adblockLists.split('\n').map((l) => l.trim()).find((l) => l && !/^https:\/\/[^\s]+$/.test(l));
		if (bad) throw new Error('Адрес списка должен начинаться с https://: ' + bad.slice(0, 60));
		next.adblockLists = cleanLists(p.adblockLists);
	}
	if (p.dohUrl !== undefined) {
		const t = String(p.dohUrl).trim();
		if (t && !cleanDohUrl(t)) throw new Error('Адрес сервера DNS: https://… без пробелов');
		next.dohUrl = t;
	}
	if (p.proxyHost !== undefined) {
		const t = String(p.proxyHost).trim();
		if (t && !cleanProxyHost(t)) throw new Error('Адрес прокси: имя или IP без схемы и пути');
		next.proxyHost = t;
	}
	if (p.mcpPort !== undefined) {
		const port = cleanMcpPort(p.mcpPort);
		if (!port) throw new Error('Порт MCP: число от 1024 до 65535');
		next.mcpPort = port;
	}
	if (p.proxyPort !== undefined) {
		const t = String(p.proxyPort).trim();
		if (t && !cleanProxyPort(t)) throw new Error('Порт прокси: число от 1 до 65535');
		next.proxyPort = t;
	}
	if (p.searchKeywords !== undefined) {
		if (!Array.isArray(p.searchKeywords)) throw new Error('Некорректные префиксы поиска');
		if (p.searchKeywords.length > KEYWORDS_LIMIT) throw new Error('Слишком много префиксов');
		const keys = new Set();
		for (const k of p.searchKeywords) {
			const key = k && typeof k.key === 'string' ? k.key.trim().toLowerCase() : '';
			if (!KEYWORD_RE.test(key)) throw new Error('Префикс — одно короткое слово (буквы, цифры), без пробелов: «' + (key || '…') + '»');
			if (keys.has(key)) throw new Error('Префикс «' + key + '» уже есть');
			keys.add(key);
			if (!k.name || !String(k.name).trim()) throw new Error('У префикса «' + key + '» нет названия');
			if (!validTemplate(k.url)) throw new Error('Адрес для «' + key + '» должен начинаться с http:// или https:// и содержать %s на месте запроса');
		}
		next.searchKeywords = cleanKeywords(p.searchKeywords);
	}
	if (p.torPath !== undefined) {
		const t = String(p.torPath).trim();
		if (t.length > 1024 || (t && !path.isAbsolute(t))) throw new Error('Путь к tor: полный путь к файлу');
		next.torPath = t;
	}
	if (p.cacheDir !== undefined) {
		if (typeof p.cacheDir !== 'string' || p.cacheDir.length > 1024 || (p.cacheDir && !path.isAbsolute(p.cacheDir))) throw new Error('Некорректная папка кеша');
		next.cacheDir = p.cacheDir;
	}
	if (p.bmBackupDir !== undefined) {
		if (typeof p.bmBackupDir !== 'string' || p.bmBackupDir.length > 1024 || (p.bmBackupDir && !path.isAbsolute(p.bmBackupDir))) throw new Error('Некорректная папка для копий');
		next.bmBackupDir = p.bmBackupDir;
	}
	for (const key of ['bmDefaultFolder', 'bmLastFolder']) {
		if (p[key] === undefined) continue;
		const v = cleanFolderRef(p[key], key === 'bmDefaultFolder');
		if (v !== p[key] || (v && v !== 'last' && !data.folders.some((f) => f.id === v))) throw new Error('Нет такой папки');
		next[key] = v;
	}
	for (const key of ['spaceFiles', 'spaceTerminal']) {
		if (p[key] === undefined) continue;
		if (typeof p[key] !== 'string' || p[key].length > 40) throw new Error('Некорректное пространство');
		next[key] = p[key];
	}
	if (p.downloadDir !== undefined) {
		if (typeof p.downloadDir !== 'string' || p.downloadDir.length > 1024 || (p.downloadDir && !path.isAbsolute(p.downloadDir))) throw new Error('Некорректная папка загрузок');
		next.downloadDir = p.downloadDir;
	}
	if (next.engine === 'custom' && !next.customTemplate) throw new Error('Укажи шаблон адреса для своего поисковика');
	// Панель настроек нельзя убрать, пока у настроек нет горячей клавиши: иначе до них не добраться
	keepSettingsButton(next);
	data.settings = next;
	scheduleSave();
	changed('settings');
	return rawSettings();
}

// Страница результатов поиска одного из поисковиков (в подсказках она только дублирует историю поиска)
function isSearchUrl(url) {
	const templates = Object.values(ENGINES).map((e) => e.url);
	if (data.settings.customTemplate) templates.push(data.settings.customTemplate);
	for (const k of data.settings.searchKeywords) templates.push(k.url);
	return templates.some((t) => url.startsWith(t.slice(0, t.indexOf('%s'))));
}

// «w кошки» → поисковик с префиксом w; без префикса — null
function keywordSearch(text) {
	const m = /^(\S+)\s+(\S[\s\S]*)$/u.exec(String(text || '').trim());
	if (!m) return null;
	const k = data.settings.searchKeywords.find((x) => x.key === m[1].toLowerCase());
	return k ? { keyword: k, query: m[2].trim(), url: k.url.split('%s').join(encodeURIComponent(m[2].trim())) } : null;
}

function searchUrl(text, engineId) {
	const kw = keywordSearch(text);
	if (kw) return kw.url;
	const s = data.settings;
	const engine = engineId && engineId !== 'default' && (engineId === 'custom' ? s.customTemplate : Object.hasOwn(ENGINES, engineId)) ? engineId : s.engine;
	const template = engine === 'custom' ? s.customTemplate : ENGINES[engine].url;
	return template.split('%s').join(encodeURIComponent(text));
}

function trimHistory() {
	if (data.searchHistory.length > HISTORY_LIMIT) {
		data.searchHistory.sort((a, b) => b.last - a.last);
		data.searchHistory.length = HISTORY_LIMIT;
	}
}

function addSearch(query) {
	const q = str(query, 200).trim();
	if (!q) return;
	const key = q.toLowerCase();
	const h = data.searchHistory.find((x) => x.q.toLowerCase() === key);
	if (h) {
		h.q = q;
		h.count++;
		h.last = Date.now();
	} else {
		data.searchHistory.push({ q, count: 1, last: Date.now() });
		trimHistory();
	}
	scheduleSave();
	changed('searches');
}

function removeSearch(query) {
	const key = String(query).toLowerCase();
	data.searchHistory = data.searchHistory.filter((x) => x.q.toLowerCase() !== key);
	scheduleSave();
	changed('searches');
}

function clearSearches() {
	data.searchHistory = [];
	scheduleSave();
	changed('searches');
}

function searchCount() {
	return data.searchHistory.length;
}

// Подсказки из истории: совпадения с началом запроса выше, дальше — свежие
function searchSuggestions(query, limit) {
	const key = String(query).trim().toLowerCase();
	let list = data.searchHistory;
	if (key) list = list.filter((h) => h.q.toLowerCase() !== key && h.q.toLowerCase().includes(key));
	return list
		.slice()
		.sort((a, b) => {
			if (key) {
				const as = a.q.toLowerCase().startsWith(key);
				const bs = b.q.toLowerCase().startsWith(key);
				if (as !== bs) return as ? -1 : 1;
			}
			return b.last - a.last;
		})
		.slice(0, limit)
		.map((h) => h.q);
}

// ---------- Закладки ----------

function bookmarksState() {
	return { bookmarks: data.bookmarks, folders: data.folders, colors: FOLDER_COLORS };
}

function findBookmarkByUrl(url) {
	return data.bookmarks.find((b) => b.url === url) || null;
}

function folderIdSet() {
	return new Set(data.folders.map((f) => f.id));
}

function addBookmark(b) {
	if (data.bookmarks.length >= BOOKMARKS_LIMIT) throw new Error('Слишком много закладок');
	const bm = sanitizeBookmark({ ...b, id: '', iconTone: undefined, added: Date.now() }, folderIdSet(), new Set(data.bookmarks.map((x) => x.id)));
	if (!bm) throw new Error(BAD_URL);
	const existing = findBookmarkByUrl(bm.url);
	if (existing) return existing;
	data.bookmarks.push(bm);
	scheduleSave();
	changed('bookmarks');
	return bm;
}

function updateBookmark(id, patch) {
	const b = data.bookmarks.find((x) => x.id === id);
	if (!b) throw new Error('Закладка не найдена');
	if (patch.url !== undefined) {
		const url = cleanUrl(patch.url);
		if (!url) throw new Error(BAD_URL);
		b.url = url;
	}
	if (patch.title !== undefined) b.title = str(patch.title, 300).trim() || b.url;
	if (patch.customIcon !== undefined) b.customIcon = cleanCustomIcon(patch.customIcon);
	if (patch.folder !== undefined && patch.folder !== b.folder) {
		if (patch.folder === HIDDEN_FOLDER) b.prevFolder = b.folder || undefined;
		else delete b.prevFolder;
		b.folder = folderIdSet().has(patch.folder) ? patch.folder : null;
	}
	scheduleSave();
	changed('bookmarks');
}

// «Скрыть»: закладка уходит в папку «Скрытые» и помнит, откуда пришла
function hideBookmark(id) {
	const b = data.bookmarks.find((x) => x.id === id);
	if (!b) throw new Error('Закладка не найдена');
	if (b.folder === HIDDEN_FOLDER) return;
	b.prevFolder = b.folder || undefined;
	b.folder = HIDDEN_FOLDER;
	scheduleSave();
	changed('bookmarks');
}

// «Показать»: назад в прежнюю папку, а если её уже нет — в корень
function unhideBookmark(id) {
	const b = data.bookmarks.find((x) => x.id === id);
	if (!b) throw new Error('Закладка не найдена');
	if (b.folder !== HIDDEN_FOLDER) return;
	b.folder = b.prevFolder && folderIdSet().has(b.prevFolder) ? b.prevFolder : null;
	delete b.prevFolder;
	scheduleSave();
	changed('bookmarks');
}

function removeBookmark(id) {
	data.bookmarks = data.bookmarks.filter((x) => x.id !== id);
	scheduleSave();
	changed('bookmarks');
}

// Для «Отменить» после удаления: возвращает закладку с прежним id и датой
function restoreBookmark(raw) {
	const bm = sanitizeBookmark(raw, folderIdSet(), new Set(data.bookmarks.map((x) => x.id)));
	if (bm && !findBookmarkByUrl(bm.url)) {
		data.bookmarks.push(bm);
		scheduleSave();
		changed('bookmarks');
	}
}

// Цвета папок: в закладках хранится только hex из этого списка
const FOLDER_COLORS = [
	{ name: 'Красный', hex: '#e5646e' }, { name: 'Оранжевый', hex: '#e8955a' }, { name: 'Жёлтый', hex: '#e2c04d' },
	{ name: 'Зелёный', hex: '#6fc283' }, { name: 'Бирюзовый', hex: '#4fc1c7' }, { name: 'Синий', hex: '#6c8cf0' },
	{ name: 'Фиолетовый', hex: '#a98af0' }, { name: 'Розовый', hex: '#ec86bf' },
];
const cleanFolderColor = (v) => (FOLDER_COLORS.some((c) => c.hex === v) ? v : '');

function setFolderColor(id, color) {
	const f = data.folders.find((x) => x.id === id);
	if (!f) throw new Error('Папка не найдена');
	if (id === HIDDEN_FOLDER) throw new Error('У папки «Скрытые» цвет не меняется');
	f.color = cleanFolderColor(color);
	scheduleSave();
	changed('bookmarks');
}

function addFolder(name) {
	const n = str(name, 100).trim();
	if (!n) throw new Error('Введи название папки');
	const existing = data.folders.find((f) => f.name.toLowerCase() === n.toLowerCase());
	if (existing) return existing;
	const f = { id: newId(), name: n, color: '' };
	data.folders.push(f);
	scheduleSave();
	changed('bookmarks');
	return f;
}

function renameFolder(id, name) {
	const f = data.folders.find((x) => x.id === id);
	const n = str(name, 100).trim();
	if (!f) throw new Error('Папка не найдена');
	if (id === HIDDEN_FOLDER) throw new Error('Папку «Скрытые» нельзя переименовать');
	if (!n) throw new Error('Введи название папки');
	f.name = n;
	scheduleSave();
	changed('bookmarks');
}

// Закладки из удалённой папки остаются, просто без папки
function removeFolder(id) {
	if (id === HIDDEN_FOLDER) throw new Error('Папку «Скрытые» нельзя удалить');
	data.folders = data.folders.filter((f) => f.id !== id);
	for (const b of data.bookmarks) {
		if (b.folder === id) b.folder = null;
	}
	for (const key of ['bmDefaultFolder', 'bmLastFolder']) if (data.settings[key] === id) data.settings[key] = ''; // папки больше нет: закладки снова кладутся без папки
	scheduleSave();
	changed('bookmarks');
}

// Импорт закладок из HTML других браузеров: уже существующие адреса пропускаются
function importBookmarkItems(items) {
	if (!Array.isArray(items)) throw new Error('Некорректные данные');
	const urls = new Set(data.bookmarks.map((b) => b.url));
	const base = Date.now();
	let added = 0;
	let skipped = 0;
	let folders = 0;
	const ids = [];
	items.slice(0, BOOKMARKS_LIMIT).forEach((it, index) => {
		const url = it && typeof it === 'object' ? cleanUrl(it.url) : '';
		if (!url || urls.has(url)) {
			skipped++;
			return;
		}
		urls.add(url);
		let folder = null;
		const name = str(it.folder, 100).trim();
		if (name) {
			let f = data.folders.find((x) => x.name.toLowerCase() === name.toLowerCase());
			if (!f) {
				f = { id: newId(), name, color: '' };
				data.folders.push(f);
				folders++;
			}
			folder = f.id;
		}
		const id = newId();
		data.bookmarks.push({ id, title: str(it.title, 300).trim() || url, url, icon: cleanIcon(it.icon), folder, added: base - index });
		ids.push(id);
		added++;
	});
	scheduleSave();
	changed('bookmarks');
	return { added, skipped, folders, ids };
}

// Тон иконки закладки: 'dark' — однотонная тёмная, 'light' — однотонная светлая, '' — цветная или не определить.
// Однотонную иконку того же тона, что и тема, страницы показывают инвертированной: иначе её не видно на фоне
const ICON_TONES = new Set(['dark', 'light', '']);
function setBookmarkTones(map) {
	let n = 0;
	for (const b of data.bookmarks) {
		const t = map[b.id];
		if (t && ICON_TONES.has(t.tone) && b.icon === t.icon && b.iconTone !== t.tone) {
			b.iconTone = t.tone;
			n++;
		}
	}
	if (!n) return;
	scheduleSave();
	changed('bookmarks');
}

// Иконки закладкам, у которых её нет: { id: адрес иконки }. Уже заданные не трогаем
function setBookmarkIcons(map) {
	let n = 0;
	for (const b of data.bookmarks) {
		const icon = map[b.id] && cleanIcon(map[b.id]);
		if (icon && !b.icon) {
			b.icon = icon;
			delete b.iconTone;
			n++;
		}
	}
	if (!n) return;
	scheduleSave();
	changed('bookmarks');
}

function escapeHtml(s) {
	return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Формат Netscape — его понимают Chrome, Firefox, Vivaldi и остальные
function exportBookmarksHtml() {
	const line = (b, indent) => indent + '<DT><A HREF="' + escapeHtml(b.url) + '" ADD_DATE="' + Math.floor(b.added / 1000) + '"'
		+ (b.icon ? ' ICON_URI="' + escapeHtml(b.icon) + '"' : '') + '>' + escapeHtml(b.title) + '</A>';
	const out = [
		'<!DOCTYPE NETSCAPE-Bookmark-file-1>',
		'<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
		'<TITLE>Bookmarks</TITLE>',
		'<H1>Bookmarks</H1>',
		'<DL><p>',
	];
	for (const f of data.folders) {
		out.push('\t<DT><H3>' + escapeHtml(f.name) + '</H3>', '\t<DL><p>');
		for (const b of data.bookmarks) {
			if (b.folder === f.id) out.push(line(b, '\t\t'));
		}
		out.push('\t</DL><p>');
	}
	for (const b of data.bookmarks) {
		if (!b.folder) out.push(line(b, '\t'));
	}
	out.push('</DL><p>', '');
	return out.join('\n');
}

// Резервная копия только закладок и папок
function bookmarksBackup() {
	return { app: 'problet', kind: 'bookmarks', version: 1, exported: new Date().toISOString(), folders: data.folders, bookmarks: data.bookmarks };
}

// Восстановление из копии: закладки и папки заменяются целиком, остальное не трогается
function restoreBookmarks(raw) {
	if (!raw || typeof raw !== 'object' || !Array.isArray(raw.bookmarks)) throw new Error('Это не копия закладок');
	const inc = sanitize({ folders: raw.folders, bookmarks: raw.bookmarks });
	data.folders = inc.folders;
	data.bookmarks = inc.bookmarks;
	const ids = new Set(data.folders.map((f) => f.id));
	for (const key of ['bmDefaultFolder', 'bmLastFolder']) {
		const v = data.settings[key];
		if (v && v !== 'last' && !ids.has(v)) data.settings[key] = '';
	}
	scheduleSave();
	changed('bookmarks');
	return { bookmarks: data.bookmarks.length, folders: data.folders.length };
}

// Папка, куда класть новую закладку по настройке
function defaultFolder() {
	const s = data.settings;
	const id = s.bmDefaultFolder === 'last' ? s.bmLastFolder : s.bmDefaultFolder;
	return id && data.folders.some((f) => f.id === id) ? id : null;
}

// ---------- Резервная копия ----------

// После импорта браузера файл данных уже заменён: прежнее содержимое памяти на диск больше не пишется
function stop() {
	clearTimeout(timer);
	timer = null;
	file = null;
}

// Всё содержимое хранилища для полного экспорта браузера
function exportAll() {
	save();
	return JSON.parse(JSON.stringify(data));
}

function exportData() {
	return {
		app: 'problet',
		version: 1,
		exported: new Date().toISOString(),
		settings: data.settings,
		folders: data.folders,
		bookmarks: data.bookmarks,
		searchHistory: data.searchHistory,
	};
}

// Синхронизация: закладки и настройки уходят снимком. В настройки не входят то, что относится к этому устройству: папки, обновления, доступ нейросетей (MCP), сами переключатели синхронизации
const SYNC_SKIP = /Dir$|^sync|^mcp|^update|^autoUpdate$|^autoRestart$|^welcomeDone$|^torPath$/;
function syncSettingsGet() {
	return Object.fromEntries(Object.entries(data.settings).filter(([k]) => !SYNC_SKIP.test(k)));
}
function syncSettingsApply(remote) {
	if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return;
	const own = Object.fromEntries(Object.entries(remote).filter(([k]) => !SYNC_SKIP.test(k)));
	data.settings = sanitizeSettings({ ...data.settings, ...own });
	scheduleSave();
	changed('settings');
}
function syncBookmarksGet() {
	return { folders: data.folders, bookmarks: data.bookmarks };
}
// mode: 'replace' — закладки и папки становятся такими же, как в аккаунте; 'merge' — добавляются к текущим
function syncBookmarksApply(remote, mode) {
	if (!remote || typeof remote !== 'object') return;
	return importData({ app: 'problet', folders: remote.folders, bookmarks: remote.bookmarks, searchHistory: data.searchHistory }, mode);
}

function looksLikeBackup(raw) {
	return !!raw && typeof raw === 'object' && !Array.isArray(raw)
		&& (raw.app === 'problet' || Array.isArray(raw.bookmarks) || Array.isArray(raw.searchHistory));
}

// mode: 'merge' — добавить к текущим (настройки не трогаем), 'replace' — заменить всё
function importData(raw, mode) {
	const inc = sanitize(raw);
	if (mode === 'replace') {
		const hasSettings = raw.settings && typeof raw.settings === 'object';
		data = {
			...inc,
			settings: hasSettings ? inc.settings : data.settings,
			session: data.session,
			cacheClearedAt: data.cacheClearedAt,
			visits: data.visits,
			downloads: data.downloads,
			zoom: data.zoom,
			permissions: data.permissions,
			blockedTotal: data.blockedTotal,
		};
		trimHistory();
		scheduleSave();
		changed('all');
		return { bookmarks: inc.bookmarks.length, folders: inc.folders.length, searches: inc.searchHistory.length, skipped: 0 };
	}

	const folderMap = new Map();
	let folders = 0;
	for (const f of inc.folders) {
		let target = data.folders.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
		if (!target) {
			target = { id: data.folders.some((x) => x.id === f.id) ? newId() : f.id, name: f.name, color: cleanFolderColor(f.color) };
			data.folders.push(target);
			folders++;
		}
		folderMap.set(f.id, target.id);
	}

	const urls = new Set(data.bookmarks.map((b) => b.url));
	const ids = new Set(data.bookmarks.map((b) => b.id));
	let bookmarks = 0;
	let skipped = 0;
	for (const b of inc.bookmarks) {
		if (urls.has(b.url)) {
			skipped++;
			continue;
		}
		urls.add(b.url);
		const id = ids.has(b.id) ? newId() : b.id;
		ids.add(id);
		data.bookmarks.push({ ...b, id, folder: b.folder ? folderMap.get(b.folder) || null : null });
		bookmarks++;
	}

	let searches = 0;
	for (const h of inc.searchHistory) {
		const cur = data.searchHistory.find((x) => x.q.toLowerCase() === h.q.toLowerCase());
		if (cur) {
			cur.count += h.count;
			cur.last = Math.max(cur.last, h.last);
		} else {
			data.searchHistory.push(h);
			searches++;
		}
	}
	trimHistory();
	scheduleSave();
	changed('all');
	return { bookmarks, folders, searches, skipped };
}

module.exports = {
	stop,
	exportAll,
	getPermissions, setPermissionDefault, setSitePermission, clearSitePermissions,
	TWO_ROWS_MIN, EXT_BTN, CONTAINER_COLORS,
	init, flush,
	getSettings, rawSettings, setSafe, isSafe, setSettings, resetSettings, engineList, searchUrl, ARROWS,
	addSearch, removeSearch, clearSearches, searchCount, searchSuggestions,
	bookmarksState, findBookmarkByUrl, addBookmark, updateBookmark, removeBookmark, restoreBookmark,
	addFolder, renameFolder, removeFolder, setFolderColor, FOLDER_COLORS, importBookmarkItems, setBookmarkIcons, setBookmarkTones, exportBookmarksHtml, bookmarksBackup, restoreBookmarks, defaultFolder,
	exportData, looksLikeBackup, importData, syncSettingsGet, syncSettingsApply, syncBookmarksGet, syncBookmarksApply,
	getSession, setSession, getWindow, setWindow, getCacheClearedAt, setCacheClearedAt,
	onChange, notify: changed, DEFAULT_SPACE, SPACES_LIMIT,
	addBlocked, blockedTotal,
	getZoom, setZoom,
	hideBookmark, unhideBookmark, HIDDEN_FOLDER, addVisit, isSearchUrl, updateVisitTitle, visitsList, removeVisit, clearVisits, searchVisits, getDownloads, setDownloads, keywordSearch, pruneVisits, clearVisitsSince, topSites, DEFAULT_KEYWORDS,
};
