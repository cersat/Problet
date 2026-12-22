// Терминал Problet: problet://terminal/ — оболочка в окне вкладки. Экран и разбор последовательностей — в termcore.js.
// Ввод: каждая клавиша сразу уходит в псевдотерминал, режим (строка или символ) выбирает программа
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const scroller = $('scroll');
const histEl = $('hist');
const liveEl = $('live');
const kb = $('kb');
const MAX_HIST = 5000;

let term = null;
let sid = 0;
let exited = false;
let focused = false;
let cw = 8;
let chh = 17;
let title = '';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tr = (t) => (window.probletTr ? window.probletTr(t) : t); // перевод строк, которые собираются в скрипте
const send = (text) => {
	if (sid && text) problet.termWrite(sid, text).catch(() => {});
};

// ---------- Рисование ----------

const styleAttr = new Map();
function attrOf(id) {
	let a = styleAttr.get(id);
	if (a === undefined) {
		const css = id === 0 ? '' : styleCss(term.styles[id]);
		a = css ? ' style="' + css + '"' : '';
		styleAttr.set(id, a);
	}
	return a;
}

// Строка в виде html: подряд идущие ячейки одного стиля собираются в один span, курсор — отдельным
function rowHtml(row, cur) {
	let end = row.ch.length;
	while (end > 0 && end - 1 !== cur && row.ch[end - 1] === ' ' && row.st[end - 1] === 0) end--;
	let out = '';
	let i = 0;
	while (i < end) {
		if (i === cur) {
			out += '<span class="cur"' + attrOf(row.st[i]) + '>' + esc(row.ch[i]) + '</span>';
			i++;
			continue;
		}
		const st = row.st[i];
		let text = '';
		while (i < end && i !== cur && row.st[i] === st) text += row.ch[i++];
		out += st === 0 ? esc(text) : '<span' + attrOf(st) + '>' + esc(text) + '</span>';
	}
	return out;
}

let rows = [];
let lastCursorY = -1;
let queued = false;
function schedule() {
	if (queued) return;
	queued = true;
	requestAnimationFrame(() => {
		queued = false;
		paint();
	});
}

function paint() {
	if (!term) return;
	const stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 6;
	const dirty = term.take();
	const list = dirty === null ? rows.map((_, y) => y) : dirty;
	if (lastCursorY >= 0 && lastCursorY !== term.cy) list.push(lastCursorY);
	list.push(term.cy);
	for (const y of new Set(list)) {
		if (!rows[y]) continue;
		rows[y].innerHTML = rowHtml(term.screen[y], term.modes.cursor && !exited && y === term.cy ? term.cx : -1);
	}
	lastCursorY = term.cy;
	if (stick) scroller.scrollTop = scroller.scrollHeight;
}

function buildRows() {
	liveEl.textContent = '';
	rows = [];
	for (let y = 0; y < term.rows; y++) {
		const d = document.createElement('div');
		liveEl.append(d);
		rows.push(d);
	}
}

// ---------- Размер ----------

function measure() {
	const r = $('probe').getBoundingClientRect();
	cw = r.width / 10 || 8;
	chh = r.height || 17;
}

function grid() {
	const cs = getComputedStyle(scroller);
	const w = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
	const h = scroller.clientHeight;
	return { cols: Math.max(10, Math.floor(w / cw)), rows: Math.max(2, Math.floor(h / chh)) };
}

function fit() {
	if (!term) return;
	const g = grid();
	$('size').textContent = g.cols + '×' + g.rows;
	if (g.cols === term.cols && g.rows === term.rows) return;
	const stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 6;
	term.resize(g.cols, g.rows);
	buildRows();
	lastCursorY = -1;
	paint();
	if (stick) scroller.scrollTop = scroller.scrollHeight;
	if (sid) problet.termResize(sid, g.cols, g.rows).catch(() => {});
}

// ---------- Вывод оболочки ----------

function pushHistory(row) {
	const d = document.createElement('div');
	d.innerHTML = rowHtml(row, -1);
	histEl.append(d);
	if (histEl.childElementCount > MAX_HIST) histEl.firstElementChild.remove();
}

function setTitle(t) {
	title = t;
	document.title = (t ? t + ' — ' : '') + tr('Терминал');
}

// Режим ввода (строка или символ) выбирает сама программа через термиос псевдотерминала: страница всегда отправляет клавиши сразу
function modeUi() {
	histEl.classList.toggle('hidden', !!(term && term.altOn));
	kb.focus();
}

function newTerm() {
	const g = grid();
	styleAttr.clear();
	term = new Term(g.cols, g.rows, {
		reply: (text) => send(text),
		title: setTitle,
		scrolled: pushHistory,
		alt: () => {
			modeUi();
			fit();
		},
		clearHistory: () => {
			histEl.textContent = '';
		},
		changed: schedule,
	});
	buildRows();
	lastCursorY = -1;
	paint();
}

async function start() {
	exited = false;
	const g = grid();
	try {
		const r = await problet.termStart({ cols: g.cols, rows: g.rows, cwd: params.get('p') || '', run: params.get('run') || '' });
		sid = r.id;
		if (r.missing) term.write('\x1b[33m' + tr('Папки {} нет, терминал открыт в домашней папке').replace('{}', r.missing) + (r.skipped ? ' ' + tr('Команда не запущена.') : '') + '\x1b[0m\r\n');
		$('name').textContent = r.shell + ' — ' + r.cwd;
		$('name').title = r.cwd;
		setTitle('');
	} catch (e) {
		const msg = String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
		term.write('\x1b[31m' + msg + '\x1b[0m\r\n');
		exited = true;
	}
	modeUi();
}

problet.onTerm((kind, id, data) => {
	if (id !== sid || !term) return;
	if (kind === 'data') term.write(data);
	else {
		sid = 0;
		exited = true;
		term.write('\r\n\x1b[2m' + tr('[Оболочка завершилась с кодом {}. Нажми Enter, чтобы запустить заново]').replace('{}', String(data)) + '\x1b[0m\r\n');
		paint();
	}
});

// ---------- Ввод ----------

const FKEYS = { F1: 'OP', F2: 'OQ', F3: 'OR', F4: 'OS', F5: '[15~', F6: '[17~', F7: '[18~', F8: '[19~', F9: '[20~', F10: '[21~', F11: '[23~', F12: '[24~' };
const TILDE = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6 };

// Клавиша → то, что получает программа в терминале; null — клавиша не наша
function encodeKey(ev) {
	const k = ev.key;
	const mod = 1 + (ev.shiftKey ? 1 : 0) + (ev.altKey ? 2 : 0) + (ev.ctrlKey ? 4 : 0);
	const letter = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' }[k];
	if (letter) return mod > 1 ? '\x1b[1;' + mod + letter : term.cursorKey(letter);
	if (TILDE[k]) return '\x1b[' + TILDE[k] + (mod > 1 ? ';' + mod : '') + '~';
	if (FKEYS[k]) return '\x1b' + FKEYS[k];
	if (k === 'Enter') return '\r';
	if (k === 'Backspace') return ev.ctrlKey ? '\x08' : (ev.altKey ? '\x1b' : '') + '\x7f';
	if (k === 'Tab') return ev.shiftKey ? '\x1b[Z' : '\t';
	if (k === 'Escape') return '\x1b';
	if (ev.ctrlKey && !ev.altKey && ev.code.startsWith('Key')) return String.fromCharCode(ev.code.charCodeAt(3) - 64);
	if (ev.ctrlKey && !ev.altKey && k === ' ') return '\x00';
	if (ev.ctrlKey && !ev.altKey && '[\\]'.includes(k)) return String.fromCharCode(k.charCodeAt(0) - 64);
	if (ev.altKey && !ev.ctrlKey && k.length === 1) return '\x1b' + k;
	return null;
}

kb.addEventListener('keydown', (ev) => {
	if (ev.isComposing) return;
	if (exited && ev.key === 'Enter') {
		ev.preventDefault();
		term.write('\x1bc');
		histEl.textContent = '';
		start();
		return;
	}
	if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyC') {
		ev.preventDefault();
		document.execCommand('copy');
		return;
	}
	if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyV') return; // вставка придёт событием paste
	if (ev.ctrlKey && !ev.shiftKey && ev.code === 'KeyC' && String(getSelection())) return; // есть выделение — копируем
	if (ev.ctrlKey && ev.shiftKey) return; // остальные Ctrl+Shift+буква — сочетания браузера (новая вкладка и другие)
	const text = encodeKey(ev);
	if (text === null) return; // обычный знак придёт событием input
	ev.preventDefault();
	send(text);
});
kb.addEventListener('input', () => {
	if (kb.value) send(kb.value);
	kb.value = '';
});
kb.addEventListener('paste', (ev) => {
	ev.preventDefault();
	const text = ev.clipboardData.getData('text');
	if (text) send(term.modes.bracketed ? '\x1b[200~' + text + '\x1b[201~' : text);
});

// Фокус: щелчок по экрану (если не выделяют текст) возвращает ввод
scroller.addEventListener('mouseup', () => {
	if (String(getSelection())) return;
	kb.focus();
});
kb.addEventListener('focus', () => {
	focused = true;
	document.body.classList.add('focus');
	schedule();
});
kb.addEventListener('blur', () => {
	focused = false;
	document.body.classList.remove('focus');
	schedule();
});

$('clear').addEventListener('click', () => {
	histEl.textContent = '';
	send('\x0c');
	kb.focus();
});
addEventListener('beforeunload', () => {
	if (sid) problet.termKill(sid);
});

// ---------- Запуск ----------

(async () => {
	measure();
	newTerm();
	new ResizeObserver(fit).observe(scroller);
	await start();
	fit();
})();
