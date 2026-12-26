const $ = (id) => document.getElementById(id);
let st = { exists: false, unlocked: false, pending: [], min: 8 };
let items = [];

function say(text, bad) {
	$('status').textContent = text || '';
	$('status').className = bad ? 'status bad' : 'status';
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

function el(tag, cls, text) {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
}

function btn(text, onClick, cls) {
	const b = el('button', cls, text);
	b.type = 'button';
	b.addEventListener('click', () => run(onClick));
	return b;
}

function hostOf(origin) {
	try {
		return new URL(origin).host;
	} catch (e) {
		return origin;
	}
}

async function refresh() {
	st = await problet.pwStatus();
	const gate = !st.unlocked;
	$('gate').classList.toggle('hidden', !gate);
	$('vault').classList.toggle('hidden', gate);
	$('lock').classList.toggle('hidden', gate);
	$('change-open').classList.toggle('hidden', gate);
	if (gate) {
		$('change').classList.add('hidden');
		$('gate-title').textContent = st.exists ? 'Хранилище закрыто' : 'Создай мастер-пароль';
		$('gate-hint').textContent = st.exists
			? 'Введи мастер-пароль, чтобы увидеть и подставлять пароли'
			: 'Он шифрует все пароли и нигде не хранится. Забудешь его, и пароли восстановить будет нельзя. Не короче ' + st.min + ' символов';
		$('master2').classList.toggle('hidden', st.exists);
		$('gate-go').textContent = st.exists ? 'Открыть' : 'Создать хранилище';
		$('master').value = '';
		$('master2').value = '';
		return;
	}
	items = await problet.pwList();
	renderPending();
	renderList();
	if (items.some((i) => i.totp)) await loadCodes();
	await renderKeys();
}

// Ключи доступа (passkeys): список без закрытых ключей и удаление
async function renderKeys() {
	const keys = await problet.passkeyList();
	$('keys-empty').classList.toggle('hidden', keys.length > 0);
	const box = $('keys');
	box.textContent = '';
	for (const k of keys) {
		const row = el('div', 'item');
		const info = el('div', 'info');
		info.append(el('b', '', k.rpId), el('span', '', k.displayName || k.userName || 'без имени'));
		row.append(info, btn('Удалить', async () => {
			await problet.passkeyRemove(k.id);
			say('Ключ удалён');
			await refresh();
		}));
		box.append(row);
	}
}

function renderPending() {
	const box = $('pending');
	box.textContent = '';
	$('pending-box').classList.toggle('hidden', !st.pending.length);
	for (const p of st.pending) {
		const row = el('div', 'item');
		const info = el('div', 'info');
		info.append(el('b', '', hostOf(p.origin)), el('span', '', (p.update ? 'новый пароль для ' : '') + (p.username || 'без логина')));
		row.append(info, btn(p.update ? 'Обновить' : 'Сохранить', async () => {
			await problet.pwPendingSave(p.tabId);
			say('Сохранено');
			await refresh();
		}, 'primary'), btn('Не сохранять', async () => {
			await problet.pwPendingDrop(p.tabId);
			await refresh();
		}));
		box.append(row);
	}
}

function renderList() {
	const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
	const shown = items.filter((i) => words.every((w) => (i.origin + ' ' + i.username).toLowerCase().includes(w)));
	const box = $('list');
	box.textContent = '';
	if (!shown.length) {
		box.append(el('p', 'empty', items.length ? 'Ничего не найдено' : 'Паролей пока нет. Они появятся, когда ты войдёшь на сайте и нажмёшь на значок ключа в адресной строке'));
		return;
	}
	for (const i of shown) box.append(itemRow(i));
}

function itemRow(i) {
	const row = el('div', 'item');
	const info = el('div', 'info');
	info.append(el('b', '', hostOf(i.origin)), el('span', '', i.username || 'без логина'));
	const pass = el('code', 'pass', '••••••••');
	let shown = false;
	const actions = el('div', 'actions');
	if (i.totp) {
		const code = btn('', async () => {
			await loadCodes();
			await navigator.clipboard.writeText(codes.get(i.id).code);
			say('Код 2FA для ' + hostOf(i.origin) + ' скопирован');
		}, 'otp');
		code.title = 'Код 2FA: нажми, чтобы скопировать';
		code.dataset.id = i.id;
		code.append(el('span'), el('i'));
		actions.append(code);
	}
	const show = btn('Показать', async () => {
		if (shown) {
			pass.textContent = '••••••••';
			show.textContent = 'Показать';
		} else {
			pass.textContent = await problet.pwReveal(i.id);
			show.textContent = 'Скрыть';
		}
		shown = !shown;
	});
	actions.append(show,
		btn('Копировать', async () => {
			await navigator.clipboard.writeText(await problet.pwReveal(i.id));
			say('Пароль для ' + hostOf(i.origin) + ' скопирован');
		}),
		btn('Изменить', async () => edit(row, i)),
		btn('Удалить', async () => {
			if (!confirm(probletTr('Удалить пароль для ' + hostOf(i.origin) + '?'))) return;
			await problet.pwRemove(i.id);
			await refresh();
		}, 'danger'));
	row.append(info, pass, actions);
	return row;
}

// Коды 2FA: главный процесс считает их, когда прежние истекли, а страница раз в секунду двигает кружок оставшегося времени
let codes = new Map(); // id -> { code, until, period }
async function loadCodes() {
	codes = new Map((await problet.pwTotpCodes()).map((c) => [c.id, c]));
	paintCodes();
}

function paintCodes() {
	for (const b of document.querySelectorAll('.otp')) {
		const c = codes.get(b.dataset.id);
		if (!c) continue;
		const half = Math.ceil(c.code.length / 2);
		b.firstChild.textContent = c.code.slice(0, half) + ' ' + c.code.slice(half);
		b.lastChild.style.setProperty('--left', String(Math.max(0, Math.min(1, (c.until - Date.now()) / c.period))));
	}
}

setInterval(() => {
	if (document.hidden || !document.querySelector('.otp')) return;
	if ([...codes.values()].some((c) => c.until <= Date.now())) loadCodes().catch(() => run(refresh)); // хранилище заперлось: покажем ввод мастер-пароля
	else paintCodes();
}, 1000);

async function edit(row, i) {
	const pass = await problet.pwReveal(i.id);
	const secret = i.totp ? await problet.pwTotpSecret(i.id) : '';
	row.textContent = '';
	row.classList.add('editing');
	const user = el('input');
	user.type = 'text';
	user.value = i.username;
	user.placeholder = 'Логин';
	const pw = el('input');
	pw.type = 'text';
	pw.value = pass;
	pw.placeholder = 'Пароль';
	const otp = el('input');
	otp.type = 'text';
	otp.value = secret;
	otp.placeholder = 'Ключ 2FA';
	otp.title = 'Ключ 2FA или ссылка otpauth://. Пустое поле убирает код';
	row.append(el('div', 'info', hostOf(i.origin)), user, pw, otp, btn('Сохранить', async () => {
		await problet.pwUpdate(i.id, { username: user.value, password: pw.value, totp: otp.value });
		say('Сохранено');
		await refresh();
	}, 'primary'), btn('Отмена', refresh));
}

$('gate').addEventListener('submit', (e) => {
	e.preventDefault();
	run(async () => {
		if (st.exists) {
			await problet.pwUnlock($('master').value);
		} else {
			if ($('master').value !== $('master2').value) throw new Error('Пароли не совпадают');
			await problet.pwCreate($('master').value);
		}
		say('');
		await refresh();
	});
});

$('lock').addEventListener('click', () => run(async () => {
	await problet.pwLock();
	say('Хранилище закрыто');
	await refresh();
}));

$('change-open').addEventListener('click', () => $('change').classList.toggle('hidden'));
$('change-cancel').addEventListener('click', () => $('change').classList.add('hidden'));
$('change').addEventListener('submit', (e) => {
	e.preventDefault();
	run(async () => {
		await problet.pwChangeMaster($('old-master').value, $('new-master').value);
		$('old-master').value = '';
		$('new-master').value = '';
		$('change').classList.add('hidden');
		say('Мастер-пароль изменён');
	});
});

$('add').addEventListener('submit', (e) => {
	e.preventDefault();
	run(async () => {
		await problet.pwAdd({ origin: $('add-site').value.trim(), username: $('add-user').value, password: $('add-pass').value, totp: $('add-totp').value });
		$('add-site').value = '';
		$('add-user').value = '';
		$('add-pass').value = '';
		$('add-totp').value = '';
		say('Добавлено');
		await refresh();
	});
});

$('search').addEventListener('input', () => {
	renderList();
	paintCodes();
});

// Хранилище могло запереться само по таймеру: перепроверяем, когда вкладку снова открывают
window.addEventListener('focus', () => run(refresh));
run(refresh);
