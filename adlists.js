// Внешние списки блокировки: адреса задаются в настройках, списки скачиваются раз в сутки и хранятся на диске.
// Разбираются форматы Adblock Plus (EasyList, EasyPrivacy, RU AdList), файлы hosts и простые списки доменов.
// Понимаются правила доменов («||домен^»), правила скрытия для конкретных сайтов («сайт##селектор») и строки hosts; остальное (правила по пути,
// регулярные выражения, исключения, скриптлеты, общие правила скрытия для всех сайтов) пропускается и считается в статистике
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAY = 86400000;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_LISTS = 20;

let dir = '';
let domains = new Set();
let hide = new Map(); // домен -> [селекторы]
let info = []; // { url, domains, hide, skipped, updated, error }
let running = null;

const fileOf = (url) => path.join(dir, crypto.createHash('sha1').update(url).digest('hex') + '.txt');
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const OPTS_OK = new Set(['third-party', '3p', 'important']);

// Разбор одного списка: { domains: Set, hide: [{host, selector}], skipped }
function parse(text) {
	const out = { domains: new Set(), hide: [], skipped: 0 };
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line || line[0] === '!' || line[0] === '[' || line[0] === '#' && !line.includes('##')) continue;
		let m;
		if ((m = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([^\s#]+)/))) {
			const h = m[1].toLowerCase();
			if (h !== 'localhost' && HOST.test(h)) out.domains.add(h);
			continue;
		}
		if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(line)) {
			out.domains.add(line.toLowerCase());
			continue;
		}
		const idx = line.indexOf('##');
		if (idx >= 0 && !line.includes('#@#') && !line.includes('#?#') && !line.includes('#$#') && !line.includes('##+js') && !line.includes(':-abp-') && !line.includes(':xpath')) {
			const hosts = line.slice(0, idx).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
			const selector = line.slice(idx + 2).trim();
			if (!hosts.length || !selector || hosts.some((h) => h.startsWith('~') || !HOST.test(h))) {
				out.skipped++;
				continue;
			}
			for (const host of hosts) out.hide.push({ host, selector });
			continue;
		}
		if (line.startsWith('||')) {
			const [pattern, opts] = line.slice(2).split('$');
			const mm = pattern.match(/^([a-z0-9][a-z0-9.-]*)\^?$/i);
			const okOpts = !opts || opts.split(',').every((o) => OPTS_OK.has(o));
			if (mm && okOpts && HOST.test(mm[1].toLowerCase())) {
				out.domains.add(mm[1].toLowerCase());
				continue;
			}
		}
		out.skipped++;
	}
	return out;
}

function merge(results) {
	domains = new Set();
	hide = new Map();
	for (const r of results) {
		for (const d of r.domains) domains.add(d);
		for (const { host, selector } of r.hide) {
			if (!hide.has(host)) hide.set(host, []);
			hide.get(host).push(selector);
		}
	}
}

function urlsOf(text) {
	return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_LISTS);
}

// Читает списки с диска (без сети) — при запуске и после скачивания
function loadAll(urls) {
	const results = [];
	info = urls.map((url) => {
		try {
			const st = fs.statSync(fileOf(url));
			const r = parse(fs.readFileSync(fileOf(url), 'utf8'));
			results.push(r);
			return { url, domains: r.domains.size, hide: r.hide.length, skipped: r.skipped, updated: st.mtimeMs, error: '' };
		} catch (e) {
			return { url, domains: 0, hide: 0, skipped: 0, updated: 0, error: '' };
		}
	});
	merge(results);
}

async function download(url) {
	const { net } = require('electron'); // здесь, чтобы разбор списков работал и без Electron (в тестах)
	const res = await net.fetch(url);
	if (!res.ok) throw new Error('HTTP ' + res.status);
	const buf = Buffer.from(await res.arrayBuffer());
	if (buf.length > MAX_BYTES) throw new Error('список больше 30 МБ');
	if (!buf.length) throw new Error('список пуст');
	fs.writeFileSync(fileOf(url) + '.tmp', buf);
	fs.renameSync(fileOf(url) + '.tmp', fileOf(url));
}

// Синхронизация с настройкой: лишние файлы удаляются, устаревшие и новые списки скачиваются (force — все)
function sync(settingText, force = false) {
	const urls = urlsOf(settingText);
	if (!dir) return Promise.resolve();
	try {
		const keep = new Set(urls.map(fileOf));
		for (const f of fs.readdirSync(dir)) {
			const full = path.join(dir, f);
			if (f.endsWith('.txt') && !keep.has(full)) fs.rmSync(full, { force: true });
		}
	} catch (e) { /* папки нет */ }
	loadAll(urls);
	if (running) return running;
	running = (async () => {
		const errors = new Map();
		for (const url of urls) {
			let age = Infinity;
			try {
				age = Date.now() - fs.statSync(fileOf(url)).mtimeMs;
			} catch (e) { /* ещё не скачан */ }
			if (!force && age < DAY) continue;
			try {
				await download(url);
			} catch (e) {
				errors.set(url, String(e.message || e).slice(0, 120));
			}
		}
		loadAll(urls);
		for (const i of info) i.error = errors.get(i.url) || '';
	})().finally(() => { running = null; });
	return running;
}

function init(base) {
	dir = path.join(base, 'adblock-lists');
	fs.mkdirSync(dir, { recursive: true });
}

const hasDomain = (h) => domains.has(h);
const status = () => ({ lists: info, domains: domains.size, hide: [...hide.values()].reduce((n, a) => n + a.length, 0) });

// Селекторы скрытия для сайта: правила его домена и родительских доменов
function hideFor(host) {
	let h = String(host).toLowerCase().replace(/\.$/, '');
	const out = [];
	for (;;) {
		if (hide.has(h)) out.push(...hide.get(h));
		const dot = h.indexOf('.');
		if (dot < 0) return out;
		h = h.slice(dot + 1);
	}
}

module.exports = { init, sync, parse, hasDomain, hideFor, status, urlsOf };
