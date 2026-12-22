PROBLET_ICONS.fill(); // иконки панелей из общего набора (pages/icons.js)
let layoutState = {};
let barData = { folders: [], bookmarks: [] };
const back = document.getElementById('back');
const forward = document.getElementById('forward');
const reload = document.getElementById('reload');
const box = document.getElementById('address-box');
const address = document.getElementById('address');
const star = document.getElementById('star');
const tabsEl = document.getElementById('tabs');

let currentUrl = '';

// Пока поле не в фокусе, адрес показываем читаемо: все %XX превращаем в символы (%20 — пробел, %5C — \\, кириллица и т.д.).
// Невидимые и опасные для показа символы (управляющие, смена направления текста) остаются в виде %XX — их не подделать под другой адрес.
// Символы, которые меняют смысл адреса (? # & = + %), тоже остаются закодированными: иначе ?a=1%262 выглядел бы как два параметра.
// В фокусе и при копировании адрес настоящий
const HIDDEN = /[?#&=+%\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
function pretty(url) {
	return url.replace(/(?:%[0-9a-f]{2})+/gi, (m) => {
		let text;
		try {
			text = decodeURIComponent(m);
		} catch (e) {
			return m; // не UTF-8 — показываем как есть
		}
		return text.replace(HIDDEN, (ch) => encodeURIComponent(ch));
	});
}

// Поле «в фокусе», только пока окно тулбара действительно владеет фокусом (activeElement остаётся и после перехода фокуса на страницу)
const editing = () => document.hasFocus() && document.activeElement === address;

function showAddress(url) {
	address.value = editing() ? url : pretty(url);
}

window.addEventListener('blur', () => {
	if (!dirty) showAddress(currentUrl);
});
window.addEventListener('focus', () => {
	if (!dirty) showAddress(currentUrl);
});
let suggestOpen = false;
let blurTimer = null;
let dirty = false; // true, пока в поле текст, который ввёл сам пользователь

star.addEventListener('click', () => problet.toggleBookmark());
document.getElementById('pwoffer').addEventListener('click', () => problet.pwOfferAccept());
document.getElementById('zoom').addEventListener('click', () => problet.zoomReset());
// Курсор стоял в адресной строке до щелчка? Если окно получило фокус самим этим щелчком (человек пришёл со страницы), то нет: activeElement остаётся адресной строкой и после ухода на страницу
let winFocusAt = 0;
let addrAtDown = false;
window.addEventListener('focus', () => { winFocusAt = Date.now(); });
const appletRect = (el) => {
	const r = el.getBoundingClientRect();
	return { x: r.left, y: r.top, width: r.width, height: r.height, addr: addrAtDown };
};
// Что делает каждая кнопка. Копии кнопки (reload~2) делают то же самое, что и первая
const OPEN_PAGE = ['bookmarks', 'passwords', 'notepad', 'calc', 'terminal', 'history', 'downloads', 'settings'];
const ACT = {
	back: () => problet.back(),
	forward: () => problet.forward(),
	reload: () => problet.reload(),
	translate: () => problet.translatePage(),
	darkpage: () => problet.darkPage(),
	newtab: () => problet.newTab(),
	webpanels: () => problet.webPanelsMenu(),
};
for (const name of OPEN_PAGE) ACT[name] = () => problet.openInternal(name);
ACT.downloads = () => {
	problet.openInternal('downloads');
	document.getElementById('downloads').classList.remove('fresh'); // подсветка снимается и у копий: они повторяют первую кнопку
};
function wireButton(type, el) {
	if (type === 'chars' || type === 'spaces' || type === 'qr' || type === 'share') {
		el.addEventListener('mousedown', (e) => {
			e.preventDefault(); // кнопка не забирает курсор у адресной строки
			addrAtDown = document.activeElement === address && Date.now() - winFocusAt > 300;
		});
		el.addEventListener('click', () => problet.openApplet(type, appletRect(el)));
		return;
	}
	if (!ACT[type]) return;
	el.addEventListener('click', () => ACT[type]());
	if (type === 'newtab') {
		el.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			problet.newTabMenu();
		});
	}
}
for (const type of ['spaces', 'chars', 'qr', 'share', ...Object.keys(ACT)]) wireButton(type, document.getElementById(type));
const translateBtn = document.getElementById('translate');
document.getElementById('safemode').addEventListener('click', () => problet.safeExit());
document.getElementById('win-min').addEventListener('click', () => problet.winMinimize());
document.getElementById('win-max').addEventListener('click', () => problet.winMaximize());
document.getElementById('win-close').addEventListener('click', () => problet.winClose());

// ---------- Вкладки ----------

function tabLabel(t, showUrl) {
	const isNew = t.url.startsWith('problet://newtab');
	if (isNew) return probletTr('Новая вкладка');
	if (showUrl) return t.url || t.title || probletTr('Новая вкладка');
	return t.title || t.url || probletTr('Загрузка…');
}

const REFRESH_LABEL = { 10: 'Каждые 10 секунд', 30: 'Каждые 30 секунд', 60: 'Каждую минуту', 300: 'Каждые 5 минут', 900: 'Каждые 15 минут', 1800: 'Каждые 30 минут', 3600: 'Каждый час' };

function makeTab(t, state) {
	const el = document.createElement('div');
	el.className = 'tab' + (t.id === state.activeId ? ' active' : '') + (t.pinned ? ' pinned' : '') + (t.incognito ? ' incognito' : '') + (t.tor ? ' tor' : '') + (t.frozen ? ' frozen' : '');
	el.draggable = true;
	el.dataset.id = t.id;
	el.setAttribute('translate', 'no'); // названия вкладок — чужие данные: их не переводим (внутренние страницы переводят себя сами)
	const label = tabLabel(t, state.showUrl);
	el.title = label;

	// Пока вкладка грузится, крутится её иконка; если иконки выключены — индикатор
	const spinning = t.loading ? ' spinning' : '';
	if (state.showIcons) {
		const letter = () => {
			const f = document.createElement('span');
			f.className = 'fav letter' + spinning;
			f.textContent = (label.replace(/^\W+/, '')[0] || '•').toUpperCase();
			return f;
		};
		if (t.icon) {
			const img = document.createElement('img');
			img.className = 'fav' + spinning;
			img.src = t.icon;
			img.addEventListener('error', () => img.replaceWith(letter()));
			el.append(img);
		} else {
			el.append(letter());
		}
	} else if (t.loading) {
		const spin = document.createElement('span');
		spin.className = 'spin';
		el.append(spin);
	}

	if (t.incognito) {
		const mark = document.createElement('span');
		mark.className = 'incog' + (t.tor ? ' tor' : '');
		mark.title = t.tor ? 'Вкладка Tor' : 'Режим инкогнито';
		mark.setAttribute('translate', 'yes');
		mark.innerHTML = PROBLET_ICONS.icon(t.tor ? 'tor' : 'incognito', { size: 16 });
		el.append(mark);
	}
	if (t.container) {
		// Контейнер: цветная полоска у края вкладки и название в подсказке
		el.classList.add('contained');
		el.style.setProperty('--container', t.container.color);
		const mark = document.createElement('span');
		mark.className = 'cont';
		mark.title = probletTr('Контейнер') + ': ' + t.container.name;
		mark.innerHTML = PROBLET_ICONS.icon('container', { size: 14 });
		el.append(mark);
	}
	if (t.refresh) {
		const mark = document.createElement('span');
		mark.className = 'refresh';
		mark.title = probletTr('Автообновление') + ': ' + probletTr(REFRESH_LABEL[t.refresh] || '').toLowerCase();
		mark.innerHTML = PROBLET_ICONS.icon('timer', { size: 14 });
		el.append(mark);
	}
	const text = document.createElement('span');
	text.className = 'label';
	if (t.space && !t.pinned) {
		text.classList.add('two');
		const name = document.createElement('span');
		name.className = 't';
		name.textContent = label;
		const sp = document.createElement('small');
		sp.className = 'sp';
		sp.textContent = probletTr(t.space);
		text.append(name, sp);
		el.title = label + ' — ' + probletTr(t.space);
	} else {
		text.textContent = label;
	}
	if (t.container) el.title += ' — ' + t.container.name;
	el.append(text);
	if (t.audible || t.muted) {
		// Звук: значок у вкладки, которая играет или у которой звук выключен; щелчок выключает и включает звук
		const audio = document.createElement('button');
		audio.className = 'audio' + (t.muted ? ' muted' : '');
		audio.dataset.audio = t.id;
		audio.title = t.muted ? 'Включить звук на вкладке' : 'Выключить звук на вкладке';
		audio.setAttribute('translate', 'yes');
		audio.innerHTML = PROBLET_ICONS.icon(t.muted ? 'mute' : 'volume', { size: 14 });
		el.append(audio);
	}
	const close = document.createElement('button');
	close.className = 'close';
	close.dataset.close = t.id;
	close.title = 'Закрыть вкладку (Ctrl+W)';
	close.setAttribute('translate', 'yes');
	close.innerHTML = PROBLET_ICONS.icon('close', { size: 14, width: 2 });
	el.append(close);
	return el;
}

let sideTabs = false;

let tabCount = 0;
let renamingId = null; // пока вкладку переименовывают, список вкладок не перерисовывается
let pendingTabs = null;

function setTabsRows() {
	const two = !!(layoutState && layoutState.tabsTwoRows);
	tabsEl.classList.toggle('two', two);
	tabsEl.style.setProperty('--n', two ? Math.ceil(tabCount / 2) : tabCount);
	// сколько строк помещается в названии вкладки, когда двух слоёв нет
	const h = layoutState ? Math.round(layoutState.tabsBase.row * layoutState.tabsScale) - 4 : 32;
	tabsEl.style.setProperty('--lines', Math.max(1, Math.floor(h / 17)));
}

let lastTabsState = null;
function renderTabs(state) {
	lastTabsState = state;
	sideTabs = !!state.side;
	tabCount = state.tabs.length;
	tabsEl.classList.toggle('side', sideTabs);
	tabsEl.classList.toggle('scroll', state.overflow === 'scroll' && !sideTabs);
	setTabsRows();
	if (state.space) {
		document.getElementById('space-name').textContent = state.space.name;
		document.getElementById('spaces').title = 'Пространство: ' + state.space.name;
	}
	tabsEl.textContent = '';
	for (const t of state.tabs) tabsEl.append(makeTab(t, state));
	const active = tabsEl.querySelector('.tab.active');
	if (active && (state.overflow === 'scroll' || sideTabs)) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

problet.onTabs((state) => {
	if (renamingId !== null) pendingTabs = state;
	else renderTabs(state);
});

tabsEl.addEventListener('contextmenu', (e) => {
	const tab = e.target.closest('.tab');
	if (!tab) return;
	e.preventDefault();
	problet.tabMenu(Number(tab.dataset.id));
});

// Переименование: поле ввода прямо на вкладке. Enter — применить, Esc — отмена, пустое имя возвращает название страницы
problet.onTabRename((id) => {
	const tab = tabsEl.querySelector('.tab[data-id="' + id + '"]');
	if (!tab || renamingId !== null) return;
	const label = tab.querySelector('.label');
	const input = document.createElement('input');
	input.className = 'rename';
	input.value = (tab.querySelector('.label .t') || label).textContent;
	renamingId = id;
	let done = false;
	const finish = (apply) => {
		if (done) return;
		done = true;
		if (apply) problet.tabRename(id, input.value);
		renamingId = null;
		input.remove();
		const s = pendingTabs || lastTabsState;
		pendingTabs = null;
		if (s) renderTabs(s);
	};
	input.addEventListener('keydown', (e) => {
		e.stopPropagation();
		if (e.key === 'Enter') finish(true);
		else if (e.key === 'Escape') finish(false);
	});
	input.addEventListener('blur', () => finish(true));
	for (const t of ['mousedown', 'click', 'dblclick', 'contextmenu']) input.addEventListener(t, (e) => e.stopPropagation());
	label.replaceWith(input);
	input.focus();
	input.select();
});

// Перетаскивание вкладок. Позиция считается среди остальных вкладок (без перетаскиваемой)
let dragId = null;

function dropTarget(x, y) {
	const others = [...tabsEl.querySelectorAll('.tab')].filter((el) => Number(el.dataset.id) !== dragId);
	let index = others.findIndex((el) => {
		const r = el.getBoundingClientRect();
		return sideTabs ? y < r.top + r.height / 2 : x < r.left + r.width / 2;
	});
	if (index < 0) index = others.length;
	return { index, before: others[index] || null, last: others[others.length - 1] || null };
}

function clearDrop() {
	for (const el of tabsEl.querySelectorAll('.drop-before, .drop-after, .dragging')) el.classList.remove('drop-before', 'drop-after', 'dragging');
}

tabsEl.addEventListener('dragstart', (e) => {
	const tab = e.target.closest && e.target.closest('.tab');
	if (!tab) return;
	dragId = Number(tab.dataset.id);
	e.dataTransfer.setData('text/plain', String(dragId));
	e.dataTransfer.effectAllowed = 'move';
	tab.classList.add('dragging');
});

tabsEl.addEventListener('dragover', (e) => {
	if (dragId === null) return;
	e.preventDefault();
	const t = dropTarget(e.clientX, e.clientY);
	for (const el of tabsEl.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after');
	if (t.before) t.before.classList.add('drop-before');
	else if (t.last) t.last.classList.add('drop-after');
});

tabsEl.addEventListener('drop', (e) => {
	if (dragId === null) return;
	e.preventDefault();
	const t = dropTarget(e.clientX, e.clientY);
	problet.moveTab(dragId, t.index);
	dragId = null;
	clearDrop();
});

tabsEl.addEventListener('dragend', () => {
	dragId = null;
	clearDrop();
});

// Кнопка обновления видна, только когда есть что ставить
let lastUpdate = null;
const updateBtn = document.getElementById('update');
updateBtn.addEventListener('click', () => {
	problet.updateTip(null);
	problet.updateApply();
});
updateBtn.addEventListener('mouseenter', () => {
	const b = updateBtn.getBoundingClientRect();
	problet.updateTip({ x: b.left, y: b.top, width: b.width, height: b.height });
});
updateBtn.addEventListener('mouseleave', () => problet.updateTip(null));
function showUpdate(st) {
	lastUpdate = st;
	const on = st && (st.status === 'ready' || st.status === 'downloading' || (st.status === 'available' && st.mode !== 'dev'));
	updateBtn.classList.toggle('hidden', !on);
	if (!on) return;
	const titles = {
		ready: st.mode === 'dmg' ? 'Версия ' + st.version + ' скачана: открыть установщик' : 'Обновить до ' + st.version + ' и перезапустить',
		downloading: 'Скачивается обновление ' + st.version + ': ' + st.progress + '%',
		available: 'Доступна версия ' + st.version + (st.mode === 'page' ? ': открыть страницу загрузки' : ': скачать и установить'),
	};
	updateBtn.removeAttribute('title'); // подсказку рисует главный процесс, она обновляется на лету
	updateBtn.setAttribute('aria-label', titles[st.status]);
	updateBtn.classList.toggle('busy', st.status === 'downloading');
}
problet.onUpdate(showUpdate);
showUpdate(problet.updateState());

// Кнопка «Загрузки»: идёт загрузка — мигает; настройки кнопки — число активных загрузок и подсветка после завершения
const dlBtn = document.getElementById('downloads');
problet.onDownloadsBusy((n) => {
	dlBtn.classList.toggle('busy', n > 0);
	dlBtn.dataset.count = opt('downloads').count && n > 0 ? String(n) : '';
});
problet.onDownloadDone(() => {
	if (opt('downloads').highlight) dlBtn.classList.add('fresh');
});

// Чтение вслух: главный процесс присылает озвученные куски, панель играет их подряд и просит следующий, когда доиграла очередной
const ttsPauseBtn = document.getElementById('ttspause');
const ttsStopBtn = document.getElementById('ttsstop');
const tts = { sid: 0, on: false, ctx: null, sources: [], playAt: 0, ended: false };
function ttsReset() {
	for (const src of tts.sources) {
		src.onended = null;
		try {
			src.stop();
		} catch (e) { /* ещё не запущен */ }
	}
	tts.sources = [];
	tts.playAt = 0;
	tts.ended = false;
}
function ttsPlay(a) {
	const ctx = tts.ctx;
	const buf = ctx.createBuffer(1, a.pcm.length, a.rate);
	const ch = buf.getChannelData(0);
	for (let i = 0; i < a.pcm.length; i++) ch[i] = a.pcm[i] / 32768;
	const src = ctx.createBufferSource();
	src.buffer = buf;
	src.connect(ctx.destination);
	const at = Math.max(tts.playAt, ctx.currentTime + 0.05);
	src.start(at);
	tts.playAt = at + buf.duration;
	tts.sources.push(src);
	src.onended = () => {
		tts.sources = tts.sources.filter((x) => x !== src);
		if (!tts.ended) problet.ttsNeed(tts.sid);
		else if (!tts.sources.length) problet.ttsDone(tts.sid);
	};
}
problet.onTts((kind, m) => {
	if (kind === 'state') {
		const fresh = m.sid !== tts.sid;
		tts.sid = m.sid;
		tts.on = m.on;
		ttsPauseBtn.classList.toggle('hidden', !m.on);
		ttsStopBtn.classList.toggle('hidden', !m.on);
		ttsPauseBtn.dataset.icon = m.paused ? 'play' : 'pause';
		ttsPauseBtn.title = m.paused ? 'Продолжить чтение вслух' : 'Пауза чтения вслух';
		PROBLET_ICONS.fill(ttsPauseBtn.parentNode);
		if (fresh) ttsReset();
		if (!m.on) {
			if (tts.ctx) tts.ctx.close().catch(() => {});
			tts.ctx = null; // звуковое устройство освобождается, пока ничего не читается
			return;
		}
		if (!tts.ctx) tts.ctx = new AudioContext();
		if (m.paused) tts.ctx.suspend().catch(() => {});
		else tts.ctx.resume().catch(() => {});
		if (fresh) {
			// Два куска в запасе: пока играет один, следующий уже готов
			problet.ttsNeed(tts.sid);
			problet.ttsNeed(tts.sid);
		}
		return;
	}
	if (m.sid !== tts.sid || !tts.on || !tts.ctx) return;
	if (m.end) {
		tts.ended = true;
		if (!tts.sources.length) problet.ttsDone(tts.sid);
		return;
	}
	ttsPlay(m);
});
ttsPauseBtn.addEventListener('click', () => problet.ttsPause());
ttsStopBtn.addEventListener('click', () => problet.ttsStop());

// Действия по mousedown, чтобы они срабатывали, даже если список перерисовался между нажатием и отпусканием
tabsEl.addEventListener('mousedown', (e) => {
	const tab = e.target.closest('.tab');
	if (!tab) return;
	const id = Number(tab.dataset.id);
	if (e.button === 1) {
		e.preventDefault();
		problet.closeTab(id);
	} else if (e.button === 0) {
		if (e.target.closest('.close')) problet.closeTab(id);
		else if (e.target.closest('.audio')) problet.tabMute(id);
		else problet.activateTab(id);
	}
});

tabsEl.addEventListener('wheel', (e) => {
	if (!tabsEl.classList.contains('scroll') || sideTabs) return;
	tabsEl.scrollLeft += e.deltaY || e.deltaX;
}, { passive: true });

// ---------- Адресная строка ----------

address.addEventListener('input', () => {
	dirty = true;
	const rect = box.getBoundingClientRect();
	problet.suggestQuery({ text: address.value, x: rect.left, width: rect.width });
});

address.addEventListener('keydown', (e) => {
	if (e.key === 'Enter') {
		dirty = false;
		problet.go(address.value);
		address.blur();
	} else if (e.key === 'Escape') {
		if (suggestOpen) {
			problet.suggestHide();
		} else {
			dirty = false;
			showAddress(currentUrl);
			address.blur();
		}
	} else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && suggestOpen) {
		e.preventDefault();
		problet.suggestMove(e.key === 'ArrowDown' ? 1 : -1);
	}
});

address.addEventListener('focus', () => {
	clearTimeout(blurTimer);
	if (!dirty) address.value = currentUrl; // при редактировании показываем настоящий адрес
	if (!suggestOpen) address.select();
});

// Небольшая задержка: клик по подсказке сначала снимает фокус с поля
address.addEventListener('blur', () => {
	if (!dirty) address.value = pretty(currentUrl);
	blurTimer = setTimeout(() => problet.suggestHide(), 150);
});

problet.onState((state) => {
	currentUrl = state.url;
	back.disabled = !state.canGoBack;
	forward.disabled = !state.canGoForward;
	translateBtn.classList.toggle('active', !!state.translated);
	translateBtn.disabled = !state.canTranslate;
	// Вкладку видят в Problet Share — кнопка подсвечена (и её копии); у гостя адрес только для чтения
	for (const el of document.querySelectorAll('[id="share"], [id^="share~"]')) el.classList.toggle('active', !!state.shared);
	address.readOnly = !!state.locked;
	reload.dataset.icon = state.loading ? 'stop' : 'reload';
	PROBLET_ICONS.fill(reload.parentNode);
	reload.title = state.loading ? 'Остановить' : 'Обновить (Ctrl+R)';
	document.getElementById('safemode').classList.toggle('hidden', !state.safeMode);
	const zoomBtn = document.getElementById('zoom');
	zoomBtn.classList.toggle('hidden', state.zoom === 100);
	zoomBtn.textContent = state.zoom + '%';
	const offerBtn = document.getElementById('pwoffer');
	offerBtn.classList.toggle('hidden', !state.pwOffer);
	if (state.pwOffer) {
		const who = (state.pwOffer.username || 'без логина') + ' на ' + new URL(state.pwOffer.origin).hostname;
		offerBtn.title = (state.pwOffer.update ? 'Обновить пароль: ' : 'Сохранить пароль: ') + who + (state.pwOffer.unlocked ? '' : ' (откроется менеджер паролей)');
	}
	star.disabled = !state.canBookmark;
	star.classList.toggle('on', state.bookmarked);
	star.title = state.bookmarked ? 'Убрать из закладок (Ctrl+D)' : 'Добавить в закладки (Ctrl+D)';
	// Адрес следует за страницей. Недопечатанный текст не трогаем, пока не откроется новая страница.
	// При переключении вкладки (reset) адрес заменяется всегда
	if (state.reset || !dirty || (state.navigated && !editing())) {
		showAddress(state.url);
		dirty = false;
	}
});

problet.onFocusAddress(() => {
	address.focus();
	address.select();
});

problet.onSetAddress(({ text, select }) => {
	address.value = text;
	if (select) address.select();
	else address.setSelectionRange(text.length, text.length);
});

problet.onSuggestVisible((visible) => {
	suggestOpen = visible;
});

// ---------- Раскладка: положение панелей и их содержимое ----------

const bmbar = document.getElementById('bmbar');
const bmlist = document.getElementById('bmlist');
const $id = (id) => document.getElementById(id);
// Свои кнопки создаются по списку из настроек; id вида cb:xxxx в странице превращается в cb-xxxx
const customEls = new Map();
function syncCustom(list) {
	const ids = new Set(list.map((c) => c.id));
	for (const [id, el] of customEls) {
		if (ids.has(id)) continue;
		el.remove();
		customEls.delete(id);
	}
	for (const c of list) {
		let el = customEls.get(c.id);
		if (!el) {
			el = document.createElement('button');
			el.id = 'cb-' + c.id.slice(3);
			el.className = 'custom-btn';
			el.addEventListener('click', () => problet.customButton(c.id));
			$id('holder').append(el); // на панель переедет в applyLayout
			customEls.set(c.id, el);
		}
		el.textContent = '';
		if (c.svg) {
			const img = document.createElement('img');
			img.src = c.svg;
			img.alt = '';
			img.className = 'custom-img';
			el.append(img);
		} else el.textContent = c.icon;
		el.title = c.name;
	}
}
// Кнопки расширений: у каждого своя, id вида x:<id расширения>; нажатие открывает окошко расширения
const extEls = new Map();
function syncExt(list) {
	const ids = new Set(list.map((x) => 'x:' + x.id));
	for (const [id, el] of extEls) {
		if (ids.has(id)) continue;
		el.remove();
		extEls.delete(id);
	}
	for (const x of list) {
		const id = 'x:' + x.id;
		let b = extEls.get(id);
		if (!b) {
			b = document.createElement('button');
			b.className = 'ext-btn';
			b.addEventListener('mousedown', (e) => {
				e.preventDefault();
				addrAtDown = document.activeElement === address && Date.now() - winFocusAt > 300;
			});
			b.addEventListener('click', () => problet.extClick(x.id, appletRect(b)));
			$id('holder').append(b); // на панель переедет в applyLayout
			extEls.set(id, b);
		}
		b.textContent = '';
		b.title = x.title;
		if (x.icon) {
			const img = document.createElement('img');
			img.src = x.icon;
			img.alt = '';
			b.append(img);
		} else b.textContent = x.letter || (x.name.trim()[0] || '?').toUpperCase();
	}
}
// Кнопки-экземпляры: промежутки, надписи и значки создаются по списку из настроек (даже первая), копии остальных кнопок — тоже
// (id вида reload~2). Копия повторяет первую кнопку: нажатие то же, вид и состояние зеркалятся
const btnType = (id) => id.split('~')[0];
const BTN_MADE = ['flex', 'gap', 'text', 'icon', 'winclose'];
const BTN_CLONE = ['newtab', 'back', 'forward', 'reload', 'translate', 'darkpage', 'chars', 'bookmarks', 'passwords', 'notepad', 'calc', 'terminal', 'qr', 'share', 'webpanels', 'history', 'downloads', 'settings'];
const BTN_STATIC = ['spaces', 'winctl', 'update', 'clock', 'date', ...BTN_CLONE];
const instEls = new Map();
const mirrors = new Map();
const ICON_BLANK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5" y="5" width="14" height="14" rx="3.5"/></svg>';
function copyState(base, el) {
	el.className = base.className.replace(/\boff\b/g, '').trim();
	el.disabled = base.disabled;
	el.title = base.title;
	if (base.dataset.count) el.dataset.count = base.dataset.count;
	else delete el.dataset.count;
	if (el.innerHTML !== base.innerHTML) el.innerHTML = base.innerHTML;
}
function mirrorOf(type) {
	if (mirrors.has(type)) return;
	const base = $id(type);
	const watch = new MutationObserver(() => {
		for (const [id, el] of instEls) if (btnType(id) === type) copyState(base, el);
	});
	watch.observe(base, { attributes: true, childList: true, subtree: true, characterData: true });
	mirrors.set(type, watch);
}
function makeInstance(id) {
	const type = btnType(id);
	let el;
	if (type === 'flex') {
		el = document.createElement('div');
		el.className = 'spacer';
	} else if (type === 'gap') {
		el = document.createElement('div');
		el.className = 'gap';
	} else if (type === 'text' || type === 'icon') {
		el = document.createElement('span');
		el.className = type === 'text' ? 'btn-text' : 'btn-icon';
		el.setAttribute('translate', 'no'); // надпись и рисунок — данные пользователя
	} else if (type === 'winclose') {
		// «Закрыть окно»: своя кнопка, ставится сколько угодно раз
		el = document.createElement('button');
		el.className = 'winclose';
		el.title = 'Закрыть окно';
		el.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
		el.addEventListener('click', () => problet.winClose());
	} else if (type === 'clock' || type === 'date') {
		el = $id(type).cloneNode(false);
		el.removeAttribute('id');
		el.className = 'clock';
		if (type === 'date') el.addEventListener('click', () => opt(id).calendar && problet.openCalendar());
	} else {
		const base = $id(type);
		el = base.cloneNode(true);
		el.removeAttribute('id');
		el.removeAttribute('data-icon'); // значок в копии берётся у первой кнопки, а не из общего набора
		wireButton(type, el);
		mirrorOf(type);
		copyState(base, el);
	}
	el.dataset.inst = id;
	$id('holder').append(el);
	return el;
}
// Надпись и рисунок зависят от настроек экземпляра
function refreshInstance(id, el) {
	const type = btnType(id);
	if (type === 'text') {
		const t = opt(id).text || '';
		if (el.textContent !== t) el.textContent = t;
	} else if (type === 'icon') {
		const svg = opt(id).svg || '';
		if (el.dataset.svg === svg && el.firstChild) return;
		el.dataset.svg = svg;
		el.textContent = '';
		if (svg) {
			const img = document.createElement('img');
			img.src = svg;
			img.alt = '';
			el.append(img);
		} else el.innerHTML = ICON_BLANK;
	}
}
function syncInstances(L) {
	const want = new Set();
	for (const key of Object.keys(PANEL_EL)) for (const id of L[key]) if (id.includes('~') || BTN_MADE.includes(id)) want.add(id);
	for (const [id, el] of instEls) {
		if (want.has(id)) continue;
		el.remove();
		instEls.delete(id);
	}
	for (const id of want) {
		if (!instEls.has(id)) instEls.set(id, makeInstance(id));
		refreshInstance(id, instEls.get(id));
	}
}
const elFor = (id) => (id.startsWith('cb:') ? customEls.get(id) : id.startsWith('x:') ? extEls.get(id) : instEls.get(id) || (BTN_MADE.includes(id) ? null : $id(id)));
const PANEL_EL = { tabs: $id('tabbar'), toolbar: $id('toolbar'), bmbar, extra: $id('xbar'), side: $id('sidebar') };
// Главный элемент каждой панели: вокруг него расставляются кнопки
// Ручка растягивания панели вкладок: до двойного размера (по высоте, а сбоку по ширине)
const grip = document.createElement('div');
grip.className = 'grip';
grip.title = 'Потяни, чтобы изменить размер панели вкладок';
grip.addEventListener('pointerdown', (e) => {
	if (e.button !== 0 || !layoutState) return;
	e.preventDefault();
	grip.setPointerCapture(e.pointerId);
	const side = !!layoutState.plan.side;
	const base = side ? layoutState.tabsBase.side : layoutState.tabsBase.row;
	const start = { pos: side ? e.clientX : e.clientY, size: base * layoutState.tabsScale };
	// куда растёт панель: вниз или вправо — когда ручка у нижнего/правого края панели, иначе в обратную сторону
	const dir = grip.dataset.edge === 'bottom' || grip.dataset.edge === 'right' ? 1 : -1;
	let frame = 0;
	const move = (ev) => {
		const size = start.size + dir * ((side ? ev.clientX : ev.clientY) - start.pos);
		const scale = Math.round(Math.min(2, Math.max(1, size / base)) * 100) / 100;
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => problet.tabsScale(scale));
	};
	const up = () => {
		grip.removeEventListener('pointermove', move);
		grip.removeEventListener('pointerup', up);
		grip.removeEventListener('pointercancel', up);
	};
	grip.addEventListener('pointermove', move);
	grip.addEventListener('pointerup', up);
	grip.addEventListener('pointercancel', up);
});

const MAIN_EL = { 'm:tabs': 'tabs', 'm:address': 'address-box', 'm:bookmarks': 'bmlist' };

function applyLayout(l) {
	layoutState = l;
	const p = l.plan;
	// Строки сетки: полоса заголовка, панели над страницей, страница, панели под ней
	const rows = [];
	if (p.strip) rows.push('titlebar');
	rows.push(...p.before, 'page', ...p.after);
	const rowEl = { titlebar: $id('titlebar'), page: document.querySelector('.mid'), ...PANEL_EL };
	for (const el of Object.values(rowEl)) {
		el.style.gridRow = '';
		el.style.gridColumn = '';
	}
	rows.forEach((r, i) => { rowEl[r].style.gridRow = String(i + 1); });
	if (p.side) {
		PANEL_EL.tabs.style.gridRow = String(rows.indexOf('page') + 1);
		PANEL_EL.tabs.style.gridColumn = p.side === 'left' ? '1' : '5';
	}
	if (p.sidebar) {
		PANEL_EL.side.style.gridRow = String(rows.indexOf('page') + 1);
		PANEL_EL.side.style.gridColumn = p.sidebar === 'left' ? '2' : '4';
	}
	document.body.dataset.sidebar = p.sidebar || 'off';
	document.body.style.gridTemplateRows = rows.map((r) => (r === 'page' ? 'minmax(0, 1fr)' : 'auto')).join(' ');
	document.body.dataset.tabs = p.side || (p.before.includes('tabs') ? 'top' : 'bottom');
	document.body.dataset.bm = l.bookmarksBar ? (p.after.includes('bmbar') ? 'bottom' : 'top') : 'off';
	document.body.dataset.extra = p.before.includes('extra') || p.after.includes('extra') ? 'on' : 'off';
	document.body.dataset.title = p.strip ? 'on' : 'off';
	PANEL_EL.toolbar.classList.toggle('edge-b', p.before.includes('toolbar'));
	PANEL_EL.toolbar.classList.toggle('edge-t', p.after.includes('toolbar'));
	bmbar.classList.toggle('edge-b', p.before.includes('bmbar'));
	bmbar.classList.toggle('edge-t', p.after.includes('bmbar'));
	PANEL_EL.extra.classList.toggle('edge-b', p.before.includes('extra'));
	PANEL_EL.extra.classList.toggle('edge-t', p.after.includes('extra'));
	// Кнопки: каждая в своей панели в заданном порядке; кнопки окна на панели вкладок могут уйти в полосу заголовка
	syncCustom(l.customButtons);
	syncExt(l.extButtons || []);
	const L = l.btnLayout;
	syncInstances(L);
	const placed = new Set();
	for (const key of Object.keys(PANEL_EL)) {
		const host = PANEL_EL[key];
		const main = Object.keys(MAIN_EL).find((m) => L[key].includes(m));
		// есть переменный промежуток — главный элемент панели не растягивается, свободное место занимает промежуток
		host.classList.toggle('has-sp', L[key].some((id) => btnType(id) === 'flex'));
		const want = [];
		for (const id of L[key]) {
			const el = id === main ? $id(MAIN_EL[id]) : elFor(id);
			if (!el) continue; // кнопка расширения, которое ещё не загрузилось: появится со следующей раскладкой
			placed.add(el);
			if (id === 'winctl' && key === 'tabs' && p.strip) {
				$id('titlebar').append(el);
				el.classList.remove('off');
				continue;
			}
			el.classList.remove('off');
			want.push(el);
		}
		if (key === 'tabs') want.push(grip);
		// переставляем, только если порядок изменился: перенос ручки во время перетаскивания сбросил бы захват мыши
		if (want.length !== host.children.length || want.some((el, i) => host.children[i] !== el)) host.append(...want);
	}
	// Кнопки, которых нет ни на одной панели, лежат в запасе и нигде не видны
	for (const el of [...BTN_STATIC.map($id), ...customEls.values(), ...extEls.values()]) if (!placed.has(el) && el.parentNode !== $id('holder')) $id('holder').append(el);
	// Боковая панель выключена: её кнопки не показываются (список сохраняется, при включении они возвращаются)
	if (!p.sidebar) {
		for (const id of L.side) {
			const el = elFor(id);
			if (el) el.classList.add('off');
		}
	}
	// Размер панели вкладок и ручка, за которую её растягивают
	const scale = l.tabsScale;
	document.body.dataset.tabsAlign = l.tabsAlign || 'bottom';
	document.body.style.setProperty('--tabs-h', Math.round(l.tabsBase.row * scale) + 'px');
	document.body.style.setProperty('--side-w', Math.round(l.tabsBase.side * scale) + 'px');
	grip.dataset.edge = p.side ? (p.side === 'left' ? 'right' : 'left') : (p.before.includes('tabs') ? 'bottom' : 'top');
	setTabsRows();
	if ($id('back').dataset.arrows !== l.arrows) {
		$id('back').dataset.arrows = l.arrows;
		$id('back').innerHTML = PROBLET_ICONS.arrow(l.arrows, 'back');
		$id('forward').innerHTML = PROBLET_ICONS.arrow(l.arrows, 'forward');
	}
	// Кнопки окна: вид, порядок и размер
	const mac = l.platform === 'darwin';
	const wo = (l.btnOptions && l.btnOptions.winctl) || { style: 'system', order: 'system', size: 100 };
	const winStyle = wo.style === 'system' ? (mac ? 'circles' : 'flat') : wo.style;
	const order = wo.order === 'system' ? (mac ? ['close', 'min', 'max'] : ['min', 'max', 'close']) : wo.order.split(',');
	document.body.dataset.winstyle = winStyle;
	document.body.style.setProperty('--ws', String(wo.size / 100));
	order.forEach((b, n) => { document.getElementById('win-' + b).style.order = String(n); });
	document.getElementById('win-max').title = l.maximized ? 'Восстановить' : 'Развернуть';
	document.getElementById('win-max-icon').innerHTML = l.maximized
		? '<rect x="2.2" y="3.8" width="6" height="6"/><path d="M4 3.8V2.2h5.8v5.8H8.2"/>'
		: '<rect x="2.2" y="2.2" width="7.6" height="7.6"/>';
	bmbar.classList.toggle('icons', !!l.bmOnlyIcons);
	renderBar();
	tickClock();
	if (lastUpdate) showUpdate(lastUpdate);
}

// Часы и дата. Настройки кнопок (в «Панелях»): 12-часовой формат, секунды, другой часовой пояс; формат даты.
// У каждых часов и каждой даты (в том числе копий) настройки свои
const clockEl = $id('clock');
const dateEl = $id('date');
const opt = (id) => {
	const o = (layoutState && layoutState.btnOptions) || {};
	return o[id] || o[btnType(id)] || {};
};
// Время в часовом поясе «UTC±чч:мм» или местное, если пояс не задан
function zoned(tz) {
	const m = /^([+-])(\d{1,2})(?::(\d{2}))?$/.exec(tz || '');
	if (!m) return { d: new Date(), utc: false };
	const off = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
	return { d: new Date(Date.now() + off * 60000), utc: true };
}
const DATE_FORMATS = {
	short: { day: '2-digit', month: '2-digit' },
	day: { weekday: 'short', day: 'numeric', month: 'short' },
	long: { day: 'numeric', month: 'long' },
	full: { day: '2-digit', month: '2-digit', year: 'numeric' },
};
const timeEls = (type) => [[type, type === 'clock' ? clockEl : dateEl], ...[...instEls].filter(([id]) => btnType(id) === type)];
function tickClock() {
	for (const [id, el] of timeEls('clock')) {
		const c = opt(id);
		const { d, utc } = zoned(c.tz);
		const H = utc ? d.getUTCHours() : d.getHours();
		const M = utc ? d.getUTCMinutes() : d.getMinutes();
		const S = utc ? d.getUTCSeconds() : d.getSeconds();
		let time = c.ampm ? String(H % 12 || 12) : String(H).padStart(2, '0');
		time += ':' + String(M).padStart(2, '0') + (c.seconds ? ':' + String(S).padStart(2, '0') : '');
		if (c.ampm) time += H < 12 ? ' AM' : ' PM';
		if (c.tz) time += ' UTC' + c.tz;
		if (el.textContent !== time) el.textContent = time;
		const full = d.toLocaleDateString(probletLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: utc ? 'UTC' : undefined });
		if (el.title !== full) el.title = full;
	}
	for (const [id, el] of timeEls('date')) {
		const o = opt(id);
		const text = new Date().toLocaleDateString(probletLocale(), DATE_FORMATS[o.format] || DATE_FORMATS.short);
		if (el.textContent !== text) el.textContent = text;
		const title = new Date().toLocaleDateString(probletLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (o.calendar ? '\n' + probletTr('Щёлкни, чтобы открыть календарь') : '');
		if (el.title !== title) el.title = title;
		el.style.cursor = o.calendar ? 'pointer' : '';
	}
}
tickClock();
setInterval(tickClock, 1000);
dateEl.addEventListener('click', () => {
	if (opt('date').calendar) problet.openCalendar();
});

function renderBar() {
	bmlist.textContent = '';
	const only = !!layoutState.bmOnlyIcons;
	const folderIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3.5 6.5h6l2 2.5h9v9.5h-17z"/></svg>';
	const rectOf = (el) => {
		const r = el.getBoundingClientRect();
		return { x: r.left, y: r.top, width: r.width, height: r.height };
	};
	for (const f of barData.folders) {
		const b = document.createElement('button');
		b.className = 'bm folder';
		b.setAttribute('translate', 'no'); // имена папок и закладок — данные пользователя
		b.title = f.name;
		b.innerHTML = folderIcon;
		b.dataset.folder = f.id;
		if (f.color) {
			const svg = b.firstElementChild;
			svg.style.color = f.color;
			svg.style.fill = f.color + '40'; // та же краска, но полупрозрачная
		}
		if (!only) {
			const n = document.createElement('span');
			n.className = 'name';
			n.textContent = f.name;
			b.append(n);
		}
		b.addEventListener('click', () => problet.barFolder(f.id, rectOf(b)));
		b.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			problet.barFolderMenu(f.id, rectOf(b));
		});
		bmlist.append(b);
	}
	for (const m of barData.bookmarks.filter((x) => !x.folder)) {
		const b = document.createElement('button');
		b.className = 'bm';
		b.setAttribute('translate', 'no');
		b.title = m.title + '\n' + m.url;
		let fav;
		const letter = () => {
			const l = document.createElement('span');
			l.className = 'fav letter';
			l.textContent = (m.title.trim()[0] || '•').toUpperCase();
			return l;
		};
		b.dataset.id = m.id;
		if (m.customIcon || m.icon) {
			fav = document.createElement('img');
			fav.className = 'fav' + (!m.customIcon && m.iconTone ? ' tone-' + m.iconTone : '');
			fav.src = m.customIcon || m.icon;
			fav.addEventListener('error', () => fav.replaceWith(letter()));
		} else {
			fav = letter();
		}
		b.append(fav);
		if (!only) {
			const n = document.createElement('span');
			n.className = 'name';
			n.textContent = m.title;
			b.append(n);
		}
		b.addEventListener('click', () => problet.barOpen(m.id, false));
		b.addEventListener('mousedown', (e) => {
			if (e.button !== 1) return;
			e.preventDefault();
			problet.barOpen(m.id, true);
		});
		bmlist.append(b);
	}
	if (!bmlist.children.length) {
		const hint = document.createElement('span');
		hint.className = 'empty';
		hint.textContent = 'Закладок пока нет: нажми ☆ в адресной строке';
		bmlist.append(hint);
	}
}

bmlist.addEventListener('contextmenu', (e) => {
	const b = e.target.closest('.bm[data-id]');
	if (!b) return;
	e.preventDefault();
	problet.barMenu(b.dataset.id);
});

problet.onBar((data) => {
	barData = data;
	renderBar();
});
problet.onLayout(applyLayout);
barData = problet.bar();
applyLayout(problet.layout());

// ---------- Внутренние страницы ----------
// Страницы problet:// рисуются здесь же, рамками в области страницы: так у них нет своего процесса (см. vtab.js)
const vhost = document.createElement('div');
vhost.className = 'vhost';
document.body.append(vhost);
const vframes = new Map();
const vpending = new Map(); // положение рамки, пришедшее раньше самой рамки
const vshown = new Set(); // какие рамки должны быть видны (команда может прийти раньше самой рамки)

function vZoom(f) {
	try {
		const root = f.contentDocument && f.contentDocument.documentElement;
		if (root) root.style.zoom = f.dataset.zoom === '1' ? '' : f.dataset.zoom;
	} catch (e) { /* рамка ещё грузится */ }
}

function vShowing() {
	vhost.classList.toggle('on', [...vframes.values()].some((f) => f.classList.contains('on')));
}

problet.onVt((m) => {
	const f = vframes.get(m.id);
	switch (m.op) {
		case 'bounds':
			Object.assign(vhost.style, { left: m.x + 'px', top: m.y + 'px', width: m.width + 'px', height: m.height + 'px' });
			break;
		case 'fbounds':
			if (f) Object.assign(f.style, { inset: 'auto', left: m.x + 'px', top: m.y + 'px', width: m.width + 'px', height: m.height + 'px' });
			else vpending.set(m.id, m);
			break;
		case 'open': {
			if (f) f.remove();
			const el = document.createElement('iframe');
			el.name = 'vt-' + m.id;
			el.className = 'vframe';
			el.allow = 'clipboard-read; clipboard-write; fullscreen';
			el.dataset.zoom = String(m.zoom || 1);
			el.addEventListener('load', () => {
				el.dataset.loaded = '1';
				vZoom(el);
				if (el.dataset.focus) {
					delete el.dataset.focus;
					el.contentWindow.focus();
				}
			});
			el.src = m.src;
			vhost.append(el);
			if (vpending.has(m.id)) {
				const pm = vpending.get(m.id);
				vpending.delete(m.id);
				Object.assign(el.style, { inset: 'auto', left: pm.x + 'px', top: pm.y + 'px', width: pm.width + 'px', height: pm.height + 'px' });
			}
			if (vshown.has(m.id)) el.classList.add('on');
			vframes.set(m.id, el);
			vShowing();
			break;
		}
		case 'nav':
			if (!f) break;
			try {
				f.contentWindow.location.replace(m.src); // без записи в историю окна панели: историю вкладки ведёт браузер
			} catch (e) {
				f.src = m.src;
			}
			break;
		case 'show':
			vshown.add(m.id);
			if (f) f.classList.add('on');
			vShowing();
			break;
		case 'hide':
			vshown.delete(m.id);
			if (f) f.classList.remove('on');
			vShowing();
			break;
		case 'close':
			if (f) f.remove();
			vframes.delete(m.id);
			vshown.delete(m.id);
			vShowing();
			break;
		case 'focus':
			if (!f) break;
			// Пока рамка не загрузилась, к её окну не обращаемся: иначе прелоад страницы успевает отработать на пустом документе
			if (f.dataset.loaded) f.contentWindow.focus();
			else f.dataset.focus = '1';
			break;
		case 'zoom':
			if (!f) break;
			f.dataset.zoom = String(m.zoom || 1);
			vZoom(f);
			break;
	}
});
