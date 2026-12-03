// IPC: проводник, блокнот, рисунки (png, svg), иконки закладок из редактора
const { pathToFileURL } = require('url');
const { app, ipcMain, net, dialog, clipboard, shell } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const store = require('./store');
const fm = require('./filemanager');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	const filesGuard = (e) => {
		m.guard(e);
		if (!m.senderPageUrl(e).startsWith('problet://files')) throw new Error('Доступ запрещён');
	};
	const filesHandle = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
		filesGuard(e);
		return fn(...args);
	});
	m.handle('files:list', (dir) => fm.list(dir));
	filesHandle('files:places', () => fm.places());
	filesHandle('files:thumb', (p) => fm.thumb(p));
	filesHandle('files:pin', (dir, on) => fm.setPin(dir, !!on));
	filesHandle('files:op', (kind, args) => fm.op(String(kind), args));
	filesHandle('files:tab', (dir) => {
		m.createTab('problet://files/?p=' + encodeURIComponent(path.resolve(String(dir))), { activate: true });
	});
	filesHandle('files:clip', (mode, paths) => (mode === undefined ? fm.getClip() : fm.setClip(mode, paths)));
	// Открыть файл: то, что браузер умеет показать, — во вкладке, остальное — программой системы
	filesHandle('files:launch', async (p, how) => {
		p = path.resolve(String(p));
		if (how !== 'system' && NOTEPAD_FILES.test(p) && (m.settings().notepadDefault || /\.pmd$/i.test(p))) {
			m.createTab('problet://notepad/?f=' + encodeURIComponent(p), { activate: true });
			return 'tab';
		}
		if (how === 'system' || (how !== 'tab' && !BROWSER_VIEWABLE.test(p))) {
			const err = await shell.openPath(p);
			if (err) throw new Error(err);
			return 'system';
		}
		const tab = m.tabs.find((t) => t.id === m.activeId);
		if (how === 'newtab' || !tab) m.createTab(pathToFileURL(p).href, { activate: true });
		else tab.view.webContents.loadURL(pathToFileURL(p).href).catch(() => {});
		return 'tab';
	});
	const NOTEPAD_FILES = /\.(txt|md|pmd|html?|xhtml|json|xml|csv|tsv|css|js|mjs|ts|py|c|h|cpp|hpp|java|rs|go|sh|ya?ml|toml|ini|conf|cfg|log)$/i;
	const NOTEPAD_EXT = ['txt', 'md', 'pmd', 'html', 'htm', 'xhtml', 'json', 'xml', 'csv', 'tsv', 'css', 'js', 'mjs', 'ts', 'py', 'c', 'h', 'cpp', 'hpp', 'java', 'rs', 'go', 'sh', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'log'];
	const BROWSER_VIEWABLE = /\.(html?|xhtml|svg|png|jpe?g|gif|webp|avif|bmp|ico|pdf|txt|md|log|json|xml|csv|tsv|css|js|mjs|ts|py|c|h|cpp|hpp|java|rs|go|sh|ya?ml|toml|ini|conf|cfg|mp4|webm|ogg|ogv|mp3|wav|flac|m4a|opus)$/i;
	// Стандартный проводник системы
	m.handle('files-default:get', async () => ({ on: await fm.isDefault(), platform: process.platform }));
	m.handle('files-default:set', async (on) => {
		if (!on) return fm.restoreDefault();
		let launcher = process.execPath;
		if (process.platform === 'linux' && process.env.APPIMAGE) {
			// AppImage: тот же скрипт-посредник, что и у ярлыка браузера (передаёт папку запущенному окну)
			const { apps } = require('./desktop').writeLauncher(process.env.APPIMAGE, path.join(__dirname, 'icon.png'), os.homedir(), app.getPath('userData'));
			launcher = path.join(os.homedir(), '.local', 'share', 'problet', 'open.sh');
			m.log('ярлык браузера обновлён', apps);
		}
		return fm.setDefault(launcher, path.join(__dirname, 'icon.png'));
	});

	// Страница problet:// не может сама перейти на file://, поэтому открываем файл в её вкладке отсюда
	m.handle('files:open', (p, asIs) => {
		const tab = m.tabs.find((t) => t.id === m.activeId);
		if (!tab || tab.view.webContents.isDestroyed()) return;
		const url = pathToFileURL(path.resolve(String(p))).href + (asIs ? '?view' : '');
		tab.view.webContents.loadURL(url).catch(() => {});
	});

	// Блокнот: свой лист живёт в папке Problet (файл .pmd), остальное — текстовые файлы по полному пути
	const NOTEPAD_MAX = 5 * 1024 * 1024;
	const notepadOwn = () => path.join(app.getPath('userData'), 'notepad.pmd');
	const notepadPath = (p) => (p ? path.resolve(String(p)) : notepadOwn());
	m.handle('notepad:read', (p) => {
		const file = notepadPath(p);
		if (!fs.existsSync(file)) return { path: file, text: '', own: !p };
		if (fs.statSync(file).size > NOTEPAD_MAX) throw new Error('Файл больше 5 МБ, в блокноте он не откроется');
		return { path: file, text: fs.readFileSync(file, 'utf8'), own: !p };
	});
	m.handle('notepad:write', (p, text) => {
		const file = notepadPath(p);
		text = String(text);
		if (Buffer.byteLength(text) > NOTEPAD_MAX) throw new Error('Текст больше 5 МБ');
		fs.writeFileSync(file, text);
		return { ok: true };
	});

	// «Открыть» в блокноте: выбор текстового файла
	m.handle('notepad:open', async () => {
		if (process.env.PROBLET_TEST_NOTEPAD_OPEN) return process.env.PROBLET_TEST_NOTEPAD_OPEN;
		const r = await dialog.showOpenDialog(m.win, { title: 'Открыть файл', properties: ['openFile'], filters: [{ name: 'Текстовые файлы', extensions: NOTEPAD_EXT }, { name: 'Все файлы', extensions: ['*'] }] });
		return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
	});
	m.handle('notepad:image', async () => {
		const r = await dialog.showOpenDialog(m.win, { title: 'Картинка', properties: ['openFile'], filters: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }] });
		if (r.canceled || !r.filePaths[0]) return null;
		const p = r.filePaths[0];
		if (fs.statSync(p).size > 3 * 1024 * 1024) throw new Error('Картинка больше 3 МБ');
		const ext = path.extname(p).slice(1).toLowerCase();
		const mime = ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
		return { path: p, name: path.basename(p), url: require('url').pathToFileURL(p).href, data: 'data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64') };
	});

	// Редактор svg: чтение и запись файла по полному пути
	const svgPath = (p) => {
		p = path.resolve(String(p));
		if (!/\.(svg|png)$/i.test(p)) throw new Error('Это не svg и не png');
		return p;
	};
	// png открывается в растровом режиме того же редактора
	m.handle('png:read', (p) => {
		p = svgPath(p);
		if (!/\.png$/i.test(p)) throw new Error('Это не png-файл');
		if (fs.statSync(p).size > 5 * 1024 * 1024) throw new Error('Файл больше 5 МБ');
		const buf = fs.readFileSync(p);
		if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Это не png-картинка');
		return { dataUrl: 'data:image/png;base64,' + buf.toString('base64'), width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
	});
	m.handle('png:write', (p, dataUrl) => {
		p = svgPath(p);
		const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
		if (!/\.png$/i.test(p) || !m) throw new Error('Неверное изображение');
		fs.writeFileSync(p, Buffer.from(m[1], 'base64'));
		return { path: p };
	});
	m.handle('svg:read', (p) => {
		p = svgPath(p);
		if (!/\.svg$/i.test(p)) throw new Error('Это не svg-файл');
		if (fs.statSync(p).size > 5 * 1024 * 1024) throw new Error('Файл больше 5 МБ');
		return { path: p, text: fs.readFileSync(p, 'utf8') };
	});
	m.handle('svg:write', (p, text) => {
		p = svgPath(p);
		if (!/\.svg$/i.test(p)) throw new Error('Это не svg-файл');
		if (typeof text !== 'string' || text.length > 10 * 1024 * 1024) throw new Error('Слишком большой файл');
		fs.writeFileSync(p, text, 'utf8');
		return { path: p };
	});
	// Своя иконка закладки: svg из редактора превращается в data-адрес и показывается вместо значка сайта
	// Значок сайта у закладки: редактор начинает с него, если своего рисунка ещё нет
	async function siteIconData(url) {
		try {
			const r = await net.fetch(url, { signal: AbortSignal.timeout(6000) });
			const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
			const buf = Buffer.from(await r.arrayBuffer());
			if (!r.ok || buf.length > 1024 * 1024 || !/^image\//.test(type || 'image/x-icon')) return '';
			return 'data:' + (type || 'image/x-icon') + ';base64,' + buf.toString('base64');
		} catch (e) {
			return '';
		}
	}
	const ICON_BTN = /^icon(~\d+)?$/; // кнопка «Значок» на панели: рисунок лежит в её настройках
	m.handle('bm:icon-get', async (id) => {
		if (ICON_BTN.test(id)) {
			const svg = ((m.settings().btnOptions || {})[id] || {}).svg || '';
			return { title: 'Значок', svg: svg ? decodeURIComponent(svg.slice(svg.indexOf(',') + 1)) : '' };
		}
		const cb = m.settings().customButtons.find((x) => x.id === id);
		if (cb) return { title: cb.name, svg: cb.svg ? decodeURIComponent(cb.svg.slice(cb.svg.indexOf(',') + 1)) : '' };
		const b = store.bookmarksState().bookmarks.find((x) => x.id === id);
		if (!b) throw new Error('Закладка не найдена');
		const url = b.customIcon || '';
		if (!url && b.icon) return { title: b.title, svg: '', image: await siteIconData(b.icon) };
		return { title: b.title, svg: url ? decodeURIComponent(url.slice(url.indexOf(',') + 1)) : '' };
	});
	m.handle('bm:icon-set', (id, svg) => {
		if (typeof svg !== 'string' || svg.length > 200000) throw new Error('Иконка слишком большая');
		const data = svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
		if (ICON_BTN.test(String(id))) {
			store.setSettings({ btnOptions: { [id]: { svg: data } } });
			m.applySettings();
			return;
		}
		if (String(id).startsWith('cb:')) {
			const list = store.rawSettings().customButtons;
			if (!list.some((x) => x.id === id)) throw new Error('Кнопка не найдена');
			store.setSettings({ customButtons: list.map((x) => (x.id === id ? { ...x, svg: data } : x)) });
			m.applySettings();
			return;
		}
		store.updateBookmark(id, { customIcon: data });
	});
	// Картинка из редактора в буфер обмена (через систему: navigator.clipboard требует фокуса и не везде умеет картинки)
	m.handle('svg:copy-png', (dataUrl) => {
		if (!/^data:image\/png;base64,/.test(String(dataUrl))) throw new Error('Неверная картинка');
		const buf = Buffer.from(String(dataUrl).slice(String(dataUrl).indexOf(',') + 1), 'base64');
		if (!buf.length) throw new Error('Пустая картинка');
		const { ClipboardItem } = require('electron');
		return clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
	});
	m.handle('svg:save-png', async (dataUrl, name) => {
		const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
		if (!m) throw new Error('Неверное изображение');
		const r = await dialog.showSaveDialog(m.win, { defaultPath: String(name || 'image.png').replace(/[\\/]/g, '_'), filters: [{ name: 'PNG', extensions: ['png'] }] });
		if (r.canceled || !r.filePath) return null;
		const file = /\.png$/i.test(r.filePath) ? r.filePath : r.filePath + '.png';
		fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
		return { path: file };
	});
	m.handle('svg:save-as', async (text) => {
		const r = await dialog.showSaveDialog(m.win, { defaultPath: 'image.svg', filters: [{ name: 'SVG', extensions: ['svg'] }] });
		if (r.canceled || !r.filePath) return null;
		const file = /\.svg$/i.test(r.filePath) ? r.filePath : r.filePath + '.svg';
		fs.writeFileSync(file, String(text), 'utf8');
		return { path: file };
	});

	return { NOTEPAD_FILES };
};
