// IPC: менеджер кук обычных вкладок (problet://cookies)
const { session } = require('electron');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	// Менеджер кук обычных вкладок (окна инкогнито хранят их в памяти и не показываются)
	const cookieUrl = (domain, path, secure) => (secure ? 'https://' : 'http://') + String(domain).replace(/^\./, '') + (path || '/');
	m.handle('cookies:list', async () => {
		const list = await session.defaultSession.cookies.get({});
		return list.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate || 0 }));
	});
	m.handle('cookies:remove', async (domain, path, name, secure) => {
		if (typeof domain !== 'string' || typeof name !== 'string') throw new Error('Неверная кука');
		await session.defaultSession.cookies.remove(cookieUrl(domain, String(path || '/'), !!secure), name);
	});
	m.handle('cookies:remove-site', async (site) => {
		const host = String(site || '').replace(/^\./, '').toLowerCase();
		if (!host) throw new Error('Не указан сайт');
		const list = await session.defaultSession.cookies.get({});
		for (const c of list) {
			if (String(c.domain).replace(/^\./, '').toLowerCase() === host) await session.defaultSession.cookies.remove(cookieUrl(c.domain, c.path, c.secure), c.name);
		}
	});
	m.handle('cookies:clear', async () => {
		await session.defaultSession.clearStorageData({ storages: ['cookies'] });
	});

	return {  };
};
