// Диспетчер задач: строка на каждый процесс браузера, внутри строки — все, кто в нём живёт (данные собирает taskman.js)
const $ = (id) => document.getElementById(id);
const KINDS = { tab: ['globe', 'Вкладка'], frame: ['link', 'Рамка сайта'], webpanel: ['webpanel', 'Веб-панель'], app: ['grid', 'Веб-приложение'], extension: ['puzzle', 'Расширение'], addon: ['puzzle', 'Аддон'], worker: ['bolt', 'Фоновый скрипт сайта'], window: ['grid', ''], ui: ['grid', ''], main: ['settings', ''], service: ['settings', ''] };
const EVERY = 2000;

let sortBy = 'memory';
let data = null;
const rows = new Map(); // pid -> { key, el, memory, cpu }

const mb = (kb) => (kb >= 1024 * 1024 ? (kb / 1024 / 1024).toFixed(1) + ' ГБ' : Math.max(1, Math.round(kb / 1024)) + ' МБ');
const percent = (n) => (n === null ? '…' : n.toFixed(1) + '%');

function el(tag, cls, text) {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
}

function person(w) {
	const [icon, label] = KINDS[w.kind];
	const box = el('div', 'one');
	box.innerHTML = PROBLET_ICONS.icon(icon, { size: 16 });
	const name = el(w.tab ? 'a' : 'span', 'name', w.title || 'Без названия');
	if (!w.own && w.title) name.setAttribute('translate', 'no');
	if (w.tab) {
		name.title = 'Перейти на вкладку';
		name.addEventListener('click', () => problet.taskGo(w.tab));
	}
	box.append(name);
	if (label) box.append(el('span', 'sub', label));
	if (w.sub) {
		const sub = el('span', 'sub', w.sub);
		sub.setAttribute('translate', 'no');
		box.append(sub);
	}
	return box;
}

function makeRow(r) {
	const root = el('div', 'task');
	root.dataset.pid = r.pid;
	const who = el('div', 'who');
	if (r.guess) who.append(el('div', 'shared', 'Точно не известно, чей это процесс. Скорее всего, кого-то из них:'));
	else if (r.who.length > 1) who.append(el('div', 'shared', 'Общий процесс, цифры на всех'));
	for (const w of r.who) who.append(person(w));
	const memory = el('span', 'num');
	const cpu = el('span', 'num');
	root.append(who, memory, cpu);
	return { el: root, memory, cpu };
}

function render(resort) {
	const list = $('list');
	const seen = new Set();
	const sorted = [...data.rows].sort((a, b) => (sortBy === 'cpu' ? (b.cpu || 0) - (a.cpu || 0) || b.memory - a.memory : b.memory - a.memory));
	for (const r of data.rows) {
		seen.add(r.pid);
		const key = JSON.stringify([r.who, r.guess]);
		let row = rows.get(r.pid);
		if (!row || row.key !== key) {
			const next = { key, ...makeRow(r) };
			if (row) row.el.replaceWith(next.el);
			rows.set(r.pid, next);
			row = next;
		}
		row.memory.textContent = mb(r.memory);
		row.cpu.textContent = percent(r.cpu);
	}
	for (const [pid, row] of rows) {
		if (seen.has(pid)) continue;
		row.el.remove();
		rows.delete(pid);
	}
	// Под курсором строки не переставляем: иначе нажатие попадёт в чужую вкладку
	const want = sorted.map((r) => rows.get(r.pid).el);
	if (!resort && list.matches(':hover')) list.append(...want.filter((x) => !x.isConnected));
	else if (want.some((x, i) => x !== list.children[i])) list.replaceChildren(...want);
	$('by-memory').classList.toggle('on', sortBy === 'memory');
	$('by-cpu').classList.toggle('on', sortBy === 'cpu');
	const cpu = data.rows.some((r) => r.cpu === null) ? null : data.rows.reduce((s, r) => s + r.cpu, 0);
	$('total').textContent = 'Всего: ' + mb(data.rows.reduce((s, r) => s + r.memory, 0)) + ' · ' + percent(cpu);
	const idle = $('idle');
	idle.textContent = '';
	const line = (label, text) => {
		const d = el('div');
		const v = el('span', '', text);
		v.setAttribute('translate', 'no');
		d.append(el('span', '', label), ' ', v);
		idle.append(d);
	};
	if (data.idle.tabs) line('Выгруженные вкладки, память не занимают:', String(data.idle.tabs));
	if (data.idle.extensions.length) line('Расширения без своего процесса сейчас:', data.idle.extensions.join(', '));
	if (data.idle.addons.length) line('Аддоны без своего процесса сейчас:', data.idle.addons.join(', '));
	$('note-memory').textContent = data.privateMemory ? 'Память — собственная память процесса, без общей с другими. Процессор — доля от всех ядер. Программы из терминала и сам Tor сюда не входят' : 'Память — вся, что занимает процесс, вместе с общей: сумма строк больше, чем занято на самом деле. Процессор — доля от всех ядер. Программы из терминала и сам Tor сюда не входят';
}

// Скрытая вкладка ничего не опрашивает: у неё нет размеров
const visible = () => !document.hidden && document.body.getClientRects().length > 0;
let busy = false;
async function refresh() {
	if (busy || !visible()) return;
	busy = true;
	try {
		data = await problet.taskList();
		render();
	} finally {
		busy = false;
	}
}

for (const by of ['memory', 'cpu']) {
	$('by-' + by).addEventListener('click', () => {
		sortBy = by;
		if (data) render(true);
	});
}

refresh();
setTimeout(refresh, 700); // процессор виден со второго опроса
setInterval(refresh, EVERY);
