// Вкладка гостя Problet Share: кадры чужой вкладки, а если хост разрешил — своя мышь и клавиатура на ней.
// Адрес этой вкладки поменять нельзя, DevTools к ней не открываются (это решает браузер)
const $ = (id) => document.getElementById(id);
const img = $('frame');
const stage = $('stage');
let size = { w: 0, h: 0 };
let editor = false;
let queue = [];
let sending = false;
let me = 0;

function message(text) {
	$('msg').textContent = text;
	$('msg').hidden = !text;
	if (text) img.hidden = true;
}

// Картинка вписывается в окно целиком, с сохранением пропорций
function fit() {
	if (!size.w || !size.h) return;
	const box = stage.getBoundingClientRect();
	const k = Math.min(box.width / size.w, box.height / size.h);
	img.style.width = Math.max(1, Math.floor(size.w * k)) + 'px';
	img.style.height = Math.max(1, Math.floor(size.h * k)) + 'px';
}
addEventListener('resize', fit);

function setState(s) {
	editor = !!s.editor;
	document.title = s.title || s.url || 'Problet Share';
	$('host').textContent = s.host || '';
	$('ptitle').textContent = s.title || s.url || '';
	$('mode').textContent = editor ? 'Можно управлять' : 'Только просмотр';
	$('mode').classList.toggle('edit', editor);
	stage.classList.toggle('edit', editor);
	const guests = Array.isArray(s.guests) ? s.guests : [];
	$('people').replaceChildren(...guests.map((g) => {
		const el = document.createElement('span');
		el.textContent = g.name + (g.guest === me ? ' •' : '');
		el.style.background = /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : 'var(--accent)';
		return el;
	}));
}

const ENDS = { stopped: 'Хост выключил показ вкладки', removed: 'Хост закрыл тебе доступ', 'host-gone': 'Хост отключился', idle: 'Сессия закончилась: её долго никто не смотрел' };

problet.onShare((ev, d) => {
	if (ev === 'hello') me = d.guest;
	else if (ev === 'state') setState(d);
	else if (ev === 'frame') {
		if (d.w !== size.w || d.h !== size.h) {
			size = { w: d.w, h: d.h };
			fit();
		}
		img.src = 'data:image/jpeg;base64,' + d.jpeg;
		img.hidden = false;
		$('msg').hidden = true;
	} else if (ev === 'end') {
		editor = false;
		message(ENDS[d.reason] || 'Сессия закончилась');
	} else if (ev === 'error') message(d.message || 'Не получилось подключиться');
	else if (ev === 'reconnect') message('Связь прервалась, подключаюсь снова…');
});

// ---------- Мышь и клавиатура гостя ----------
function pos(e) {
	const r = img.getBoundingClientRect();
	if (!r.width || !r.height) return null;
	const x = (e.clientX - r.left) / r.width;
	const y = (e.clientY - r.top) / r.height;
	if (x < 0 || y < 0 || x > 1 || y > 1) return null;
	return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}

function push(ev) {
	if (!editor) return;
	// Подряд идущие движения мыши схлопываются в последнее
	if (ev.t === 'move' && queue.length && queue[queue.length - 1].t === 'move') queue[queue.length - 1] = ev;
	else queue.push(ev);
}

async function flush() {
	if (sending || !queue.length) return;
	sending = true;
	const batch = queue.splice(0, 60);
	try {
		await problet.shareInput(batch);
	} catch (e) {
		if (/403|не разрешил/i.test(String(e.message || e))) editor = false;
	} finally {
		sending = false;
	}
}
setInterval(flush, 50);

const BUTTONS = ['left', 'middle', 'right'];
img.addEventListener('pointermove', (e) => {
	const p = pos(e);
	if (p) push({ t: 'move', ...p });
});
img.addEventListener('pointerdown', (e) => {
	stage.focus();
	const p = pos(e);
	if (!p || !editor) return;
	e.preventDefault();
	push({ t: 'down', ...p, button: BUTTONS[e.button] || 'left', clicks: e.detail === 2 ? 2 : 1 });
});
img.addEventListener('pointerup', (e) => {
	const p = pos(e);
	if (!p || !editor) return;
	e.preventDefault();
	push({ t: 'up', ...p, button: BUTTONS[e.button] || 'left', clicks: e.detail === 2 ? 2 : 1 });
});
img.addEventListener('pointerleave', () => push({ t: 'leave' }));
stage.addEventListener('wheel', (e) => {
	const p = pos(e);
	if (!p || !editor) return;
	e.preventDefault();
	const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
	push({ t: 'wheel', ...p, dx: Math.round(e.deltaX * k), dy: Math.round(e.deltaY * k) });
}, { passive: false });
// Правая кнопка уходит хосту, своё меню здесь не открывается (в нём «Просмотреть код»)
addEventListener('contextmenu', (e) => e.preventDefault());

stage.addEventListener('keydown', (e) => {
	if (!editor || e.ctrlKey || e.altKey || e.metaKey) return; // сочетания остаются браузеру гостя
	e.preventDefault();
	push({ t: 'key', kind: 'down', key: e.key, shift: e.shiftKey });
	if ([...e.key].length === 1) push({ t: 'key', kind: 'char', key: e.key });
});
stage.addEventListener('keyup', (e) => {
	if (!editor || e.ctrlKey || e.altKey || e.metaKey) return;
	e.preventDefault();
	push({ t: 'key', kind: 'up', key: e.key, shift: e.shiftKey });
});

problet.shareWatch().catch((e) => message(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')));
