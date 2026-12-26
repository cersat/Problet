// Родительский контроль: проверка адресов, применение, IPC и перезапуск программы
const { app, ipcMain, dialog } = require('electron');
const store = require('./store');
const updater = require('./updater');
const parental = require('./parental');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	// ---------- Родительский контроль ----------
	function parentalGate(url) {
		const why = parental.check(url);
		if (!why) return null;
		parental.recordAttempt(url, why);
		return 'problet://parental/?u=' + encodeURIComponent(url) + '&r=' + why;
	}
	// Правила поменялись, время вышло или контроль выключили: вкладки, которые теперь нельзя смотреть, перезагружаем (их перехватит проверка),
	// а вкладки со страницей блокировки, которые теперь можно, возвращаем туда, куда шли
	function parentalApply() {
		for (const t of m.tabs) {
			const wc = t.view.webContents;
			if (t.pendingUrl || !wc || wc.isDestroyed()) continue;
			const url = wc.getURL();
			let target = '';
			try {
				const u = new URL(url);
				if (u.protocol === 'problet:' && u.host === 'parental') target = u.searchParams.get('u') || '';
			} catch (e) { /* пустая вкладка */ }
			if (target || t.parentalBlocked) {
				const to = target || url;
				if (parental.check(to)) continue;
				t.parentalBlocked = false;
				if (target) wc.loadURL(to).catch(() => {});
				else wc.reload(); // блокировка показана на месте страницы Problet
				continue;
			}
			if (!parental.check(url)) continue;
			if (t.view.virtual) wc.reload();
			else wc.loadURL(url).catch(() => {});
		}
	}
	// Учёт времени: считается, пока окно в фокусе или на какой-нибудь вкладке играет звук
	const PARENTAL_TICK = 5000;
	setInterval(() => {
		if (!parental.isOn() || !m.win || m.win.isDestroyed()) return;
		const audible = m.tabs.find((t) => !t.view.virtual && !t.view.webContents.isDestroyed() && t.view.webContents.isCurrentlyAudible());
		const focused = m.win.isFocused() && !m.win.isMinimized();
		if (!focused && !audible) return;
		const tab = focused ? m.activeTab() : audible;
		const key = tab && !tab.view.webContents.isDestroyed() ? parental.checkable(tab.view.webContents.getURL()) : '';
		if (parental.tick(PARENTAL_TICK, key)) parentalApply();
	}, PARENTAL_TICK).unref();

	m.handle('parental:status', () => parental.status());
	m.handle('parental:set-on', async (on, pw) => {
		await parental.setOn(!!on, pw);
		parentalApply();
		return parental.status();
	});
	m.handle('parental:set-admin', async (on) => {
		// Защита держится на том, что у ребёнка нет прав администратора: в такой учётной записи её можно просто снять
		if (on && require('./parental-store').isPrivileged()) {
			const r = await dialog.showMessageBox(m.win, {
				type: 'warning',
				message: m.tr('Эта учётная запись — с правами администратора'),
				detail: m.tr('Из неё защиту правами администратора можно снять, так что от ребёнка, который сидит в этой учётной записи, она не защитит. Включай её в отдельной учётной записи ребёнка без прав администратора.'),
				buttons: [m.tr('Всё равно включить'), m.tr('Отмена')],
				defaultId: 1,
				cancelId: 1,
			});
			if (r.response !== 0) throw new Error('Отменено');
		}
		await parental.setAdmin(!!on);
		return parental.status();
	});
	m.handle('parental:unlock', (pw) => {
		const was = parental.isLocked();
		parental.unlock(pw);
		if (was) parentalApply();
		return parental.status();
	});
	m.handle('parental:get', () => {
		if (!parental.isUnlocked()) throw new Error('Нужен пароль родительского контроля');
		return parental.publicConfig();
	});
	m.handle('parental:set', (patch) => {
		parental.setConfig(patch);
		parentalApply();
		return parental.publicConfig();
	});
	m.handle('parental:stats', () => parental.stats());
	// Страница блокировки: что за адрес и почему
	ipcMain.handle('parental:blocked', (e) => {
		m.guard(e);
		const page = new URL(m.senderPageUrl(e));
		const tab = m.senderTab(e);
		if (tab && page.host !== 'parental') tab.parentalBlocked = true; // блокировка показана на месте страницы Problet
		const url = page.host === 'parental' ? page.searchParams.get('u') || '' : page.href;
		const why = parental.check(url) || (page.host === 'parental' ? page.searchParams.get('r') : null);
		return { url, reason: ['time', 'locked'].includes(why) ? why : why ? 'site' : null, ...parental.info() };
	});
	ipcMain.handle('parental:enter', (e, url, pw) => {
		m.guard(e);
		const tab = m.senderTab(e);
		const target = String(url);
		const why = parental.check(target);
		parental.enter(target, pw, why);
		if (why === 'locked') return parentalApply(); // браузер был заперт: открываем все вкладки, и эту тоже
		if (tab) tab.parentalBlocked = false;
		if (tab && !tab.view.webContents.isDestroyed()) {
			if (tab.view.virtual && tab.view.webContents.getURL() === target) tab.view.webContents.reload();
			else tab.view.webContents.loadURL(target).catch(() => {});
		}
	});

	function restartApp() {
		m.parkDownloads();
		store.flush();
		if (process.env.APPIMAGE) updater.restartAppImage();
		else {
			app.relaunch();
			app.exit(0);
		}
	}
	m.handle('app:restart', () => {
		restartApp();
	});

	return { parentalGate, restartApp };
};
