const list = document.getElementById('list');
const statusEl = document.getElementById('status');
let last = '';

function say(text, bad) {
	statusEl.textContent = text;
	statusEl.className = bad ? 'status bad' : 'status';
}

const errText = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

function size(n) {
	if (!n) return '0 Б';
	const units = ['Б', 'КБ', 'МБ', 'ГБ'];
	let i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i++;
	}
	return (i ? n.toFixed(1) : n) + ' ' + units[i];
}

function button(text, onClick, cls) {
	const b = document.createElement('button');
	if (text.startsWith('<svg')) b.innerHTML = text; // иконка из pages/icons.js
	else b.textContent = text;
	if (cls) b.className = cls;
	b.addEventListener('click', async () => {
		try {
			await onClick();
		} catch (e) {
			say(errText(e), true);
		}
	});
	return b;
}

const LIVE = ['progressing', 'paused', 'interrupted'];
const STATE_TEXT = { paused: 'Приостановлено', interrupted: 'Связь прервалась', cancelled: 'Отменено', failed: 'Не удалось скачать' };

function subText(d) {
	if (d.state === 'done') return d.missing ? 'Файл удалён или перемещён' : 'Готово · ' + size(d.total);
	const amount = d.total ? size(d.received) + ' из ' + size(d.total) : size(d.received);
	if (d.state === 'progressing') return amount;
	return STATE_TEXT[d.state] + (LIVE.includes(d.state) ? ' · ' + amount : '');
}

function row(d) {
	const el = document.createElement('div');
	el.className = 'item download';
	const info = document.createElement('div');
	info.className = 'info';
	const name = document.createElement('span');
	name.className = 'title';
	name.setAttribute('translate', 'no');
	name.textContent = d.name;
	const sub = document.createElement('span');
	sub.className = 'url';
	info.append(name, sub);
	let fill = null;
	if (LIVE.includes(d.state)) {
		const bar = document.createElement('div');
		bar.className = 'bar';
		fill = document.createElement('i');
		bar.append(fill);
		info.append(bar);
	}
	el.append(info);
	const refreshed = (p) => p.then(refresh);
	if (d.state === 'progressing') el.append(button('Пауза', () => refreshed(problet.pauseDownload(d.id))));
	if (d.state === 'paused' || d.state === 'interrupted') el.append(button('Продолжить', () => refreshed(problet.resumeDownload(d.id))));
	if (LIVE.includes(d.state)) {
		el.append(button('Отмена', () => refreshed(problet.cancelDownload(d.id))));
	} else {
		if (d.state === 'done' && !d.missing) {
			el.append(button('Открыть', () => problet.openDownload(d.id)), button('В папке', () => problet.showDownload(d.id)));
		}
		if (d.retry) el.append(button('Повторить загрузку', () => refreshed(problet.retryDownload(d.id))));
		el.append(button(PROBLET_ICONS.icon('close', { size: 16 }), () => refreshed(problet.removeDownload(d.id)), 'icon-btn always'));
	}
	// Ход загрузки меняется каждую секунду: обновляем только цифры и полоску, иначе кнопка исчезала бы прямо под нажатием
	const update = (x) => {
		sub.textContent = subText(x);
		if (!fill) return;
		fill.style.width = (x.total ? Math.min(100, (x.received / x.total) * 100) : 100) + '%';
		fill.className = !x.total && x.state === 'progressing' ? 'indeterminate' : '';
	};
	update(d);
	return { el, update };
}

const rows = new Map(); // id -> { key, el, update }

async function refresh() {
	let items;
	try {
		items = await problet.downloads();
	} catch (e) {
		return;
	}
	const sig = JSON.stringify(items);
	if (sig === last) return;
	last = sig;
	const els = [];
	const seen = new Set();
	for (const d of items) {
		seen.add(d.id);
		const key = [d.name, d.state, d.retry, d.missing].join('|');
		let r = rows.get(d.id);
		if (r && r.key === key) r.update(d);
		else {
			r = { key, ...row(d) };
			rows.set(d.id, r);
		}
		els.push(r.el);
	}
	for (const id of rows.keys()) if (!seen.has(id)) rows.delete(id);
	if (!els.length) {
		const empty = document.createElement('p');
		empty.className = 'empty';
		empty.textContent = 'Загрузок пока нет';
		els.push(empty);
	}
	if (els.length !== list.children.length || els.some((x, i) => x !== list.children[i])) list.replaceChildren(...els);
}

document.getElementById('clear').addEventListener('click', async () => {
	await problet.clearDownloads();
	await refresh();
});

refresh();
setInterval(() => {
	if (!document.hidden) refresh();
}, 700);
