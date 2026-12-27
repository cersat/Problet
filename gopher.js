// Протокол Gopher (gopher://): голое TCP-подключение на порт 70, строка-селектор, ответ до закрытия соединения.
// Меню (тип 1) и результаты поиска (тип 7) превращаются в тёмную страницу со ссылками, текст (тип 0) — в страницу с текстом,
// остальное (картинки, звук, файлы) отдаётся как есть: картинки показываются, файлы скачиваются
'use strict';

const path = require('path');
const sn = require('./smallnet');

const DEFAULT_PORT = 70;

// Подписи типов строк меню (видны слева от каждой строки)
const KINDS = {
	0: 'TXT', 1: 'DIR', 2: 'CSO', 3: 'ERR', 4: 'HQX', 5: 'DOS', 6: 'UUE', 7: 'ASK', 8: 'TEL', 9: 'BIN',
	g: 'GIF', I: 'IMG', p: 'PNG', s: 'SND', h: 'HTM', d: 'DOC', P: 'PDF', r: 'RTF', T: 'TEL', ';': 'VID', c: 'CAL', M: 'MIM', '+': '+',
};

// Разбор адреса: тип, селектор, строка поиска (после %09 или ?)
function parseUrl(raw) {
	const u = new URL(String(raw));
	if (u.protocol !== 'gopher:') throw new Error('Это не адрес Gopher');
	if (!u.hostname) throw new Error('В адресе нет имени сервера');
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const port = Number(u.port) || DEFAULT_PORT;
	let p = u.pathname || '/';
	let type = '1';
	let selector = '';
	if (p.length > 1) {
		type = p[1];
		selector = p.slice(2);
	}
	let search = null;
	try {
		selector = decodeURIComponent(selector);
	} catch (e) { /* оставляем как есть */ }
	const tab = selector.indexOf('\t');
	if (tab >= 0) {
		search = selector.slice(tab + 1).split('\t')[0];
		selector = selector.slice(0, tab);
	} else if (u.search) {
		try {
			search = decodeURIComponent(u.search.slice(1).replace(/\+/g, ' '));
		} catch (e) {
			search = u.search.slice(1);
		}
	}
	return { u, host, port, type, selector, search };
}

// Адрес строки меню. Селектор кодируется, но «/» остаётся читаемым
function itemUrl(type, selector, host, port) {
	const h = /:/.test(host) ? '[' + host + ']' : host;
	const enc = String(selector).split('').map((c) => (/[A-Za-z0-9\-._~!$&'()*+,;=:@/]/.test(c) ? c : encodeURIComponent(c))).join('');
	return 'gopher://' + h + (Number(port) && Number(port) !== DEFAULT_PORT ? ':' + Number(port) : '') + '/' + type + enc;
}

async function request(url, opts = {}) {
	const t = typeof url === 'string' ? parseUrl(url) : url;
	const s = await sn.tcpConnect(t.host, t.port, opts.proxy || null);
	s.write(t.selector + (t.search !== null ? '\t' + t.search : '') + '\r\n');
	const body = await sn.readAll(s);
	s.destroy();
	return body;
}

// Строки меню: { type, text, selector, host, port }
function parseMenu(text) {
	const items = [];
	for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
		if (raw === '.') break;
		if (!raw) continue;
		const type = raw[0];
		const f = raw.slice(1).split('\t');
		items.push({ type, text: f[0] || '', selector: f[1] || '', host: f[2] || '', port: Number(f[3]) || DEFAULT_PORT });
	}
	return items;
}

const LINK_TYPES = new Set(['0', '1', '4', '5', '6', '7', '9', 'g', 'I', 'p', 's', 'd', 'P', 'r', ';', 'c', 'M']);

function renderMenu(items, tr = (s) => s) {
	const out = [];
	let title = '';
	let prev = '';
	for (const it of items) {
		const type = it.type === '+' ? prev : it.type;
		prev = type;
		const kind = '<span class="kind">' + sn.esc(KINDS[it.type] || it.type) + '</span>';
		if (type === 'i') {
			if (!title && it.text.trim()) title = it.text.trim();
			out.push('<div class="row"><span class="kind"></span>' + sn.esc(it.text) + '</div>');
		} else if (type === '3') {
			out.push('<div class="row err">' + kind + sn.esc(it.text) + '</div>');
		} else if (type === 'h' && /^\/?URL:/i.test(it.selector)) {
			const href = it.selector.replace(/^\/?URL:/i, '');
			const ok = /^(https?|gemini|gopher|sernet):\/\//i.test(href);
			out.push('<div class="row">' + kind + (ok ? '<a href="' + sn.esc(href) + '">' + sn.esc(it.text) + '</a>' : sn.esc(it.text) + ' <span class="kind">' + sn.esc(href) + '</span>') + '</div>');
		} else if (type === '8' || type === 'T') {
			out.push('<div class="row">' + kind + sn.esc(it.text) + ' <span class="kind" title="' + sn.esc(tr('Telnet Problet не открывает')) + '">' + sn.esc(it.host + ':' + it.port) + '</span></div>');
		} else if ((LINK_TYPES.has(type) || type === 'h') && it.host) {
			out.push('<div class="row">' + kind + '<a href="' + sn.esc(itemUrl(type, it.selector, it.host, it.port)) + '">' + sn.esc(it.text) + '</a></div>');
		} else {
			out.push('<div class="row">' + kind + sn.esc(it.text) + '</div>');
		}
	}
	return { title, html: '<div class="menu">' + out.join('\n') + '</div>' };
}

// Тип ответа для файлов по типу строки и первым байтам
function mimeOf(type, selector, body) {
	const sniffed = sn.sniff(body);
	if (type === 'g') return 'image/gif';
	if (type === 'p') return 'image/png';
	if (type === 'P') return 'application/pdf';
	if ((type === 'I' || type === 's' || type === 'd' || type === ';') && sniffed) return sniffed;
	const ext = path.posix.extname(selector).toLowerCase();
	const byExt = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.pdf': 'application/pdf' };
	return byExt[ext] || sniffed || 'application/octet-stream';
}

// opts: { tr, lang: () => 'ru'|'en' }
function create(opts) {
	const tr0 = opts.tr || ((s) => s);
	const tr = (s, ...a) => tr0(a.reduce((r, v) => r.replace('{}', v), s));
	const L = () => (opts.lang ? opts.lang() : 'ru');
	const box = (title, inner, danger) => sn.htmlResponse(sn.page(title, '<div class="box' + (danger ? ' danger' : '') + '"><h1>' + sn.esc(title) + '</h1>' + inner + '</div>', L()));
	const meta = (u) => '<p class="meta">' + sn.esc(u) + '</p>';

	function errorPage(url, err) {
		const code = err && err.code;
		let msg = err && err.message ? tr(err.message) : String(err);
		if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') msg = tr('Такого сервера нет: имя не найдено');
		else if (code === 'ECONNREFUSED') msg = tr('Сервер отказал в подключении');
		else if (code === 'ECONNRESET') msg = tr('Сервер оборвал подключение');
		else if (code === 'ETIMEDOUT') msg = tr('Сервер не ответил вовремя');
		return box(tr('Не удалось открыть страницу Gopher'), '<p>' + sn.esc(msg) + '</p>' + meta(url) + '<p><a href="' + sn.esc(url) + '">' + sn.esc(tr('Попробовать ещё раз')) + '</a></p>', true);
	}

	function searchPage(t) {
		return box(tr('Поиск на сервере Gopher'), '<p>' + sn.esc(tr('Введи, что искать')) + '</p>' + meta(t.u.href) +
			'<form method="post" action="' + sn.esc(t.u.href) + '"><input type="text" name="problet-search" autofocus>' +
			'<button class="primary" type="submit">' + sn.esc(tr('Искать')) + '</button></form>');
	}

	function handler(proxyOf) {
		return async (req) => {
			let t;
			try {
				t = parseUrl(req.url);
			} catch (e) {
				return box(tr('Неверный адрес'), '<p>' + sn.esc(tr(e.message)) + '</p>' + meta(req.url), true);
			}
			if (req.method === 'POST') {
				const form = await sn.formOf(req);
				const q = String(form['problet-search'] || '');
				return new Response(null, { status: 303, headers: { Location: itemUrl(t.type, t.selector, t.host, t.port) + '%09' + encodeURIComponent(q) } });
			}
			if (t.type === '7' && t.search === null) return searchPage(t);
			if (t.type === '8' || t.type === 'T') return box(tr('Telnet Problet не открывает'), meta(t.u.href), true);
			const proxy = proxyOf ? proxyOf() : null;
			if (proxy === false) return box(tr('Tor ещё не подключён'), '<p>' + sn.esc(tr('Дождись подключения к Tor и обнови страницу')) + '</p>', true);
			let body;
			try {
				body = await request(t, { proxy });
			} catch (e) {
				return errorPage(t.u.href, e);
			}
			const where = t.host + (t.port !== DEFAULT_PORT ? ':' + t.port : '') + (t.selector ? ' ' + t.selector : '');
			if (t.type === '1' || t.type === '7') {
				const m = renderMenu(parseMenu(sn.decode(body)), tr);
				const head = t.type === '7' ? '<p class="note">' + sn.esc(tr('Результаты поиска: {}', t.search)) + '</p>' : '';
				return sn.htmlResponse(sn.page(m.title || where, head + m.html + '<footer>' + sn.esc(where) + '</footer>', 'und'));
			}
			if (t.type === '0' || t.type === '2' || t.type === 'c' || t.type === 'M') {
				let text = sn.decode(body);
				text = text.replace(/\r\n?/g, '\n').replace(/\n\.\n?$/, '\n'); // точка в конце — признак конца ответа, а не текст
				return sn.htmlResponse(sn.page(path.posix.basename(t.selector) || where, '<pre class="plain">' + sn.esc(text) + '</pre>', 'und'));
			}
			if (t.type === 'h') return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
			const headers = { 'content-type': mimeOf(t.type, t.selector, body), 'cache-control': 'no-store' };
			const name = path.posix.basename(t.selector);
			if (headers['content-type'] === 'application/octet-stream' && name) headers['content-disposition'] = 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name);
			return new Response(body, { headers });
		};
	}

	return { handler };
}

module.exports = { create, request, parseUrl, parseMenu, renderMenu, itemUrl, mimeOf, DEFAULT_PORT };
