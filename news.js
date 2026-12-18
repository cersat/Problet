// Новости Problet: сервер отдаёт один HTML по /news. Браузер держит свою копию (отдельный файл в папке данных, не кеш)
// и показывает новости вкладкой problet://news, когда ответ сервера отличается от копии
const { net } = require('electron');
const fs = require('fs');
const path = require('path');
const sync = require('./sync');

const FIRST = Number(process.env.PROBLET_NEWS_FIRST) || 5000; // первая проверка после запуска
const EVERY = Number(process.env.PROBLET_NEWS_EVERY) || 6 * 60 * 60 * 1000;
const MAX = 2 * 1024 * 1024;

// show() — открыть новости. Адрес — PROBLET_NEWS_URL, иначе /news на сервере аккаунтов; PROBLET_NEWS_URL=off выключает проверку (тесты)
function create({ dir, show, log }) {
	const file = path.join(dir, 'news.html');
	const meta = path.join(dir, 'news.json');
	let timer = null;
	let busy = false;

	const saved = () => {
		try {
			return fs.readFileSync(file, 'utf8');
		} catch (e) {
			return null;
		}
	};
	const etag = () => {
		try {
			return String(JSON.parse(fs.readFileSync(meta, 'utf8')).etag || '');
		} catch (e) {
			return '';
		}
	};
	const source = () => process.env.PROBLET_NEWS_URL || sync.siteUrl('news');

	async function check() {
		if (busy || process.env.PROBLET_NEWS_URL === 'off') return false;
		busy = true;
		try {
			const old = saved();
			const headers = {};
			const tag = etag();
			if (tag && old !== null) headers['If-None-Match'] = tag;
			let res;
			try {
				res = await net.fetch(source(), { headers, cache: 'no-store', bypassCustomProtocolHandlers: true });
			} catch (e) {
				return false; // сервер недоступен — попробуем в следующий раз
			}
			if (!res.ok) return false; // 304 — копия та же, 404 — новостей нет
			const buf = Buffer.from(await res.arrayBuffer());
			if (buf.length > MAX) return false; // слишком большие — не берём
			const html = buf.toString('utf8');
			if (!html.trim()) return false;
			const changed = html !== old;
			if (changed) {
				fs.mkdirSync(dir, { recursive: true });
				fs.writeFileSync(file, html);
			}
			fs.writeFileSync(meta, JSON.stringify({ etag: res.headers.get('etag') || '', checked: Date.now() }));
			if (changed) show();
			return changed;
		} catch (e) {
			if (log) log('новости', e);
			return false;
		} finally {
			busy = false;
		}
	}

	function start() {
		if (timer || process.env.PROBLET_NEWS_URL === 'off') return;
		setTimeout(() => check(), FIRST).unref();
		timer = setInterval(() => check(), EVERY);
		timer.unref();
	}

	return { start, html: () => saved() || '' };
}

module.exports = { create };
