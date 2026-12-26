// Окошко Problet Share: показать открытую вкладку по ссылке и/или приглашённым, разрешить гостям управлять, остановить.
// Ниже — приглашения, которые пришли мне
const $ = (id) => document.getElementById(id);
let state = null;
let busy = false;
const clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

const nicks = (text) => text.split(/[\s,;]+/).map((n) => n.trim().replace(/^@/, '')).filter(Boolean);

function showError(text) {
	$('err').textContent = text || '';
	$('err').hidden = !text;
}

function render(s) {
	state = s;
	$('out').hidden = s.logged;
	$('main').hidden = !s.logged;
	$('title').textContent = s.title || s.url || '';
	$('url').textContent = s.url || '';
	const h = s.host && s.host.active ? s.host : null;
	const why = s.guest ? 'Это вкладка гостя: показать её дальше нельзя' : !s.can && !h ? 'Показывать можно сайты, а не страницы браузера' : '';
	$('why').textContent = why;
	$('why').hidden = !why;
	$('form').hidden = !!why;
	if (!busy && document.activeElement !== $('users')) {
		$('link').checked = h ? h.link : $('link').checked;
		$('interact').checked = h ? h.interact : $('interact').checked;
		if (h) $('users').value = h.users.join(', ');
	}
	$('go').textContent = h ? 'Сохранить' : 'Показывать вкладку';
	$('stop').hidden = !h;
	$('linkbox').hidden = !(h && h.linkUrl);
	$('linkurl').value = h ? h.linkUrl : '';
	const guests = h ? h.guests : [];
	$('guestsbox').hidden = !h;
	$('guests').replaceChildren(...(guests.length ? guests.map((g) => {
		const li = document.createElement('li');
		const dot = document.createElement('span');
		dot.className = 'dot';
		dot.style.background = /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : 'var(--accent)';
		const what = document.createElement('span');
		what.className = 'what';
		what.textContent = g.name + (g.nick && g.nick !== g.name ? ' (' + g.nick + ')' : '');
		li.append(dot, what);
		return li;
	}) : [Object.assign(document.createElement('li'), { className: 'note', textContent: 'Пока никого' })]));
	const inv = s.logged ? s.invites : [];
	const dirs = s.logged ? s.folderInvites : [];
	$('invbox').hidden = !inv.length && !dirs.length;
	$('invites').replaceChildren(...inv.map((x) => {
		const li = document.createElement('li');
		const what = document.createElement('span');
		what.className = 'what';
		what.textContent = x.host + ': ' + (x.title || x.url || '');
		what.title = x.url || '';
		const btn = document.createElement('button');
		btn.textContent = 'Смотреть';
		btn.addEventListener('click', () => problet.shareOpenInvite(x.id));
		li.append(what, btn);
		return li;
	}), ...dirs.map((x) => {
		const li = document.createElement('li');
		const what = document.createElement('span');
		what.className = 'what';
		what.textContent = x.host + ': папка ' + x.title;
		const btn = document.createElement('button');
		btn.textContent = 'Открыть';
		btn.addEventListener('click', () => problet.foldersOpenInvite(x.id).catch((err) => showError(clean(err))));
		li.append(what, btn);
		return li;
	}));
}

const load = () => problet.shareGet().then(render).catch(() => problet.panelClose());

$('form').addEventListener('submit', async (e) => {
	e.preventDefault();
	if (busy) return;
	busy = true;
	showError('');
	$('go').disabled = true;
	try {
		await problet.shareSet({ link: $('link').checked, users: nicks($('users').value), interact: $('interact').checked });
		busy = false;
		await load();
	} catch (err) {
		showError(clean(err));
	} finally {
		busy = false;
		$('go').disabled = false;
	}
});

$('stop').addEventListener('click', async () => {
	showError('');
	await problet.shareStop().catch((err) => showError(clean(err)));
	load();
});

$('copy').addEventListener('click', async () => {
	if (await problet.shareCopyLink()) {
		$('copy').textContent = 'Скопировано';
		setTimeout(() => { $('copy').textContent = 'Копировать'; }, 1500);
	}
});

$('folders').addEventListener('click', () => {
	problet.openInNewTab('sharedfolders');
	problet.panelClose();
});

$('login').addEventListener('click', () => {
	problet.openInNewTab('settings');
	problet.panelClose();
});

problet.onChange((kinds) => {
	if (kinds.includes('share') || kinds.includes('folders')) load();
});

addEventListener('keydown', (e) => {
	if (e.key === 'Escape') problet.panelClose();
});

load();
