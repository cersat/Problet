// Палитра команд: строка поиска и список результатов. Результаты подбирает главный процесс (palette-search.js)
PROBLET_ICONS.fill();
const q = document.getElementById('q');
const list = document.getElementById('list');
const empty = document.getElementById('empty');
const MAX_ROWS = 12;
const ROW_H = 34;
const GROUP_H = 26;
const BAR_H = 48;

let items = [];
let selected = 0;
let rows = [];

// Значок строки: картинка сайта (вкладки, закладки, приложения) или иконка Problet
function iconOf(item) {
	const box = document.createElement('span');
	box.className = 'icon';
	if (item.img) {
		const img = document.createElement('img');
		img.src = item.img;
		img.alt = '';
		img.addEventListener('error', () => { box.innerHTML = PROBLET_ICONS.icon(item.icon || 'globe', { size: 16 }); });
		box.append(img);
	} else box.innerHTML = PROBLET_ICONS.icon(item.icon || 'globe', { size: 16 });
	return box;
}

function select(i, scroll) {
	if (!rows.length) return;
	selected = (i + rows.length) % rows.length;
	rows.forEach((r, n) => r.classList.toggle('selected', n === selected));
	if (scroll !== false) rows[selected].scrollIntoView({ block: 'nearest' });
}

function render() {
	list.textContent = '';
	rows = [];
	let group = '';
	let height = BAR_H + 8;
	let shown = 0;
	for (const item of items) {
		if (item.group !== group) {
			group = item.group;
			const g = document.createElement('div');
			g.className = 'group';
			g.textContent = group;
			list.append(g);
			if (shown < MAX_ROWS) height += GROUP_H;
		}
		const row = document.createElement('div');
		row.className = 'row';
		row.setAttribute('role', 'option');
		const text = document.createElement('span');
		text.className = 'text';
		// Названия вкладок, закладок и адреса — чужие данные: их не переводим
		const data = item.kind === 'tab' || item.kind === 'bookmark' || item.kind === 'history' || item.kind === 'app';
		const title = document.createElement('span');
		title.textContent = item.title || item.sub || '';
		if (data) title.setAttribute('translate', 'no');
		text.append(title);
		if (item.sub && item.title) {
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.setAttribute('translate', 'no');
			sub.textContent = '  ' + item.sub;
			text.append(sub);
		}
		row.append(iconOf(item), text);
		if (item.keys) {
			const k = document.createElement('span');
			k.className = 'key';
			k.textContent = item.keys;
			row.append(k);
		}
		const index = rows.length;
		row.addEventListener('mousedown', (e) => {
			e.preventDefault();
			problet.pick(items[index].key);
		});
		row.addEventListener('mousemove', () => { if (selected !== index) select(index, false); });
		list.append(row);
		rows.push(row);
		if (shown < MAX_ROWS) height += ROW_H;
		shown++;
	}
	empty.classList.toggle('hidden', items.length > 0 || !q.value.trim());
	if (!items.length && q.value.trim()) height += 44;
	selected = 0;
	select(0);
	list.scrollTop = 0;
	problet.resize(height + 2);
}

q.addEventListener('input', () => problet.query(q.value));
q.addEventListener('keydown', (e) => {
	if (e.key === 'ArrowDown') select(selected + 1);
	else if (e.key === 'ArrowUp') select(selected - 1);
	else if (e.key === 'PageDown') select(Math.min(selected + MAX_ROWS - 1, rows.length - 1));
	else if (e.key === 'PageUp') select(Math.max(selected - MAX_ROWS + 1, 0));
	else if (e.key === 'Enter') {
		if (items[selected]) problet.pick(items[selected].key);
	} else if (e.key === 'Escape') problet.close();
	else return;
	e.preventDefault();
});

// Нажали мимо палитры (на страницу, в адресную строку): закрываем, фокус остаётся там, куда нажали
window.addEventListener('blur', () => problet.close(false));

problet.onOpen(() => {
	q.value = '';
	q.focus();
	problet.query('');
});

problet.onResults((r) => {
	if (r.query !== q.value) return; // пришёл ответ на старый запрос: дождёмся свежего
	items = r.items;
	render();
});
