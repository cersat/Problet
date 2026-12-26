// Одноразовые коды 2FA по времени (TOTP, RFC 6238). Код считается на этом компьютере из секрета, который сайт показывает при включении 2FA.
// Секрет хранится строкой: просто ключ в Base32, а если у сайта не обычные параметры (SHA-1, 6 цифр, 30 секунд) — ссылка otpauth://
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'];
const MAX_LEN = 1000;

function decodeBase32(s) {
	let bits = 0;
	let value = 0;
	const out = [];
	for (const c of s) {
		value = (value << 5) | ALPHABET.indexOf(c);
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			out.push((value >>> bits) & 255);
			value &= (1 << bits) - 1;
		}
	}
	return Buffer.from(out);
}

// Ключ, как его показывают сайты: с пробелами, дефисами, строчными буквами и «=» в конце
function cleanSecret(raw) {
	const s = String(raw || '').replace(/[\s-]+/g, '').replace(/=+$/, '').toUpperCase();
	if (!s || [...s].some((c) => !ALPHABET.includes(c)) || !decodeBase32(s).length) throw new Error('Ключ 2FA не подходит: нужны буквы A–Z и цифры 2–7 или ссылка otpauth://');
	return s;
}

// Строка от человека или из файла → { secret, algorithm, digits, period }
function parse(input) {
	const text = String(input || '').trim();
	if (text.length > MAX_LEN) throw new Error('Ключ 2FA слишком длинный');
	if (!/^otpauth:/i.test(text)) return { secret: cleanSecret(text), algorithm: 'SHA1', digits: 6, period: 30 };
	let u;
	try {
		u = new URL(text);
	} catch (e) {
		throw new Error('Ссылка otpauth:// записана с ошибкой');
	}
	// В Node у «необычных» схем otpauth://totp/… тип лежит в host
	if (u.host.toLowerCase() !== 'totp') throw new Error('Поддерживаются только коды по времени (otpauth://totp)');
	const algorithm = (u.searchParams.get('algorithm') || 'SHA1').toUpperCase().replace('-', '');
	const digits = Number(u.searchParams.get('digits') || 6);
	const period = Number(u.searchParams.get('period') || 30);
	if (!ALGORITHMS.includes(algorithm)) throw new Error('Неизвестный алгоритм кода 2FA');
	if (!Number.isInteger(digits) || digits < 6 || digits > 8 || !Number.isInteger(period) || period < 5 || period > 300) throw new Error('Ссылка otpauth:// записана с ошибкой');
	return { secret: cleanSecret(u.searchParams.get('secret')), algorithm, digits, period };
}

function uri(p, label) {
	const q = 'secret=' + p.secret + (p.algorithm !== 'SHA1' ? '&algorithm=' + p.algorithm : '') + (p.digits !== 6 ? '&digits=' + p.digits : '') + (p.period !== 30 ? '&period=' + p.period : '');
	return 'otpauth://totp/' + encodeURIComponent(label || '') + '?' + q;
}

// Вид для хранения. Пустая строка — кода нет
function normalize(input) {
	if (!String(input || '').trim()) return '';
	const p = parse(input);
	return p.algorithm === 'SHA1' && p.digits === 6 && p.period === 30 ? p.secret : uri(p);
}

// Ссылка для выгрузки: её понимают другие менеджеры паролей. label — «сайт:логин»
const toUri = (stored, label) => uri(parse(stored), label);

// Код на момент now (мс): { code, until, period } — until: когда он сменится, period: сколько живёт
function codeAt(stored, now = Date.now()) {
	const p = parse(stored);
	const step = Math.floor(now / 1000 / p.period);
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(step));
	const mac = crypto.createHmac(p.algorithm.toLowerCase(), decodeBase32(p.secret)).update(counter).digest();
	const at = mac[mac.length - 1] & 15;
	const n = (mac.readUInt32BE(at) & 0x7fffffff) % 10 ** p.digits;
	return { code: String(n).padStart(p.digits, '0'), until: (step + 1) * p.period * 1000, period: p.period * 1000 };
}

module.exports = { parse, normalize, toUri, codeAt };
