// IPC: приветствие, сайт Problet, удаление программы, браузер по умолчанию, открытие внутренних страниц
const { app, dialog } = require('electron');
const path = require('path');
const os = require('os');
const store = require('./store');
const parental = require('./parental');
const errorwin = require('./errorwin');
const uninstall = require('./uninstall');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	const SITE_URL = 'https://problet.dar-site.uk/';
	const OWN_SITE_ORIGINS = ['https://problet.dar-site.uk'].concat(process.env.PROBLET_TEST_SITE_ORIGIN ? [process.env.PROBLET_TEST_SITE_ORIGIN] : []);
	function isOwnSite(url) {
		try {
			return OWN_SITE_ORIGINS.includes(new URL(url).origin);
		} catch (e) {
			return false;
		}
	}
	m.handle('welcome:done', () => {
		store.setSettings({ welcomeDone: true });
		m.applySettings();
		m.navigate(m.NEWTAB);
	});
	m.handle('home:open', (what) => {
		m.createTab(what === 'guide' ? SITE_URL + 'guide/' : SITE_URL, { activate: true });
	});
	m.handle('app:can-uninstall', () => !!uninstall.plan() && (!parental.isOn() || parental.isUnlocked()));
	// Удаление Problet: сначала спрашиваем, потом удаляем и закрываемся
	m.handle('app:uninstall', async () => {
		if (!uninstall.plan()) throw new Error('Эту установку Problet нельзя удалить из самой программы. Удали её так же, как ставил');
		if (parental.isOn() && !parental.isUnlocked()) throw new Error('Нужен пароль родительского контроля');
		const r = await dialog.showMessageBox(m.win, { type: 'warning', title: 'Удалить Problet', message: 'Удалить Problet с этого компьютера?', detail: 'Браузер закроется. Закладки, пароли и история останутся на диске, если не удалять данные вместе с программой.', buttons: ['Удалить', 'Удалить вместе с моими данными', 'Отмена'], defaultId: 2, cancelId: 2, noLink: true });
		if (r.response === 2) return { cancelled: true };
		store.flush();
		parental.flush();
		await uninstall.run(r.response === 1);
		app.exit(0);
	});
	m.handle('page:open-tab', (name) => {
		if (!m.INTERNAL_PAGES.has(name) || name === 'newtab') throw new Error('Неизвестная страница');
		m.createTab('problet://' + name);
	});

	// Окно ошибки: безопасный режим включается без перезапуска, язык и заголовок — как у браузера
	errorwin.setup({ safe: { state: () => m.safeMode, enable: () => m.setSafeMode(true) }, lang: () => (m.curLang() === 'en' ? 'en' : 'ru'), title: (t) => m.tr(t) });

	m.handle('default-browser:set', async () => {
		if (!app.isPackaged) return { ok: false, message: 'Работает только в установленной версии Problet' };
		const run = (cmd, args) => new Promise((resolve) => require('child_process').execFile(cmd, args, { timeout: 8000 }, (err, out) => resolve(err ? null : String(out).trim())));
		let ok;
		if (process.platform === 'linux') {
			// AppImage сам в меню приложений не появляется: записываем свой ярлык, который запускает именно этот файл
			if (process.env.APPIMAGE) {
				try {
					const { apps } = require('./desktop').writeLauncher(process.env.APPIMAGE, path.join(__dirname, 'icon.png'), os.homedir(), app.getPath('userData'));
					await run('update-desktop-database', [apps]);
					await run('xdg-mime', ['default', 'problet.desktop', 'x-scheme-handler/http']);
					await run('xdg-mime', ['default', 'problet.desktop', 'x-scheme-handler/https']);
				} catch (e) {
					m.log('не удалось записать ярлык AppImage', e);
				}
			}
			await run('xdg-settings', ['set', 'default-web-browser', 'problet.desktop']);
			ok = (await run('xdg-settings', ['get', 'default-web-browser'])) === 'problet.desktop';
		} else {
			app.setAsDefaultProtocolClient('http');
			app.setAsDefaultProtocolClient('https');
			ok = app.isDefaultProtocolClient('http') && app.isDefaultProtocolClient('https');
		}
		m.log('стандартный браузер', ok ? 'установлен' : 'не удалось');
		if (ok) return { ok, message: 'Problet теперь стандартный браузер' };
		return { ok, message: process.platform === 'win32' || process.platform === 'darwin'
			? 'Система не применила изменение. Выбери Problet вручную в настройках системы: приложения по умолчанию'
			: 'Не удалось назначить браузер по умолчанию через xdg-settings. Выбери Problet вручную в настройках системы' };
	});

	return { isOwnSite };
};
