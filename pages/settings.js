const $ = (id) => document.getElementById(id);
const statusEl = $('status');

function say(text, bad) {
	statusEl.textContent = text;
	statusEl.className = bad ? 'status bad' : 'status';
}

function errText(e) {
	return String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
}

async function run(fn) {
	try {
		await fn();
	} catch (e) {
		say(errText(e), true);
	}
}

// Настройки, зависящие от других (data-dep="ключ", "ключ!=значение", несколько через &), скрыты, пока условие не выполнено
function applyDeps() {
	for (const el of document.querySelectorAll('[data-dep]')) {
		const ok = el.dataset.dep.split('&').every((cond) => {
			const m = /^([\w]+)(!?=)?(.*)$/.exec(cond);
			const v = current[m[1]];
			if (!m[2]) return !!v;
			return m[2] === '=' ? String(v) === m[3] : String(v) !== m[3];
		});
		el.classList.toggle('dep-off', !ok);
	}
}

function showCustom(on) {
	$('custom-row').classList.toggle('hidden', !on);
	$('custom-hint').classList.toggle('hidden', !on);
}

async function load() {
	const { settings, safeMode, engines, accents, searchCount, version, arrowSets, themes: th, defaultKeywords: dk, eggDay } = await problet.getSettings();
	if (!eggDay && $('eggs-row')) $('eggs-row').remove(); // выключатель пасхалок есть только 1 апреля, 31 декабря и 1 января
	$('safe-banner').classList.toggle('hidden', !safeMode);
	defaultKeywords = dk;
	arrows = arrowSets;
	themes = th;
	accentSet = accents;
	fillSelect($('bg-tint'), Object.entries(th.tints));
	fillSelect($('contrast'), Object.entries(th.contrasts));
	fillSelect($('icon-weight'), Object.entries(th.iconWeights));
	fillSelect($('ui-scale'), th.scales.map((n) => [String(n), n + '%']));
	$('ui-scale').value = String(settings.uiScale);
	$('app-version').textContent = version;
	current = settings;
	renderArrows();
	renderHotkeys();
	renderPanels();
	const select = $('engine');
	select.textContent = '';
	for (const e of engines) {
		const option = document.createElement('option');
		option.value = e.id;
		option.textContent = e.name;
		select.append(option);
	}
	select.value = settings.engine;
	const ntEngine = $('nt-engine');
	ntEngine.textContent = '';
	ntEngine.append(new Option('Стандартный', 'default'));
	for (const e of engines) ntEngine.append(new Option(e.name, e.id));
	$('custom').value = settings.customTemplate;
	showCustom(settings.engine === 'custom');
	$('history-count').textContent = 'Сохранено запросов: ' + searchCount;

	for (const el of document.querySelectorAll('[data-setting]')) {
		const v = settings[el.dataset.setting];
		if (el.type === 'checkbox') el.checked = !!v;
		else el.value = v;
	}
	$('startup-url').value = settings.startupUrl;
	$('login-templates').value = (settings.loginTemplates || []).join('\n');
	showDownloadDir();
	$('startup-url-row').classList.toggle('hidden', settings.startup !== 'url');

	renderSwatches();
	renderPresets();
	applyDeps();
	$('home-version').textContent = version + (updaterBeta ? ' beta' : '');
	renderNtBookmarks();
}

function fillSelect(sel, pairs) {
	const v = sel.value;
	sel.textContent = '';
	for (const [value, label] of pairs) sel.append(new Option(label, value));
	if (v) sel.value = v;
}

const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
const accentHex = (v) => (isHex(v) ? v : ((accentSet.find((a) => a.id === v) || accentSet[0] || {}).color || '#7c9cf5'));

function renderSwatches() {
	const box = $('swatches');
	box.textContent = '';
	for (const a of accentSet) {
		const b = document.createElement('button');
		b.className = 'swatch' + (a.id === current.accent ? ' active' : '');
		b.dataset.accent = a.id;
		const dot = document.createElement('i');
		dot.style.background = a.color;
		b.append(dot, a.name);
		box.append(b);
	}
	// Свой цвет: палитра системы
	const own = document.createElement('label');
	own.className = 'swatch own' + (isHex(current.accent) ? ' active' : '');
	own.title = 'Выбрать свой цвет';
	const dot = document.createElement('i');
	dot.style.background = isHex(current.accent) ? current.accent : 'conic-gradient(#f28b9b, #f5d77a, #7fcf9a, #6cb2f0, #b79cf0, #f28b9b)';
	const input = document.createElement('input');
	input.type = 'color';
	input.value = accentHex(current.accent);
	input.addEventListener('input', () => { dot.style.background = input.value; });
	input.addEventListener('change', () => applyTheme({ accent: input.value.toLowerCase() }));
	own.append(dot, isHex(current.accent) ? 'Свой ' + current.accent : 'Свой цвет', input);
	box.append(own);
}

// Набор темы: превью из фона, панели и акцента
function presetCard(p, own) {
	const t = p.theme;
	const card = document.createElement('div');
	card.className = 'preset';
	card.tabIndex = 0;
	card.setAttribute('role', 'button');
	const same = themes.keys.every((k) => String(t[k]) === String(current[k]));
	card.classList.toggle('active', same);
	const look = document.createElement('div');
	look.className = 'look';
	const pal = themes.palettes[t.darkTheme ? 'dark' : 'light'][t.bgTint];
	for (const color of [pal[0], pal[2], accentHex(t.accent)]) {
		const sp = document.createElement('span');
		sp.style.background = color;
		if (color === accentHex(t.accent)) sp.className = 'acc';
		look.append(sp);
	}
	const name = document.createElement('b');
	name.textContent = p.name;
	const info = document.createElement('small');
	info.textContent = [t.darkTheme ? 'тёмная' : 'светлая', themes.tints[t.bgTint].split(' ')[0].toLowerCase(), t.contrast === 'high' ? 'контрастная' : '', t.uiScale !== 100 ? t.uiScale + '%' : '', { thin: 'тонкие иконки', thick: 'толстые иконки' }[t.iconWeight] || ''].filter(Boolean).join(', ');
	card.append(look, name, info);
	const apply = () => applyTheme({ ...t }, 'Набор «' + p.name + '» применён');
	card.addEventListener('click', apply);
	card.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			apply();
		}
	});
	if (own) {
		const del = document.createElement('button');
		del.className = 'del';
		del.innerHTML = ico('close');
		del.title = 'Удалить набор';
		del.addEventListener('click', (e) => {
			e.stopPropagation();
			run(async () => {
				const r = await problet.setSettings({ themePresets: current.themePresets.filter((x) => x.id !== p.id) });
				current = r;
				renderPresets();
				say('Набор «' + p.name + '» удалён');
			});
		});
		card.append(del);
	}
	return card;
}

// Выбор стрелок «назад/вперёд»: кнопки с SVG-парами
function renderArrows() {
	const box = $('arrow-pick');
	box.textContent = '';
	for (const [k, a] of Object.entries(PROBLET_ICONS.ARROWS)) {
		const b = document.createElement('button');
		b.type = 'button';
		b.title = a.label;
		b.setAttribute('role', 'radio');
		b.setAttribute('aria-checked', String(current.arrows === k));
		b.classList.toggle('on', current.arrows === k);
		b.innerHTML = PROBLET_ICONS.arrow(k, 'back') + PROBLET_ICONS.arrow(k, 'forward');
		b.addEventListener('click', () => applyTheme({ arrows: k }));
		box.append(b);
	}
}

function renderPresets() {
	const box = $('presets');
	box.textContent = '';
	for (const p of themes.presets) box.append(presetCard(p, false));
	for (const p of current.themePresets || []) box.append(presetCard(p, true));
}

// Меняет параметры темы и перерисовывает весь раздел
function applyTheme(patch, message) {
	return run(async () => {
		current = await problet.setSettings(patch);
		for (const el of document.querySelectorAll('[data-setting]')) {
			const k = el.dataset.setting;
			if (!Object.hasOwn(patch, k)) continue;
			if (el.type === 'checkbox') el.checked = !!current[k];
			else el.value = current[k];
		}
		$('ui-scale').value = String(current.uiScale);
		renderSwatches();
		renderPresets();
		renderArrows();
		if (Object.hasOwn(patch, 'arrows')) renderPanels();
		say(message || 'Сохранено');
	});
}

let current = {};
let arrows = {};
let themes = { presets: [], tints: {}, contrasts: {}, scales: [], iconWeights: {}, keys: [], palettes: {} };
let accentSet = [];
let defaultKeywords = [];

// ---------- Панели и кнопки ----------

const PANEL_NAMES = { tabs: 'Панель вкладок', toolbar: 'Панель инструментов', bmbar: 'Панель закладок', extra: 'Четвёртая панель', side: 'Боковая панель', page: 'Окно вкладки' };
const BTN_NAMES = { flex: 'Переменный промежуток', gap: 'Промежуток', text: 'Текст', icon: 'Значок', clock: 'Часы', date: 'Дата', spaces: 'Пространства', newtab: 'Новая вкладка', winctl: 'Кнопки окна (свернуть, развернуть, закрыть)', winclose: 'Закрыть окно', back: 'Назад', forward: 'Вперёд', reload: 'Обновить страницу', update: 'Значок обновления', darkpage: 'Тёмная тема страницы', translate: 'Перевод страницы', chars: 'Таблица символов', bookmarks: 'Закладки', passwords: 'Пароли', notepad: 'Блокнот', calc: 'Калькулятор', terminal: 'Терминал', qr: 'QR-код страницы', share: 'Problet Share', webpanels: 'Веб-панели', history: 'История поиска', downloads: 'Загрузки', settings: 'Настройки' };
// Что делает кнопка: показывается в меню добавления. single — на окно одна
const BTN_INFO = {
	back: 'Возвращает на предыдущую страницу вкладки',
	forward: 'Идёт вперёд по истории вкладки',
	reload: 'Обновляет страницу, пока она грузится — останавливает загрузку',
	newtab: 'Открывает новую вкладку; правая кнопка — вкладка инкогнито',
	spaces: 'Название текущего пространства; по нажатию открывается список пространств. На окно одна',
	winctl: 'Свернуть, развернуть и закрыть окно. Вид, порядок и размер настраиваются. На окно одна',
	winclose: 'Закрывает окно браузера. Можно ставить сколько угодно раз',
	update: 'Появляется, когда для браузера есть новая версия. На окно одна',
	translate: 'Переводит страницу на язык интерфейса',
	darkpage: 'Включает тёмную тему на открытой странице',
	clock: 'Часы. У каждых свои настройки: например, вторые часы с другим часовым поясом',
	date: 'Сегодняшняя дата. У каждой свои настройки и вид; по нажатию может открываться календарь',
	chars: 'Таблица символов и эмодзи: выбранный символ вставляется в поле',
	bookmarks: 'Открывает страницу закладок',
	passwords: 'Открывает менеджер паролей',
	notepad: 'Открывает блокнот',
	calc: 'Открывает калькулятор',
	terminal: 'Открывает новый терминал',
	qr: 'Показывает QR-код адреса открытой страницы, чтобы открыть её на телефоне',
	share: 'Показывает открытую вкладку другим людям: приглашённым и/или по ссылке. Здесь же приглашения тебе',
	webpanels: 'Список веб-панелей: сайт в узкой панели рядом со страницей. Отсюда же добавляется текущая страница',
	history: 'Открывает историю',
	downloads: 'Открывает загрузки; может подсвечиваться и показывать число идущих загрузок',
	settings: 'Открывает настройки',
	flex: 'Занимает всё свободное место панели и отодвигает соседние кнопки к краям. Несколько промежутков делят место поровну',
	gap: 'Пустое место размером с одну кнопку',
	text: 'Просто надпись. Текст задаётся в настройках кнопки',
	icon: 'Значок svg без действия при нажатии. Рисуется в редакторе или берётся из файла',
};
const BTN_SINGLE = ['spaces', 'winctl', 'update'];
const BTN_MULTI = ['back', 'forward', 'reload', 'newtab', 'translate', 'darkpage', 'clock', 'date', 'chars', 'bookmarks', 'passwords', 'notepad', 'calc', 'terminal', 'qr', 'share', 'webpanels', 'history', 'downloads', 'settings', 'flex', 'gap', 'text', 'icon', 'winclose'];
const BTN_UNLIMITED = ['winclose']; // без предела копий
const BTN_OWN_OPTIONS = ['clock', 'date', 'text', 'icon']; // у этих настройки у каждой копии свои, у остальных общие
const btnType = (id) => id.split('~')[0];
const MAIN_NAMES = { 'm:tabs': 'Вкладки', 'm:address': 'Адресная строка', 'm:bookmarks': 'Закладки' };
// Настройки отдельных кнопок: открываются шестерёнкой на карточке кнопки. Ключи и проверка — в store.js (BTN_OPTIONS)
const BTN_OPTIONS = {
	winctl: [
		{ key: 'style', type: 'select', label: 'Вид кнопок', note: '«Как в системе»: на macOS три цветных кружка, на остальных системах плоские кнопки', options: () => [['system', 'Как в системе'], ['problet', 'Problet'], ['circles', 'Кружки'], ['flat', 'Плоские']] },
		{ key: 'order', type: 'select', label: 'Порядок кнопок', note: '«Как в системе»: на macOS закрыть, свернуть, развернуть, на остальных системах свернуть, развернуть, закрыть', options: () => [['system', 'Как в системе'], ['min,max,close', 'Windows: свернуть, развернуть, закрыть'], ['close,min,max', 'macOS: закрыть, свернуть, развернуть'], ['min,close,max', 'Свой: свернуть, закрыть, развернуть'], ['max,min,close', 'Свой: развернуть, свернуть, закрыть'], ['max,close,min', 'Свой: развернуть, закрыть, свернуть'], ['close,max,min', 'Свой: закрыть, развернуть, свернуть']] },
		{ key: 'size', type: 'text', label: 'Размер кнопок', note: 'В процентах от обычного, от 50 до 200', placeholder: '100' },
	],
	darkpage: [
		{ key: 'remember', type: 'switch', label: 'Сохранять состояние между перезагрузками сайта', note: 'Если на сайте включить тёмную тему, после перезагрузки она включится снова' },
	],
	clock: [
		{ key: 'ampm', type: 'switch', label: 'Показывать время в AM/PM' },
		{ key: 'seconds', type: 'switch', label: 'Показывать секунды' },
		{ key: 'tz', type: 'text', label: 'Другой часовой пояс', note: 'Смещение от UTC: +4, -3:30, UTC+5:45. Пусто — местное время', placeholder: 'местное время' },
	],
	date: [
		{ key: 'calendar', type: 'switch', label: 'Открывать системный календарь при нажатии' },
		// образцы — сегодняшняя дата на языке интерфейса
		{ key: 'format', type: 'select', label: 'Вид даты', options: () => [['short', { day: '2-digit', month: '2-digit' }], ['day', { weekday: 'short', day: 'numeric', month: 'short' }], ['long', { day: 'numeric', month: 'long' }], ['full', { day: '2-digit', month: '2-digit', year: 'numeric' }]].map(([v, f]) => [v, new Date().toLocaleDateString(probletLocale(), f)]) },
	],
	downloads: [
		{ key: 'highlight', type: 'switch', label: 'Подсвечивать кнопку, когда файл скачан', note: 'Значок станет цвета акцента и останется таким, пока на него не нажмёшь' },
		{ key: 'count', type: 'switch', label: 'Показывать число идущих загрузок' },
	],
	reload: [
		{ key: 'hard', type: 'switch', label: 'Обновлять страницу без кеша', note: 'Страница заново скачивает картинки, стили и скрипты' },
	],
	newtab: [
		{ key: 'incognito', type: 'switch', label: 'Открывать вкладку инкогнито' },
	],
	text: [
		{ key: 'text', type: 'text', label: 'Надпись', note: 'До 60 знаков', placeholder: 'Текст' },
	],
	icon: [
		{ key: 'svg', type: 'svg', label: 'Рисунок' },
	],
	chars: [
		{ key: 'keep', type: 'switch', label: 'Не закрывать таблицу после выбора символа', note: 'Окошко остаётся открытым, пока не нажмёшь вне его: так можно вставить несколько символов подряд' },
		{ key: 'names', type: 'switch', label: 'Показывать названия символов вместо Unicode-кода', note: 'В таблице символов при наведении на символ показывается его название (например, «Евро» или «Улыбающееся лицо»), а не код вроде U+20AC. Для редких знаков название английское.' },
	],
};
const optsOpen = new Set(); // у каких кнопок раскрыты настройки (переживает перерисовку)

// Настройки кнопки id: свои у часов, даты, надписи и значка (у каждой копии), у остальных общие на тип
function optionsKey(id) {
	return BTN_OWN_OPTIONS.includes(btnType(id)) ? id : btnType(id);
}
function allIds() {
	return ['tabs', 'toolbar', 'bmbar', 'extra', 'side'].flatMap((k) => current.btnLayout[k]);
}

function buttonOptions(id) {
	const box = document.createElement('div');
	box.className = 'popts';
	const type = btnType(id);
	const key0 = optionsKey(id);
	const cur = (current.btnOptions || {})[key0] || {};
	if (!BTN_OWN_OPTIONS.includes(type) && allIds().filter((x) => btnType(x) === type).length > 1) {
		const note = document.createElement('div');
		note.className = 'popts-note';
		note.textContent = 'Эти настройки общие для всех копий кнопки';
		box.append(note);
	}
	const save = (key, value, el) => run(async () => {
		try {
			current = await problet.setSettings({ btnOptions: { [key0]: { [key]: value } } });
		} catch (e) {
			if (el.type === 'checkbox') el.checked = !!cur[key];
			else el.value = cur[key];
			throw e;
		}
		if (el.type === 'text') el.value = current.btnOptions[key0][key];
		if (type === 'text') renderPanels();
		say('Сохранено');
	});
	for (const o of BTN_OPTIONS[type]) {
		const row = document.createElement('div');
		row.className = 'setting';
		const what = document.createElement('div');
		what.className = 'what';
		what.textContent = o.label;
		if (o.note) {
			const small = document.createElement('small');
			small.textContent = o.note;
			what.append(small);
		}
		row.append(what);
		let el;
		if (o.type === 'switch') {
			const label = document.createElement('label');
			label.className = 'switch';
			el = document.createElement('input');
			el.type = 'checkbox';
			el.checked = !!cur[o.key];
			label.append(el, document.createElement('span'));
			row.append(label);
		} else if (o.type === 'select') {
			el = document.createElement('select');
			for (const [v, t] of o.options()) el.append(new Option(t, v));
			el.value = cur[o.key];
			if (o.key === 'format') el.translate = false; // образцы дат — данные
			row.append(el);
		} else if (o.type === 'svg') {
			row.append(svgPicker(id, key0, cur[o.key] || ''));
			box.append(row);
			continue;
		} else {
			el = document.createElement('input');
			el.type = 'text';
			el.value = cur[o.key] || '';
			el.placeholder = o.placeholder || '';
			if (type === 'text') {
				el.maxLength = 60;
				el.translate = false; // надпись — данные пользователя
			}
			row.append(el);
		}
		el.dataset.opt = id + '.' + o.key;
		el.addEventListener('change', () => save(o.key, el.type === 'checkbox' ? el.checked : el.value, el));
		box.append(row);
	}
	return box;
}

// Рисунок кнопки «Значок»: превью, рисование в редакторе, загрузка файла svg и сброс
function svgPicker(id, key0, value) {
	const wrap = document.createElement('div');
	wrap.className = 'svgpick';
	const prev = document.createElement('div');
	prev.className = 'svgprev';
	if (value) {
		const img = document.createElement('img');
		img.src = value;
		img.alt = '';
		prev.append(img);
	} else prev.innerHTML = BLANK_ICON;
	const draw = document.createElement('button');
	draw.textContent = 'Нарисовать';
	draw.dataset.svgDraw = id;
	draw.addEventListener('click', () => {
		location.href = 'problet://svgedit/?bm=' + encodeURIComponent(id);
	});
	const file = document.createElement('input');
	file.type = 'file';
	file.accept = '.svg,image/svg+xml';
	file.hidden = true;
	file.addEventListener('change', () => run(async () => {
		const f = file.files[0];
		if (!f) return;
		if (f.size > 100000) throw new Error('Файл слишком большой: рисунок должен быть меньше 100 КБ');
		const text = await f.text();
		if (!/<svg[\s>]/i.test(text)) throw new Error('Это не svg-файл');
		current = await problet.setSettings({ btnOptions: { [key0]: { svg: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text) } } });
		renderPanels();
		say('Сохранено');
	}));
	const load = document.createElement('button');
	load.textContent = 'Из файла…';
	load.addEventListener('click', () => file.click());
	const reset = document.createElement('button');
	reset.textContent = 'Сбросить';
	reset.disabled = !value;
	reset.addEventListener('click', () => run(async () => {
		current = await problet.setSettings({ btnOptions: { [key0]: { svg: '' } } });
		renderPanels();
		say('Сохранено');
	}));
	wrap.append(prev, draw, load, reset, file);
	return wrap;
}
const BLANK_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5" y="5" width="14" height="14" rx="3.5"/></svg>';

const ico = (name) => PROBLET_ICONS.icon(name, { size: 16 });
function moveButton(text, title, disabled, onClick) {
	const b = document.createElement('button');
	b.className = 'move';
	b.innerHTML = text; // иконка из pages/icons.js
	b.title = title;
	b.disabled = disabled;
	b.addEventListener('click', onClick);
	return b;
}

// tail — приписка после названия: номер копии или надпись; data — это данные пользователя, их не переводят
function listRow(name, muted, tail, data) {
	const row = document.createElement('div');
	row.className = 'prow' + (muted ? ' muted' : '');
	const label = document.createElement('span');
	label.className = 'pname';
	label.textContent = name;
	if (tail) {
		const t = document.createElement('span');
		t.textContent = tail;
		if (data) t.translate = false;
		label.append(t);
	}
	row.append(label);
	return row;
}

function saveLayout(patch, after) {
	run(async () => {
		current = await problet.setSettings(patch);
		renderPanels();
		if (after) after();
		else say('Сохранено');
	});
}

// Свои кнопки: окно создания и изменения
let cbEditing = null;

function cbSync() {
	const t = $('cb-type').value;
	$('cb-url-row').classList.toggle('hidden', t !== 'url');
	$('cb-newtab-row').classList.toggle('hidden', t !== 'url');
	$('cb-script-row').classList.toggle('hidden', t !== 'script');
	$('cb-action-row').classList.toggle('hidden', t !== 'action');
}

function openCustom(c) {
	cbEditing = c || null;
	if (c) cbPanel = '';
	$('cb-title').textContent = c ? 'Изменить кнопку' : 'Новая кнопка';
	const sel = $('cb-action');
	if (!sel.children.length) for (const a of accel.ACTIONS) sel.append(new Option(a.label, a.id));
	$('cb-name').value = c ? c.name : '';
	$('cb-icon').value = c ? c.icon : '';
	$('cb-type').value = c ? c.type : 'url';
	$('cb-url').value = c && c.type === 'url' ? c.value : '';
	$('cb-newtab').checked = !!(c && c.newTab);
	$('cb-script').value = c && c.type === 'script' ? c.value : '';
	if (c && c.type === 'action') sel.value = c.value;
	$('cb-error').textContent = '';
	cbSync();
	$('cb-dialog').showModal();
	$('cb-name').focus();
}

$('cb-type').addEventListener('change', cbSync);
$('cb-cancel').addEventListener('click', () => $('cb-dialog').close());
async function cbSave() {
	const type = $('cb-type').value;
	const value = type === 'url' ? $('cb-url').value.trim() : type === 'script' ? $('cb-script').value : $('cb-action').value;
	const entry = {
		id: cbEditing ? cbEditing.id : 'cb:' + Math.random().toString(36).slice(2, 10).padEnd(8, '0'),
		name: $('cb-name').value, icon: $('cb-icon').value, svg: cbEditing ? cbEditing.svg : '', type, value, newTab: $('cb-newtab').checked,
	};
	const list = cbEditing ? current.customButtons.map((c) => (c.id === entry.id ? entry : c)) : [...current.customButtons, entry];
	try {
		current = await problet.setSettings({ customButtons: list });
		if (!cbEditing && cbPanel && cbPanel !== 'toolbar') {
			// новая кнопка встаёт на панель, с которой её добавляли
			const next = JSON.parse(JSON.stringify(current.btnLayout));
			for (const k of Object.keys(next)) next[k] = next[k].filter((x) => x !== entry.id);
			next[cbPanel].push(entry.id);
			current = await problet.setSettings({ btnLayout: next });
		}
		if (!cbEditing) cbPanel = '';
		$('cb-dialog').close();
		renderPanels();
		return entry;
	} catch (err) {
		$('cb-error').textContent = errText(err);
		return null;
	}
}
$('cb-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	if (await cbSave()) say('Сохранено');
});
// Рисунок для кнопки: сначала сохраняем саму кнопку, затем открываем редактор svg
$('cb-draw').addEventListener('click', async () => {
	const entry = await cbSave();
	if (entry) location.href = 'problet://svgedit/?bm=' + encodeURIComponent(entry.id);
});
// Рисунок мог измениться в редакторе, пока эта страница была открыта
window.addEventListener('focus', async () => {
	try {
		current = (await problet.getSettings()).settings;
		renderPanels();
	} catch (e) { /* страница закрывается */ }
});

function renderPanels() {
	$('overflow-note').classList.toggle('hidden', current.tabsPos === 'row'); // вертикальные вкладки не сжимаются и не прокручиваются
	if (!recording) renderHotkeys(); // у своих кнопок есть клавиши
	const order = current.panelOrder;
	const box = $('panel-order');
	box.textContent = '';
	order.forEach((k, i) => {
		const note = k === 'tabs' && current.tabsPos !== 'row' ? ' (сбоку)' : k === 'bmbar' && !current.bookmarksBar ? ' (выключена)' : k === 'extra' && !current.btnLayout.extra.length ? ' (скрыта, пока пуста)' : '';
		const row = listRow(PANEL_NAMES[k] + note, k === 'page');
		const swap = (d) => {
			const next = [...order];
			[next[i], next[i + d]] = [next[i + d], next[i]];
			saveLayout({ panelOrder: next });
		};
		row.append(moveButton(ico('chevronUp'), 'Выше', i === 0, () => swap(-1)), moveButton(ico('chevronDown'), 'Ниже', i === order.length - 1, () => swap(1)));
		box.append(row);
	});
	const lists = $('btn-lists');
	lists.textContent = '';
	const L = current.btnLayout;
	const panelKeys = ['tabs', 'toolbar', 'bmbar', 'extra', ...(current.sidebar !== 'off' ? ['side'] : [])]; // боковая панель в списках только пока она включена
	for (const key of panelKeys) {
		const head = document.createElement('div');
		head.className = 'plist-head';
		const title = document.createElement('span');
		title.textContent = PANEL_NAMES[key];
		const add = document.createElement('button');
		add.className = 'plist-add';
		add.dataset.add = key;
		add.innerHTML = ico('plus') + '<span>Добавить кнопку</span>';
		add.addEventListener('click', () => openAdd(key));
		head.append(title, add);
		lists.append(head);
		const group = document.createElement('div');
		group.className = 'plist';
		if (!L[key].length) group.append(listRow('Пусто', true));
		L[key].forEach((id, i) => {
			const main = Object.hasOwn(MAIN_NAMES, id);
			const custom = (current.customButtons || []).find((c) => c.id === id);
			const row = main ? listRow(MAIN_NAMES[id]) : listRow(...buttonTitle(id, custom));
			row.dataset.btn = id;
			// Главные элементы стоят на своих панелях, остальные кнопки можно переселить на любую
			if (!main) {
				const sel = document.createElement('select');
				for (const p of panelKeys) sel.append(new Option(PANEL_NAMES[p], p));
				sel.value = key;
				sel.addEventListener('change', () => {
					const next = JSON.parse(JSON.stringify(L));
					for (const k of Object.keys(next)) next[k] = next[k].filter((x) => x !== id);
					// Кнопка встаёт на то место панели, где стояла раньше (если помним), иначе в конец
					next[sel.value].splice(rememberedPlace(next[sel.value], ((current.btnMemory || {})[sel.value]) || [], id), 0, id);
					saveLayout({ btnLayout: next });
				});
				row.append(sel);
			}
			let opts = null;
			if (BTN_OPTIONS[btnType(id)]) {
				const gear = moveButton(ico('settings'), 'Настройки кнопки', false, () => {
					if (optsOpen.has(id)) optsOpen.delete(id);
					else optsOpen.add(id);
					renderPanels();
				});
				gear.dataset.opts = id;
				gear.classList.toggle('on', optsOpen.has(id));
				row.append(gear);
				if (optsOpen.has(id)) opts = buttonOptions(id);
			}
			// Панель по кругу: «вперёд» с последнего места отправляет кнопку в начало, «назад» с первого — в конец.
			// Двигаются все кнопки, и главные элементы тоже
			const last = L[key].length - 1;
			const swap = (d) => {
				const next = JSON.parse(JSON.stringify(L));
				const list = next[key];
				if (d > 0 && i === last) list.unshift(list.pop());
				else if (d < 0 && i === 0) list.push(list.shift());
				else [list[i], list[i + d]] = [list[i + d], list[i]];
				saveLayout({ btnLayout: next });
			};
			const alone = L[key].length < 2;
			// Кнопка, которая перебросит на другой край панели, рисуется стрелкой с загибом (одновременно у обеих такого не бывает: тогда кнопка одна и они выключены)
			const turnBack = !alone && i === 0;
			const turnForward = !alone && i === last;
			const g = (dir, turn) => PROBLET_ICONS.arrow(current.arrows, dir, { size: 16 }, turn);
			const back = moveButton(g('back', turnBack), turnBack ? 'В конец панели' : 'Назад по панели', alone, () => swap(-1));
			const fwd = moveButton(g('forward', turnForward), turnForward ? 'В начало панели' : 'Вперёд по панели', alone, () => swap(1));
			back.dataset.move = 'back';
			fwd.dataset.move = 'forward';
			row.append(back, fwd);
			if (custom) row.append(moveButton(ico('edit'), 'Изменить кнопку', false, () => openCustom(custom)));
			if (!main) {
				const del = moveButton(ico('trash'), 'Убрать кнопку', false, () => removeButton(id));
				del.dataset.del = id;
				row.append(del);
			}
			group.append(row);
			if (opts) group.append(opts);
		});
		lists.append(group);
	}
}

// Название строки кнопки: [название, false, приписка, приписка — данные пользователя]
function buttonTitle(id, custom) {
	if (custom) return ['', false, custom.icon + '  ' + custom.name, true];
	if (id.startsWith('x:')) return ['Расширение: ' + (extNames[id] || 'удалено')];
	const type = btnType(id);
	const n = id.includes('~') ? ' ' + id.split('~')[1] : '';
	if (type === 'text') return ['Текст' + n, false, ': ' + (((current.btnOptions || {})[id] || {}).text || ''), true];
	return [BTN_NAMES[type], false, n];
}

// Куда в панели встать кнопке: после ближайшей соседки по памяти о прежнем положении, иначе в конец
function rememberedPlace(list, mem, id) {
	const at = mem.indexOf(id);
	if (at < 0) return list.length;
	for (let j = at - 1; j >= 0; j--) {
		const k = list.indexOf(mem[j]);
		if (k >= 0) return k + 1;
	}
	for (let j = at + 1; j < mem.length; j++) {
		const k = list.indexOf(mem[j]);
		if (k >= 0) return k;
	}
	return list.length;
}

// Убрать кнопку: у своих кнопок это удаление, у кнопок расширений — запоминается, чтобы она не вернулась сама
function removeButton(id) {
	const L = current.btnLayout;
	const next = {};
	for (const k of Object.keys(L)) next[k] = L[k].filter((x) => x !== id);
	optsOpen.delete(id);
	if (id.startsWith('cb:')) return saveLayout({ customButtons: current.customButtons.filter((c) => c.id !== id) });
	const patch = { btnLayout: next };
	if (id.startsWith('x:')) patch.extOff = [...(current.extOff || []), id];
	saveLayout(patch, () => {
		const kept = allIds().includes(id);
		say(kept ? 'Нельзя убрать: для настроек не назначено сочетание клавиш' : 'Сохранено', kept);
	});
}

// ---------- Меню «Добавить кнопку» ----------

let addPanel = 'toolbar';
let cbPanel = ''; // на какую панель встанет новая своя кнопка
// Следующий свободный id для кнопки типа type: первая зовётся по имени, остальные — тип~номер
function freeId(type) {
	const used = new Set(allIds());
	if (!used.has(type)) return type;
	for (let n = 2; n < 100 || BTN_UNLIMITED.includes(type); n++) if (!used.has(type + '~' + n)) return type + '~' + n;
	return '';
}
function previewOf(type) {
	const box = document.createElement('div');
	box.className = 'add-prev';
	const arrow = (dir) => PROBLET_ICONS.arrow(current.arrows, dir, { size: 18 });
	const time = () => new Date().toLocaleTimeString(probletLocale(), { hour: '2-digit', minute: '2-digit' });
	const set = (html) => { box.innerHTML = html; };
	const text = (t) => { box.textContent = t; box.classList.add('txt'); };
	const names = { newtab: 'plus', reload: 'reload', translate: 'translate', darkpage: 'darkpage', chars: 'chars', bookmarks: 'bookmarks', passwords: 'passwords', notepad: 'notepad', calc: 'calc', terminal: 'terminal', qr: 'qr', share: 'share', webpanels: 'webpanel', history: 'history', downloads: 'downloads', settings: 'settings', update: 'update' };
	if (names[type]) set(PROBLET_ICONS.icon(names[type], { size: 20 }));
	else if (type === 'back') set(arrow('back'));
	else if (type === 'forward') set(arrow('forward'));
	else if (type === 'clock') text(time());
	else if (type === 'date') text(new Date().toLocaleDateString(probletLocale(), { day: '2-digit', month: '2-digit' }));
	else if (type === 'text') text('Текст');
	else if (type === 'spaces') text('Основное');
	else if (type === 'icon') set(BLANK_ICON);
	else if (type === 'gap') set('<svg viewBox="0 0 40 20" width="40" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 3"><rect x="9" y="2" width="22" height="16" rx="4"/></svg>');
	else if (type === 'flex') set('<svg viewBox="0 0 56 20" width="56" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h50M8 5l-5 5 5 5M48 5l5 5-5 5"/></svg>');
	else if (type === 'winclose') set('<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>');
	else if (type === 'winctl') set('<svg viewBox="0 0 64 16" width="64" height="16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M6 8h8"/><rect x="26" y="3" width="9" height="9"/><path d="M49 3l9 9M58 3l-9 9"/></svg>');
	return box;
}
function openAdd(panel) {
	addPanel = panel;
	$('add-panel').textContent = PANEL_NAMES[panel];
	const grid = $('add-grid');
	grid.textContent = '';
	const card = (prev, name, info, onClick, disabled, note) => {
		const b = document.createElement('button');
		b.className = 'add-card';
		b.disabled = !!disabled;
		const text = document.createElement('div');
		text.className = 'add-text';
		const n = document.createElement('b');
		n.textContent = name;
		const d = document.createElement('span');
		d.textContent = info;
		text.append(n, d);
		if (note) {
			const m = document.createElement('span');
			m.textContent = note;
			text.append(m);
		}
		b.append(prev, text);
		b.addEventListener('click', onClick);
		grid.append(b);
		return b;
	};
	const used = new Set(allIds());
	for (const type of [...BTN_SINGLE, ...BTN_MULTI]) {
		const single = BTN_SINGLE.includes(type);
		const here = single && used.has(type);
		const c = card(previewOf(type), BTN_NAMES[type], BTN_INFO[type], () => addButton(panel, type), here, here ? 'Уже есть на панели' : '');
		c.dataset.type = type;
	}
	const custom = card(previewOf('icon'), 'Своя кнопка', 'Открывает адрес, выполняет скрипт на странице или команду браузера; значок рисуется в редакторе', () => {
		$('add-dialog').close();
		if (current.customButtons.length >= 20) return say('Своих кнопок может быть не больше 20', true);
		cbPanel = panel;
		openCustom(null);
	});
	custom.dataset.type = 'custom';
	for (const id of (current.extOff || []).filter((x) => extNames[x])) {
		const c = card(previewOf('icon'), 'Расширение: ' + extNames[id], 'Кнопка расширения, которую убрали с панели', () => {
			const next = JSON.parse(JSON.stringify(current.btnLayout));
			next[panel].push(id);
			$('add-dialog').close();
			saveLayout({ btnLayout: next });
		});
		c.dataset.type = id;
	}
	$('add-dialog').showModal();
}
function addButton(panel, type) {
	const id = freeId(type);
	if (!id) return say('Таких кнопок уже слишком много', true);
	const next = JSON.parse(JSON.stringify(current.btnLayout));
	next[panel].splice(rememberedPlace(next[panel], ((current.btnMemory || {})[panel]) || [], id), 0, id);
	$('add-dialog').close();
	saveLayout({ btnLayout: next });
}
$('add-close').addEventListener('click', () => $('add-dialog').close());

// Переключатели и списки с data-setting сохраняются сразу
for (const el of document.querySelectorAll('[data-setting]')) {
	el.addEventListener('change', () => run(async () => {
		const value = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
		try {
			await problet.setSettings({ [el.dataset.setting]: value });
		} catch (e) {
			if (el.type === 'checkbox') el.checked = !!current[el.dataset.setting];
			else el.value = current[el.dataset.setting];
			throw e;
		}
		current[el.dataset.setting] = value;
		applyDeps();
		if (el.dataset.setting === 'tabsPos' || el.dataset.setting === 'arrows' || el.dataset.setting === 'sidebar') {
			current = { ...current, [el.dataset.setting]: value };
			renderPanels();
		}
		if (el.dataset.setting === 'startup') $('startup-url-row').classList.toggle('hidden', value !== 'url');
		if (themes.keys.includes(el.dataset.setting)) {
			current = { ...current, [el.dataset.setting]: value };
			renderPresets(); // подсветка набора, который совпадает с текущей темой
		}
		say('Сохранено');
	}));
}

$('login-templates').addEventListener('change', () => run(async () => {
	current = await problet.setSettings({ loginTemplates: $('login-templates').value.split('\n') });
	$('login-templates').value = current.loginTemplates.join('\n');
	say('Сохранено');
}));

$('startup-url').addEventListener('change', () => run(async () => {
	await problet.setSettings({ startupUrl: $('startup-url').value });
	say('Сохранено');
}));

$('swatches').addEventListener('click', (e) => {
	const b = e.target.closest('.swatch');
	if (!b) return;
	run(async () => {
		await applyTheme({ accent: b.dataset.accent });
	});
});

$('ui-scale').addEventListener('change', () => applyTheme({ uiScale: Number($('ui-scale').value) }));

$('preset-save').addEventListener('click', () => run(async () => {
	const name = $('preset-name').value.trim();
	if (!name) throw new Error('Введи название набора');
	const theme = {};
	for (const k of themes.keys) theme[k] = current[k];
	const id = 't:' + Date.now().toString(36);
	current = await problet.setSettings({ themePresets: [...(current.themePresets || []), { id, name, theme }] });
	$('preset-name').value = '';
	renderPresets();
	say('Набор «' + name + '» сохранён');
}));
$('preset-name').addEventListener('keydown', (e) => {
	if (e.key === 'Enter') $('preset-save').click();
});

$('view-history').addEventListener('click', () => run(() => problet.openInNewTab('history')));

$('clear-visits').addEventListener('click', () => run(async () => {
	const sel = $('clear-period');
	const label = sel.selectedOptions[0].textContent.toLowerCase();
	if (!confirm(probletTr('Удалить историю посещений ' + label + '?'))) return;
	const n = await problet.clearVisitsSince(sel.value);
	say(n ? 'Удалено записей: ' + n : 'За этот период записей не было');
	renderTop();
}));

const cacheBytes = (n) => {
	if (n < 1024) return n + ' Б';
	const u = ['КБ', 'МБ', 'ГБ', 'ТБ'];
	let i = -1;
	do {
		n /= 1024;
		i++;
	} while (n >= 1024 && i < u.length - 1);
	return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
};
async function renderCache() {
	$('cache-dir').textContent = current.cacheDir || 'По умолчанию (в папке данных браузера)';
	$('cache-dir-reset').classList.toggle('hidden', !current.cacheDir);
	try {
		$('cache-size').textContent = cacheBytes(await problet.cacheSize());
	} catch (e) {
		$('cache-size').textContent = 'Не удалось узнать';
	}
}
$('offline-open').addEventListener('click', () => run(() => problet.openInNewTab('offline')));
$('cache-size-refresh').addEventListener('click', () => run(renderCache));
$('cache-dir-pick').addEventListener('click', () => run(async () => {
	const r = await problet.cacheDirPick();
	if (r.canceled) return;
	current = await problet.setSettings({ cacheDir: r.path });
	await renderCache();
	say('Сохранено. Перезапусти браузер, чтобы кеш перешёл в новую папку');
}));
$('cache-dir-reset').addEventListener('click', () => run(async () => {
	current = await problet.setSettings({ cacheDir: '' });
	await renderCache();
	say('Сохранено. Перезапусти браузер');
}));
$('cache-restart').addEventListener('click', () => run(() => problet.restart()));
$('clear-cache').addEventListener('click', () => run(async () => {
	const r = await problet.clearCache();
	say(r.message);
	await renderCache();
}));

async function saveCustom() {
	await problet.setSettings({ engine: 'custom', customTemplate: $('custom').value });
	say('Поисковик сохранён');
}

$('engine').addEventListener('change', () => run(async () => {
	const id = $('engine').value;
	showCustom(id === 'custom');
	if (id === 'custom') {
		if ($('custom').value.trim()) await saveCustom();
		else say('Введи шаблон адреса поиска со значком %s, и он сохранится');
		return;
	}
	await problet.setSettings({ engine: id });
	say('Поисковик сохранён');
}));

$('custom').addEventListener('change', () => run(saveCustom));

$('export').addEventListener('click', () => run(async () => {
	const r = await problet.exportData();
	if (!r.canceled) say(r.message);
}));

$('import').addEventListener('click', () => run(async () => {
	const r = await problet.importData();
	if (r.canceled) return;
	say(r.message);
	await load();
}));

$('export-html').addEventListener('click', () => run(async () => {
	const r = await problet.exportBookmarksHtml();
	if (!r.canceled) say(r.message);
}));

// Находит имя папки для ссылки в файле закладок (формат Netscape)
function folderOf(a) {
	const dl = a.closest('dl');
	let prev = dl && dl.previousElementSibling;
	if (prev && prev.tagName === 'DT') prev = prev.querySelector('h3');
	return prev && prev.tagName === 'H3' ? prev.textContent.trim() : '';
}

function parseBookmarksHtml(text) {
	const doc = new DOMParser().parseFromString(text, 'text/html');
	return [...doc.querySelectorAll('a[href]')].map((a) => ({
		title: a.textContent.trim(),
		url: a.getAttribute('href'),
		icon: a.getAttribute('icon_uri') || '', // адрес иконки пишут Firefox и сам Problet
		folder: folderOf(a),
	}));
}

$('import-html').addEventListener('click', () => $('html-file').click());

$('html-file').addEventListener('change', () => run(async () => {
	const file = $('html-file').files[0];
	$('html-file').value = '';
	if (!file) return;
	if (file.size > 30 * 1024 * 1024) throw new Error('Файл слишком большой');
	const items = parseBookmarksHtml(await file.text());
	if (!items.length) throw new Error('В файле не найдено ни одной закладки');
	const r = await problet.importBookmarkItems(items);
	say(r.message);
}));

// ---------- Импорт из других браузеров ----------

// Папки других браузеров читаем только по нажатию кнопки: на macOS система спрашивает разрешение на доступ к данным других приложений
let sourcesFound = false;

async function loadSources() {
	const list = await problet.importSources();
	const sel = $('import-src');
	sel.textContent = '';
	for (const s of list) {
		const o = document.createElement('option');
		o.value = s.id;
		o.textContent = s.name;
		sel.append(o);
	}
	if (!list.length) {
		say('Других браузеров на этом компьютере не найдено');
		return false;
	}
	sel.hidden = false;
	$('import-run').textContent = 'Импортировать';
	return true;
}

$('import-src').hidden = true;
$('import-run').textContent = 'Найти браузеры';
$('import-run').addEventListener('click', () => run(async () => {
	if (!sourcesFound) {
		sourcesFound = await loadSources();
		return;
	}
	const r = await problet.importFrom($('import-src').value);
	say(r.message);
}));

// ---------- Расширения ----------

const extNames = {};
function iconEl(e) {
	const ico = document.createElement('div');
	ico.className = 'ico';
	if (e.icon && e.icon.icon) {
		const img = document.createElement('img');
		img.src = e.icon.icon;
		img.alt = '';
		ico.append(img);
	} else if (e.icon && e.icon.letter) ico.textContent = e.icon.letter;
	else ico.innerHTML = PROBLET_ICONS.icon('extensions', { size: 22 });
	return ico;
}
async function loadExtensions() {
	const list = await problet.extList();
	for (const k of Object.keys(extNames)) delete extNames[k];
	for (const e of list) if (e.id) extNames['x:' + e.id] = e.name;
	if (current.btnLayout) renderPanels();
	const box = $('ext-list');
	box.textContent = '';
	for (const e of list) {
		const row = document.createElement('div');
		row.className = 'data-row';
		const what = document.createElement('div');
		what.className = 'what';
		const b = document.createElement('b');
		b.textContent = e.name + (e.version ? ' ' + e.version : '');
		const tag = document.createElement('span');
		tag.className = 'tag';
		tag.textContent = e.addon ? 'аддон Problet' : 'Chrome';
		b.append(tag);
		const sub = document.createElement('span');
		if (e.error) sub.textContent = 'Не загрузилось: ' + e.error;
		else if (e.addon) {
			const allowed = e.granted.filter((g) => g.allowed).map((g) => g.label);
			const denied = e.granted.filter((g) => !g.allowed).map((g) => g.label);
			sub.textContent = [e.description.replace(/\.$/, ''), (e.hotkeys || []).length ? 'Горячие клавиши: ' + e.hotkeys.map((h) => h.key + ' — ' + h.title).join('; ') : '', allowed.length ? 'Разрешено: ' + allowed.join('; ') : '', denied.length ? 'Запрещено: ' + denied.join('; ') : ''].filter(Boolean).join('. ');
		} else sub.textContent = e.path;
		what.append(b, sub);
		const acts = document.createElement('div');
		acts.className = 'acts';
		if (e.addon && e.options) {
			const opt = document.createElement('button');
			opt.textContent = 'Настройки';
			opt.addEventListener('click', () => run(() => problet.addonOptions(e.id)));
			acts.append(opt);
		}
		if (e.addon && e.running) {
			const dev = document.createElement('button');
			dev.textContent = 'Инструменты разработчика';
			dev.title = 'Окно с консолью, сетью и отладчиком для фонового скрипта аддона';
			dev.addEventListener('click', () => run(() => problet.addonDevtools(e.id)));
			acts.append(dev);
		}
		if (e.addon && e.granted.length) {
			const reset = document.createElement('button');
			reset.textContent = 'Сбросить разрешения';
			reset.title = 'Аддон снова спросит, прежде чем делать опасное';
			reset.addEventListener('click', () => run(async () => {
				await problet.addonReset(e.id);
				say('Разрешения аддона «' + e.name + '» сброшены');
				await loadExtensions();
			}));
			acts.append(reset);
		}
		const del = document.createElement('button');
		del.className = 'danger';
		del.textContent = 'Удалить';
		del.addEventListener('click', () => run(async () => {
			if (e.addon) await problet.addonRemove(e.id);
			else await problet.extRemove(e.path);
			await loadExtensions();
		}));
		acts.append(del);
		row.append(iconEl(e), what, acts);
		box.append(row);
		if (e.addon && e.config && e.config.length) box.append(addonConfigBlock(e));
	}
}

// ---------- Веб-приложения ----------

async function loadWebApps() {
	const list = await problet.webappsList();
	const box = $('webapp-list');
	box.textContent = '';
	$('webapp-empty').classList.toggle('hidden', list.length > 0);
	$('webapp-tools').classList.toggle('hidden', list.length === 0);
	for (const a of list) {
		const row = document.createElement('div');
		row.className = 'data-row webapp';
		const what = document.createElement('div');
		what.className = 'what';
		const name = document.createElement('input');
		name.type = 'text';
		name.value = a.name;
		name.maxLength = 60;
		name.title = 'Название приложения: так называются окно и ярлык';
		name.setAttribute('translate', 'no');
		name.addEventListener('change', () => run(async () => {
			if (!name.value.trim()) {
				name.value = a.name;
				return;
			}
			await problet.webappRename(a.id, name.value.trim());
			say('Приложение переименовано');
		}));
		const sub = document.createElement('span');
		sub.textContent = a.url;
		sub.setAttribute('translate', 'no');
		what.append(name, sub);
		if (!a.shortcuts) {
			const warn = document.createElement('span');
			warn.textContent = 'Ярлыка в системе нет';
			what.append(warn);
		}
		const acts = document.createElement('div');
		acts.className = 'acts';
		const open = document.createElement('button');
		open.textContent = 'Открыть';
		open.addEventListener('click', () => run(() => problet.webappOpen(a.id)));
		const del = document.createElement('button');
		del.className = 'danger';
		del.textContent = 'Удалить';
		del.title = 'Закрыть окно приложения и убрать его ярлыки. Данные сайта (вход, настройки) остаются в Problet';
		del.addEventListener('click', () => run(async () => {
			await problet.webappRemove(a.id);
			say('Приложение «' + a.name + '» удалено');
		}));
		acts.append(open, del);
		row.append(iconEl({ icon: { icon: a.icon, letter: a.icon ? '' : (a.name[0] || '?').toUpperCase() } }), what, acts);
		box.append(row);
	}
}
$('webapp-shortcuts').addEventListener('click', () => run(async () => {
	await problet.webappShortcuts();
	say('Ярлыки приложений записаны заново');
}));
loadWebApps().catch(() => {});
problet.onChange((kinds) => {
	if (kinds.includes('webapps')) loadWebApps().catch(() => {});
});

// ---------- Контейнеры и веб-панели ----------
// Списки хранятся в настройках; удаление контейнера идёт через браузер: он закрывает вкладки контейнера и стирает его данные
const CONTAINER_COLORS = [['blue', 'Синий', '#5b9cff'], ['turquoise', 'Бирюзовый', '#3fc8c0'], ['green', 'Зелёный', '#5ccf6a'], ['yellow', 'Жёлтый', '#e8c547'], ['orange', 'Оранжевый', '#f29a3f'], ['red', 'Красный', '#ef5b5b'], ['pink', 'Розовый', '#ee6fb4'], ['purple', 'Фиолетовый', '#a774f2']];
const newId = () => [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function saveList(key, list) {
	const r = await problet.setSettings({ [key]: list });
	current = r;
	return r;
}

function renderContainers() {
	const list = current.containers || [];
	const box = $('container-list');
	box.textContent = '';
	$('container-empty').classList.toggle('hidden', list.length > 0);
	for (const c of list) {
		const row = document.createElement('div');
		row.className = 'data-row webapp container-row';
		const dot = document.createElement('span');
		dot.className = 'cdot';
		dot.style.background = (CONTAINER_COLORS.find((x) => x[0] === c.color) || CONTAINER_COLORS[0])[2];
		const what = document.createElement('div');
		what.className = 'what';
		const name = document.createElement('input');
		name.type = 'text';
		name.value = c.name;
		name.maxLength = 40;
		name.title = 'Название контейнера';
		name.setAttribute('translate', 'no');
		name.addEventListener('change', () => run(async () => {
			const v = name.value.trim();
			if (!v) {
				name.value = c.name;
				return;
			}
			await saveList('containers', current.containers.map((x) => (x.id === c.id ? { ...x, name: v } : x)));
			say('Контейнер переименован');
		}));
		// Привязанные сайты: список через запятую, хранится в настройке containerSites
		const sites = document.createElement('input');
		sites.type = 'text';
		sites.className = 'sites';
		sites.placeholder = 'Сайты, которые всегда открываются здесь: mail.example.com, example.org';
		sites.title = 'Сайты через запятую, вместе с поддоменами. Они всегда открываются в этом контейнере';
		sites.spellcheck = false;
		const mine = () => Object.entries(current.containerSites || {}).filter(([, id]) => id === c.id).map(([site]) => site).join(', ');
		sites.value = mine();
		sites.addEventListener('change', () => run(async () => {
			const others = Object.fromEntries(Object.entries(current.containerSites || {}).filter(([, id]) => id !== c.id));
			const next = { ...others };
			for (const site of sites.value.split(/[\s,;]+/).filter(Boolean)) next[site] = c.id;
			try {
				current = await problet.setSettings({ containerSites: next });
				say('Сайты контейнера сохранены');
			} catch (e) {
				sites.classList.add('bad');
				throw e;
			}
			renderContainers(); // адрес мог перейти сюда из другого контейнера
		}));
		what.append(name);
		const acts = document.createElement('div');
		acts.className = 'acts';
		const color = document.createElement('select');
		color.title = 'Цвет метки на вкладке';
		for (const [v, label] of CONTAINER_COLORS) color.append(new Option(label, v));
		color.value = c.color;
		color.addEventListener('change', () => run(async () => {
			await saveList('containers', current.containers.map((x) => (x.id === c.id ? { ...x, color: color.value } : x)));
			renderContainers();
		}));
		const open = document.createElement('button');
		open.textContent = 'Новая вкладка';
		open.addEventListener('click', () => run(() => problet.containerOpen(c.id)));
		const del = document.createElement('button');
		del.className = 'danger';
		del.textContent = 'Удалить';
		del.title = 'Вкладки контейнера закроются, его куки и вход на сайты сотрутся';
		del.addEventListener('click', () => run(async () => {
			if (!confirm(probletTr('Удалить контейнер «' + c.name + '»? Его вкладки закроются, а куки и вход на сайты в нём сотрутся.'))) return;
			await problet.containerRemove(c.id);
			current = (await problet.getSettings()).settings; // вместе с контейнером пропали его сайты
			renderContainers();
			say('Контейнер «' + c.name + '» удалён');
		}));
		acts.append(color, open, del);
		row.append(dot, what, acts, sites);
		box.append(row);
	}
}

$('container-add').addEventListener('click', () => run(async () => {
	const name = $('container-name').value.trim();
	if (!name) {
		$('container-name').focus();
		say('Введи название контейнера', true);
		return;
	}
	const used = new Set((current.containers || []).map((c) => c.color));
	const color = (CONTAINER_COLORS.find((x) => !used.has(x[0])) || CONTAINER_COLORS[0])[0];
	await saveList('containers', [...(current.containers || []), { id: newId(), name, color }]);
	$('container-name').value = '';
	renderContainers();
	say('Контейнер «' + name + '» добавлен');
}));
$('container-name').addEventListener('keydown', (e) => {
	if (e.key === 'Enter') $('container-add').click();
});

function renderWebPanels() {
	const list = current.webPanels || [];
	const box = $('webpanel-list');
	box.textContent = '';
	$('webpanel-empty').classList.toggle('hidden', list.length > 0);
	for (const p of list) {
		const row = document.createElement('div');
		row.className = 'data-row webapp webpanel-row';
		const what = document.createElement('div');
		what.className = 'what';
		const name = document.createElement('input');
		name.type = 'text';
		name.value = p.title;
		name.placeholder = p.url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
		name.maxLength = 60;
		name.title = 'Название панели в списке';
		name.setAttribute('translate', 'no');
		name.addEventListener('change', () => run(async () => {
			await saveList('webPanels', current.webPanels.map((x) => (x.id === p.id ? { ...x, title: name.value.trim() } : x)));
			say('Панель переименована');
		}));
		const sub = document.createElement('span');
		sub.textContent = p.url;
		sub.setAttribute('translate', 'no');
		what.append(name, sub);
		const acts = document.createElement('div');
		acts.className = 'acts';
		const del = document.createElement('button');
		del.className = 'danger';
		del.textContent = 'Удалить';
		del.addEventListener('click', () => run(async () => {
			await saveList('webPanels', current.webPanels.filter((x) => x.id !== p.id));
			renderWebPanels();
			say('Веб-панель удалена');
		}));
		acts.append(del);
		row.append(what, acts);
		box.append(row);
	}
}

$('webpanel-add').addEventListener('click', () => run(async () => {
	let url = $('webpanel-url').value.trim();
	if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
	if (!/^https?:\/\/[^\s/]+/i.test(url)) {
		$('webpanel-url').focus();
		say('Адрес веб-панели должен начинаться с http:// или https://', true);
		return;
	}
	await saveList('webPanels', [...(current.webPanels || []), { id: newId(), url, title: '' }]);
	$('webpanel-url').value = '';
	renderWebPanels();
	say('Веб-панель добавлена');
}));
$('webpanel-url').addEventListener('keydown', (e) => {
	if (e.key === 'Enter') $('webpanel-add').click();
});

problet.getSettings().then((r) => {
	current = r.settings;
	renderContainers();
	renderWebPanels();
}).catch(() => {});
problet.onChange((kinds) => {
	if (!kinds.includes('settings') && !kinds.includes('all')) return;
	problet.getSettings().then((r) => {
		current = r.settings;
		if (!document.activeElement || !document.activeElement.closest('#container-list, #webpanel-list')) {
			renderContainers();
			renderWebPanels();
		}
	}).catch(() => {});
});

// ---------- Tor ----------

const TOR_SOURCES = { bundled: 'встроенный в Problet', system: 'установлен в системе', custom: 'путь из настроек', service: 'уже запущенная служба Tor' };
async function loadTor() {
	const st = await problet.torState();
	const text = st.state === 'ready' ? 'Tor подключён' : st.state === 'starting' ? 'Подключаюсь к Tor: ' + st.progress + '%' : st.state === 'error' && st.error === 'notfound' ? 'Tor не найден' : st.state === 'error' ? 'Tor не запустился' : 'Tor выключен';
	$('tor-state').textContent = text;
	const parts = [];
	if (st.source) parts.push('Источник: ' + (TOR_SOURCES[st.source] || st.source));
	if (st.port) parts.push('порт SOCKS ' + st.port);
	if (st.state === 'ready' || st.state === 'starting') parts.push('вкладок Tor: ' + st.tabs);
	if (st.state === 'off') parts.push('Запускается вместе с первой вкладкой Tor и останавливается с последней');
	const src = $('tor-source');
	src.textContent = '';
	parts.forEach((part, i) => src.append(...(i ? [', '] : []), document.createTextNode(part))); // каждая часть переводится отдельно
}
$('tor-open').addEventListener('click', () => run(() => problet.torOpen('')));
loadTor().catch(() => {});

// ---------- Gemini и Gopher ----------

const shortFp = (fp) => String(fp || '').slice(0, 16).replace(/(..)(?=.)/g, '$1:');
const day = (t) => (t ? new Date(t).toLocaleDateString(probletLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '');
function smallwebRow(title, sub, button, hint, act) {
	const row = document.createElement('div');
	row.className = 'data-row';
	const what = document.createElement('div');
	what.className = 'what';
	const b = document.createElement('b');
	b.textContent = title;
	b.setAttribute('translate', 'no');
	const span = document.createElement('span');
	span.textContent = sub;
	what.append(b, span);
	const btn = document.createElement('button');
	btn.className = 'danger';
	btn.textContent = button;
	btn.title = hint;
	btn.addEventListener('click', () => run(act));
	row.append(what, btn);
	return row;
}
async function loadSmallWeb() {
	const st = await problet.smallwebState();
	const hosts = $('gem-hosts');
	hosts.textContent = '';
	$('gem-hosts-empty').classList.toggle('hidden', st.hosts.length > 0);
	for (const h of st.hosts.sort((a, b) => a.key.localeCompare(b.key))) {
		hosts.append(smallwebRow(h.key, 'Отпечаток ' + shortFp(h.fp) + '…' + (h.added ? ', запомнен ' + day(h.added) : ''), 'Забыть', 'При следующем заходе сертификат капсулы запомнится заново без предупреждения', async () => {
			await problet.smallwebForgetHost(h.key);
			say('Капсула ' + h.key + ' забыта');
		}));
	}
	const ids = $('gem-ids');
	ids.textContent = '';
	$('gem-ids-empty').classList.toggle('hidden', st.identities.length > 0);
	for (const i of st.identities) {
		ids.append(smallwebRow(i.name, i.host + i.scope + (i.created ? ', создан ' + day(i.created) : ''), 'Удалить', 'Капсула перестанет узнавать тебя по этому сертификату, вернуть его нельзя', async () => {
			await problet.smallwebRemoveIdentity(i.id);
			say('Сертификат «' + i.name + '» удалён');
		}));
	}
}
loadSmallWeb().catch(() => {});
problet.onChange((kinds) => {
	if (kinds.includes('tor') || kinds.includes('settings') || kinds.includes('all')) loadTor().catch(() => {});
	if (kinds.includes('smallweb') || kinds.includes('all')) loadSmallWeb().catch(() => {});
});

// ---------- Нейросети (MCP) ----------

let mcpKeyShown = false;
async function loadMcp() {
	const st = await problet.mcpState();
	const status = $('mcp-status');
	status.textContent = st.parental ? 'Не работает, пока включён родительский контроль' : st.error || (st.running ? 'Работает, нейросети могут подключаться' : 'Выключено');
	status.classList.toggle('bad', !!st.error);
	$('mcp-address').textContent = st.address;
	$('mcp-key').textContent = mcpKeyShown ? await problet.mcpKey() : '••••••••••••';
	$('mcp-show').textContent = mcpKeyShown ? 'Скрыть' : 'Показать';
	$('mcp-recent-empty').classList.toggle('hidden', st.recent.length > 0);
	$('mcp-recent').replaceChildren(...st.recent.map((r) => {
		const row = document.createElement('div');
		row.className = 'mcp-call';
		const time = document.createElement('time');
		time.textContent = new Date(r.time).toLocaleTimeString('ru', { hour12: false });
		const what = document.createElement('span');
		what.textContent = r.tool + (r.site ? ' · ' + r.site : '');
		what.setAttribute('translate', 'no');
		row.append(time, what);
		if (!r.ok) row.append(Object.assign(document.createElement('span'), { className: 'bad', textContent: 'отказ или ошибка' }));
		return row;
	}));
}
$('mcp-show').addEventListener('click', () => run(async () => {
	mcpKeyShown = !mcpKeyShown;
	await loadMcp();
}));
let mcpNewTimer = null;
$('mcp-new').addEventListener('click', () => run(async () => {
	const b = $('mcp-new');
	if (!mcpNewTimer) {
		// Второе нажатие подтверждает: все подключённые программы придётся настроить заново
		b.textContent = 'Точно сменить?';
		mcpNewTimer = setTimeout(() => {
			mcpNewTimer = null;
			b.textContent = 'Сменить';
		}, 4000);
		return;
	}
	clearTimeout(mcpNewTimer);
	mcpNewTimer = null;
	b.textContent = 'Сменить';
	await problet.mcpNewKey();
	await loadMcp();
	say('Ключ сменён: старый больше не действует, настрой программы заново');
}));
for (const b of document.querySelectorAll('[data-mcp-copy]')) {
	b.addEventListener('click', () => run(async () => {
		await problet.mcpCopy(b.dataset.mcpCopy);
		say('Скопировано. Внутри ключ доступа, не показывай его чужим');
	}));
}
loadMcp().catch(() => {});
problet.onChange((kinds) => {
	if (kinds.includes('mcp') || kinds.includes('settings') || kinds.includes('all')) loadMcp().catch(() => {});
});

// Свои настройки аддона: поля из addon.json, значения хранит браузер
function addonConfigBlock(e) {
	const wrap = document.createElement('div');
	wrap.className = 'ext-config';
	for (const f of e.config) {
		const row = document.createElement('div');
		row.className = 'setting';
		const what = document.createElement('div');
		what.className = 'what';
		what.textContent = f.title;
		what.translate = false;
		if (f.description) {
			const small = document.createElement('small');
			small.textContent = f.description;
			what.append(small);
		}
		let input;
		const save = (value) => run(async () => {
			await problet.addonConfigSet(e.id, { [f.id]: value });
		});
		if (f.type === 'switch') {
			const label = document.createElement('label');
			label.className = 'switch';
			input = document.createElement('input');
			input.type = 'checkbox';
			input.checked = f.value === true;
			input.addEventListener('change', () => save(input.checked));
			label.append(input, document.createElement('span'));
			row.append(what, label);
		} else {
			if (f.type === 'select') {
				input = document.createElement('select');
				for (const o of f.options) {
					const opt = document.createElement('option');
					opt.value = o.value;
					opt.textContent = o.title;
					opt.dataset.noi18n = '';
					input.append(opt);
				}
				input.value = f.value;
				input.addEventListener('change', () => save(input.value));
			} else {
				input = document.createElement('input');
				input.type = f.type === 'number' ? 'number' : 'text';
				if (f.type === 'number') {
					input.min = f.min;
					input.max = f.max;
				}
				input.value = f.value;
				input.addEventListener('change', () => save(f.type === 'number' ? Number(input.value) : input.value));
			}
			row.append(what, input);
		}
		wrap.append(row);
	}
	return wrap;
}

// ---------- Добавление аддона Problet: из каталога, по ссылке, из архива ----------

const addonErr = (text) => { $('addon-error').textContent = text || ''; };
async function addonDone(r) {
	if (!r || r.canceled) return;
	say(r.message);
	$('addon-dialog').close();
	await loadExtensions();
}
async function loadCatalog() {
	const box = $('addon-catalog');
	box.textContent = '';
	const wait = Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Загружаю список аддонов…' });
	box.append(wait);
	let list;
	try {
		list = await problet.addonCatalog();
	} catch (e) {
		wait.textContent = 'Не удалось загрузить список: ' + errText(e);
		return;
	}
	box.textContent = '';
	if (!list.length) box.append(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'В каталоге пока пусто' }));
	for (const x of list) {
		const item = document.createElement('div');
		item.className = 'item';
		const what = document.createElement('div');
		what.className = 'what';
		const b = document.createElement('b');
		b.textContent = x.name + (x.version ? ' ' + x.version : '');
		const d = document.createElement('span');
		d.textContent = x.description;
		what.append(b, d);
		if (x.author) {
			const au = document.createElement('small');
			au.append('Автор: ', Object.assign(document.createElement('span'), { textContent: x.author, translate: false }));
			what.append(au);
		}
		const btn = document.createElement('button');
		const update = x.installed && x.installed !== x.version;
		btn.textContent = x.installed ? (update ? 'Обновить' : 'Установлен') : 'Установить';
		btn.className = x.installed && !update ? '' : 'primary';
		btn.disabled = !!x.installed && !update;
		btn.addEventListener('click', async () => {
			addonErr('');
			btn.disabled = true;
			try {
				await addonDone(await problet.addonInstallCatalog(x.id));
			} catch (e) {
				addonErr(errText(e));
			}
			btn.disabled = false;
		});
		item.append(iconEl({ icon: { icon: x.iconData, letter: x.icon } }), what, btn);
		box.append(item);
	}
}
$('addon-suggest').addEventListener('click', () => {
	$('addon-dialog').close();
	showCategory(sections.indexOf($('support')));
	$('sp-kind').value = 'addon';
	spSwitch();
});
$('addon-add').addEventListener('click', () => {
	addonErr('');
	$('addon-url').value = '';
	$('addon-dialog').showModal();
	loadCatalog();
});
$('addon-close').addEventListener('click', () => $('addon-dialog').close());
async function addonByUrl() {
	addonErr('');
	const v = $('addon-url').value.trim();
	if (!v) return addonErr('Вставь ссылку на addon.json');
	try {
		await addonDone(await problet.addonInstallUrl(v));
	} catch (e) {
		addonErr(errText(e));
	}
}
$('addon-url-go').addEventListener('click', addonByUrl);
$('addon-url').addEventListener('keydown', (e) => {
	if (e.key === 'Enter') {
		e.preventDefault();
		addonByUrl();
	}
});
$('addon-zip').addEventListener('click', async () => {
	addonErr('');
	try {
		await addonDone(await problet.addonInstallZip());
	} catch (e) {
		addonErr(errText(e));
	}
});
$('ext-store').addEventListener('click', () => run(async () => {
	const input = $('ext-store-input').value.trim();
	if (!input) throw new Error('Вставь ссылку или идентификатор расширения');
	say('Скачиваю…');
	const r = await problet.extStore(input);
	$('ext-store-input').value = '';
	say(r.message);
	await loadExtensions();
}));
$('ext-add').addEventListener('click', () => run(async () => {
	const r = await problet.extAdd();
	if (r && r.message) say(r.message);
	await loadExtensions();
}));

$('clear').addEventListener('click', () => run(async () => {
	if (!confirm(probletTr('Удалить всю историю поиска? Подсказки в адресной строке исчезнут.'))) return;
	await problet.clearSearchHistory();
	say('История поиска очищена');
	await load();
}));

const loaded = run(load);
run(loadExtensions);


// ---------- Категории: показываем по одному разделу ----------

const sections = [...document.querySelectorAll('main > section')];
const catsEl = $('cats');

function showCategory(i) {
	sections.forEach((s, n) => s.classList.toggle('hidden', n !== i));
	[...catsEl.children].forEach((b, n) => b.classList.toggle('active', n === i));
	try {
		localStorage.setItem('settings-category', String(i));
	} catch (e) { /* без сохранения тоже работает */ }
}

sections.forEach((s, i) => {
	const b = document.createElement('button');
	b.textContent = s.querySelector('h2').textContent;
	b.addEventListener('click', () => showCategory(i));
	catsEl.append(b);
});

let startCategory = 0;
try {
	startCategory = Number(localStorage.getItem('settings-category')) || 0;
} catch (e) { /* ничего */ }
// problet://settings/?cat=N — сразу нужный раздел (так открывает палитра команд)
const askedCategory = new URLSearchParams(location.search).get('cat');
if (askedCategory !== null && /^\d+$/.test(askedCategory)) startCategory = Number(askedCategory);
showCategory(startCategory < sections.length ? startCategory : 0);

// ---------- Обновления ----------

const upStatus = $('update-status');
let upTimer = null;

function renderUpdate(st) {
	const texts = {
		idle: 'Ещё не проверялось',
		checking: 'Проверяю…',
		uptodate: 'Установлена последняя версия',
		available: 'Доступна версия ' + st.version,
		building: 'Версия ' + st.version + ' ещё не готова к установке: идёт сборка',
		downloading: 'Скачиваю версию ' + st.version + ': ' + st.progress + '%',
		ready: st.mode === 'dmg' ? 'Версия ' + st.version + ' скачана в «Загрузки»' : 'Версия ' + st.version + ' скачана, осталось перезапустить',
		error: 'Не удалось проверить: ' + st.message,
	};
	upStatus.textContent = (texts[st.status] || '') + (st.mode === 'dev' && st.status !== 'error' ? ' (в режиме разработки обновляться нечем)' : '');
	$('changelog-row').hidden = false;
	$('changelog').textContent = st.changelog || 'Список изменений пока не получен';
	const btn = $('update-apply');
	const show = (st.status === 'available' && st.mode !== 'dev') || st.status === 'ready';
	btn.classList.toggle('hidden', !show);
	btn.textContent = st.status === 'ready' ? (st.mode === 'dmg' ? 'Открыть установщик' : 'Перезапустить') : st.mode === 'page' ? 'Открыть страницу загрузки' : 'Скачать и установить';
	$('update-check').disabled = st.status === 'checking' || st.status === 'downloading';
	// Пока идёт работа, обновляем статус сами
	if (st.status === 'checking' || st.status === 'downloading') {
		if (!upTimer) upTimer = setInterval(() => run(async () => renderUpdate(await problet.updateState())), 700);
	} else if (upTimer) {
		clearInterval(upTimer);
		upTimer = null;
	}
}

$('update-check').addEventListener('click', () => run(async () => {
	renderUpdate({ status: 'checking', mode: '' });
	renderUpdate(await problet.checkUpdate());
}));

$('update-apply').addEventListener('click', () => run(() => problet.applyUpdate()));

run(async () => renderUpdate(await problet.updateState()));


// Апплет «Настройки» нельзя убрать, пока у настроек нет горячей клавиши: иначе до них не добраться
function showDownloadDir() {
	$('download-dir').textContent = current.downloadDir || 'Папка «Загрузки» в системе';
}

$('download-dir-pick').addEventListener('click', () => run(async () => {
	const r = await problet.pickDownloadDir();
	if (!r || r.canceled) return;
	current = (await problet.setSettings({ downloadDir: r.path })) || current;
	showDownloadDir();
	say('Сохранено');
}));

$('download-dir-reset').addEventListener('click', () => run(async () => {
	current = (await problet.setSettings({ downloadDir: '' })) || current;
	showDownloadDir();
	say('Сохранено');
}));

$('open-bookmarks').addEventListener('click', () => run(() => problet.openInNewTab('bookmarks')));
$('make-default').addEventListener('click', () => run(async () => {
	const r = await problet.makeDefaultBrowser();
	say(r.message, !r.ok);
}));
// Стандартный проводник: кнопка назначает Problet или возвращает системный
let filesDefaultOn = false;
async function showFilesDefault() {
	try {
		const r = await problet.filesDefault();
		filesDefaultOn = r.on;
		if (r.platform === 'darwin') {
			$('files-default').disabled = true;
			$('files-default-note').textContent = 'В macOS Finder нельзя заменить другим проводником';
		}
		$('files-default').textContent = r.on ? 'Вернуть системный проводник' : 'Сделать стандартным проводником';
	} catch (e) { /* кнопка остаётся как есть */ }
}
showFilesDefault();
$('files-default').addEventListener('click', () => run(async () => {
	const r = await problet.setFilesDefault(!filesDefaultOn);
	say(r.message, !r.ok);
	await showFilesDefault();
}));
$('open-cookies').addEventListener('click', () => run(() => problet.openInNewTab('cookies')));
$('pw-check').addEventListener('click', () => run(async () => {
	const box = $('pw-check-result');
	box.classList.remove('hidden');
	box.textContent = probletTr('Проверяю…');
	try {
		const r = await problet.pwCheck();
		box.textContent = '';
		const head = document.createElement('p');
		head.textContent = probletTr(r.problems.length ? 'Паролей: ' + r.total + ', с замечаниями: ' + r.problems.length : 'Паролей: ' + r.total + ', проблем не найдено');
		box.append(head);
		for (const p of r.problems) {
			const row = document.createElement('p');
			const notes = [p.leaked ? probletTr('найден в утечках (' + p.leaked + ' раз)') : '', p.reused ? probletTr('повторяется') : '', p.weak ? probletTr('короче 8 символов') : ''].filter(Boolean).join(', ');
			row.textContent = p.origin + (p.username ? ' (' + p.username + ')' : '') + ': ' + notes;
			box.append(row);
		}
	} catch (e) {
		box.textContent = probletTr(errText(e));
	}
}));
$('open-blocklist').addEventListener('click', () => run(() => problet.openInNewTab('blocklist')));
$('manage-spaces').addEventListener('click', () => run(() => problet.openSpacesApplet()));

// ---------- Горячие клавиши ----------

const hkEl = $('hotkeys');
let recording = null; // { id, button }

// Действия браузера и свои кнопки (у них клавиши по умолчанию нет)
const hkActions = () => [...accel.ACTIONS, ...(current.customButtons || []).map((c) => ({ id: c.id, label: 'Кнопка: ' + c.icon + ' ' + c.name, key: '' }))];
function effectiveKey(id) {
	const custom = current.hotkeys || {};
	return Object.hasOwn(custom, id) ? custom[id] : hkActions().find((a) => a.id === id).key;
}

function renderHotkeys() {
	hkEl.textContent = '';
	for (const a of hkActions()) {
		const row = document.createElement('div');
		row.className = 'setting';
		const what = document.createElement('div');
		what.className = 'what';
		what.textContent = a.label;
		const b = document.createElement('button');
		b.className = 'hotkey';
		b.dataset.id = a.id;
		b.textContent = effectiveKey(a.id) || 'Отключено';
		b.addEventListener('click', () => startRecording(a.id, b));
		row.append(what, b);
		hkEl.append(row);
	}
}

async function startRecording(id, button) {
	if (recording) stopRecording();
	recording = { id, button };
	button.textContent = 'Нажми сочетание…';
	button.classList.add('recording');
	await problet.captureHotkeys(true);
}

function stopRecording() {
	if (!recording) return;
	const { id, button } = recording;
	recording = null;
	button.classList.remove('recording', 'conflict');
	button.textContent = effectiveKey(id) || 'Отключено';
	problet.captureHotkeys(false);
}

async function saveHotkeys(next) {
	const r = await problet.setSettings({ hotkeys: next });
	current = r || current;
	renderHotkeys();
}

document.addEventListener('keydown', (e) => {
	if (!recording) return;
	e.preventDefault();
	e.stopPropagation();
	recording.button.classList.remove('conflict');
	const combo = accel.fromEvent({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, shift: e.shiftKey });
	if (!combo) return; // нажаты одни модификаторы
	const { id } = recording;
	if (combo === 'Esc') {
		stopRecording();
		return;
	}
	const bare = combo === 'Delete' || combo === 'Backspace';
	if (!bare && !/^(Ctrl|Alt)\+/.test(combo) && !/^(Shift\+)?F([1-9]|1[0-2])$/.test(combo)) {
		say('Нужна Ctrl, Alt или клавиша F1–F12', true);
		recording.button.classList.add('conflict');
		return;
	}
	const value = bare ? '' : combo;
	const owner = hkActions().find((a) => a.id !== id && value && effectiveKey(a.id) === value);
	if (owner) {
		say('«' + value + '» уже занято: ' + owner.label, true);
		recording.button.classList.add('conflict'); // поле с клавишей краснеет, пока не нажмёшь другое сочетание
		recording.button.textContent = 'Занято: ' + owner.label;
		recording.button.title = '«' + value + '» уже используется: ' + owner.label;
		return;
	}
	stopRecording();
	run(async () => {
		await saveHotkeys({ ...(current.hotkeys || {}), [id]: value });
		say('Сохранено');
	});
}, true);

window.addEventListener('blur', () => stopRecording());

$('hotkeys-reset').addEventListener('click', () => run(async () => {
	stopRecording();
	await saveHotkeys({});
	say('Клавиши сброшены');
}));

$('open-passwords').addEventListener('click', () => run(() => problet.openInNewTab('passwords')));
$('open-passkeys').addEventListener('click', () => run(() => problet.openInNewTab('passwords')));


// ---------- Пространства: инкогнито и локальное ----------

for (const [id, key] of [['space-files', 'spaceFiles'], ['space-terminal', 'spaceTerminal']]) {
	$(id).addEventListener('change', () => run(async () => {
		current = await problet.setSettings({ [key]: $(id).value });
		say('Сохранено');
	}));
}

async function renderSpaceFlags() {
	const box = $('space-flags');
	const { spaces } = await problet.spaces();
	for (const [id, key] of [['space-files', 'spaceFiles'], ['space-terminal', 'spaceTerminal']]) {
		const sel = $(id);
		sel.textContent = '';
		sel.append(new Option('Текущее пространство', ''));
		for (const s of spaces) {
			const o = new Option(s.name, s.id);
			o.translate = false; // названия пространств — данные пользователя
			o.dataset.noi18n = '';
			sel.append(o);
		}
		sel.value = current[key] || '';
		if (sel.value !== (current[key] || '')) sel.value = ''; // пространство удалили
	}
	box.textContent = '';
	for (const s of spaces.length > 1 ? spaces : []) { // настроить можно, пока пространств больше одного
		const row = document.createElement('div');
		row.className = 'setting';
		const what = document.createElement('div');
		what.className = 'what';
		what.textContent = s.name;
		row.append(what);
		for (const [flag, label] of [['incognito', 'Инкогнито'], ['local', 'Локальное']]) {
			const l = document.createElement('label');
			l.className = 'flag';
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.checked = !!s[flag];
			input.addEventListener('change', () => run(() => problet.spacesSetFlag(s.id, flag, input.checked)));
			l.append(input, document.createTextNode(' ' + label));
			row.append(l);
		}
		box.append(row);
	}
	if (!box.children.length) {
		const p = document.createElement('div');
		p.className = 'setting';
		p.textContent = 'Других пространств пока нет';
		box.append(p);
	}
}
renderSpaceFlags().catch(() => {});
problet.onChange((kinds) => {
	if (kinds.includes('spaces')) renderSpaceFlags().catch(() => {});
});

// ---------- Разрешения сайтов ----------

const PERM_LABELS = { camera: 'Камера', microphone: 'Микрофон', geolocation: 'Местоположение', notifications: 'Уведомления', clipboard: 'Чтение буфера обмена', screen: 'Запись экрана', midi: 'MIDI-устройства' };
const PERM_VALUES = [['ask', 'Спрашивать'], ['allow', 'Разрешать'], ['block', 'Блокировать']];

function permSelect(value, onChange, withAsk) {
	const sel = document.createElement('select');
	for (const [v, text] of PERM_VALUES) {
		if (v === 'ask' && !withAsk) continue;
		sel.append(new Option(text, v));
	}
	sel.value = value;
	sel.addEventListener('change', () => onChange(sel.value));
	return sel;
}

function renderPerms(st) {
	const defs = $('perm-defaults');
	defs.textContent = '';
	for (const type of st.types) {
		const row = document.createElement('div');
		row.className = 'setting';
		const what = document.createElement('div');
		what.className = 'what';
		what.textContent = PERM_LABELS[type];
		row.append(what, permSelect(st.defaults[type] || 'ask', (v) => run(async () => renderPerms(await problet.permsSetDefault(type, v))), true));
		defs.append(row);
	}
	const box = $('perm-sites');
	box.textContent = '';
	const origins = Object.keys(st.sites).sort();
	$('perm-clear').disabled = !origins.length;
	if (!origins.length) {
		const p = document.createElement('div');
		p.className = 'empty';
		p.textContent = 'Исключений нет';
		return box.append(p);
	}
	for (const origin of origins) {
		for (const [type, value] of Object.entries(st.sites[origin])) {
			const li = document.createElement('li');
			const name = document.createElement('span');
			name.className = 'nm';
			name.textContent = origin.replace(/^https?:\/\//, '') + ' · ' + PERM_LABELS[type];
			name.title = origin;
			const del = document.createElement('button');
			del.textContent = 'Удалить';
			del.addEventListener('click', () => run(async () => renderPerms(await problet.permsSetSite(origin, type, 'ask'))));
			li.append(name, permSelect(value, (v) => run(async () => renderPerms(await problet.permsSetSite(origin, type, v))), false), del);
			const ul = box.querySelector('ul') || box.appendChild(document.createElement('ul'));
			ul.className = 'sync-list';
			ul.append(li);
		}
	}
}
$('perm-clear').addEventListener('click', () => run(async () => renderPerms(await problet.permsClear())));
problet.permsGet().then(renderPerms).catch(() => {});
addEventListener('focus', () => problet.permsGet().then(renderPerms).catch(() => {}));

// ---------- Синхронизация ----------

function renderSync(st) {
	$('sync-out').classList.toggle('hidden', st.logged);
	$('sync-in').classList.toggle('hidden', !st.logged);
	$('sync-name').textContent = st.nick;
	$('sync-admin').classList.toggle('hidden', !st.admin);
	let text = st.busy ? 'Синхронизирую…' : st.error ? 'Ошибка: ' + st.error : st.last ? 'Последняя синхронизация: ' + new Date(st.last).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) : 'Ещё не синхронизировалось';
	$('sync-pw').textContent = st.passwords === 'locked' && !st.error ? 'Пароли ждут: хранилище закрыто' : '';
	$('sync-state').textContent = text;
	$('sync-now').disabled = !!st.busy;
	const pend = !st.logged && st.pending;
	$('sync-pending').classList.toggle('hidden', !pend);
	if (pend) $('sync-pending-text').textContent = 'Подтверди вход на своём устройстве с Problet, где ты уже вошёл. Код входа: ' + st.pending.code;
	$('sync-2fa').checked = !!st.twoFactor;
	renderApprovals(st.approvals || []);
	syncExtra(st);
}
function renderApprovals(list) {
	$('sync-approvals-box').classList.toggle('hidden', !list.length);
	const ul = $('sync-approvals');
	ul.textContent = '';
	for (const a of list) {
		const li = document.createElement('li');
		const nm = document.createElement('span');
		nm.className = 'nm';
		nm.textContent = (a.site ? 'Сайт аккаунта' : a.name || 'Новое устройство') + ' · код ' + a.code;
		const yes = document.createElement('button');
		yes.textContent = 'Подтвердить';
		yes.addEventListener('click', () => syncAct(async () => { await problet.syncApprove(a.id, true); return problet.syncStatus(); }));
		const no = document.createElement('button');
		no.textContent = 'Отклонить';
		no.addEventListener('click', () => syncAct(async () => { await problet.syncApprove(a.id, false); return problet.syncStatus(); }));
		li.append(nm, yes, no);
		ul.append(li);
	}
}
const syncAct = (fn) => run(async () => {
	renderSync(await fn());
	$('sync-pass').value = '';
	$('sync-pass2').value = '';
});
// Устройства и вкладки других устройств
const ago = (t) => (t ? new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
async function renderDevices() {
	const list = $('sync-devices');
	let devs = [];
	try {
		devs = await problet.syncDevices();
	} catch (e) {
		list.textContent = '';
		const li = document.createElement('li');
		li.className = 'empty';
		li.textContent = e.message;
		return list.append(li);
	}
	list.textContent = '';
	for (const d of devs) {
		const li = document.createElement('li');
		const name = document.createElement('span');
		name.className = 'nm';
		// Система показывается отдельной меткой; у старых входов её нет, тогда берём из начала названия («Linux · имя»)
		const OS = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
		let os = OS[d.os] || '';
		let title = d.name;
		const lead = /^(Windows|macOS|Linux) · /.exec(title);
		if (lead) {
			os = os || lead[1];
			title = title.slice(lead[0].length);
		}
		if (os) {
			const tag = document.createElement('span');
			tag.className = 'os-tag';
			tag.textContent = os;
			name.append(tag);
		}
		name.append(title + (d.current ? ' (это устройство)' : ''));
		const when = document.createElement('small');
		when.textContent = 'Был в сети: ' + ago(d.last);
		li.append(name, when);
		if (!d.current) {
			const b = document.createElement('button');
			b.textContent = 'Выйти на устройстве';
			b.addEventListener('click', () => run(async () => {
				await problet.syncRemoveDevice(d.id);
				await renderDevices();
				await renderRemoteTabs();
			}));
			li.append(b);
		}
		list.append(li);
	}
}
async function renderRemoteTabs() {
	const box = $('sync-tabs');
	const devs = await problet.syncRemoteTabs();
	box.textContent = '';
	if (!devs.length) {
		const p = document.createElement('div');
		p.className = 'empty';
		p.textContent = 'Пока ничего нет';
		return box.append(p);
	}
	for (const d of devs) {
		const h = document.createElement('div');
		h.className = 'dev-name';
		h.textContent = d.name + ' · ' + ago(d.at) + ' · ' + d.tabs.length;
		box.append(h);
		for (const t of d.tabs) {
			if (!/^https?:\/\//i.test(t.url)) continue;
			const a = document.createElement('a');
			a.href = t.url;
			a.target = '_blank';
			a.rel = 'noopener';
			a.textContent = t.title || t.url;
			a.title = t.url;
			box.append(a);
		}
	}
}
let syncExtraLogged = false;
function syncExtra(st) {
	if (st.logged && !syncExtraLogged) renderDevices().catch(() => {});
	syncExtraLogged = st.logged;
	if (st.logged) renderRemoteTabs().catch(() => {});
}

$('sync-login').addEventListener('click', () => syncAct(() => problet.syncLogin($('sync-nick').value.trim(), $('sync-pass').value)));
$('sync-register').addEventListener('click', () => syncAct(() => problet.syncRegister($('sync-nick').value.trim(), $('sync-pass').value, $('sync-pass2').value)));
$('sync-cancel').addEventListener('click', () => syncAct(async () => { await problet.syncCancelLogin(); return problet.syncStatus(); }));
$('sync-2fa').addEventListener('change', () => syncAct(() => problet.syncTwoFactor($('sync-2fa').checked)));
$('sync-logout').addEventListener('click', () => syncAct(() => problet.syncLogout()));
$('sync-now').addEventListener('click', () => run(async () => {
	renderSync({ ...(await problet.syncStatus()), busy: true });
	renderSync(await problet.syncNow());
	await renderDevices();
}));
problet.syncStatus().then(renderSync).catch(() => {});
addEventListener('focus', () => problet.syncStatus().then(renderSync).catch(() => {}));
setInterval(() => problet.syncStatus().then(renderSync).catch(() => {}), 5000);

// ---------- Поддержка ----------

const spKind = () => $('sp-kind').value;
// Подсказка в поле заголовка зависит от того, что отправляется
const SP_TITLE_HINT = { bug: 'Коротко: в чём дело', idea: 'Краткое название или тема идеи', addon: 'Название аддона для предложения' };
function spSwitch() {
	$('sp-title').placeholder = SP_TITLE_HINT[spKind()];
	for (const box of document.querySelectorAll('[data-sp]')) box.classList.toggle('hidden', box.dataset.sp !== spKind());
	$('sp-attach-row').classList.toggle('hidden', spKind() === 'addon'); // аддон версию и систему не прикладывает
	if (spKind() === 'addon') $('sp-attach-note').textContent = '';
}
function spMsg(text, cls, link) {
	const el = $('sp-msg');
	el.className = 'support-msg' + (cls ? ' ' + cls : '');
	el.textContent = text;
	if (link) {
		const a = document.createElement('a');
		a.href = link;
		a.target = '_blank';
		a.rel = 'noopener';
		a.textContent = 'Открыть обращение';
		el.append(' ', a);
	}
}
$('sp-kind').addEventListener('change', spSwitch);
$('sp-attach').addEventListener('change', () => {
	$('sp-attach-note').textContent = $('sp-attach').checked ? '' : 'Без версии и системы разобраться в ошибке будет сложнее';
});
$('support-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const data = { kind: spKind(), title: $('sp-title').value, attach: $('sp-attach').checked };
	for (const f of ['what', 'steps', 'expected', 'extra', 'idea', 'why', 'others', 'link', 'about']) data[f] = $('sp-' + f).value;
	$('sp-send').disabled = true;
	spMsg('Отправляю…');
	try {
		const r = await problet.supportSend(data);
		spMsg(r.number ? 'Готово, обращение №' + r.number + ' создано.' : 'Готово, обращение создано.', 'ok', r.url);
		for (const id of ['title', 'what', 'steps', 'expected', 'extra', 'idea', 'why', 'others', 'link', 'about']) $('sp-' + id).value = '';
	} catch (err) {
		spMsg(String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), 'bad');
	}
	$('sp-send').disabled = false;
});
$('sp-open').addEventListener('click', () => window.open('https://github.com/cersat/Problet/issues', '_blank', 'noopener'));
spSwitch();

// ---------- Пароли: выгрузка и загрузка ----------

for (const [id, method] of [['export-all', 'exportAll'], ['import-all', 'importAll']]) {
	$(id).addEventListener('click', () => run(async () => {
		const r = await problet[method]($('all-pass').value);
		$('all-pass').value = '';
		if (!r.canceled) say(r.message);
	}));
}

for (const [id, method] of [['pw-export', 'pwExport'], ['pw-import', 'pwImport']]) {
	$(id).addEventListener('click', () => run(async () => {
		const master = $('pw-master').value;
		if (!master) throw new Error('Введи мастер-пароль');
		const r = await problet[method](master);
		$('pw-master').value = '';
		if (!r.canceled) say(r.message);
	}));
}

$('open-version').addEventListener('click', () => run(() => problet.openInNewTab('version')));


// ---------- Счётчик заблокированной рекламы: обновляется на глазах ----------

async function refreshBlocked() {
	const s = await problet.adblockStats();
	$('blocked-total').textContent = s.total.toLocaleString(probletLocale());
	$('blocked-note').textContent = 'С запуска браузера: ' + s.session.toLocaleString(probletLocale()) + '. Число идёт с момента, когда включён блокировщик';
}

refreshBlocked().catch(() => {});
setInterval(() => {
	if (document.visibilityState === 'visible') refreshBlocked().catch(() => {});
}, 2000);

// Настройки могли измениться не здесь (поставили расширение, растянули панель вкладок, нарисовали значок кнопки): списки панелей и клавиш перечитываются
problet.onChange((kinds) => {
	if (!kinds.includes('settings') && !kinds.includes('all')) return;
	if (recording || $('cb-dialog').open) return;
	if (kinds.includes('all')) run(loadExtensions);
	problet.getSettings().then((r) => {
		current = r.settings;
		return loadExtensions(); // заодно перерисует «Панели»: в них названия расширений и аддонов
	}).catch(() => {});
});

// ---------- Закладки: папка по умолчанию, резервные копии, битые закладки ----------

async function renderBmDefault() {
	const st = await problet.bookmarks();
	const sel = $('bm-default-folder');
	sel.textContent = '';
	sel.append(new Option('Без папки', ''), new Option('В последнюю выбранную', 'last'));
	for (const f of st.folders.filter((x) => x.id !== 'hidden')) sel.append(new Option('В папку «' + f.name + '»', f.id));
	sel.value = current.bmDefaultFolder || '';
	if (sel.value !== (current.bmDefaultFolder || '')) sel.value = '';
}
$('bm-default-folder').addEventListener('change', () => run(async () => {
	current = await problet.setSettings({ bmDefaultFolder: $('bm-default-folder').value });
	say('Сохранено');
}));

const kb = (n) => (n < 1024 ? n + ' Б' : (n / 1024).toFixed(1).replace('.0', '') + ' КБ');
async function renderBackups() {
	const { dir, list } = await problet.bmBackupList();
	$('bm-backup-dir').textContent = dir;
	$('bm-backup-reset').classList.toggle('hidden', !current.bmBackupDir);
	$('bm-backup-count').textContent = list.length ? 'Сохранено копий: ' + list.length + ', последняя ' + list[0].date : 'Копий пока нет';
	const box = $('bm-backups');
	box.textContent = '';
	for (const b of list.slice(0, 5)) {
		const item = document.createElement('div');
		item.className = 'item';
		const info = document.createElement('div');
		info.className = 'info';
		const t = document.createElement('b');
		t.textContent = b.date;
		const sub = document.createElement('small');
		sub.textContent = (b.count === null ? 'файл повреждён' : 'закладок: ' + b.count) + ' · ' + kb(b.size);
		info.append(t, sub);
		const btn = document.createElement('button');
		btn.textContent = 'Восстановить';
		btn.disabled = b.count === null;
		btn.addEventListener('click', () => run(async () => {
			if (!confirm(probletTr('Заменить все закладки и папки копией от ' + b.date + '? Текущие закладки перед этим сохранятся отдельной копией.'))) return;
			const r = await problet.bmBackupRestore(b.name);
			say(r.message);
			await renderBackups();
			await renderBmDefault();
		}));
		item.append(info, btn);
		box.append(item);
	}
	if (list.length > 5) box.append(Object.assign(document.createElement('div'), { className: 'more', textContent: 'И ещё ' + (list.length - 5) + ' — в папке с копиями' }));
}
$('bm-backup-now').addEventListener('click', () => run(async () => {
	say((await problet.bmBackupNow()).message);
	await renderBackups();
}));
$('bm-backup-pick').addEventListener('click', () => run(async () => {
	const r = await problet.bmBackupDirPick();
	if (r.canceled) return;
	current = await problet.setSettings({ bmBackupDir: r.path });
	await renderBackups();
	say('Сохранено');
}));
$('bm-backup-reset').addEventListener('click', () => run(async () => {
	current = await problet.setSettings({ bmBackupDir: '' });
	await renderBackups();
	say('Сохранено');
}));
$('bm-backup-open').addEventListener('click', () => run(() => problet.bmBackupOpen()));

problet.onBmCheckProgress((done, total) => {
	$('bm-check-status').textContent = 'Проверено ' + done + ' из ' + total;
});
function renderBroken(list) {
	const box = $('bm-broken');
	box.textContent = '';
	const broken = list.filter((x) => x.kind === 'broken');
	for (const x of list) {
		const item = document.createElement('div');
		item.className = 'item';
		const info = document.createElement('div');
		info.className = 'info';
		const t = document.createElement('b');
		t.textContent = x.title;
		const url = document.createElement('small');
		url.textContent = (x.folder ? x.folder + ' · ' : '') + x.url;
		const why = document.createElement('small');
		why.className = x.kind === 'broken' ? 'bad' : 'warn';
		why.textContent = (x.kind === 'broken' ? 'Не открывается: ' : 'Возможно, временно: ') + x.reason;
		info.append(t, url, why);
		const open = document.createElement('button');
		open.textContent = 'Открыть';
		open.addEventListener('click', () => run(() => problet.folderOpen(x.url, true)));
		const del = document.createElement('button');
		del.className = 'danger';
		del.textContent = 'Удалить';
		del.addEventListener('click', () => run(async () => {
			await problet.removeBookmark(x.id);
			renderBroken(list.filter((y) => y !== x));
			say('Закладка удалена');
		}));
		item.append(info, open, del);
		box.append(item);
	}
	if (broken.length > 1) {
		const bar = document.createElement('div');
		bar.className = 'bm-actions';
		const all = document.createElement('button');
		all.className = 'danger';
		all.textContent = 'Удалить все неоткрывающиеся (' + broken.length + ')';
		all.addEventListener('click', () => run(async () => {
			if (!confirm(probletTr('Удалить ' + broken.length + ' закладок, которые больше не открываются?'))) return;
			for (const x of broken) await problet.removeBookmark(x.id);
			renderBroken(list.filter((y) => y.kind !== 'broken'));
			say('Удалено закладок: ' + broken.length);
		}));
		bar.append(all);
		box.append(bar);
	}
}
$('bm-check').addEventListener('click', () => run(async () => {
	$('bm-check').disabled = true;
	$('bm-broken').textContent = '';
	$('bm-check-status').textContent = 'Проверяю…';
	try {
		const list = await problet.bmCheck();
		$('bm-check-status').textContent = list.length ? 'Не открываются: ' + list.filter((x) => x.kind === 'broken').length + ', под вопросом: ' + list.filter((x) => x.kind === 'maybe').length : 'Все закладки открываются';
		renderBroken(list);
	} catch (e) {
		$('bm-check-status').textContent = 'Проверить, какие адреса больше не открываются';
		throw e;
	} finally {
		$('bm-check').disabled = false;
	}
}));

run(async () => {
	await loaded;
	await renderBmDefault();
	await renderBackups();
	await renderCache();
});
problet.onChange((kinds) => {
	if (kinds.includes('bookmarks') || kinds.includes('all')) run(renderBmDefault);
});

// ---------- Префиксы поисковиков ----------

let kwDraft = [];
function kwDirty(on) {
	$('kw-save').disabled = !on;
}
function renderKeywords() {
	const box = $('kw-list');
	box.textContent = '';
	kwDraft.forEach((k, i) => {
		const row = document.createElement('div');
		row.className = 'kw-row';
		const field = (key, ph, cls) => {
			const inp = document.createElement('input');
			inp.type = 'text';
			inp.value = k[key];
			inp.placeholder = ph;
			inp.className = cls;
			inp.spellcheck = false;
			inp.addEventListener('input', () => {
				k[key] = inp.value;
				kwDirty(true);
			});
			return inp;
		};
		const del = document.createElement('button');
		del.className = 'kw-del';
		del.innerHTML = ico('close');
		del.title = 'Убрать префикс';
		del.addEventListener('click', () => {
			kwDraft.splice(i, 1);
			kwDirty(true);
			renderKeywords();
		});
		row.append(field('key', 'w', 'kw-key'), field('name', 'Название', 'kw-name'), field('url', 'https://…?q=%s', 'kw-url'), del);
		box.append(row);
	});
}
function loadKeywords() {
	kwDraft = (current.searchKeywords || []).map((k) => ({ ...k }));
	kwDirty(false);
	renderKeywords();
}
$('kw-add').addEventListener('click', () => {
	kwDraft.push({ key: '', name: '', url: '' });
	kwDirty(true);
	renderKeywords();
	const keys = document.querySelectorAll('#kw-list .kw-key');
	keys[keys.length - 1].focus();
});
$('kw-reset').addEventListener('click', () => run(async () => {
	if (!confirm(probletTr('Вернуть стандартный набор префиксов? Свои префиксы пропадут.'))) return;
	current = await problet.setSettings({ searchKeywords: defaultKeywords });
	loadKeywords();
	say('Префиксы сброшены');
}));
$('kw-save').addEventListener('click', () => run(async () => {
	const list = kwDraft.filter((k) => k.key.trim() || k.name.trim() || k.url.trim());
	current = await problet.setSettings({ searchKeywords: list });
	loadKeywords();
	say('Префиксы сохранены');
}));

// ---------- Счётчик посещений ----------

async function renderTop() {
	const box = $('top-list');
	box.textContent = '';
	const list = await problet.topSites();
	for (const s of list) {
		const row = document.createElement('div');
		row.className = 'top-row';
		const host = document.createElement('span');
		host.className = 'host';
		host.textContent = s.host;
		const n = document.createElement('span');
		n.className = 'count';
		n.textContent = s.count + ' ' + plural(s.count, 'посещение', 'посещения', 'посещений');
		row.append(host, n);
		box.append(row);
	}
}
function plural(n, one, few, many) {
	const m10 = n % 10;
	const m100 = n % 100;
	if (m10 === 1 && m100 !== 11) return one;
	if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
	return many;
}
$('lang-restart').addEventListener('click', () => run(() => problet.restart()));
document.querySelector('[data-setting="topSites"]').addEventListener('change', () => setTimeout(() => run(renderTop), 100));

run(async () => {
	await loaded;
	loadKeywords();
	await renderTop();
});
$('safe-exit').addEventListener('click', async () => {
	await problet.setSafeMode(false);
	$('safe-banner').classList.add('hidden');
});


// ---------- Главная ----------

let updaterBeta = false;
const channelLabels = (st) => {
	const sel = document.querySelector('[data-setting="updateChannel"]');
	if (!sel) return;
	for (const o of sel.options) {
		const v = o.value === 'stable' ? st.stableVersion : st.betaVersion;
		o.textContent = (o.value === 'stable' ? 'Stable' : 'Beta') + (v ? ' (' + v + ')' : '');
	}
};
addEventListener('focus', () => problet.updateState().then((st) => { channelLabels(st); renderUpdate(st); }).catch(() => {}));
problet.updateState().then((st) => {
	channelLabels(st);
	updaterBeta = !!st.beta;
	loaded.then(() => { $('home-version').textContent = $('app-version').textContent + (updaterBeta ? ' beta' : ''); });
}).catch(() => {});
$('home-site').addEventListener('click', () => run(() => problet.homeOpen('site')));
$('home-guide').addEventListener('click', () => run(() => problet.homeOpen('guide')));
problet.canUninstall().then((ok) => { $('uninstall-row').hidden = !ok; }).catch(() => {});
$('uninstall').addEventListener('click', () => run(() => problet.uninstallApp()));

// ---------- Новая вкладка: какие закладки показывать ----------

async function renderNtBookmarks() {
	const { bookmarks } = await problet.bookmarks();
	const shown = bookmarks.filter((b) => b.folder !== 'hidden');
	const hide = new Set(current.ntBmHidden || []);
	$('nt-bm-count').textContent = hide.size ? 'Показано ' + shown.filter((b) => !hide.has(b.id)).length + ' из ' + shown.length : 'По умолчанию показаны все';
	const box = $('nt-bm-list');
	box.textContent = '';
	for (const b of shown) {
		const row = document.createElement('label');
		row.className = 'item';
		const cb = document.createElement('input');
		cb.type = 'checkbox';
		cb.checked = !hide.has(b.id);
		cb.addEventListener('change', () => run(async () => {
			const next = new Set(current.ntBmHidden || []);
			if (cb.checked) next.delete(b.id);
			else next.add(b.id);
			current = await problet.setSettings({ ntBmHidden: [...next] });
			$('nt-bm-count').textContent = next.size ? 'Показано ' + shown.filter((x) => !next.has(x.id)).length + ' из ' + shown.length : 'По умолчанию показаны все';
			say('Сохранено');
		}));
		const info = document.createElement('span');
		info.className = 'info';
		const t = document.createElement('b');
		t.textContent = b.title;
		t.setAttribute('translate', 'no');
		const u = document.createElement('small');
		u.textContent = b.url;
		info.append(t, u);
		row.append(cb, info);
		box.append(row);
	}
}
$('nt-bm-pick').addEventListener('click', () => {
	const box = $('nt-bm-list');
	box.hidden = !box.hidden;
	$('nt-bm-pick').textContent = box.hidden ? 'Выбрать' : 'Готово';
});
problet.onChange((kinds) => {
	if (kinds.includes('bookmarks') || kinds.includes('all')) renderNtBookmarks();
});

// ---------- Назад / вперёд внизу каждого раздела ----------

sections.forEach((sec, i) => {
	const bar = document.createElement('div');
	bar.className = 'sec-pager';
	const mk = (j, cls, label) => {
		const b = document.createElement('button');
		b.className = cls;
		const sm = document.createElement('small');
		sm.textContent = label;
		b.append(sm, document.createTextNode(sections[j].querySelector('h2').textContent));
		b.addEventListener('click', () => {
			showCategory(j);
			window.scrollTo(0, 0);
		});
		return b;
	};
	if (i > 0) bar.append(mk(i - 1, 'prev', 'Назад'));
	if (i < sections.length - 1) bar.append(mk(i + 1, 'next', 'Дальше'));
	sec.append(bar);
});
