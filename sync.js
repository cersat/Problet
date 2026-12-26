// Аккаунт Problet и синхронизация закладок, настроек и паролей.
// Пароль аккаунта на сервер не уходит: из него (scrypt) получаются два ключа — «auth» для входа и ключ шифрования данных. Данные на сервере
// лежат зашифрованными (AES-256-GCM), сервер их не читает. Токен и ключ шифрования хранятся в sync.json рядом с данными браузера;
// ключ дополнительно защищён средствами системы (safeStorage), если они доступны.
// Закладки, пространства (только названия, без вкладок) и настройки синхронизируются снимками (побеждает более свежее изменение), пароли — слиянием и только пока хранилище открыто.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { app, net, safeStorage } = require('electron');

const DEFAULT_URL = 'https://problet.dar-site.uk/';
const EVERY = 5 * 60 * 1000;
const WAIT_STEP = Number(process.env.PROBLET_APPROVAL_STEP) || 2500; // как часто новое устройство спрашивает, подтвердили ли вход
const APPROVALS_EVERY = Number(process.env.PROBLET_APPROVALS_EVERY) || 10000; // как часто вошедшее устройство ищет входы, ждущие подтверждения
const NICK = /^[A-Za-z0-9_.-]{3,32}$/;
const MIN_PASSWORD = 8;
const KINDS = ['bookmarks', 'spaces', 'tabs', 'settings', 'passwords'];
const FLAG = { bookmarks: 'syncBookmarks', spaces: 'syncSpaces', tabs: 'syncTabs', settings: 'syncSettings', passwords: 'syncPasswords' };

let deps = null; // { store, vault, settings, off }
let acc = null; // { nick, token, deviceId, encKey: Buffer, kinds: { вид: { rev, hash, at } } }
let busy = null;
let timer = null;
let soonTimer = null;
const info = { last: 0, error: '', passwords: '', remoteTabs: [], pending: null, twoFactor: false, admin: false, approvals: [] };
let approvalTimer = null;
let onApprovals = () => {}; // main.js: показать окно подтверждения, когда появляется новый вход

const url = (p) => (process.env.PROBLET_SYNC_URL || DEFAULT_URL).replace(/\/?$/, '/') + p.replace(/^\//, '');
const file = () => path.join(app.getPath('userData'), 'sync.json');

const newDeviceId = () => crypto.randomBytes(8).toString('hex');
// Имя устройства в списке устройств аккаунта: система и имя компьютера
const deviceOs = () => ({ win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] || '');
const deviceName = () => ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || process.platform) + ' · ' + String(os.hostname()).slice(0, 40);

// ---------- Хранение ----------

// Системное хранилище ключей используем только там, где оно есть. Без окна (--headless) и на Linux без связки ключей
// (нет D-Bus, служба без сессии) обращение к safeStorage запускает поиск связки, который по таймауту роняет процесс.
function canSeal() {
	if (require('./headless').enabled) return false;
	try {
		if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) return false;
		return safeStorage.isEncryptionAvailable();
	} catch (e) {
		return false;
	}
}

function wrapKey(buf) {
	try {
		if (canSeal()) return { sealed: safeStorage.encryptString(buf.toString('base64')).toString('base64') };
	} catch (e) { /* системного хранилища ключей нет */ }
	return { plain: buf.toString('base64') };
}

function unwrapKey(o) {
	try {
		if (o && o.sealed && canSeal()) return Buffer.from(safeStorage.decryptString(Buffer.from(o.sealed, 'base64')), 'base64');
		if (o && o.plain) return Buffer.from(o.plain, 'base64');
	} catch (e) { /* ключ не расшифровался: нужно войти заново */ }
	return null;
}

function load() {
	try {
		const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
		const key = unwrapKey(raw.encKey);
		if (raw && NICK.test(raw.nick || '') && raw.token && key) acc = { nick: raw.nick, token: raw.token, deviceId: /^[a-f0-9]{16}$/.test(raw.deviceId || '') ? raw.deviceId : newDeviceId(), encKey: key, kinds: raw.kinds && typeof raw.kinds === 'object' ? raw.kinds : {}, claim: raw.claim === true || raw.reported !== true }; // файл от версии, не сообщавшей систему и имя: отправим их один раз
	} catch (e) { /* аккаунта на этом устройстве нет */ }
}

function persist() {
	if (!acc) {
		try {
			fs.rmSync(file(), { force: true });
		} catch (e) { /* файла нет */ }
		return;
	}
	const out = { nick: acc.nick, token: acc.token, deviceId: acc.deviceId, encKey: wrapKey(acc.encKey), kinds: acc.kinds, claim: acc.claim === true, reported: acc.claim !== true };
	const tmp = file() + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
	fs.renameSync(tmp, file());
}

// ---------- Шифрование ----------

function derive(nick, password) {
	const out = crypto.scryptSync(String(password), 'problet-sync-v1:' + nick.toLowerCase(), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
	return { auth: out.subarray(0, 32).toString('base64'), encKey: Buffer.from(out.subarray(32, 64)) };
}

function encrypt(value) {
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv('aes-256-gcm', acc.encKey, iv);
	const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
	return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

function decrypt(text) {
	try {
		const o = JSON.parse(text);
		const d = crypto.createDecipheriv('aes-256-gcm', acc.encKey, Buffer.from(o.iv, 'base64'));
		d.setAuthTag(Buffer.from(o.tag, 'base64'));
		return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
	} catch (e) {
		throw new Error('Данные аккаунта не расшифровываются: возможно, пароль аккаунта сменили или данные повреждены');
	}
}

// Заголовки входа в аккаунт для других частей браузера (Problet Share): токен наружу не отдаём, только готовые заголовки
const authHeaders = () => (acc ? { Authorization: 'Bearer ' + acc.token, 'X-Nick': acc.nick } : null);
const nick = () => (acc ? acc.nick : '');

const hashOf = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');

// ---------- Сервер ----------

async function request(method, p, body, token) {
	const headers = { 'Content-Type': 'application/json' };
	if (token) {
		headers.Authorization = 'Bearer ' + token;
		headers['X-Nick'] = acc.nick;
	}
	let res;
	try {
		res = await net.fetch(url(p), { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
	} catch (e) {
		throw new Error('Сервер Problet недоступен');
	}
	let json = {};
	try {
		json = await res.json();
	} catch (e) { /* пустой ответ */ }
	if (!res.ok) {
		const err = new Error(json.error || 'Сервер ответил ' + res.status);
		err.status = res.status;
		err.rev = json.rev;
		throw err;
	}
	return json;
}

function checkCreds(nick, password) {
	if (!NICK.test(nick || '')) throw new Error('Никнейм: от 3 до 32 символов, латинские буквы, цифры и . _ -');
	if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Error('Пароль аккаунта должен быть не короче ' + MIN_PASSWORD + ' символов');
}

async function enter(kind, nick, password) {
	const { auth, encKey } = derive(nick, password);
	const deviceId = newDeviceId();
	const r = await request('POST', '/api/account/' + kind, { nick, auth, device: deviceName(), deviceId, os: deviceOs() });
	if (r.pending) {
		// У аккаунта включено подтверждение входа: ждём «да» на уже вошедшем устройстве, пока ничего не сохраняем
		info.error = '';
		info.pending = { nick, code: String(r.code || ''), expires: Number(r.expires) || Date.now() + 5 * 60000, request: String(r.request || ''), deviceId, encKey };
		waitApproval(info.pending);
		return status();
	}
	finishLogin(r.nick || nick, r.token, deviceId, encKey, r.admin === true);
	return status();
}

function finishLogin(nick, token, deviceId, encKey, admin) {
	acc = { nick, token, deviceId, encKey, kinds: {} };
	info.admin = admin === true;
	info.pending = null;
	persist();
	info.error = '';
	info.last = 0;
	soon(500);
	startApprovals();
}

// Опрос сервера, пока вход ждёт подтверждения: токен приходит один раз, отказ и просрочка сообщаются ошибкой
async function waitApproval(p) {
	try {
		while (info.pending === p && Date.now() < p.expires + 3000) {
			await new Promise((resolve) => setTimeout(resolve, WAIT_STEP));
			if (info.pending !== p) return;
			const s = await request('POST', '/api/account/login-status', { nick: p.nick, request: p.request });
			if (s.status === 'approved' && s.token) return finishLogin(s.nick || p.nick, s.token, p.deviceId, p.encKey, s.admin === true);
			if (s.status === 'denied') throw new Error('Вход отклонён на другом устройстве');
			if (s.status === 'expired') break;
		}
		if (info.pending === p) throw new Error('Вход не подтвердили вовремя, попробуй ещё раз');
	} catch (e) {
		if (info.pending === p) {
			info.pending = null;
			info.error = String((e && e.message) || e);
		}
	}
}

function cancelLogin() {
	info.pending = null;
	info.error = '';
	return status();
}

async function register(nick, password, repeat) {
	checkCreds(nick, password);
	if (password !== repeat) throw new Error('Пароли не совпадают');
	return enter('register', nick, password);
}

async function login(nick, password) {
	checkCreds(nick, password);
	return enter('login', nick, password);
}

async function logout() {
	if (acc) {
		try {
			await request('POST', '/api/account/logout', null, acc.token);
		} catch (e) { /* сервер недоступен: токен на устройстве всё равно удаляется */ }
	}
	acc = null;
	persist();
	info.error = '';
	info.last = 0;
	info.remoteTabs = [];
	info.twoFactor = false;
	info.admin = false;
	info.approvals = [];
	stopApprovals();
	return status();
}

// Вход в аккаунт для файла экспорта: свежий токен и ключ шифрования данных (вместе их кладут в файл, защищённый паролем)
async function exportAccount() {
	if (!acc) return null;
	const r = await request('POST', '/api/account/transfer', {}, acc.token);
	return { nick: acc.nick, token: r.token, encKey: acc.encKey.toString('base64') };
}

// Записывает вход из файла экспорта (вызывается при импорте, до перезапуска браузера); имя устройства задаётся при первом обращении к серверу
function writeImportedAccount(a) {
	if (!a || !NICK.test(a.nick || '') || typeof a.token !== 'string' || typeof a.encKey !== 'string') return false;
	acc = { nick: a.nick, token: a.token, deviceId: newDeviceId(), encKey: Buffer.from(a.encKey, 'base64'), kinds: {}, claim: true };
	persist();
	return true;
}

// Устройства аккаунта (входы через сайт не считаются)
async function devices() {
	if (!acc) throw new Error('Сначала войди в аккаунт');
	const r = await request('GET', '/api/account/devices', null, acc.token);
	info.twoFactor = r.twoFactor === true;
	return r.devices;
}

// Подтверждение входа на новом устройстве: включается и выключается на вошедшем устройстве
async function setTwoFactor(enabled) {
	if (!acc) throw new Error('Сначала войди в аккаунт');
	const r = await request('POST', '/api/account/twofactor', { enabled: enabled === true }, acc.token);
	info.twoFactor = r.twoFactor === true;
	if (info.twoFactor) startApprovals();
	return status();
}

// Входы на других устройствах, которые ждут «да» здесь (опрос только при включённом подтверждении)
async function pollApprovals() {
	if (!acc || !info.twoFactor) return;
	try {
		const r = await request('GET', '/api/account/approvals', null, acc.token);
		const list = Array.isArray(r.approvals) ? r.approvals : [];
		const fresh = list.filter((a) => !info.approvals.some((x) => x.id === a.id));
		info.approvals = list;
		if (fresh.length) onApprovals(fresh);
	} catch (e) {
		if (e.status === 401) {
			acc = null; // сессия закончилась
			persist();
			stopApprovals();
		}
	}
}

function startApprovals() {
	if (approvalTimer || !acc) return;
	approvalTimer = setInterval(() => pollApprovals(), APPROVALS_EVERY);
	approvalTimer.unref();
}

function stopApprovals() {
	clearInterval(approvalTimer);
	approvalTimer = null;
}

async function approve(id, allow) {
	if (!acc) throw new Error('Сначала войди в аккаунт');
	await request('POST', '/api/account/approve', { id: String(id), allow: allow === true }, acc.token);
	info.approvals = info.approvals.filter((a) => a.id !== String(id));
	return status();
}

async function removeDevice(id) {
	if (!acc) throw new Error('Сначала войди в аккаунт');
	await request('POST', '/api/account/device-remove', { id: String(id) }, acc.token);
	soon(1000); // запись этого устройства в списке вкладок уберётся при ближайшей синхронизации
	return devices();
}

// ---------- Синхронизация ----------

const local = {
	bookmarks: () => deps.store.syncBookmarksGet(),
	settings: () => deps.store.syncSettingsGet(),
	spaces: () => deps.spaces.get(),
};
const apply = {
	bookmarks: (data, mode) => deps.store.syncBookmarksApply(data, mode),
	settings: (data) => deps.store.syncSettingsApply(data),
	spaces: (data, mode) => deps.spaces.apply(data, mode),
};

async function push(kind, data, baseRev) {
	const r = await request('PUT', '/api/sync/' + kind, { baseRev, data: encrypt(data) }, acc.token);
	return r.rev;
}

// Закладки, пространства и настройки: снимок целиком
async function syncSnapshot(kind) {
	const st = acc.kinds[kind] || (acc.kinds[kind] = {});
	const remote = await request('GET', '/api/sync/' + kind, null, acc.token);
	if (typeof remote.admin === 'boolean') info.admin = remote.admin; // сервер сообщает, что аккаунт админский, при каждой синхронизации
	const remoteData = remote.rev ? decrypt(remote.data) : null;
	const changed = st.hash !== undefined && hashOf(local[kind]()) !== st.hash;
	if (changed && !st.at) st.at = Date.now();
	if (!st.rev) {
		// Первая синхронизация на этом устройстве
		if (remoteData) {
			apply[kind](remoteData, kind === 'settings' ? 'replace' : 'merge'); // закладки и пространства объединяются, настройки берутся из аккаунта
			if (kind !== 'settings') st.rev = await push(kind, local[kind](), remote.rev);
			else st.rev = remote.rev;
		} else {
			st.rev = await push(kind, local[kind](), 0);
		}
	} else if (remote.rev !== st.rev) {
		if (changed && remote.time < st.at) st.rev = await push(kind, local[kind](), remote.rev); // свежее изменение здесь
		else {
			apply[kind](remoteData, 'replace');
			st.rev = remote.rev;
		}
	} else if (changed) {
		st.rev = await push(kind, local[kind](), st.rev);
	}
	st.hash = hashOf(local[kind]());
	st.at = 0;
}

// Вкладки: у каждого устройства своя запись в общем списке; своя перезаписывается, чужие остаются как есть
async function syncTabs() {
	const mine = deps.tabs.get().slice(0, 200).map((t) => ({ url: String(t.url).slice(0, 2000), title: String(t.title || '').slice(0, 200), space: String(t.space || '').slice(0, 40) }));
	for (let attempt = 0; attempt < 3; attempt++) {
		const remote = await request('GET', '/api/sync/tabs', null, acc.token);
		const cur = remote.rev ? decrypt(remote.data) : null;
		const list = cur && cur.devices && typeof cur.devices === 'object' && !Array.isArray(cur.devices) ? cur.devices : {};
		const alive = new Set((await devices()).map((d) => d.deviceId).filter(Boolean));
		let dropped = false;
		for (const id of Object.keys(list)) {
			if (id !== acc.deviceId && !alive.has(id)) {
				delete list[id]; // устройство вышло из аккаунта
				dropped = true;
			}
		}
		info.remoteTabs = Object.entries(list).filter(([id]) => id !== acc.deviceId).map(([id, d]) => ({ id, name: String(d.name || ''), at: Number(d.at) || 0, tabs: Array.isArray(d.tabs) ? d.tabs : [] })).sort((a, b) => b.at - a.at);
		const me = list[acc.deviceId];
		if (!dropped && me && hashOf(me.tabs) === hashOf(mine)) return;
		list[acc.deviceId] = { name: deviceName(), at: Date.now(), tabs: mine };
		try {
			await push('tabs', { devices: list }, remote.rev);
			return;
		} catch (e) {
			if (e.status !== 409) throw e; // другое устройство записало раньше: читаем заново и повторяем
		}
	}
}

const canon = (list) => list.map((e) => (e.passkey === true ? { passkey: e.credentialId, signCount: e.signCount || 0 } : { origin: e.origin, username: e.username, password: e.password, updated: e.updated, ...(e.totpAt ? { totp: e.totp || '', totpAt: e.totpAt } : {}) })).sort((a, b) => String(a.passkey || a.origin + '\n' + a.username).localeCompare(String(b.passkey || b.origin + '\n' + b.username)));

// Пароли: слияние. Пока хранилище закрыто, ничего не делаем
async function syncPasswords() {
	if (!deps.vault.isUnlocked()) {
		info.passwords = 'locked';
		return;
	}
	info.passwords = '';
	const st = acc.kinds.passwords || (acc.kinds.passwords = {});
	const remote = await request('GET', '/api/sync/passwords', null, acc.token);
	const remoteList = remote.rev ? decrypt(remote.data) : [];
	deps.vault.merge(remoteList);
	const merged = canon(deps.vault.snapshot());
	if (!remote.rev || hashOf(merged) !== hashOf(canon(Array.isArray(remoteList) ? remoteList : []))) st.rev = await push('passwords', deps.vault.snapshot(), remote.rev);
	else st.rev = remote.rev;
}

async function run() {
	while (busy) await busy.catch(() => {}); // идущая проверка могла начаться до последних изменений: после неё запускаем свою
	if (!acc || deps.off()) return status();
	busy = (async () => {
		await null; // busy должен успеть получить значение до того, как заработает finally
		try {
			if (acc.claim) {
				await request('POST', '/api/account/device', { device: deviceName(), deviceId: acc.deviceId, os: deviceOs() }, acc.token); // вход пришёл из файла экспорта: это устройство теперь отдельное
				acc.claim = false;
				persist();
			}
			const was = info.twoFactor;
			try {
				await devices();
			} catch (e) {
				if (e.status === 401) throw e; // старый сервер без этого адреса: подтверждение просто не используется
			}
			// узнаём, включено ли подтверждение входа (его могли включить на другом устройстве)
			if (info.twoFactor && !was) startApprovals();
			for (const kind of KINDS) {
				if (!deps.settings()[FLAG[kind]]) continue;
				if (kind === 'passwords') await syncPasswords();
				else if (kind === 'tabs') await syncTabs();
				else await syncSnapshot(kind);
			}
			persist();
			info.error = '';
			info.last = Date.now();
		} catch (e) {
			if (e.status === 401) {
				acc = null; // сессия закончилась: нужно войти заново
				persist();
			}
			info.error = String((e && e.message) || e);
		} finally {
			busy = null;
		}
		return status();
	})();
	return busy;
}

// Вкладки меняются часто: записываем не чаще, чем раз в 20 секунд после последнего изменения
function touchTabs() {
	if (acc && deps && deps.settings().syncTabs) soon(20000);
}

const remoteTabs = () => info.remoteTabs;

function soon(ms = 5000) {
	if (!acc) return;
	clearTimeout(soonTimer);
	soonTimer = setTimeout(() => run().catch(() => {}), ms);
	soonTimer.unref();
}

// Предложить аддон: сервер создаёт pull request в репозитории аддонов
async function suggestAddon(body) {
	if (!acc) throw new Error('Чтобы предложить аддон, войди в аккаунт Problet (раздел «Синхронизация»)');
	const r = await request('POST', '/api/support/addon', body, acc.token);
	return { number: Number(r.number) || 0, url: /^https:\/\/github\.com\//.test(r.url || '') ? r.url : '' };
}

function status() {
	return { logged: !!acc, nick: acc ? acc.nick : '', last: info.last, error: info.error, busy: !!busy, passwords: info.passwords, twoFactor: !!acc && info.twoFactor, admin: !!acc && info.admin === true, approvals: acc ? info.approvals : [], pending: info.pending ? { nick: info.pending.nick, code: info.pending.code, expires: info.pending.expires } : null };
}

// d: { store, vault, spaces: { get, apply }, tabs: { get }, settings: () => настройки, off: () => безопасный режим }
function init(d) {
	deps = d;
	if (typeof d.onApprovals === 'function') onApprovals = d.onApprovals;
	load();
	if (acc) startApprovals();
	d.store.onChange((kind) => {
		if (kind === 'bookmarks' || kind === 'settings' || kind === 'spaces' || kind === 'all') soon();
	});
	timer = setInterval(() => run().catch(() => {}), EVERY);
	timer.unref();
	soon(15000);
}

module.exports = { authHeaders, nick, suggestAddon, cancelLogin, setTwoFactor, approve, siteUrl: url, exportAccount, writeImportedAccount, init, status, register, login, logout, run, soon, derive, hashOf, devices, removeDevice, touchTabs, remoteTabs };
