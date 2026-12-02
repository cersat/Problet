// IPC: синхронизация, подтверждение входа, поддержка, разрешения сайтов
const { dialog } = require('electron');
const store = require('./store');
const sync = require('./sync');
const support = require('./support');
const permissions = require('./permissions');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	const approvalQueue = [];
	const approvalSeen = new Set();
	let approvalOpen = false;
	function showApprovals(list) {
		if (require('./headless').enabled) return; // без окна отвечать на запрос некому, а диалог без экрана ронял бы процесс
		for (const a of list) {
			if (approvalSeen.has(a.id)) continue;
			approvalSeen.add(a.id);
			approvalQueue.push(a);
		}
		nextApproval();
	}
	async function nextApproval() {
		if (approvalOpen || !approvalQueue.length || !m.win || m.win.isDestroyed()) return;
		approvalOpen = true;
		const a = approvalQueue.shift();
		try {
			const where = a.site ? 'сайт аккаунта' : String(a.name || 'новое устройство').slice(0, 80);
			const r = await dialog.showMessageBox(m.win, { type: 'question', title: 'Вход в аккаунт Problet', message: 'Кто-то входит в твой аккаунт Problet', detail: 'Откуда: ' + where + '\nКод входа: ' + a.code + '\n\nПодтверди, только если это ты и код совпадает с кодом на новом устройстве. Если это не ты, отклони вход и смени пароль аккаунта.', buttons: ['Подтвердить', 'Отклонить'], defaultId: 1, cancelId: 1, noLink: true });
			await sync.approve(a.id, r.response === 0).catch(() => {}); // вход уже подтвердили или отклонили на другом устройстве, либо он просрочен
		} finally {
			approvalOpen = false;
			nextApproval();
		}
	}

	// Аккаунт Problet и синхронизация
	m.handle('sync:status', () => sync.status());
	m.handle('sync:register', (nick, pass, repeat) => sync.register(String(nick), String(pass), String(repeat)));
	m.handle('sync:login', (nick, pass) => sync.login(String(nick), String(pass)));
	m.handle('sync:logout', () => sync.logout());
	m.handle('sync:cancel-login', () => sync.cancelLogin());
	m.handle('sync:two-factor', (on) => sync.setTwoFactor(on === true));
	m.handle('sync:approve', (id, allow) => sync.approve(String(id), allow === true));
	m.handle('support:send', (data) => support.send(data, m.settings().updateChannel));
	m.handle('perms:get', () => ({ ...m.permState(), types: permissions.TYPES }));
	m.handle('perms:set-default', (type, value) => {
		store.setPermissionDefault(String(type), String(value));
		return m.permState();
	});
	m.handle('perms:set-site', (origin, type, value) => {
		store.setSitePermission(String(origin), String(type), String(value));
		return m.permState();
	});
	m.handle('perms:clear', () => {
		store.clearSitePermissions();
		return m.permState();
	});
	m.handle('sync:now', () => sync.run());
	m.handle('sync:devices', () => sync.devices());
	m.handle('sync:device-remove', (id) => sync.removeDevice(String(id)));
	m.handle('sync:remote-tabs', () => sync.remoteTabs());

	return { showApprovals };
};
