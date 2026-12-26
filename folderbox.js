// Общая папка глазами гостя: всё, что он может попросить, выполняется здесь, на компьютере хозяина, и дальше этой папки не выходит.
// Пути гостя — имена через «/» от самой папки. Каждый запрос проверяется заново: имена («..» и абсолютных путей не бывает),
// а потом настоящее место файла после всех ссылок (realpath) должно лежать внутри папки. Ссылки наружу гостю не показываются.
// Что можно менять, решает тот, кто вызывает (folders.js): здесь write ничего не знает о разрешениях
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const fsp = fs.promises;
const LIST_LIMIT = 5000;
const READ_MAX = 4 * 1024 * 1024;
const UPLOADS_MAX = 20;
const UPLOAD_IDLE = 10 * 60 * 1000; // брошенная загрузка: недописанный файл удаляется
const DISK_RESERVE = 1024 ** 3; // гость не может занять последний гигабайт на диске
const PART = /^\.problet-[A-Za-z0-9_-]{16}\.part$/; // недописанные файлы: гостям не видны

class BoxError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

// p — это сама папка root или лежит внутри неё
function inside(root, p) {
	const rel = path.relative(root, p);
	return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
// Имя уже существующего файла. На Windows «:» — это потоки NTFS и диски, «\» — разделитель, а точка и пробел в конце отбрасываются
function checkName(n) {
	if (!n || n === '.' || n === '..' || n.length > 255 || /[/\0]/.test(n) || (process.platform === 'win32' && (/[\\:]/.test(n) || /[. ]$/.test(n) || RESERVED.test(n)))) throw new BoxError(400, 'Неверный путь');
	return n;
}
// Имя нового файла: такое, чтобы годилось на любой системе
function checkNewName(raw) {
	const n = typeof raw === 'string' ? raw.trim() : '';
	if (!n || n === '.' || n === '..' || Buffer.byteLength(n) > 240 || /[/\\:*?"<>|\u0000-\u001f\u007f]/.test(n) || /\.$/.test(n) || RESERVED.test(n) || PART.test(n)) throw new BoxError(400, 'Такое имя не подходит');
	return n;
}
function split(rel) {
	if (typeof rel !== 'string' || rel.length > 4000) throw new BoxError(400, 'Неверный путь');
	return rel === '' ? [] : rel.split('/').map(checkName);
}

// Понятный ответ вместо ошибки системы: в её тексте был бы полный путь на компьютере хозяина
function plain(e) {
	if (e instanceof BoxError) return e;
	const known = { ENOENT: [404, 'Такого файла или папки нет'], ENOTDIR: [404, 'Такого файла или папки нет'], ELOOP: [403, 'Нет доступа'], EACCES: [403, 'Нет доступа'], EPERM: [403, 'Нет доступа'], EROFS: [403, 'Нет доступа'], EBUSY: [409, 'Файл занят другой программой'], EEXIST: [409, 'Такое имя уже есть'], ENOTEMPTY: [409, 'Такое имя уже есть'], ENOSPC: [507, 'На диске нет места'] };
	const [code, text] = known[e && e.code] || [400, 'Не получилось'];
	return new BoxError(code, text);
}

// dir — что открыть; secret — папки, которые открывать нельзя (данные самого Problet: там пароли). Возвращает настоящий путь
function checkRoot(dir, secret) {
	if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new BoxError(400, 'Выбери папку');
	let real;
	try {
		real = fs.realpathSync.native(dir);
		if (!fs.statSync(real).isDirectory()) throw new BoxError(400, 'Это файл, а не папка');
		fs.accessSync(real, fs.constants.R_OK);
	} catch (e) {
		throw plain(e);
	}
	for (const s of secret) {
		let at = s;
		try {
			at = fs.realpathSync.native(s);
		} catch (e) { /* такой папки нет: сравниваем как есть */ }
		if (inside(real, at) || inside(at, real)) throw new BoxError(403, 'Здесь лежат данные Problet, в том числе пароли: этой папкой поделиться нельзя. Выбери папку поменьше');
	}
	return real;
}

// root — настоящий путь папки (из checkRoot), trash(путь) — убрать в корзину системы
function create(root, trash) {
	const uploads = new Map(); // номер загрузки -> { tmp, dir, name, total, got, at, busy }
	let closed = false;

	async function real(rel) {
		const p = await fsp.realpath(path.join(root, ...split(rel)));
		if (!inside(root, p)) throw new BoxError(403, 'Нет доступа');
		return p;
	}
	async function realDir(rel) {
		const p = await real(rel);
		if (!(await fsp.stat(p)).isDirectory()) throw new BoxError(400, 'Это файл, а не папка');
		return p;
	}
	// Сам файл или ссылка, а не то, куда она ведёт: переименовывается и удаляется именно это
	async function entry(rel) {
		const parts = split(rel);
		if (!parts.length) throw new BoxError(403, 'Саму общую папку менять нельзя');
		const dir = await realDir(parts.slice(0, -1).join('/'));
		const full = path.join(dir, parts[parts.length - 1]);
		if (PART.test(parts[parts.length - 1])) throw new BoxError(404, 'Такого файла или папки нет');
		await fsp.lstat(full);
		await real(rel); // ссылка наружу: её будто нет
		return { dir, full };
	}
	const exists = (p) => fsp.lstat(p).then(() => true, () => false);

	async function list(rel) {
		const dir = await realDir(rel);
		const names = (await fsp.readdir(dir)).filter((n) => !PART.test(n));
		const out = [];
		const one = async (n) => {
			try {
				const full = path.join(dir, n);
				let st = await fsp.lstat(full);
				if (st.isSymbolicLink()) {
					if (!inside(root, await fsp.realpath(full))) return null;
					st = await fsp.stat(full);
				}
				if (!st.isDirectory() && !st.isFile()) return null; // каналы, сокеты и устройства
				return { name: n, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) };
			} catch (e) {
				return null; // исчез, пока читали, или нет прав
			}
		};
		for (let i = 0; i < names.length && i < LIST_LIMIT; i += 64) out.push(...(await Promise.all(names.slice(i, Math.min(i + 64, LIST_LIMIT)).map(one))).filter(Boolean));
		return { entries: out, truncated: names.length > LIST_LIMIT };
	}

	// Кусок файла; length = 0 — только размер и время
	async function read(rel, offset, length) {
		if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > READ_MAX) throw new BoxError(400, 'Неверный запрос');
		const p = await real(rel);
		if (PART.test(path.basename(p)) || !(await fsp.stat(p)).isFile()) throw new BoxError(400, 'Это не файл');
		const h = await fsp.open(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
		try {
			const st = await h.stat();
			if (!st.isFile()) throw new BoxError(400, 'Это не файл');
			const buf = Buffer.alloc(Math.max(0, Math.min(length, st.size - offset)));
			let got = 0;
			while (got < buf.length) {
				const { bytesRead } = await h.read(buf, got, buf.length - got, offset + got);
				if (!bytesRead) break;
				got += bytesRead;
			}
			return { buf: buf.subarray(0, got), size: st.size, mtime: Math.floor(st.mtimeMs) };
		} finally {
			await h.close();
		}
	}

	// Имя уже занято — «отчёт (2).txt»: чужая загрузка ничего не затирает
	async function freeName(dir, name) {
		const ext = path.extname(name);
		const base = name.slice(0, name.length - ext.length);
		for (let i = 1; i < 1000; i++) {
			const n = i === 1 ? name : base + ' (' + i + ')' + ext;
			if (!(await exists(path.join(dir, n)))) return n;
		}
		throw new BoxError(409, 'Такое имя уже есть');
	}

	function forget(id) {
		const u = uploads.get(id);
		if (!u) return;
		uploads.delete(id);
		fsp.rm(u.tmp, { force: true }).catch(() => {});
	}
	const sweep = setInterval(() => {
		for (const [id, u] of uploads) if (!u.busy && Date.now() - u.at > UPLOAD_IDLE) forget(id);
	}, 60000);
	sweep.unref();

	// Загрузка идёт кусками по порядку в скрытый файл рядом, настоящее имя он получает, когда дописан
	async function write(rel, name, id, offset, total, buf) {
		if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0 || offset + buf.length > total) throw new BoxError(400, 'Неверный запрос');
		let u = uploads.get(id);
		if (offset === 0) {
			if (u) throw new BoxError(409, 'Загрузка уже идёт');
			if (uploads.size >= UPLOADS_MAX) throw new BoxError(409, 'Загружается слишком много файлов сразу');
			const clean = checkNewName(name);
			const dir = await realDir(rel);
			const disk = await fsp.statfs(dir).catch(() => null);
			if (disk && disk.bavail * disk.bsize - total < DISK_RESERVE) throw new BoxError(507, 'На диске нет места');
			u = { tmp: path.join(dir, '.problet-' + crypto.randomBytes(12).toString('base64url') + '.part'), dir, name: clean, total, got: 0, at: Date.now(), busy: false };
			if (closed || uploads.has(id)) throw new BoxError(409, 'Загрузка уже идёт');
			uploads.set(id, u);
			try {
				await (await fsp.open(u.tmp, 'wx')).close();
			} catch (e) {
				uploads.delete(id);
				throw e;
			}
		}
		if (!u || u.busy || u.got !== offset || u.total !== total) throw new BoxError(409, 'Загрузка прервалась, начни её заново');
		u.busy = true;
		try {
			if ((await fsp.realpath(u.dir)) !== u.dir) throw new BoxError(403, 'Нет доступа'); // папку подменили ссылкой
			const h = await fsp.open(u.tmp, fs.constants.O_WRONLY | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW || 0));
			try {
				await h.appendFile(buf);
			} finally {
				await h.close();
			}
			u.got += buf.length;
			u.at = Date.now();
			if (closed) throw new BoxError(403, 'Нет доступа'); // папку закрыли, пока писали
			if (u.got < u.total) return { ok: true, got: u.got };
			const final = await freeName(u.dir, u.name);
			await fsp.rename(u.tmp, path.join(u.dir, final));
			uploads.delete(id);
			return { ok: true, name: final };
		} catch (e) {
			forget(id);
			throw e;
		} finally {
			u.busy = false;
		}
	}

	async function mkdir(rel, name) {
		const clean = checkNewName(name);
		await fsp.mkdir(path.join(await realDir(rel), clean));
		return { ok: true };
	}
	async function rename(rel, name) {
		const clean = checkNewName(name);
		const e = await entry(rel);
		const to = path.join(e.dir, clean);
		if (await exists(to)) throw new BoxError(409, 'Такое имя уже есть');
		await fsp.rename(e.full, to);
		return { ok: true };
	}
	async function remove(rel) {
		const e = await entry(rel);
		try {
			await trash(e.full);
		} catch (err) {
			throw new BoxError(400, 'Не получилось убрать в корзину');
		}
		return { ok: true };
	}

	const safe = (fn) => async (...args) => {
		if (closed) throw new BoxError(403, 'Нет доступа');
		try {
			return await fn(...args);
		} catch (e) {
			throw plain(e);
		}
	};
	return {
		list: safe(list), read: safe(read), write: safe(write), mkdir: safe(mkdir), rename: safe(rename), remove: safe(remove),
		// Запись запретили или папку закрыли: недописанное удаляется
		dropUploads: () => { for (const id of [...uploads.keys()]) forget(id); },
		close: () => {
			closed = true;
			clearInterval(sweep);
			for (const id of [...uploads.keys()]) forget(id);
		},
	};
}

module.exports = { create, checkRoot, checkNewName, inside, BoxError };
