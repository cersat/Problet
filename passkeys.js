// Ключи доступа (passkeys, WebAuthn): программный аутентификатор Problet. Ключи ES256 лежат в зашифрованном хранилище паролей.
// Здесь только протокол: проверка запроса, сборка ответов сайту и подпись. Окна подтверждения, хранилище и IPC — в main.js и vault.js
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();

class PasskeyError extends Error {
	constructor(name, message) {
		super(message);
		this.passkey = name; // имя DOMException, которое получит страница: NotAllowedError, InvalidStateError, SecurityError, NotSupportedError
	}
}

// ---------- Минимальный CBOR: целые, байты, текст, словари ----------

function head(major, n) {
	if (n < 24) return Buffer.from([(major << 5) | n]);
	if (n < 256) return Buffer.from([(major << 5) | 24, n]);
	if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
	const b = Buffer.alloc(5);
	b[0] = (major << 5) | 26;
	b.writeUInt32BE(n, 1);
	return b;
}
function cbor(v) {
	if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
	if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
	if (typeof v === 'string') {
		const b = Buffer.from(v, 'utf8');
		return Buffer.concat([head(3, b.length), b]);
	}
	if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
	throw new Error('CBOR: такой тип не нужен');
}

// ---------- Проверка запроса ----------

// Адрес страницы, на которой разрешены ключи: https или локальный http (так же, как «безопасный контекст»)
function checkOrigin(origin) {
	let u;
	try {
		u = new URL(origin);
	} catch (e) {
		throw new PasskeyError('SecurityError', 'Неверный адрес страницы');
	}
	const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost');
	if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new PasskeyError('SecurityError', 'Ключи доступа работают только на https');
	return u;
}

// rpId — это домен страницы или его родитель (не «com»): иначе сайт мог бы выдавать себя за чужой
function rpIdFor(u, requested) {
	const host = u.hostname;
	if (requested === undefined || requested === null || requested === '') return host;
	const rp = String(requested).toLowerCase();
	const ok = rp === host || (host.endsWith('.' + rp) && rp.includes('.') && !/^[\d.]+$/.test(rp) && !rp.includes(':'));
	if (!ok) throw new PasskeyError('SecurityError', 'Домен ключа не подходит к странице');
	return rp;
}

const idList = (list) => (Array.isArray(list) ? list.filter((c) => c && c.type === 'public-key' && typeof c.id === 'string').map((c) => c.id) : []);

// options — publicKey от страницы, где все буферы уже переведены в base64url. Возвращает то, что нужно для ответа
function parseCreate(origin, options) {
	const u = checkOrigin(origin);
	if (!options || typeof options.challenge !== 'string' || !options.user || typeof options.user.id !== 'string' || !options.rp) throw new PasskeyError('NotSupportedError', 'Неполный запрос на создание ключа');
	const rpId = rpIdFor(u, options.rp.id);
	const algs = Array.isArray(options.pubKeyCredParams) ? options.pubKeyCredParams.map((p) => p && p.alg) : [];
	if (algs.length && !algs.includes(-7)) throw new PasskeyError('NotSupportedError', 'Поддерживается только ES256');
	const sel = options.authenticatorSelection || {};
	if (sel.authenticatorAttachment === 'cross-platform') throw new PasskeyError('NotAllowedError', 'Нужен внешний ключ, а Problet хранит ключи сам');
	return {
		origin: u.origin,
		rpId,
		rpName: String(options.rp.name || rpId).slice(0, 200),
		userId: options.user.id,
		userName: String(options.user.name || '').slice(0, 300),
		displayName: String(options.user.displayName || '').slice(0, 300),
		challenge: options.challenge,
		exclude: idList(options.excludeCredentials),
	};
}

function parseGet(origin, options) {
	const u = checkOrigin(origin);
	if (!options || typeof options.challenge !== 'string') throw new PasskeyError('NotSupportedError', 'Неполный запрос на вход');
	return { origin: u.origin, rpId: rpIdFor(u, options.rpId), challenge: options.challenge, allow: idList(options.allowCredentials) };
}

// ---------- Ответы ----------

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08; // ключ можно перенести на другое устройство
const FLAG_BS = 0x10; // и он уже хранится в аккаунте/хранилище
const FLAG_AT = 0x40;
// Собственный AAGUID Problet. С нулевым Google (и не только он) считает, что ключ создан в iCloud Keychain, потому что у Apple он нулевой
const AAGUID = Buffer.from('4fa1ee51c2ef4a8bb2f1f266197a6d30', 'hex');

function clientData(type, req) {
	return Buffer.from(JSON.stringify({ type, challenge: req.challenge, origin: req.origin, crossOrigin: false }), 'utf8');
}

function coseKey(publicKey) {
	const jwk = publicKey.export({ format: 'jwk' });
	return cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, fromB64u(jwk.x)], [-3, fromB64u(jwk.y)]]));
}

// Новый ключ: возвращает запись для хранилища и ответ странице
function create(req) {
	const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const credentialId = crypto.randomBytes(32);
	const cose = coseKey(publicKey);
	const counter = Buffer.alloc(4);
	const idLen = Buffer.alloc(2);
	idLen.writeUInt16BE(credentialId.length);
	const authData = Buffer.concat([sha256(req.rpId), Buffer.from([FLAG_UP | FLAG_UV | FLAG_BE | FLAG_BS | FLAG_AT]), counter, AAGUID, idLen, credentialId, cose]);
	const attestation = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
	const now = Date.now();
	return {
		entry: { credentialId: b64u(credentialId), rpId: req.rpId, rpName: req.rpName, userId: req.userId, userName: req.userName, displayName: req.displayName, key: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), signCount: 0, created: now, updated: now },
		response: {
			id: b64u(credentialId),
			clientDataJSON: b64u(clientData('webauthn.create', req)),
			attestationObject: b64u(attestation),
			authenticatorData: b64u(authData),
			publicKey: b64u(publicKey.export({ format: 'der', type: 'spki' })),
			publicKeyAlgorithm: -7,
			transports: ['internal', 'hybrid'],
		},
	};
}

// Вход: подпись запроса сохранённым ключом. entry.signCount растёт на единицу при каждом входе
function assert(req, entry) {
	const signCount = (Number(entry.signCount) || 0) + 1;
	const counter = Buffer.alloc(4);
	counter.writeUInt32BE(signCount >>> 0);
	const authData = Buffer.concat([sha256(entry.rpId), Buffer.from([FLAG_UP | FLAG_UV | FLAG_BE | FLAG_BS]), counter]);
	const data = clientData('webauthn.get', req);
	const key = crypto.createPrivateKey({ key: Buffer.from(entry.key, 'base64'), format: 'der', type: 'pkcs8' });
	const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(data)]), key);
	return {
		signCount,
		response: { id: entry.credentialId, clientDataJSON: b64u(data), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: entry.userId || null },
	};
}

module.exports = { PasskeyError, parseCreate, parseGet, create, assert, cbor, b64u, fromB64u, sha256 };
