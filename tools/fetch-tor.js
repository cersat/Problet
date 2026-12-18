// Кладёт Tor Expert Bundle (официальная сборка tor от Tor Project) в tor-bin/<архитектура>/ для установщиков Problet.
// Запуск: node tools/fetch-tor.js [x64] [arm64] [--platform linux|win32|darwin] [--version 15.0.3]
// Без архитектур — та, на которой запущен скрипт. Версия по умолчанию — последняя стабильная Tor Browser на dist.torproject.org.
// Архив сверяется с sha256 из списка сумм той же версии. В папку попадают tor с библиотеками и файлы geoip, больше ничего.
// electron-builder кладёт tor-bin/${arch} в resources/tor (package.json, build.extraResources); tor.js ищет его там.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const BASE = process.env.TOR_DIST || 'https://dist.torproject.org/torbrowser/'; // TOR_DIST — зеркало с той же раскладкой
const root = path.join(__dirname, '..');

// Имена платформ в названиях архивов Tor Project
const NAMES = {
	'linux-x64': 'linux-x86_64',
	'linux-ia32': 'linux-i686',
	'linux-arm64': 'linux-aarch64',
	'win32-x64': 'windows-x86_64',
	'win32-ia32': 'windows-i686',
	'darwin-x64': 'macos-x86_64',
	'darwin-arm64': 'macos-aarch64',
};

function args() {
	const out = { platform: process.platform, version: process.env.TOR_VERSION || '', arches: [] };
	const a = process.argv.slice(2);
	for (let i = 0; i < a.length; i++) {
		if (a[i] === '--platform') out.platform = a[++i];
		else if (a[i] === '--version') out.version = a[++i];
		else out.arches.push(a[i]);
	}
	if (!out.arches.length) out.arches.push(process.arch);
	return out;
}

async function get(url, binary) {
	let last;
	for (let i = 0; i < 4; i++) {
		try {
			const res = await fetch(url, { redirect: 'follow' });
			if (res.status === 404) return null;
			if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
			return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
		} catch (e) {
			last = e;
			await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
		}
	}
	throw last;
}

// 15.0.3 > 15.0.10? Нет: сравниваем по числам
const cmp = (a, b) => {
	const x = a.split('.').map(Number);
	const y = b.split('.').map(Number);
	for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
	return 0;
};

// Суммы версии: «хеш  имя файла» построчно
async function sums(version) {
	const text = await get(BASE + version + '/sha256sums-signed-build.txt');
	if (!text) return null;
	const map = new Map();
	for (const line of text.split('\n')) {
		const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
		if (m) map.set(m[2], m[1]);
	}
	return map;
}

// Последняя стабильная версия (без «a» — альфы), в которой есть все нужные архивы
async function pickVersion(names) {
	const index = await get(BASE);
	if (!index) throw new Error('Список версий Tor Browser недоступен');
	const versions = [...new Set([...index.matchAll(/href="(\d+(?:\.\d+)+)\/"/g)].map((m) => m[1]))].sort(cmp).reverse();
	for (const v of versions.slice(0, 6)) {
		const s = await sums(v);
		if (s && names.some((n) => s.has(file(n, v)))) return { version: v, sums: s };
	}
	throw new Error('Не нашлась версия с архивами ' + names.join(', '));
}

const file = (name, version) => 'tor-expert-bundle-' + name + '-' + version + '.tar.gz';

// Все файлы папки, включая вложенные
function walk(dir) {
	const out = [];
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) out.push(...walk(p));
		else out.push(p);
	}
	return out;
}

async function main() {
	const opt = args();
	const wanted = opt.arches.map((arch) => ({ arch, name: NAMES[opt.platform + '-' + arch] }));
	for (const w of wanted) if (!w.name) throw new Error('Tor Project не собирает tor для ' + opt.platform + '-' + w.arch);
	let version = opt.version;
	let sumMap;
	if (version) sumMap = await sums(version);
	else ({ version, sums: sumMap } = await pickVersion(wanted.map((w) => w.name)));
	if (!sumMap) throw new Error('Нет списка сумм для версии ' + version);
	console.log('Tor Browser ' + version);
	let failed = 0;
	for (const w of wanted) {
		const dest = path.join(root, 'tor-bin', w.arch);
		fs.rmSync(dest, { recursive: true, force: true });
		const name = file(w.name, version);
		const expected = sumMap.get(name);
		if (!expected) {
			console.error(name + ': такого архива в версии ' + version + ' нет, установщик для ' + w.arch + ' будет без tor');
			failed++;
			continue;
		}
		const data = await get(BASE + version + '/' + name, true);
		if (!data) throw new Error(name + ': архив не найден');
		const got = crypto.createHash('sha256').update(data).digest('hex');
		if (got !== expected) throw new Error(name + ': sha256 не совпала (' + got + ' вместо ' + expected + ')');
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'problet-tor-'));
		try {
			const archive = path.join(tmp, name);
			fs.writeFileSync(archive, data);
			const out = path.join(tmp, 'x');
			fs.mkdirSync(out);
			execFileSync('tar', ['-xzf', archive, '-C', out], { stdio: 'inherit' });
			const torDir = path.join(out, 'tor');
			const exe = opt.platform === 'win32' ? 'tor.exe' : 'tor';
			if (!fs.existsSync(path.join(torDir, exe))) throw new Error(name + ': внутри нет tor/' + exe);
			fs.mkdirSync(dest, { recursive: true });
			// tor и его библиотеки; транспорты для мостов Problet не использует
			for (const e of fs.readdirSync(torDir, { withFileTypes: true })) {
				if (e.isFile()) fs.copyFileSync(path.join(torDir, e.name), path.join(dest, e.name));
			}
			for (const f of walk(out)) if (/^geoip6?$/.test(path.basename(f))) fs.copyFileSync(f, path.join(dest, path.basename(f)));
			if (opt.platform !== 'win32') fs.chmodSync(path.join(dest, exe), 0o755);
			fs.writeFileSync(path.join(dest, 'VERSION'), 'Tor Expert Bundle из Tor Browser ' + version + '\n' + name + '\nsha256 ' + got + '\n');
			console.log(w.arch + ': ' + fs.readdirSync(dest).join(', '));
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	}
	if (failed) process.exitCode = 1;
}

main().catch((e) => {
	console.error(e.message || e);
	process.exit(1);
});
