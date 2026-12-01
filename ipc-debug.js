// IPC: отладочные действия и сведения о версии
const { app, ipcMain, dialog, session, shell } = require('electron');
const os = require('os');
const fs = require('fs');
const store = require('./store');
const cache = require('./cache');
const adblock = require('./adblock');
const updater = require('./updater');
const extensions = require('./extensions');
const addons = require('./addons');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	const allSessions = () => [session.defaultSession, ...(m.incSession ? [m.incSession] : [])];
	ipcMain.handle('debug:run', async (e, action) => {
		m.guard(e);
		if (!m.senderPageUrl(e).startsWith('problet://version')) throw new Error('Доступ запрещён');
		action = String(action);
		if (m.DEBUG_ASK[action]) {
			const r = await dialog.showMessageBox(m.win, { type: 'warning', message: m.DEBUG_ASK[action], buttons: ['Да', 'Отмена'], defaultId: 1, cancelId: 1 });
			if (r.response !== 0) return { message: 'Отменено' };
		}
		switch (action) {
			case 'force-update': {
				const st = await updater.check(true);
				if (st.status === 'error') throw new Error(st.message);
				await updater.apply();
				return { message: 'Последняя версия ' + st.version + ' ставится принудительно' + (st.mode === 'page' || st.mode === 'dev' ? ' (открыта страница релиза)' : '') };
			}
			case 'clear-cookies':
				for (const s of allSessions()) await s.clearStorageData({ storages: ['cookies'] });
				return { message: 'Куки удалены' };
			case 'clear-site-data':
				for (const s of allSessions()) await s.clearStorageData();
				return { message: 'Данные сайтов удалены' };
			case 'clear-cache':
				await cache.clearNow();
				return { message: 'Кеш очищен' };
			case 'reset-settings':
				store.resetSettings();
				m.applySettings();
				m.sendExtActions();
				return { message: 'Настройки сброшены' };
			case 'remove-extensions': {
				const list = extensions.list();
				for (const x of list) await extensions.remove(x.path);
				const n = addons.list().length;
				addons.removeAll();
				m.sendExtActions();
				return { message: 'Расширений удалено: ' + list.length + ', аддонов: ' + n };
			}
			case 'open-data':
				await shell.openPath(app.getPath('userData'));
				return { message: 'Папка открыта' };
			case 'open-log':
				if (fs.existsSync(m.LOG_FILE)) await shell.openPath(m.LOG_FILE);
				else return { message: 'Журнал пока пуст' };
				return { message: 'Журнал открыт' };
			case 'devtools':
				m.win.webContents.openDevTools({ mode: 'detach' });
				return { message: 'Инструменты разработчика интерфейса открыты' };
			case 'safe-mode':
				await m.setSafeMode(!m.safeMode);
				return { message: m.safeMode ? 'Безопасный режим включён' : 'Безопасный режим выключен', safeMode: m.safeMode };
			case 'restart':
				m.restartApp();
				return { message: 'Перезапуск…' };
			default:
				throw new Error('Неизвестное действие');
		}
	});

	m.handle('version:info', () => ({
		name: 'Problet',
		version: app.getVersion(),
		chromium: process.versions.chrome,
		electron: process.versions.electron,
		node: process.versions.node,
		v8: process.versions.v8,
		os: os.type() + ' ' + os.release(),
		arch: process.arch,
		packaged: app.isPackaged,
		userAgent: (m.profile && m.profile.userAgent) || session.defaultSession.getUserAgent(),
		mask: m.settings().maskAs,
		data: app.getPath('userData'),
	}));
	m.handle('adblock:stats', () => ({ session: adblock.blockedCount(), total: store.blockedTotal() }));
	m.handle('update:state', () => updater.getState());
	m.handle('update:check', () => updater.check());

	return {  };
};
