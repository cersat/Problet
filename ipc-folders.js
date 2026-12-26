// IPC: общие папки — страница problet://sharedfolders, приглашения в чужие папки и пункт «Поделиться папкой» проводника (сама работа в folders.js)
const { app, ipcMain, dialog, clipboard, shell } = require('electron');
const sync = require('./sync');
const store = require('./store');
const foldersMod = require('./folders');

const PAGE = 'problet://sharedfolders';

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	// Открывать и менять доступ может только сама страница «Общие папки»
	const own = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
		m.guard(e);
		if (!m.senderPageUrl(e).startsWith(PAGE)) throw new Error('Доступ запрещён');
		return fn(...args);
	});
	const folders = foldersMod.create({
		changed: () => {
			if (!m.win || m.win.isDestroyed()) return;
			store.notify('folders');
		},
		notify: (title, body) => m.shareNotify(title, body),
		invited: (x) => m.shareNotify('Тебе открыли папку', x.host + ': ' + x.title, () => openInvite(x.id).catch((e) => m.shareNotify('Общая папка не открылась', m.tr(e.message)))),
		secret: () => [app.getPath('userData'), app.getPath('sessionData')],
		trash: (p) => shell.trashItem(p),
		tr: m.tr,
		log: m.log,
	});

	async function openInvite(id) {
		const at = sync.siteUrl('f/' + id);
		const open = m.tabs.find((t) => (t.pendingUrl || t.url || '').split('#')[0] === at);
		if (open) m.activateTab(open.id);
		else m.createTab(await folders.inviteUrl(id));
		if (m.win && !m.win.isDestroyed()) {
			if (m.win.isMinimized()) m.win.restore();
			m.win.focus();
		}
	}

	own('folders:state', () => ({ logged: !!sync.authHeaders(), folders: folders.list(), invites: folders.invites() }));
	own('folders:pick', async () => {
		const r = await dialog.showOpenDialog(m.win, { title: 'Какой папкой поделиться', properties: ['openDirectory'] });
		return r.canceled ? '' : r.filePaths[0] || '';
	});
	own('folders:share', (dir, opts) => folders.share(String(dir || ''), opts || {}));
	own('folders:update', (id, opts) => folders.update(id, opts || {}));
	own('folders:stop', (id) => folders.stop(id));
	own('folders:copy-link', (id) => {
		const link = folders.linkOf(id);
		if (link) clipboard.writeText(link);
		return !!link;
	});
	m.handle('folders:open-invite', async (id) => {
		if (!/^[A-Za-z0-9_-]{12}$/.test(id)) throw new Error('Неверное приглашение');
		await openInvite(id);
		m.closePanel();
		return true;
	});
	// Из проводника: страница с уже выбранной папкой, доступ она сама не открывает
	m.handle('folders:page', (dir) => {
		m.createTab(PAGE + '/?add=' + encodeURIComponent(String(dir || '')));
		return true;
	});

	return { gotInvites: folders.gotInvites, invites: folders.invites, shutdown: folders.shutdown };
};
