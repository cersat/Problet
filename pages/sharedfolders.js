// Общие папки: открыть папку этого компьютера другим людям, поменять или закрыть доступ, посмотреть, кто в ней сейчас,
// и открыть папки, в которые пригласили меня. Проверяет и передаёт файлы главный процесс (folders.js)
const $ = (id) => document.getElementById(id);
const clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: |ShareError: |BoxError: )?/, '');
const nicks = (text) => text.split(/[\s,;]+/).map((n) => n.trim().replace(/^@/, '')).filter(Boolean);

function el(tag, cls, text) {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
}

// «По ссылке», «Пригласить» и «Разрешить менять файлы» — одинаковые в форме и у открытой папки
function makeAccess() {
	const root = el('div', 'sf-access');
	const toggle = (label, note) => {
		const row = el('label', 'sf-row');
		const text = el('span', '', label);
		if (note) text.append(el('small', '', note));
		const sw = el('span', 'switch');
		const input = el('input');
		input.type = 'checkbox';
		sw.append(input, el('span'));
		row.append(text, sw);
		root.append(row);
		return input;
	};
	const link = toggle('По ссылке', 'Откроет любой, у кого она есть');
	const col = el('label', 'sf-col');
	col.append(el('span', '', 'Пригласить (никнеймы через запятую)'));
	const users = el('input');
	users.type = 'text';
	users.autocomplete = 'off';
	users.spellcheck = false;
	users.placeholder = 'anna, boris';
	col.append(users);
	root.append(col);
	const write = toggle('Гости могут менять файлы', 'Загружать, переименовывать, создавать папки и удалять в корзину. Без этого можно только смотреть и скачивать');
	return {
		root, inputs: [link, users, write], users,
		get: () => ({ link: link.checked, users: nicks(users.value), write: write.checked }),
		set: (f) => {
			link.checked = f.link;
			write.checked = f.write;
			if (document.activeElement !== users) users.value = f.users.join(', ');
		},
	};
}

// ---------- Новая ----------
const add = makeAccess();
$('add-access').append(add.root);
let dir = new URLSearchParams(location.search).get('add') || '';

function showDir() {
	$('dir').translate = !dir; // путь не переводится
	$('dir').textContent = dir || 'Папка не выбрана';
	$('go').disabled = !dir;
}
function error(node, text) {
	node.textContent = text || '';
	node.hidden = !text;
}

$('pick').addEventListener('click', async () => {
	const p = await problet.foldersPick();
	if (!p) return;
	dir = p;
	error($('add-err'), '');
	showDir();
});
$('add').addEventListener('submit', async (e) => {
	e.preventDefault();
	if (!dir) return;
	error($('add-err'), '');
	$('go').disabled = true;
	try {
		await problet.foldersShare(dir, add.get());
		dir = '';
		add.set({ link: false, users: [], write: false });
		history.replaceState(null, '', location.pathname); // после перезагрузки страницы та же папка снова не выбирается
		await load();
	} catch (err) {
		error($('add-err'), clean(err));
	}
	showDir();
});

// ---------- Открытые ----------
const cards = new Map(); // номер папки -> её карточка

function makeCard(f) {
	const root = el('div', 'sf-card');
	const head = el('div', 'sf-head');
	head.innerHTML = PROBLET_ICONS.icon('folder', { size: 18 });
	const name = el('span', 'sf-name', f.name);
	name.setAttribute('translate', 'no');
	const state = el('span', 'sf-state');
	const stop = el('button', 'danger', 'Закрыть доступ');
	head.append(name, state, stop);
	const path = el('p', 'sf-path', f.dir);
	path.setAttribute('translate', 'no');
	const access = makeAccess();
	const err = el('p', 'sf-err');
	err.hidden = true;
	const linkBox = el('div', 'sf-link');
	const url = el('input');
	url.readOnly = true;
	url.setAttribute('translate', 'no');
	const copy = el('button', '', 'Копировать ссылку');
	linkBox.append(url, copy);
	const guests = el('p', 'sf-guests');
	root.append(head, path, access.root, err, linkBox, guests);

	stop.addEventListener('click', () => problet.foldersStop(f.id).then(load, (e) => error(err, clean(e))));
	copy.addEventListener('click', async () => {
		if (!(await problet.foldersCopyLink(f.id))) return;
		copy.textContent = 'Скопировано';
		setTimeout(() => { copy.textContent = 'Копировать ссылку'; }, 1500);
	});
	for (const input of access.inputs) {
		input.addEventListener('change', async () => {
			error(err, '');
			const want = access.get();
			try {
				await problet.foldersUpdate(f.id, want);
			} catch (e) {
				error(err, clean(e));
			}
			access.users.blur();
			load();
		});
	}
	return {
		root,
		show: (x) => {
			access.set(x);
			state.textContent = x.online ? 'Открыта' : 'Нет связи с сервером…';
			linkBox.hidden = !x.linkUrl;
			url.value = x.linkUrl;
			guests.replaceChildren(el('span', '', x.guests.length ? 'Сейчас в папке:' : 'Сейчас в папке никого'));
			if (x.guests.length) {
				const who = el('span', '', ' ' + x.guests.map((g) => g.name).join(', '));
				who.setAttribute('translate', 'no');
				guests.append(who);
			}
		},
	};
}

function render(s) {
	$('out').hidden = s.logged;
	$('in').hidden = !s.logged && !s.folders.length;
	$('add').hidden = !s.logged;
	$('mine').hidden = !s.folders.length;
	for (const [id, c] of cards) {
		if (s.folders.some((f) => f.id === id)) continue;
		c.root.remove();
		cards.delete(id);
	}
	for (const f of s.folders) {
		if (!cards.has(f.id)) {
			const c = makeCard(f);
			cards.set(f.id, c);
			$('folders').append(c.root);
		}
		cards.get(f.id).show(f);
	}
	$('invbox').hidden = !s.invites.length;
	$('invites').replaceChildren(...s.invites.map((x) => {
		const box = el('div', 'sf-card sf-head');
		box.innerHTML = PROBLET_ICONS.icon('folder', { size: 18 });
		const name = el('span', 'sf-name', x.host + ': ' + x.title);
		name.setAttribute('translate', 'no');
		const open = el('button', '', 'Открыть');
		open.addEventListener('click', () => problet.foldersOpenInvite(x.id).catch((e) => { open.textContent = clean(e); }));
		box.append(name, el('span', 'sf-state', x.write ? 'Можно менять' : 'Только чтение'), open);
		return box;
	}));
}

const load = () => problet.foldersState().then(render);
$('login').addEventListener('click', () => problet.openInNewTab('settings'));
problet.onChange((kinds) => {
	if (kinds.includes('folders')) load();
});
showDir();
load();
