// Хранилище паролей. Всё содержимое шифруется AES-256-GCM, ключ получается из мастер-пароля через scrypt.
// Файл vault.json лежит рядом с данными браузера; без мастер-пароля прочитать пароли нельзя.
// Мастер-пароль нигде не хранится: правильность проверяется тем, что расшифровка проходит проверку подлинности GCM.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const totp = require('./totp');

const KDF = { N: 32768, r: 8, p: 1 };
const MIN_MASTER = 8;
const LIMIT = 5000;

let file = null;
let key = null; // ключ в памяти, пока хранилище открыто
let kdf = null;
let salt = null;
let items = [];
let passkeys = []; // ключи доступа (passkeys): закрытые ключи ES256 вместе с сайтом и пользователем
let lockMs = 0;
let lockTimer = null;
let onLock = () => {};

function init(dataDir, opts = {}) {
	file = path.join(dataDir, 'vault.json');
	onLock = opts.onLock || (() => {});
	lock();
}

function deriveKey(master, saltBuf, params) {
	return crypto.scryptSync(String(master), saltBuf, 32, { N: params.N, r: params.r, p: params.p, maxmem: 128 * 1024 * 1024 });
}

function readFile() {
	try {
		const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
		if (raw && raw.v === 1 && raw.salt && raw.iv && raw.tag && typeof raw.data === 'string' && raw.kdf) return raw;
	} catch (e) { /* файла нет или он повреждён */ }
	return null;
}

function exists() {
	return !!readFile();
}

function isUnlocked() {
	return !!key;
}

function save() {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
	const data = Buffer.concat([cipher.update(JSON.stringify(passkeys.length ? { v: 2, items, passkeys } : items), 'utf8'), cipher.final()]); // без ключей доступа формат прежний: старые версии читают файл как раньше
	const out = { v: 1, kdf, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
	const tmp = file + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
	fs.renameSync(tmp, file);
}

function touch() {
	if (lockTimer) clearTimeout(lockTimer);
	lockTimer = null;
	if (key && lockMs > 0) lockTimer = setTimeout(lock, lockMs);
}

// minutes: 0 — не запирать само
function setAutoLock(minutes) {
	lockMs = Math.max(0, Number(minutes) || 0) * 60 * 1000;
	touch();
}

function lock() {
	const was = !!key;
	if (key) key.fill(0);
	key = null;
	items = [];
	passkeys = [];
	if (lockTimer) clearTimeout(lockTimer);
	lockTimer = null;
	if (was) onLock();
}

function checkMaster(master) {
	if (typeof master !== 'string' || master.length < MIN_MASTER) throw new Error('Мастер-пароль должен быть не короче ' + MIN_MASTER + ' символов');
}

function create(master) {
	if (exists()) throw new Error('Хранилище уже создано');
	checkMaster(master);
	kdf = { ...KDF };
	salt = crypto.randomBytes(16);
	key = deriveKey(master, salt, kdf);
	items = [];
	passkeys = [];
	save();
	touch();
}

function unlock(master) {
	const raw = readFile();
	if (!raw) throw new Error('Хранилище не создано');
	if (key) return;
	let k;
	try {
		const params = { N: raw.kdf.N, r: raw.kdf.r, p: raw.kdf.p };
		const s = Buffer.from(raw.salt, 'base64');
		k = deriveKey(master, s, params);
		const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(raw.iv, 'base64'));
		d.setAuthTag(Buffer.from(raw.tag, 'base64'));
		const plain = Buffer.concat([d.update(Buffer.from(raw.data, 'base64')), d.final()]).toString('utf8');
		const list = JSON.parse(plain);
		items = Array.isArray(list) ? list : list && Array.isArray(list.items) ? list.items : [];
		passkeys = list && !Array.isArray(list) && Array.isArray(list.passkeys) ? list.passkeys : [];
		kdf = params;
		salt = s;
		key = k;
	} catch (e) {
		if (k) k.fill(0);
		throw new Error('Неверный мастер-пароль');
	}
	touch();
}

// Проверка мастер-пароля при открытом хранилище (например, перед экспортом)
function verify(master) {
	need();
	const raw = readFile();
	const probe = deriveKey(String(master), Buffer.from(raw.salt, 'base64'), raw.kdf);
	const same = crypto.timingSafeEqual(probe, key);
	probe.fill(0);
	if (!same) throw new Error('Неверный мастер-пароль');
}

// Все записи вместе с паролями: только для экспорта
function all() {
	need();
	return items.map((e) => ({ ...e }));
}

// noTouch — фоновое чтение (синхронизация): автоблокировка от него не откладывается
function need(noTouch) {
	if (!key) throw new Error('Хранилище закрыто');
	if (!noTouch) touch();
}

function changeMaster(oldMaster, newMaster) {
	need();
	const raw = readFile();
	const probe = deriveKey(oldMaster, Buffer.from(raw.salt, 'base64'), raw.kdf);
	const same = crypto.timingSafeEqual(probe, key);
	probe.fill(0);
	if (!same) throw new Error('Неверный мастер-пароль');
	checkMaster(newMaster);
	const nextSalt = crypto.randomBytes(16);
	const nextKey = deriveKey(newMaster, nextSalt, kdf);
	key.fill(0);
	key = nextKey;
	salt = nextSalt;
	save();
}

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

// Запись без пароля: список для страницы управления. totp — есть ли код 2FA (сам секрет наружу не идёт)
const view = (e) => ({ id: e.id, origin: e.origin, username: e.username, created: e.created, updated: e.updated, totp: !!e.totp });

// Секрет кода 2FA: пустая строка убирает его. У секрета своё время изменения (totpAt), отдельно от пароля:
// по нему синхронизация отличает «код убрали» от «запись прошла через старую версию, которая кодов не знает»
function setTotp(e, input) {
	const next = totp.normalize(input);
	if (next === (e.totp || '')) return false;
	if (next) e.totp = next;
	else delete e.totp;
	e.totpAt = Date.now();
	return true;
}

function list() {
	need();
	return items.map(view).sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
}

// Одинаковые сайт и логин считаются одной записью: пароль в ней обновляется. Код 2FA меняется, только если передан
function add({ origin, username, password, totp: secret }) {
	need();
	origin = str(origin, 300);
	username = str(username, 300);
	password = str(password, 1000);
	if (!origin || !password) throw new Error('Нужны адрес сайта и пароль');
	if (secret) totp.parse(secret); // ошибка в ключе — до любых изменений
	const now = Date.now();
	const same = items.find((e) => e.origin === origin && e.username === username);
	if (same) {
		if (same.password !== password) same.updated = now;
		same.password = password;
		if (secret) setTotp(same, secret);
		save();
		return view(same);
	}
	if (items.length >= LIMIT) throw new Error('Слишком много записей');
	const entry = { id: crypto.randomUUID(), origin, username, password, created: now, updated: now };
	if (secret) setTotp(entry, secret);
	items.push(entry);
	save();
	return view(entry);
}

function update(id, patch) {
	need();
	const e = items.find((x) => x.id === id);
	if (!e) throw new Error('Запись не найдена');
	if (patch.password !== undefined && !patch.password) throw new Error('Пароль не может быть пустым');
	if (patch.totp) totp.parse(patch.totp);
	const before = [e.origin, e.username, e.password].join('\n');
	if (patch.username !== undefined) e.username = str(patch.username, 300);
	if (patch.password !== undefined) e.password = str(patch.password, 1000);
	if (patch.origin !== undefined && patch.origin) e.origin = str(patch.origin, 300);
	if (patch.totp !== undefined) setTotp(e, patch.totp);
	if ([e.origin, e.username, e.password].join('\n') !== before) e.updated = Date.now(); // смена одного кода не делает старый пароль «свежее» при синхронизации
	save();
	return view(e);
}

function remove(id) {
	need();
	items = items.filter((x) => x.id !== id);
	save();
}

function reveal(id) {
	need();
	const e = items.find((x) => x.id === id);
	if (!e) throw new Error('Запись не найдена');
	return e.password;
}

// Секрет кода 2FA для правки записи
function revealTotp(id) {
	need();
	const e = items.find((x) => x.id === id);
	if (!e) throw new Error('Запись не найдена');
	return e.totp || '';
}

// Текущие коды всех записей для страницы паролей. Она спрашивает их сама, раз в полминуты, поэтому автоблокировку это не откладывает
function totpCodes() {
	need(true);
	return items.filter((e) => e.totp).map((e) => ({ id: e.id, ...totp.codeAt(e.totp) }));
}

// Для подстановки на странице: записи именно этого адреса (схема, хост и порт), с паролями
function forOrigin(origin) {
	if (!key) return [];
	touch();
	const norm = (o) => String(o).replace('//www.', '//'); // www.сайт и сайт считаем одним сайтом
	return items.filter((e) => norm(e.origin) === norm(origin)).sort((a, b) => b.updated - a.updated).map((e) => ({ username: e.username, password: e.password, ...(e.totp ? { code: totp.codeAt(e.totp).code } : {}) }));
}

// Уже есть такая запись с тем же паролем (и тем же кодом 2FA, если он передан)? Тогда сохранять незачем
function has(origin, username, password, secret) {
	return items.some((e) => e.origin === origin && e.username === username && e.password === password && (!secret || e.totp === secret));
}

function hasLogin(origin, username) {
	return items.some((e) => e.origin === origin && e.username === username);
}

// Слияние с записями из аккаунта: новые добавляются, у совпавших по сайту и логину побеждает более свежая. Удалённое не возвращается и не удаляется:
// пароль никогда не пропадает из-за синхронизации. Возвращает true, если хранилище изменилось
// Ключ из аккаунта: новый добавляется, у совпавшего берётся более свежий (счётчик входов не уменьшается). Удалённое не возвращается и не удаляется
function mergePasskey(raw) {
	const f = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
	const entry = { credentialId: f(raw.credentialId, 200), rpId: f(raw.rpId, 300), rpName: f(raw.rpName, 200), userId: f(raw.userId, 200), userName: f(raw.userName, 300), displayName: f(raw.displayName, 300), key: f(raw.key, 400), signCount: Number.isFinite(raw.signCount) ? raw.signCount : 0, created: Number.isFinite(raw.created) ? raw.created : Date.now(), updated: Number.isFinite(raw.updated) ? raw.updated : Date.now() };
	if (!entry.credentialId || !entry.rpId || !entry.key) return false;
	const same = passkeys.find((k) => k.credentialId === entry.credentialId);
	if (same) {
		const count = Math.max(same.signCount || 0, entry.signCount);
		if (count === same.signCount) return false;
		same.signCount = count;
		return true;
	}
	if (passkeys.length >= PASSKEY_LIMIT) return false;
	passkeys.push(entry);
	return true;
}

// Код 2FA из аккаунта: побеждает более позднее изменение, в том числе удаление кода. Запись без totpAt пришла от версии
// без кодов (или кода в ней не было никогда): свой секрет от неё не страдает
function mergeTotp(e, raw) {
	if (!Number.isFinite(raw.totpAt) || raw.totpAt <= (e.totpAt || 0)) return false;
	let next = '';
	try {
		next = totp.normalize(raw.totp);
	} catch (err) {
		return false; // испорченный секрет не заменяет рабочий
	}
	if (next) e.totp = next;
	else delete e.totp;
	e.totpAt = raw.totpAt;
	return true;
}

function merge(incoming) {
	need(true);
	let changed = false;
	for (const raw of Array.isArray(incoming) ? incoming : []) {
		if (!raw || typeof raw !== 'object') continue;
		if (raw.passkey === true) {
			if (mergePasskey(raw)) changed = true;
			continue;
		}
		const origin = str(raw.origin, 300);
		const username = str(raw.username, 300);
		const password = str(raw.password, 1000);
		if (!origin || !password) continue;
		const updated = Number.isFinite(raw.updated) ? raw.updated : Date.now();
		const same = items.find((e) => e.origin === origin && e.username === username);
		if (same) {
			if (updated > same.updated && same.password !== password) {
				same.password = password;
				same.updated = updated;
				changed = true;
			}
			if (mergeTotp(same, raw)) changed = true;
		} else if (items.length < LIMIT) {
			const entry = { id: crypto.randomUUID(), origin, username, password, created: Number.isFinite(raw.created) ? raw.created : updated, updated };
			mergeTotp(entry, raw);
			items.push(entry);
			changed = true;
		}
	}
	if (changed) save();
	return changed;
}

// ---------- Ключи доступа ----------

const PASSKEY_LIMIT = 1000;
// Без закрытого ключа: список для страницы управления
const passkeyView = (k) => ({ id: k.credentialId, rpId: k.rpId, rpName: k.rpName, userName: k.userName, displayName: k.displayName, created: k.created, updated: k.updated });

function passkeyList() {
	need();
	return passkeys.map(passkeyView).sort((a, b) => a.rpId.localeCompare(b.rpId) || a.userName.localeCompare(b.userName));
}

// Ключи сайта; ids — разрешённые страницей идентификаторы (пусто — любые)
function passkeysFor(rpId, ids = []) {
	need();
	return passkeys.filter((k) => k.rpId === rpId && (!ids.length || ids.includes(k.credentialId))).sort((a, b) => b.updated - a.updated).map((k) => ({ ...k }));
}

// Для одного пользователя сайта ключ один: новый заменяет старый
function passkeyAdd(entry) {
	need();
	const same = passkeys.findIndex((k) => k.rpId === entry.rpId && k.userId === entry.userId);
	if (same >= 0) passkeys.splice(same, 1);
	else if (passkeys.length >= PASSKEY_LIMIT) throw new Error('Слишком много ключей доступа');
	passkeys.push({ ...entry });
	save();
	return passkeyView(entry);
}

function passkeyUsed(credentialId, signCount) {
	need();
	const k = passkeys.find((x) => x.credentialId === credentialId);
	if (!k) return;
	k.signCount = Math.max(k.signCount || 0, signCount);
	k.updated = Date.now();
	save();
}

function passkeyRemove(id) {
	need();
	passkeys = passkeys.filter((k) => k.credentialId !== id);
	save();
}

// Записи с паролями для синхронизации (не продлевает время до автоблокировки)
function snapshot() {
	need(true);
	return [...items.map((e) => ({ ...e })), ...passkeys.map((k) => ({ ...k, passkey: true }))];
}

module.exports = { passkeyList, passkeysFor, passkeyAdd, passkeyUsed, passkeyRemove, snapshot, merge, verify, all, init, exists, isUnlocked, create, unlock, lock, setAutoLock, changeMaster, list, add, update, remove, reveal, revealTotp, totpCodes, forOrigin, has, hasLogin, MIN_MASTER };
