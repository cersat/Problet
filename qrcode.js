'use strict';
// QR-код (ISO/IEC 18004) без внешних сервисов: байтовый режим (UTF-8), версии 1–40, маска по штрафным очкам.
// Устройство по мотивам библиотеки qrcodegen Project Nayuki (MIT)

// Строки таблиц: L, M, Q, H; биты уровня в формате: L=1, M=0, Q=3, H=2
const LEVELS = { L: [0, 1], M: [1, 0], Q: [2, 3], H: [3, 2] };
const ECC_PER_BLOCK = [
	[-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
	[-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
	[-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
	[-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const BLOCKS = [
	[-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
	[-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
	[-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
	[-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const bit = (x, i) => ((x >>> i) & 1) !== 0;

function rawModules(ver) {
	let n = (16 * ver + 128) * ver + 64;
	if (ver >= 2) {
		const align = Math.floor(ver / 7) + 2;
		n -= (25 * align - 10) * align - 55;
		if (ver >= 7) n -= 36;
	}
	return n;
}
const dataCodewords = (ver, row) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[row][ver] * BLOCKS[row][ver];

// Рида — Соломона над GF(2^8) с многочленом 0x11D
function gfMul(x, y) {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z;
}
function rsDivisor(degree) {
	const r = new Array(degree).fill(0);
	r[degree - 1] = 1;
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < r.length; j++) {
			r[j] = gfMul(r[j], root);
			if (j + 1 < r.length) r[j] ^= r[j + 1];
		}
		root = gfMul(root, 2);
	}
	return r;
}
function rsRemainder(data, div) {
	const r = div.map(() => 0);
	for (const b of data) {
		const f = b ^ r.shift();
		r.push(0);
		for (let i = 0; i < div.length; i++) r[i] ^= gfMul(div[i], f);
	}
	return r;
}

function alignPositions(ver) {
	if (ver === 1) return [];
	const n = Math.floor(ver / 7) + 2;
	const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
	const out = [6];
	for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
	return out;
}

const MASKS = [
	(x, y) => (x + y) % 2 === 0,
	(x, y) => y % 2 === 0,
	(x) => x % 3 === 0,
	(x, y) => (x + y) % 3 === 0,
	(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
	(x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
	(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
	(x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// Штраф маски: длинные ряды одного цвета, квадраты 2×2, узоры как у поисковых меток, перекос тёмного и светлого
function penalty(m) {
	const n = m.length;
	let p = 0;
	const line = (get) => {
		let run = 1;
		const cells = [];
		for (let i = 0; i < n; i++) cells.push(get(i));
		for (let i = 1; i <= n; i++) {
			if (i < n && cells[i] === cells[i - 1]) run++;
			else {
				if (run >= 5) p += 3 + run - 5;
				run = 1;
			}
		}
		const s = cells.map((c) => (c ? '1' : '0')).join('');
		for (const pat of ['10111010000', '00001011101']) for (let i = s.indexOf(pat); i >= 0; i = s.indexOf(pat, i + 1)) p += 40;
	};
	for (let y = 0; y < n; y++) line((x) => m[y][x]);
	for (let x = 0; x < n; x++) line((y) => m[y][x]);
	for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
	let dark = 0;
	for (const row of m) for (const c of row) if (c) dark++;
	const total = n * n;
	p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
	return p;
}

// text — строка; level — L, M, Q или H. Возвращает { version, size, modules } (modules[y][x] — тёмный ли модуль), или null, если не помещается
function encode(text, level = 'M') {
	const [row, fmtBits] = LEVELS[level] || LEVELS.M;
	const bytes = [...new TextEncoder().encode(String(text))];
	let ver = 1;
	for (; ver <= 40; ver++) if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver, row) * 8) break;
	if (ver > 40) return null;
	const cap = dataCodewords(ver, row) * 8;

	// Данные: режим «байты», длина, сами байты, конец и заполнение
	const bits = [];
	const push = (v, len) => {
		for (let i = len - 1; i >= 0; i--) bits.push((v >>> i) & 1);
	};
	push(4, 4);
	push(bytes.length, ver < 10 ? 8 : 16);
	for (const b of bytes) push(b, 8);
	push(0, Math.min(4, cap - bits.length));
	push(0, (8 - (bits.length % 8)) % 8);
	for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) push(pad, 8);
	const data = [];
	for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

	// Блоки с кодами исправления и чередование
	const nBlocks = BLOCKS[row][ver];
	const eccLen = ECC_PER_BLOCK[row][ver];
	const raw = Math.floor(rawModules(ver) / 8);
	const nShort = nBlocks - (raw % nBlocks);
	const shortLen = Math.floor(raw / nBlocks);
	const div = rsDivisor(eccLen);
	const blocks = [];
	for (let i = 0, k = 0; i < nBlocks; i++) {
		const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
		k += dat.length;
		const ecc = rsRemainder(dat, div);
		if (i < nShort) dat.push(0);
		blocks.push(dat.concat(ecc));
	}
	const words = [];
	for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => {
		if (i !== shortLen - eccLen || j >= nShort) words.push(b[i]);
	});

	// Служебные узоры
	const size = ver * 4 + 17;
	const m = Array.from({ length: size }, () => new Array(size).fill(false));
	const fn = Array.from({ length: size }, () => new Array(size).fill(false));
	const set = (x, y, dark) => {
		m[y][x] = dark;
		fn[y][x] = true;
	};
	for (let i = 0; i < size; i++) {
		set(6, i, i % 2 === 0);
		set(i, 6, i % 2 === 0);
	}
	for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
		for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
			const d = Math.max(Math.abs(dx), Math.abs(dy));
			const x = cx + dx;
			const y = cy + dy;
			if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
		}
	}
	const al = alignPositions(ver);
	for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
		if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
		for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
	}
	const drawFormat = (mask) => {
		const d = (fmtBits << 3) | mask;
		let r = d;
		for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
		const b = ((d << 10) | r) ^ 0x5412;
		for (let i = 0; i <= 5; i++) set(8, i, bit(b, i));
		set(8, 7, bit(b, 6));
		set(8, 8, bit(b, 7));
		set(7, 8, bit(b, 8));
		for (let i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
		for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(b, i));
		for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(b, i));
		set(8, size - 8, true);
	};
	drawFormat(0);
	if (ver >= 7) {
		let r = ver;
		for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
		const b = (ver << 12) | r;
		for (let i = 0; i < 18; i++) {
			const a = size - 11 + (i % 3);
			const c = Math.floor(i / 3);
			set(a, c, bit(b, i));
			set(c, a, bit(b, i));
		}
	}

	// Данные змейкой снизу вверх по парам столбцов
	let i = 0;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
			const x = right - j;
			const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
			if (!fn[y][x] && i < words.length * 8) {
				m[y][x] = bit(words[i >>> 3], 7 - (i & 7));
				i++;
			}
		}
	}

	const applyMask = (k) => {
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[k](x, y)) m[y][x] = !m[y][x];
	};
	let best = 0;
	let bestScore = Infinity;
	for (let k = 0; k < 8; k++) {
		applyMask(k);
		drawFormat(k);
		const s = penalty(m);
		if (s < bestScore) {
			best = k;
			bestScore = s;
		}
		applyMask(k);
	}
	applyMask(best);
	drawFormat(best);
	return { version: ver, size, modules: m };
}

// Картинка SVG: тёмные модули на белом поле с отступом border модулей (сканеру нужен светлый край)
function toSvg(qr, border = 4) {
	const n = qr.size + border * 2;
	let d = '';
	for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.modules[y][x]) d += 'M' + (x + border) + ' ' + (y + border) + 'h1v1h-1z';
	return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges"><rect width="' + n + '" height="' + n + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}

module.exports = { encode, toSvg };
