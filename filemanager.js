// Проводник Problet (страница problet://files): список папки, боковая панель, операции с файлами
// и назначение Problet стандартным проводником системы
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { app, shell, clipboard, nativeImage } = require('electron');

const DRIVES = '::drives'; // Windows: список дисков над корнями
const LIMIT = 5000;
let dataDir = '';
let log = () => {};
let clip = { mode: '', paths: [] }; // «буфер» проводника: copy или cut и полные пути

function init(userData, logFn) {
	dataDir = userData;
	if (logFn) log = logFn;
}

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 8000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim())));

// ---------- Список папки ----------

function driveList() {
	const out = [];
	for (let c = 67; c <= 90; c++) { // C…Z: дисководы A и B не опрашиваем, они могут надолго задуматься
		const root = String.fromCharCode(c) + ':\\';
		try {
			if (fs.existsSync(root)) out.push(entryOf(root, root.slice(0, 2)));
		} catch (e) { /* диск не отвечает */ }
	}
	return out;
}

function entryOf(full, name) {
	let st;
	try {
		st = fs.statSync(full);
	} catch (e) {
		try {
			st = fs.lstatSync(full); // битая ссылка
		} catch (e2) {
			return null;
		}
	}
	const n = name || path.basename(full);
	return { name: n, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: st.mtimeMs, hidden: n.startsWith('.') || (process.platform === 'win32' && /^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(n)), path: full, url: pathToFileURL(full).href };
}

// ---------- Корзина системы ----------
// Linux (спецификация FreeDesktop): файлы в Trash/files, а рядом в Trash/info — записи .trashinfo с прежним путём и временем удаления.
// macOS: ~/.Trash без записей, вернуть на место оттуда нельзя. Windows: корзину показывает только оболочка системы
const trashDir = () => {
	if (process.platform === 'linux') return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'Trash', 'files');
	if (process.platform === 'darwin') return path.join(os.homedir(), '.Trash');
	return '';
};
const isTrash = (dir) => !!trashDir() && path.resolve(dir) === trashDir();
const inTrash = (p) => !!trashDir() && path.dirname(path.resolve(p)) === trashDir();
const infoFile = (p) => path.join(path.dirname(trashDir()), 'info', path.basename(p) + '.trashinfo');
// Запись .trashinfo: { orig: прежний путь, at: время удаления } или null
function trashInfo(p) {
	if (process.platform !== 'linux') return null;
	try {
		const text = fs.readFileSync(infoFile(p), 'utf8');
		const orig = /^Path=(.*)$/m.exec(text);
		const at = /^DeletionDate=(.*)$/m.exec(text);
		if (!orig) return null;
		let from = orig[1].trim();
		try {
			from = decodeURIComponent(from);
		} catch (e) { /* путь записан без кодирования */ }
		if (!path.isAbsolute(from)) from = path.join(path.dirname(path.dirname(trashDir())), from); // относительный путь считается от папки, где лежит корзина
		return { orig: from, at: at ? Date.parse(at[1].trim()) : 0 };
	} catch (e) {
		return null;
	}
}

function list(dir) {
	const onWin = process.platform === 'win32';
	if (onWin && dir === DRIVES) return { path: 'Этот компьютер', virtual: true, parent: '', root: '', home: os.homedir(), truncated: false, entries: driveList() };
	dir = path.resolve(String(dir || os.homedir()));
	const up = path.dirname(dir);
	const parent = up === dir ? (onWin ? DRIVES : '') : up;
	const root = onWin ? DRIVES : '';
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (e) {
		return { path: dir, parent, root, home: os.homedir(), truncated: false, entries: [], error: e.code === 'EACCES' || e.code === 'EPERM' ? 'Нет доступа к папке' : e.code === 'ENOENT' ? 'Такой папки нет' : e.code === 'ENOTDIR' ? 'Это файл, а не папка' : 'Не удалось открыть папку: ' + e.message };
	}
	const entries = [];
	const shown = gvfsNames(dir);
	for (const name of names.slice(0, LIMIT)) {
		const e = entryOf(path.join(dir, name), shown.get(name) || name);
		if (e) entries.push(e);
	}
	const trash = isTrash(dir);
	if (trash) {
		for (const e of entries) {
			const info = trashInfo(path.join(dir, e.name));
			if (info) {
				e.orig = info.orig;
				if (info.at) e.mtime = info.at; // в корзине важнее, когда файл удалили
			}
		}
	}
	return { path: dir, parent, root, home: os.homedir(), truncated: names.length > LIMIT, entries, writable: canWrite(dir), trash, canRestore: trash && process.platform === 'linux' };
}

// В подключённом через GNOME Online Accounts Google Диске настоящие имена файлов в пути — идентификаторы, а имена для людей знает только GIO
function gvfsNames(dir) {
	const out = new Map();
	if (process.platform !== 'linux') return out;
	const root = gvfsDir() + path.sep;
	if (!dir.startsWith(root) || dir === root.slice(0, -1)) return out;
	try {
		const text = require('child_process').execFileSync('gio', ['list', '-a', 'standard::display-name', dir], { encoding: 'utf8', timeout: 8000, maxBuffer: 16 * 1024 * 1024 });
		for (const line of text.split('\n')) {
			const m = /^(.*?)\t[^\t]*\t\([^)]*\)\tstandard::display-name=(.*)$/.exec(line);
			if (m && m[2] && m[2] !== m[1]) out.set(m[1].replace(/\\x([0-9a-f]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))), m[2].replace(/\\x([0-9a-f]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))));
		}
	} catch (e) { /* без gio остаются имена из пути */ }
	return out;
}

function canWrite(dir) {
	try {
		fs.accessSync(dir, fs.constants.W_OK);
		return true;
	} catch (e) {
		return false;
	}
}

// ---------- Боковая панель: стандартные папки, диски, закреплённые ----------

const PLACES = [['home', 'Домашняя папка', 'home'], ['desktop', 'Рабочий стол', 'grid'], ['documents', 'Документы', 'document'], ['downloads', 'Загрузки', 'downloads'], ['pictures', 'Изображения', 'image'], ['music', 'Музыка', 'music'], ['videos', 'Видео', 'video']];

function places() {
	const out = [];
	for (const [key, name, icon] of PLACES) {
		let p = '';
		try {
			p = app.getPath(key);
		} catch (e) { /* такой папки у системы нет */ }
		if (p && (key === 'home' || p !== os.homedir()) && isDir(p)) out.push({ name, path: p, icon });
	}
	const drives = [];
	if (process.platform === 'win32') {
		for (const d of driveList()) drives.push({ name: d.name, path: d.path, icon: 'drive' });
	} else {
		drives.push({ name: process.platform === 'darwin' ? 'Macintosh HD' : 'Корень (/)', path: '/', icon: 'drive' });
		const user = os.userInfo().username;
		const mounts = process.platform === 'darwin' ? ['/Volumes'] : ['/media/' + user, '/run/media/' + user, '/mnt'];
		for (const m of mounts) {
			let names = [];
			try {
				names = fs.readdirSync(m);
			} catch (e) { continue; }
			for (const n of names) {
				const p = path.join(m, n);
				if (isDir(p) && !(process.platform === 'darwin' && n === 'Macintosh HD')) drives.push({ name: n, path: p, icon: 'drive' });
			}
		}
	}
	const net = process.platform === 'linux' ? gvfsMounts() : [];
	return { places: out, drives, pins: pins().filter((p) => isDir(p.path)), bookmarks: process.platform === 'linux' ? gtkBookmarks(net) : [], network: net, trash: process.platform === 'win32' ? { system: true } : process.platform === 'linux' || process.platform === 'darwin' ? { path: trashDir() } : null };
}

// Сетевые папки на Linux: файловый менеджер системы (GVFS) подключает их как папки в /run/user/<id>/gvfs
const gvfsDir = () => path.join('/run/user', String(process.getuid ? process.getuid() : 0), 'gvfs');
function gvfsMounts() {
	let names = [];
	try {
		names = fs.readdirSync(gvfsDir());
	} catch (e) {
		return [];
	}
	return names.map((n) => {
		const kv = Object.fromEntries(n.split(':').slice(1).join(':').split(',').map((x) => x.split('=')).filter((x) => x.length === 2));
		const host = kv.host || kv.server || '';
		const label = n.split(':')[0].replace('-share', '') + ' ' + (kv.share ? host + '/' + kv.share : (kv.user ? kv.user + '@' : '') + host);
		return { name: decodeURIComponent(label.trim()), path: path.join(gvfsDir(), n), icon: 'globe' };
	});
}

// Закладки файлового менеджера системы (GTK): строки «адрес имя»; сетевые адреса открываются, если эта папка уже подключена
const gtkFiles = () => [path.join(os.homedir(), '.config', 'gtk-3.0', 'bookmarks'), path.join(os.homedir(), '.gtk-bookmarks')];
// Путь, на который указывает строка закладки: file:// как есть, сетевой адрес — через уже подключённую папку; иначе ''
function gtkLinePath(line, mounts) {
	const m = /^(\S+)(?:\s+(.*))?$/.exec(line.trim());
	if (!m) return null;
	let u;
	try {
		u = new URL(m[1]);
	} catch (e) { return null; }
	let p = '';
	if (u.protocol === 'file:') p = decodeURIComponent(u.pathname);
	else {
		const scheme = u.protocol.replace(':', '');
		const mount = mounts.find((x) => path.basename(x.path).startsWith(scheme) && path.basename(x.path).includes('host=' + u.hostname));
		if (mount) p = path.join(mount.path, decodeURIComponent(u.pathname));
	}
	return { p, file: u.protocol === 'file:', name: m[2] };
}
function gtkBookmarks(mounts) {
	const out = [];
	for (const file of gtkFiles()) {
		let text = '';
		try {
			text = fs.readFileSync(file, 'utf8');
		} catch (e) { continue; }
		for (const line of text.split(/\r?\n/)) {
			const r = gtkLinePath(line, mounts);
			if (!r || !r.p || out.some((x) => x.path === r.p) || (r.file && !isDir(r.p))) continue;
			out.push({ name: r.name || path.basename(r.p) || r.p, path: r.p, icon: r.file ? 'bookmarks' : 'globe' });
		}
	}
	return out.slice(0, 50);
}
// Убирает закладку системного файлового менеджера: вычёркивает её строки из файлов закладок GTK
function removeGtkBookmark(dir) {
	if (process.platform !== 'linux') return;
	const mounts = gvfsMounts();
	for (const file of gtkFiles()) {
		let text = '';
		try {
			text = fs.readFileSync(file, 'utf8');
		} catch (e) { continue; }
		const lines = text.split(/\r?\n/);
		const kept = lines.filter((line) => {
			const r = gtkLinePath(line, mounts);
			return !(r && r.p && path.resolve(r.p) === dir);
		});
		if (kept.length !== lines.length) fs.writeFileSync(file, kept.join('\n'));
	}
}

const isDir = (p) => {
	try {
		return fs.statSync(p).isDirectory();
	} catch (e) {
		return false;
	}
};

const pinsFile = () => path.join(dataDir, 'files-pins.json');
function pins() {
	try {
		const raw = JSON.parse(fs.readFileSync(pinsFile(), 'utf8'));
		return Array.isArray(raw) ? raw.filter((p) => p && typeof p.path === 'string').slice(0, 50) : [];
	} catch (e) {
		return [];
	}
}
function setPin(dir, on) {
	dir = path.resolve(String(dir));
	const was = pins().some((p) => p.path === dir);
	const list = pins().filter((p) => p.path !== dir);
	if (!on && !was) removeGtkBookmark(dir); // не своя закреплённая папка — значит, закладка системы
	if (on) list.push({ name: path.basename(dir) || dir, path: dir });
	fs.writeFileSync(pinsFile(), JSON.stringify(list));
	return places();
}

// ---------- Операции ----------

const BAD_NAME = /[\\/]|^\.\.?$|[\u0000-\u001f]/; // eslint-disable-line no-control-regex
function cleanName(name) {
	name = String(name || '').trim();
	if (!name || name.length > 255 || BAD_NAME.test(name) || (process.platform === 'win32' && /[<>:"|?*]|[. ]$/.test(name))) throw new Error('Недопустимое имя');
	return name;
}

// Свободное имя в папке: «файл.txt», «файл (2).txt», «файл (3).txt»…
function freeName(dir, name) {
	if (!fs.existsSync(path.join(dir, name))) return name;
	const dot = name.lastIndexOf('.');
	const base = dot > 0 ? name.slice(0, dot) : name;
	const ext = dot > 0 ? name.slice(dot) : '';
	for (let i = 2; i < 10000; i++) {
		const n = base + ' (' + i + ')' + ext;
		if (!fs.existsSync(path.join(dir, n))) return n;
	}
	throw new Error('Не удалось подобрать имя');
}

const inside = (child, parent) => {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

function move(src, dir, name) {
	const dest = path.join(dir, name || freeName(dir, path.basename(src))); // name — точное имя: оно уже проверено свободным
	if (inside(dir, src)) throw new Error('Нельзя переместить папку в саму себя');
	try {
		fs.renameSync(src, dest);
	} catch (e) {
		if (e.code !== 'EXDEV') throw e;
		fs.cpSync(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true }); // другой диск: копия и удаление
		fs.rmSync(src, { recursive: true, force: true });
	}
	return dest;
}

function copy(src, dir) {
	if (inside(dir, src)) throw new Error('Нельзя скопировать папку в саму себя');
	const dest = path.join(dir, freeName(dir, path.basename(src)));
	fs.cpSync(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
	return dest;
}

function errText(e) {
	if (!e) return 'Ошибка';
	if (e.code === 'EACCES' || e.code === 'EPERM') return 'Нет доступа';
	if (e.code === 'ENOENT') return 'Файл не найден';
	if (e.code === 'ENOSPC') return 'На диске нет места';
	if (e.code === 'EBUSY') return 'Файл занят другой программой';
	return e.message || String(e);
}

// Одна операция над файлами; возвращает { ok, done, errors, select }
async function op(kind, args) {
	const a = args || {};
	const paths = Array.isArray(a.paths) ? a.paths.map((p) => path.resolve(String(p))) : [];
	const dir = a.dir ? path.resolve(String(a.dir)) : '';
	const errors = [];
	const select = [];
	switch (kind) {
		case 'mkdir':
		case 'newfile': {
			const name = freeName(dir, cleanName(a.name || (kind === 'mkdir' ? 'Новая папка' : 'Новый файл.txt')));
			const p = path.join(dir, name);
			if (kind === 'mkdir') fs.mkdirSync(p);
			else fs.writeFileSync(p, '', { flag: 'wx' });
			return { ok: true, select: [p] };
		}
		case 'rename': {
			const src = paths[0];
			const name = cleanName(a.name);
			const dest = path.join(path.dirname(src), name);
			if (dest === src) return { ok: true, select: [src] };
			if (fs.existsSync(dest) && dest.toLowerCase() !== src.toLowerCase()) throw new Error('Файл с таким именем уже есть');
			fs.renameSync(src, dest);
			return { ok: true, select: [dest] };
		}
		case 'trash':
			for (const p of paths) {
				try {
					await shell.trashItem(p);
				} catch (e) {
					errors.push(path.basename(p) + ': ' + errText(e));
				}
			}
			break;
		case 'delete':
			for (const p of paths) {
				try {
					const wasTrash = inTrash(p);
					fs.rmSync(p, { recursive: true, force: false });
					if (wasTrash && process.platform === 'linux') fs.rmSync(infoFile(p), { force: true });
				} catch (e) {
					errors.push(path.basename(p) + ': ' + errText(e));
				}
			}
			break;
		case 'copy':
		case 'move':
			for (const p of paths) {
				try {
					if (kind === 'move' && path.dirname(p) === dir) continue; // уже здесь
					select.push(kind === 'move' ? move(p, dir) : copy(p, dir));
				} catch (e) {
					errors.push(path.basename(p) + ': ' + errText(e));
				}
			}
			break;
		case 'paste': {
			if (!clip.paths.length) throw new Error('Буфер пуст');
			const r = await op(clip.mode === 'cut' ? 'move' : 'copy', { paths: clip.paths, dir });
			if (clip.mode === 'cut') clip = { mode: '', paths: [] };
			return r;
		}
		case 'open-system':
			for (const p of paths) {
				const err = await shell.openPath(p);
				if (err) errors.push(path.basename(p) + ': ' + err);
			}
			break;
		case 'restore': // из корзины на прежнее место
			for (const p of paths) {
				try {
					const info = inTrash(p) && trashInfo(p);
					if (!info) throw new Error('неизвестно, откуда файл удалён');
					if (fs.existsSync(info.orig)) throw new Error('на прежнем месте уже есть файл с таким именем');
					fs.mkdirSync(path.dirname(info.orig), { recursive: true });
					move(p, path.dirname(info.orig), path.basename(info.orig));
					fs.rmSync(infoFile(p), { force: true });
					select.push(info.orig);
				} catch (e) {
					errors.push(path.basename(p) + ': ' + errText(e));
				}
			}
			break;
		case 'empty-trash': {
			const t = trashDir();
			if (!t) throw new Error('Корзина недоступна');
			for (const name of fs.existsSync(t) ? fs.readdirSync(t) : []) {
				try {
					fs.rmSync(path.join(t, name), { recursive: true, force: true });
				} catch (e) {
					errors.push(name + ': ' + errText(e));
				}
			}
			if (process.platform === 'linux') fs.rmSync(path.join(path.dirname(t), 'info'), { recursive: true, force: true });
			break;
		}
		case 'trash-system': // корзина Windows открывается окном проводника системы
			await shell.openPath('shell:RecycleBinFolder');
			break;
		case 'copy-path':
			clipboard.writeText(paths.join('\n'));
			break;
		case 'properties':
			return { ok: true, errors: [], select, props: await propsOf(paths) };
		case 'terminal':
			openTerminal(dir || paths[0]);
			break;
		default:
			throw new Error('Неизвестная операция');
	}
	if (errors.length) log('проводник', kind, errors.join('; '));
	return { ok: !errors.length, errors, select };
}

// Свойства: имя, тип, размер (для папки — суммарно по всем вложенным файлам, с лимитом по времени), число файлов/папок внутри
async function propsOf(paths) {
	const items = paths.map((p) => {
		let lst, st;
		try {
			lst = fs.lstatSync(p);
			st = lst.isSymbolicLink() ? fs.statSync(p) : lst;
		} catch (e) {
			return { path: p, name: path.basename(p), missing: true };
		}
		return { path: p, name: path.basename(p), dir: st.isDirectory(), isSymlink: lst.isSymbolicLink(), mtime: lst.mtimeMs, ctime: lst.ctimeMs };
	});
	for (const it of items) {
		if (it.missing) continue;
		if (it.dir) {
			const r = dirStats(it.path);
			it.size = r.size;
			it.files = r.files;
			it.folders = r.folders;
			it.truncated = r.truncated;
		} else {
			try {
				it.size = fs.statSync(it.path).size;
			} catch (e) {
				it.size = 0;
			}
		}
	}
	return items;
}
// Рекурсивный размер папки; считаем не дольше 4 секунд, после — помечаем как «truncated» (на больших деревьях окно не подвисает)
function dirStats(dir) {
	const stop = Date.now() + 4000;
	let size = 0, files = 0, folders = 0, truncated = false;
	const stack = [dir];
	while (stack.length) {
		if (Date.now() > stop) {
			truncated = true;
			break;
		}
		const d = stack.pop();
		let list;
		try {
			list = fs.readdirSync(d, { withFileTypes: true });
		} catch (e) {
			continue;
		}
		for (const ent of list) {
			const p = path.join(d, ent.name);
			if (ent.isDirectory()) {
				folders++;
				stack.push(p);
			} else {
				files++;
				try {
					size += fs.statSync(p).size;
				} catch (e) { /* файл исчез во время подсчёта */ }
			}
		}
	}
	return { size, files, folders, truncated };
}

// Превью картинки для плиток: маленькие файлы как есть, большие png/jpg уменьшаются
const THUMB_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', avif: 'image/avif' };
function thumb(p) {
	p = path.resolve(String(p));
	const ext = path.extname(p).slice(1).toLowerCase();
	const mime = THUMB_MIME[ext];
	if (!mime) return '';
	let size;
	try {
		size = fs.statSync(p).size;
	} catch (e) {
		return '';
	}
	if (size <= 2 * 1024 * 1024) return 'data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64');
	if ((ext === 'png' || ext === 'jpg' || ext === 'jpeg') && size <= 60 * 1024 * 1024) {
		const img = nativeImage.createFromPath(p);
		if (img.isEmpty()) return '';
		const { width, height } = img.getSize();
		const k = 192 / Math.max(width, height, 1);
		return (k < 1 ? img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' }) : img).toDataURL();
	}
	return '';
}

function setClip(mode, paths) {
	clip = mode === 'copy' || mode === 'cut' ? { mode, paths: (Array.isArray(paths) ? paths : []).map((p) => path.resolve(String(p))).slice(0, LIMIT) } : { mode: '', paths: [] };
	return getClip();
}
const getClip = () => ({ mode: clip.mode, count: clip.paths.length, paths: clip.paths });

// Терминал в папке: первый, что найдётся в системе
function openTerminal(dir) {
	const opts = { cwd: dir, detached: true, stdio: 'ignore' };
	const { spawn } = require('child_process');
	if (process.platform === 'win32') {
		spawn('cmd.exe', ['/c', 'start', 'cmd.exe'], { ...opts, windowsHide: false }).unref();
		return;
	}
	if (process.platform === 'darwin') {
		spawn('open', ['-a', 'Terminal', dir], opts).unref();
		return;
	}
	const list = [process.env.TERMINAL, 'x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'mate-terminal', 'tilix', 'alacritty', 'kitty', 'ghostty', 'xterm'].filter(Boolean);
	for (const t of list) {
		const found = (process.env.PATH || '').split(':').some((d) => d && fs.existsSync(path.join(d, t)));
		if (!found) continue;
		spawn(t, [], opts).unref();
		return;
	}
	throw new Error('Терминал не найден');
}

// ---------- Стандартный проводник ----------

const stateFile = () => path.join(dataDir, 'files-default.json');
const readState = () => {
	try {
		return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {};
	} catch (e) {
		return {};
	}
};
const writeState = (s) => fs.writeFileSync(stateFile(), JSON.stringify(s));

// Ярлык Linux для папок: запускает тот же AppImage (через скрипт-посредник) или сам исполняемый файл
function linuxDesktopFile(launcher, iconSource) {
	const apps = path.join(os.homedir(), '.local', 'share', 'applications');
	fs.mkdirSync(apps, { recursive: true });
	const icons = path.join(os.homedir(), '.local', 'share', 'icons');
	const icon = path.join(icons, 'problet.png');
	try {
		if (!fs.existsSync(icon) && iconSource) {
			fs.mkdirSync(icons, { recursive: true });
			fs.copyFileSync(iconSource, icon);
		}
	} catch (e) { /* без значка */ }
	const file = path.join(apps, 'problet-files.desktop');
	const exec = '"' + launcher.replace(/(["`$\\])/g, '\\$1') + '"';
	fs.writeFileSync(file, [
		'[Desktop Entry]', 'Type=Application', 'Name=Problet: проводник', 'Name[en]=Problet Files', 'Comment=Проводник браузера Problet',
		'Exec=' + exec + ' %U', 'Icon=' + icon, 'Terminal=false', 'NoDisplay=true',
		'Categories=System;FileManager;', 'MimeType=inode/directory;', 'StartupWMClass=Problet', '',
	].join('\n'));
	fs.chmodSync(file, 0o755);
	return { apps, file };
}

async function isDefault() {
	if (process.platform === 'linux') return (await run('xdg-mime', ['query', 'default', 'inode/directory'])) === 'problet-files.desktop';
	if (process.platform === 'win32') {
		const out = await run('reg', ['query', 'HKCU\\Software\\Classes\\Directory\\shell', '/ve']);
		return !!out && /problet/i.test(out);
	}
	return false;
}

// launcher: команда, которой система откроет папку (AppImage — скрипт-посредник, иначе путь к программе)
async function setDefault(launcher, iconSource) {
	if (!app.isPackaged) return { ok: false, message: 'Работает только в установленной версии Problet' };
	if (process.platform === 'darwin') return { ok: false, message: 'В macOS Finder нельзя заменить другим проводником. Папки можно открывать в Problet через адресную строку или команду problet' };
	if (process.platform === 'linux') {
		const prev = await run('xdg-mime', ['query', 'default', 'inode/directory']);
		const st = readState();
		if (prev && prev !== 'problet-files.desktop') st.linuxPrev = prev;
		writeState(st);
		const { apps } = linuxDesktopFile(launcher, iconSource);
		await run('update-desktop-database', [apps]);
		await run('xdg-mime', ['default', 'problet-files.desktop', 'inode/directory']);
	} else if (process.platform === 'win32') {
		// Пункт «Открыть в Problet» у папок и дисков и он же — действие по умолчанию (двойной щелчок)
		const cmd = '"' + process.execPath + '" "%1"';
		for (const cls of ['Directory', 'Drive']) {
			const base = 'HKCU\\Software\\Classes\\' + cls + '\\shell';
			await run('reg', ['add', base + '\\problet', '/ve', '/d', 'Открыть в Problet', '/f']);
			await run('reg', ['add', base + '\\problet', '/v', 'Icon', '/d', process.execPath, '/f']);
			await run('reg', ['add', base + '\\problet\\command', '/ve', '/d', cmd, '/f']);
			await run('reg', ['add', base, '/ve', '/d', 'problet', '/f']);
		}
	}
	const ok = await isDefault();
	log('стандартный проводник', ok ? 'назначен' : 'не удалось');
	return { ok, message: ok ? 'Problet теперь открывает папки' : 'Система не применила изменение' };
}

async function restoreDefault() {
	if (process.platform === 'linux') {
		const st = readState();
		const prev = st.linuxPrev || '';
		if (prev) await run('xdg-mime', ['default', prev, 'inode/directory']);
		try {
			fs.rmSync(path.join(os.homedir(), '.local', 'share', 'applications', 'problet-files.desktop'), { force: true });
		} catch (e) { /* ярлыка нет */ }
		await run('update-desktop-database', [path.join(os.homedir(), '.local', 'share', 'applications')]);
		delete st.linuxPrev;
		writeState(st);
	} else if (process.platform === 'win32') {
		for (const cls of ['Directory', 'Drive']) {
			const base = 'HKCU\\Software\\Classes\\' + cls + '\\shell';
			await run('reg', ['delete', base + '\\problet', '/f']);
			await run('reg', ['delete', base, '/ve', '/f']);
		}
	} else {
		return { ok: false, message: 'В macOS проводник не менялся' };
	}
	const ok = !(await isDefault());
	return { ok, message: ok ? 'Папки снова открывает системный проводник' : 'Не удалось вернуть системный проводник' };
}

module.exports = { DRIVES, init, thumb, list, places, setPin, op, setClip, getClip, isDefault, setDefault, restoreDefault, freeName, cleanName };
