// Веб-приложения: сайт, установленный отдельным окном со своим значком и ярлыком в системе.
// Список и значки лежат в папке профиля (webapps/apps.json и webapps/<id>.png). Ярлык запускает Problet с --problet-app=<id>:
// работающий браузер открывает окно приложения, незапущенный стартует сразу с ним.
// Окна приложений создаёт главный процесс (main.js), здесь — данные, ярлыки и правила, какой адрес остаётся в окне приложения
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const LIMIT = 200;
let dir = '';
let apps = [];
let log = () => {};
const iconCache = new Map();

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const webUrl = (u) => {
	try {
		const x = new URL(String(u));
		return /^https?:$/.test(x.protocol) ? x.href : '';
	} catch (e) {
		return '';
	}
};
const validId = (id) => typeof id === 'string' && /^[a-z0-9]{8,24}$/.test(id);

function clean(list) {
	const out = [];
	const seen = new Set();
	for (const a of Array.isArray(list) ? list.slice(0, LIMIT) : []) {
		if (!a || !validId(a.id) || seen.has(a.id)) continue;
		const url = webUrl(a.url);
		if (!url) continue;
		seen.add(a.id);
		const b = a.bounds && typeof a.bounds === 'object' ? a.bounds : null;
		out.push({
			id: a.id,
			name: str(a.name, 60) || new URL(url).hostname,
			url,
			created: Number(a.created) || Date.now(),
			shortcuts: (Array.isArray(a.shortcuts) ? a.shortcuts : []).filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, 4),
			bounds: b && [b.x, b.y, b.width, b.height].every(Number.isFinite) ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height), maximized: !!b.maximized } : null,
		});
	}
	return out;
}

function file() {
	return path.join(dir, 'apps.json');
}

function save() {
	if (!dir) return;
	fs.mkdirSync(dir, { recursive: true });
	const tmp = file() + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(apps, null, '\t'));
	fs.renameSync(tmp, file());
}

function init(userData, opts = {}) {
	dir = path.join(userData, 'webapps');
	if (opts.log) log = opts.log;
	try {
		apps = clean(JSON.parse(fs.readFileSync(file(), 'utf8')));
	} catch (e) {
		apps = [];
	}
}

const list = () => apps.map((a) => ({ ...a }));
const get = (id) => apps.find((a) => a.id === id) || null;
const iconPath = (a) => path.join(dir, a.id + '.png');

// Значок как data:-адрес (палитра, список в настройках); читается с диска один раз
function iconUrl(a) {
	if (!a) return '';
	if (iconCache.has(a.id)) return iconCache.get(a.id);
	let url = '';
	try {
		url = 'data:image/png;base64,' + fs.readFileSync(iconPath(a)).toString('base64');
	} catch (e) { /* значка нет */ }
	iconCache.set(a.id, url);
	return url;
}

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'mil', 'nic', 'spb', 'msk']);

// Сайт, к которому относится адрес: два последних уровня имени (mail.example.com и example.com — один сайт), адрес IP — целиком
function siteOf(url) {
	try {
		const host = new URL(url).hostname.toLowerCase();
		if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host;
		const parts = host.split('.');
		// Зоны вида co.uk, com.au, org.ru: сайт — три последних уровня
		const keep = parts.length > 2 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
		return parts.slice(-keep).join('.');
	} catch (e) {
		return '';
	}
}

// Остаётся ли адрес в окне приложения: тот же сайт по http(s). Остальное открывается вкладкой в обычном окне Problet
function inScope(a, url) {
	if (!a || !/^https?:/i.test(String(url))) return false;
	return siteOf(url) === siteOf(a.url);
}

function add({ name, url, png }) {
	const u = webUrl(url);
	if (!u) throw new Error('Установить как приложение можно только сайт');
	if (apps.length >= LIMIT) throw new Error('Слишком много веб-приложений');
	const id = crypto.randomBytes(6).toString('hex');
	fs.mkdirSync(dir, { recursive: true });
	if (png && png.length) fs.writeFileSync(path.join(dir, id + '.png'), png);
	const a = { id, name: str(name, 60) || new URL(u).hostname, url: u, created: Date.now(), shortcuts: [], bounds: null };
	apps.push(a);
	save();
	return { ...a };
}

function update(id, patch) {
	const a = get(id);
	if (!a) return null;
	if (patch.name !== undefined) a.name = str(patch.name, 60) || a.name;
	if (patch.shortcuts !== undefined) a.shortcuts = clean([{ ...a, shortcuts: patch.shortcuts }])[0].shortcuts;
	if (patch.bounds !== undefined) a.bounds = clean([{ ...a, bounds: patch.bounds }])[0].bounds;
	save();
	return { ...a };
}

function remove(id) {
	const a = get(id);
	if (!a) return false;
	removeShortcuts(a);
	apps = apps.filter((x) => x !== a);
	fs.rmSync(iconPath(a), { force: true });
	iconCache.delete(id);
	save();
	return true;
}

// ---------- Ярлыки в системе ----------

// Имя файла ярлыка из названия приложения: без знаков, которые файловые системы не принимают
const fileName = (name) => str(name, 60).replace(/[<>:"/\\|?*]/g, ' ').replace(/[. ]+$/, '').trim() || 'Problet app';
// Аргумент Exec в .desktop: экранирование внутри кавычек, затем общее для строк (обратная косая черта удваивается), % — как %%
const desktopQuote = (s) => '"' + String(s).replace(/(["`$\\])/g, '\\$1').replace(/\\/g, '\\\\').replace(/%/g, '%%') + '"';
// Ключ Name в .desktop: перевод строки и обратную косую черту нужно экранировать
const desktopValue = (s) => String(s).replace(/\\/g, '\\\\').replace(/\n/g, ' ');

// ICO с картинками PNG внутри (так умеют Windows Vista и новее): нужен ярлыку Windows
function icoFromPngs(pngs) {
	const head = Buffer.alloc(6 + 16 * pngs.length);
	head.writeUInt16LE(0, 0);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(pngs.length, 4);
	let offset = head.length;
	pngs.forEach((p, i) => {
		const e = 6 + i * 16;
		const size = p.size >= 256 ? 0 : p.size;
		head.writeUInt8(size, e);
		head.writeUInt8(size, e + 1);
		head.writeUInt8(0, e + 2);
		head.writeUInt8(0, e + 3);
		head.writeUInt16LE(1, e + 4);
		head.writeUInt16LE(32, e + 6);
		head.writeUInt32LE(p.data.length, e + 8);
		head.writeUInt32LE(offset, e + 12);
		offset += p.data.length;
	});
	return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

// launch: { exe, pre, post } — чем запускать Problet: pre — путь к исходникам при запуске из них, post — папка профиля.
// --problet-app=<id> стоит первым после pre: скрипт open.sh у AppImage передаёт запущенному браузеру только первый аргумент
// env: { platform, dataHome, desktopDir, startMenuDir, writeShortcutLink, pngs (для ICO: [{ size, data }]) }
function createShortcuts(a, launch, env) {
	removeShortcuts(a);
	const made = [];
	const args = [...(launch.pre || []), '--problet-app=' + a.id, ...(launch.post || [])];
	if (env.platform === 'linux') {
		const apps = path.join(env.dataHome, 'applications');
		const icons = path.join(env.dataHome, 'icons');
		fs.mkdirSync(apps, { recursive: true });
		fs.mkdirSync(icons, { recursive: true });
		const icon = path.join(icons, 'problet-app-' + a.id + '.png');
		if (fs.existsSync(iconPath(a))) fs.copyFileSync(iconPath(a), icon);
		const text = [
			'[Desktop Entry]', 'Type=Application', 'Name=' + desktopValue(a.name), 'Comment=' + desktopValue(new URL(a.url).hostname),
			'Exec=' + [launch.exe, ...args].map(desktopQuote).join(' '), 'Icon=' + (fs.existsSync(icon) ? icon : 'problet'), 'Terminal=false', 'Categories=Network;', 'StartupWMClass=problet', '',
		].join('\n');
		const menu = path.join(apps, 'problet-app-' + a.id + '.desktop');
		fs.writeFileSync(menu, text);
		fs.chmodSync(menu, 0o755);
		made.push(menu, icon);
		if (env.desktopDir) {
			const onDesk = path.join(env.desktopDir, fileName(a.name) + '.desktop');
			fs.mkdirSync(env.desktopDir, { recursive: true });
			fs.writeFileSync(onDesk, text);
			fs.chmodSync(onDesk, 0o755);
			made.push(onDesk);
			// GNOME запускает ярлык с рабочего стола, только если он отмечен как доверенный
			try { execFileSync('gio', ['set', onDesk, 'metadata::trusted', 'true'], { stdio: 'ignore', timeout: 4000 }); } catch (e) { /* нет gio: ярлык всё равно лежит */ }
		}
		try { execFileSync('update-desktop-database', [apps], { stdio: 'ignore', timeout: 8000 }); } catch (e) { /* меню перечитает папку само */ }
	} else if (env.platform === 'win32') {
		const ico = path.join(dir, a.id + '.ico');
		if (env.pngs && env.pngs.length) fs.writeFileSync(ico, icoFromPngs(env.pngs));
		const opts = { target: launch.exe, args: args.map((x) => (/\s/.test(x) ? '"' + x + '"' : x)).join(' '), description: a.name, appUserModelId: 'Problet.App.' + a.id, ...(fs.existsSync(ico) ? { icon: ico, iconIndex: 0 } : {}) };
		for (const folder of [env.startMenuDir, env.desktopDir].filter(Boolean)) {
			fs.mkdirSync(folder, { recursive: true });
			const lnk = path.join(folder, fileName(a.name) + '.lnk');
			if (env.writeShortcutLink(lnk, 'create', opts)) made.push(lnk);
			else log('ярлык приложения не записан', lnk);
		}
		if (fs.existsSync(ico)) made.push(ico);
	}
	update(a.id, { shortcuts: made });
	return made;
}

function removeShortcuts(a) {
	const cur = get(a.id) || a;
	for (const p of cur.shortcuts || []) {
		try { fs.rmSync(p, { force: true }); } catch (e) { log('ярлык приложения не удалён', p, e); }
	}
	if (cur.shortcuts && cur.shortcuts.length) {
		cur.shortcuts = [];
		if (get(a.id)) save();
	}
}

// Какое приложение просят открыть параметры запуска: --problet-app=<id>
function appArg(argv) {
	const a = (argv || []).find((x) => /^--problet-app=/.test(String(x)));
	const id = a ? String(a).slice(14) : '';
	return validId(id) ? id : '';
}

module.exports = { init, list, get, add, update, remove, iconPath, iconUrl, inScope, siteOf, createShortcuts, removeShortcuts, icoFromPngs, appArg, fileName };
