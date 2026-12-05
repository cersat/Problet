// Предупреждение о фишинге: список фишинговых доменов скачивается с GitHub (Phishing.Database) и хранится на диске; адреса проверяются локально,
// наружу не уходит ничего, кроме самой загрузки списка раз в сутки. Домен из списка и все его поддомены считаются опасными
'use strict';
const fs = require('fs');
const path = require('path');

const URL_LIST = 'https://raw.githubusercontent.com/mitchellkrogza/Phishing.Database/master/phishing-domains-ACTIVE.txt';
const MAX_BYTES = 40 * 1024 * 1024;
const DAY = 86400000;

let file = '';
let domains = new Set();
let ok = new Set(); // сайты, которые открыты вопреки предупреждению
let updating = null;

function init(dir) {
	file = path.join(dir, 'phishing.txt');
	load();
}

function parse(text) {
	const out = new Set();
	for (const line of text.split('\n')) {
		const d = line.trim().toLowerCase();
		if (d && !d.startsWith('#') && /^[a-z0-9.-]+$/.test(d)) out.add(d);
	}
	return out;
}

function load() {
	try {
		domains = parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		domains = new Set();
	}
}

// Загрузка списка: не чаще раза в сутки, ограничение размера; при ошибке остаётся прежний список
function update(force = false) {
	if (updating) return updating;
	let age = Infinity;
	try {
		age = Date.now() - fs.statSync(file).mtimeMs;
	} catch (e) { /* списка ещё нет */ }
	if (!force && age < DAY) return Promise.resolve(false);
	updating = (async () => {
		try {
			const { net } = require('electron'); // здесь, чтобы проверка адресов работала и без Electron (в тестах)
			const res = await net.fetch(URL_LIST);
			if (!res.ok) throw new Error('HTTP ' + res.status);
			const buf = Buffer.from(await res.arrayBuffer());
			if (buf.length > MAX_BYTES) throw new Error('список слишком большой');
			const next = parse(buf.toString('utf8'));
			if (next.size < 100) throw new Error('список пуст');
			fs.writeFileSync(file + '.tmp', buf);
			fs.renameSync(file + '.tmp', file);
			domains = next;
			return true;
		} catch (e) {
			return false;
		} finally {
			updating = null;
		}
	})();
	return updating;
}

function isPhishing(host) {
	let h = String(host).toLowerCase().replace(/\.$/, '');
	if (ok.has(h)) return false;
	for (;;) {
		if (domains.has(h)) return true;
		const dot = h.indexOf('.');
		if (dot < 0) return false;
		h = h.slice(dot + 1);
	}
}

const allow = (host) => ok.add(String(host).toLowerCase());
const count = () => domains.size;
// Только для тестов: подставить список без загрузки
const setDomains = (list) => { domains = new Set(list); };

// Страница предупреждения вместо сайта; null — адрес не фишинговый
function redirect(details) {
	try {
		const u = new URL(details.url);
		if (!/^https?:$/.test(u.protocol) || !isPhishing(u.hostname)) return null;
		return 'problet://phishing/?u=' + encodeURIComponent(u.href);
	} catch (e) {
		return null;
	}
}

module.exports = { init, update, isPhishing, allow, count, redirect, setDomains, parse };
