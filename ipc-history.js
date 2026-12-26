// IPC: посещения (история) и загрузки для внутренних страниц
const { shell } = require('electron');
const fs = require('fs');
const store = require('./store');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	m.handle('visits:list', () => store.visitsList());
	m.handle('visits:remove', (id) => {
		store.removeVisit(String(id));
	});
	m.handle('visits:clear', () => {
		store.clearVisits();
	});
	// Очистка за период: последний час, сутки, неделю, месяц или всё
	const CLEAR_PERIODS = { hour: 36e5, day: 864e5, week: 7 * 864e5, month: 30 * 864e5, all: 0 };
	m.handle('visits:clear-since', (period) => {
		if (!Object.hasOwn(CLEAR_PERIODS, period)) throw new Error('Неизвестный период');
		return store.clearVisitsSince(CLEAR_PERIODS[period]);
	});
	// Часто посещаемые сайты для новой вкладки
	m.handle('visits:recent', () => {
		const n = m.settings().ntRecentCount;
		const seen = new Set();
		const out = [];
		for (const v of store.visitsList().sort((a, b) => b.time - a.time)) {
			if (!/^https?:/.test(v.url) || seen.has(v.url)) continue;
			seen.add(v.url);
			out.push({ url: v.url, title: v.title || v.url, icon: m.settings().cacheIcons ? m.iconByOrigin.get(m.originOf(v.url)) || '' : '' });
			if (out.length >= n) break;
		}
		return m.settings().ntRecent ? out : [];
	});
	m.handle('visits:top', () => (m.settings().topSites ? store.topSites(8).map((s) => ({ ...s, icon: m.settings().cacheIcons ? m.iconByOrigin.get(s.origin) || '' : '' })) : []));

	m.handle('downloads:list', () => m.downloadsView());
	m.handle('downloads:open', async (id) => {
		const d = m.downloads.find((x) => x.id === id && x.state === 'done');
		if (!d || !fs.existsSync(d.path)) throw new Error('Файл не найден');
		const err = await shell.openPath(d.path);
		if (err) throw new Error(err);
	});
	m.handle('downloads:show', (id) => {
		const d = m.downloads.find((x) => x.id === id && x.path);
		if (d && fs.existsSync(d.path)) shell.showItemInFolder(d.path);
	});
	m.handle('downloads:pause', (id) => m.pauseDownload(id));
	m.handle('downloads:resume', (id) => m.resumeDownload(id));
	m.handle('downloads:cancel', (id) => m.cancelDownload(id));
	m.handle('downloads:retry', (id) => m.retryDownload(id));
	m.handle('downloads:remove', (id) => {
		m.cancelDownload(id);
		const i = m.downloads.findIndex((x) => x.id === id);
		if (i < 0) return;
		m.downloads.splice(i, 1);
		m.persistDownloads();
		m.notifyDownloads();
	});
	m.handle('downloads:clear', () => {
		for (let i = m.downloads.length - 1; i >= 0; i--) if (!m.isUnfinished(m.downloads[i])) m.downloads.splice(i, 1);
		m.persistDownloads();
	});

	return {  };
};
