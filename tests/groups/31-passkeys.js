// Ключи доступа (passkeys): Problet сам аутентификатор. Страница создаёт ключ и входит им, подпись проверяется независимо (Node crypto),
// ключ лежит в хранилище паролей, закрытое хранилище и отмена не отдают ключей, повторное создание отклоняется
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const passkeys = require('../../passkeys');
const vault = require('../../vault');

const b64u = (s) => Buffer.from(s, 'base64url');

module.exports = {
	title: 'Ключи доступа: создание, вход, проверка подписи, хранилище',
	gui: true,
	async run(t) {
		// Чистая часть: проверка запросов
		const err = (fn) => { try { fn(); return ''; } catch (e) { return e.passkey || 'other'; } };
		t.check('http не на localhost отклоняется', err(() => passkeys.parseGet('http://example.com', { challenge: 'AA' })) === 'SecurityError');
		t.check('чужой домен ключа отклоняется', err(() => passkeys.parseGet('https://a.example.com', { challenge: 'AA', rpId: 'evil.com' })) === 'SecurityError');
		t.check('домен верхнего уровня отклоняется', err(() => passkeys.parseGet('https://a.example.com', { challenge: 'AA', rpId: 'com' })) === 'SecurityError');
		t.check('родительский домен разрешён', passkeys.parseGet('https://a.example.com', { challenge: 'AA', rpId: 'example.com' }).rpId === 'example.com');
		t.check('без rpId берётся хост страницы', passkeys.parseGet('https://a.example.com', { challenge: 'AA' }).rpId === 'a.example.com');
		t.check('без ES256 создать нельзя', err(() => passkeys.parseCreate('https://a.example.com', { challenge: 'AA', rp: { name: 'x' }, user: { id: 'AA', name: 'u' }, pubKeyCredParams: [{ type: 'public-key', alg: -257 }] })) === 'NotSupportedError');

		// Хранилище: ключи переживают запирание, без ключей формат файла прежний (массив), слияние добавляет ключи и не уменьшает счётчик
		const vdir = path.join(t.dir, 'vault');
		fs.mkdirSync(vdir, { recursive: true });
		vault.init(vdir);
		vault.create('master12345');
		vault.add({ origin: 'https://a.example', username: 'u', password: 'p' });
		const req = passkeys.parseCreate('https://a.example', { challenge: 'AA', rp: { name: 'A' }, user: { id: 'AQID', name: 'u' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] });
		const made0 = passkeys.create(req);
		vault.passkeyAdd(made0.entry);
		vault.lock();
		vault.unlock('master12345');
		t.check('ключ и пароль переживают запирание', vault.passkeysFor('a.example').length === 1 && vault.list().length === 1);
		const snap = vault.snapshot();
		t.check('в снимке для аккаунта есть ключ с пометкой', snap.filter((e) => e.passkey === true).length === 1 && snap.length === 2);
		vault.passkeyUsed(made0.entry.credentialId, 5);
		vault.merge([{ ...made0.entry, passkey: true, signCount: 3 }]);
		t.check('слияние не уменьшает счётчик входов', vault.passkeysFor('a.example')[0].signCount === 5);
		const madeA = passkeys.create(req);
		const ad0 = Buffer.from(madeA.response.authenticatorData, 'base64url');
		t.check('у ключа свой AAGUID, а не нулевой (иначе Google считает его ключом iCloud)', !ad0.subarray(37, 53).equals(Buffer.alloc(16)), ad0.subarray(37, 53).toString('hex'));
		const other = passkeys.create(req).entry;
		t.check('слияние добавляет новый ключ из аккаунта', vault.merge([{ ...other, passkey: true }]) === true && vault.passkeysFor('a.example').length === 2);
		vault.passkeyRemove(other.credentialId);
		t.check('удаление убирает ключ', vault.passkeysFor('a.example').length === 1);
		vault.lock();

		const port = new URL(t.server.base).port;
		const site = 'http://localhost:' + port;
		const b = await t.browser({ env: { ...t.env, PROBLET_TEST_PASSKEY: '0' } }); // окно подтверждения в проверках отвечает «да» первой кнопкой
		await b.go('problet://passwords/', 1200);
		await b.fe(`w.problet.pwCreate('master12345')`);
		await b.go(site + '/a', 1500);
		const pg = await b.page((u) => u.startsWith(site + '/a'));
		t.check('страница на localhost открылась', !!pg);
		const ev = (code) => pg.ev(code);
		t.check('сайт видит платформенный ключ доступа', (await ev(`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`)) === true);

		// Создание
		const challenge = crypto.randomBytes(32).toString('base64url');
		const made = await ev(`(async () => {
			const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
			const c = await navigator.credentials.create({ publicKey: { rp: { name: 'Тест' }, user: { id: new Uint8Array([1, 2, 3, 4]), name: 'kot', displayName: 'Кот' }, challenge: Uint8Array.from(atob(${JSON.stringify(challenge)}.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } });
			return { id: c.id, rawId: b64(c.rawId), type: c.type, inst: c instanceof PublicKeyCredential, att: c.response instanceof AuthenticatorAttestationResponse, client: b64(c.response.clientDataJSON), obj: b64(c.response.attestationObject), pub: b64(c.response.getPublicKey()), alg: c.response.getPublicKeyAlgorithm(), json: JSON.stringify(c.toJSON()).length > 50 };
		})().catch((e) => ({ error: e.name + ': ' + e.message }))`);
		t.check('создание ключа вернуло учётные данные', made && !made.error && made.type === 'public-key' && made.id === made.rawId && made.inst && made.att && made.alg === -7 && made.json, made);
		if (!made || made.error) return;
		const client = JSON.parse(b64u(made.client).toString('utf8'));
		t.check('clientDataJSON: тип, вызов и адрес страницы', client.type === 'webauthn.create' && client.challenge === challenge && client.origin === site, client);
		const obj = b64u(made.obj);
		const at = obj.indexOf(Buffer.from('authData')) + 8; // за именем идёт заголовок байтовой строки
		const lenByte = obj[at];
		const authStart = lenByte === 0x58 ? at + 2 : at + 3;
		const data = obj.subarray(authStart);
		t.check('authData: хеш домена и флаги', data.subarray(0, 32).equals(crypto.createHash('sha256').update('localhost').digest()) && (data[32] & 0x45) === 0x45, data[32]);
		t.check('идентификатор ключа внутри authData совпадает', data.subarray(55, 55 + 32).equals(b64u(made.rawId)));
		const pub = crypto.createPublicKey({ key: b64u(made.pub), format: 'der', type: 'spki' });

		// Ключ лежит в хранилище, закрытый ключ наружу не отдаётся (список смотрим из внутренней вкладки)
		await b.newTab('problet://passwords/');
		await t.sleep(1200);
		const list = await b.fe(`w.problet.passkeyList()`);
		t.check('ключ виден в списке хранилища без закрытой части', list.length === 1 && list[0].rpId === 'localhost' && list[0].userName === 'kot' && !('key' in list[0]), list);

		// Вход и проверка подписи
		const challenge2 = crypto.randomBytes(32).toString('base64url');
		const got = await ev(`(async () => {
			const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
			const c = await navigator.credentials.get({ publicKey: { challenge: Uint8Array.from(atob(${JSON.stringify(challenge2)}.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0)) } });
			return { id: c.id, asr: c.response instanceof AuthenticatorAssertionResponse, ad: b64(c.response.authenticatorData), client: b64(c.response.clientDataJSON), sig: b64(c.response.signature), user: b64(c.response.userHandle) };
		})().catch((e) => ({ error: e.name + ': ' + e.message }))`);
		t.check('вход ключом вернул подпись', got && !got.error && got.id === made.id && got.asr && got.user === 'AQIDBA', got);
		if (!got || got.error) return;
		const signed = Buffer.concat([b64u(got.ad), crypto.createHash('sha256').update(b64u(got.client)).digest()]);
		t.check('подпись входа проверяется открытым ключом', crypto.verify('sha256', signed, pub, b64u(got.sig)));
		t.check('счётчик входов вырос', b64u(got.ad).readUInt32BE(33) === 1);
		const client2 = JSON.parse(b64u(got.client).toString('utf8'));
		t.check('clientDataJSON входа: тип и вызов', client2.type === 'webauthn.get' && client2.challenge === challenge2, client2);

		// Повторное создание того же ключа отклоняется, если сайт перечислил уже имеющийся
		const dup = await ev(`navigator.credentials.create({ publicKey: { rp: { name: 'Тест' }, user: { id: new Uint8Array([1, 2, 3, 4]), name: 'kot', displayName: 'Кот' }, challenge: new Uint8Array(32), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [{ type: 'public-key', id: Uint8Array.from(atob(${JSON.stringify(made.rawId.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice(0, (4 - made.rawId.length % 4) % 4))}), (x) => x.charCodeAt(0)) }] } }).then(() => 'создан', (e) => e.name)`);
		t.check('уже имеющийся ключ: InvalidStateError', dup === 'InvalidStateError', dup);

		// Запрос и разбор ответа, как на GitHub: @github/webauthn-json в строгом режиме дописывает в ответ toJSON, clientExtensionResults и transports.
		// Списка имеющихся ключей в запросе нет, хотя в хранилище уже лежит ключ того же пользователя (остался от неудачной попытки)
		const gh = await ev(`(async () => {
			'use strict';
			const c = await navigator.credentials.create({ publicKey: { rp: { name: 'GitHub', id: 'localhost' }, user: { id: new Uint8Array([1, 2, 3, 4]), name: 'kot', displayName: 'kot' }, challenge: new Uint8Array(32), pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 60000, excludeCredentials: [], authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, attestation: 'none', extensions: { credProps: true } } });
			const own = JSON.stringify(c);
			c.toJSON = () => {
				c.clientExtensionResults = c.getClientExtensionResults();
				c.response.transports = c.response.getTransports();
				return { id: c.id, clientExtensionResults: c.clientExtensionResults, transports: c.response.transports };
			};
			const g = await navigator.credentials.get({ publicKey: { rpId: 'localhost', challenge: new Uint8Array(32), allowCredentials: [{ type: 'public-key', id: c.rawId }] } });
			g.toJSON = () => ({ id: g.id });
			return { id: c.id, json: JSON.parse(JSON.stringify(c)), own: JSON.parse(own), get: JSON.parse(JSON.stringify(g)) };
		})().catch((e) => ({ error: e.name + ': ' + e.message }))`);
		t.check('запрос как у GitHub: ключ создаётся поверх оставшегося, сайт может заменить toJSON', gh && !gh.error && gh.id !== made.id && gh.json.id === gh.id && gh.json.transports.includes('internal'), gh);
		if (!gh || gh.error) return;
		t.check('сайт просил credProps: ответ говорит, что ключ сохранён', gh.json.clientExtensionResults.credProps.rk === true && gh.own.clientExtensionResults.credProps.rk === true, gh);
		t.check('вход: сайт тоже может заменить toJSON', gh.get.id === gh.id, gh.get);
		const after = await b.fe(`w.problet.passkeyList()`);
		t.check('новый ключ заменил прежний ключ того же пользователя', after.length === 1 && after[0].id === gh.id, after);
		const caps = await ev(`PublicKeyCredential.getClientCapabilities()`);
		t.check('возможности: платформенный ключ есть, подсказки в поле логина нет', caps.userVerifyingPlatformAuthenticator === true && caps.passkeyPlatformAuthenticator === true && caps.conditionalGet === false && caps['extension:credProps'] === true && caps['extension:prf'] === false, caps);
		const foreign = await ev(`(async () => {
			const f = document.createElement('iframe');
			document.body.append(f);
			const challenge = new f.contentWindow.ArrayBuffer(16);
			new Uint8Array(challenge).fill(7);
			const c = await navigator.credentials.get({ publicKey: { challenge } });
			return JSON.parse(new TextDecoder().decode(c.response.clientDataJSON)).challenge;
		})().catch((e) => e.name + ': ' + e.message)`);
		t.check('вызов из буфера другого окна подписывается целиком', foreign === Buffer.alloc(16, 7).toString('base64url'), foreign);

		// Чужой домен ключа
		const evil = await ev(`navigator.credentials.get({ publicKey: { rpId: 'example.org', challenge: new Uint8Array(32) } }).then(() => 'вошёл', (e) => e.name)`);
		t.check('домен не со страницы: SecurityError', evil === 'SecurityError', evil);

		// Запертое хранилище не отдаёт ключей
		await b.fe(`w.problet.pwLock()`);
		const locked = await ev(`navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32) } }).then(() => 'вошёл', (e) => e.name)`);
		t.check('запертое хранилище: NotAllowedError', locked === 'NotAllowedError', locked);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
