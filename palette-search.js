// Палитра команд (Ctrl+K): поиск по вкладкам, командам, разделам настроек, веб-приложениям, закладкам и истории.
// Здесь только подбор и порядок результатов, без окна: файл подключает главный процесс, его же проверяют тесты
const EN = 'qwertyuiop[]asdfghjkl;\'zxcvbnm,.`';
const RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
const toRu = new Map([...EN].map((c, i) => [c, RU[i]]));
const toEn = new Map([...RU].map((c, i) => [c, EN[i]]));

// Набрано не в той раскладке: «ыуеештпы» — это «settings», «ylfqrb» — «настройки»
function swapLayout(s) {
	const low = String(s).toLowerCase();
	const ru = /[а-яё]/.test(low);
	return [...low].map((c) => (ru ? toEn.get(c) : toRu.get(c)) || c).join('');
}

const words = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
const isWordStart = (text, i) => i === 0 || /[\s\-_./:«(]/.test(text[i - 1]);

// Насколько строка подходит под слова запроса; -1 — не подходит (каждое слово должно найтись в названии или подписи)
function scoreOf(title, sub, ws) {
	const t = String(title || '').toLowerCase();
	const s = String(sub || '').toLowerCase();
	let total = 0;
	for (const w of ws) {
		const i = t.indexOf(w);
		if (i === 0) total += 4;
		else if (i > 0) {
			let best = 1.5;
			for (let j = i; j >= 0; j = t.indexOf(w, j + 1)) {
				if (isWordStart(t, j)) {
					best = 2.5;
					break;
				}
			}
			total += best;
		} else if (s.includes(w)) total += 0.5;
		else return -1;
	}
	return total;
}

function bestScore(title, sub, query) {
	const a = scoreOf(title, sub, words(query));
	const swapped = swapLayout(query);
	const b = swapped !== String(query).toLowerCase() ? scoreOf(title, sub, words(swapped)) - 0.1 : -1;
	return Math.max(a, b);
}

// Сколько строк каждой группы показывать
const LIMITS = { tab: 8, app: 5, command: 8, setting: 5, bookmark: 6, history: 6 };
const ORDER = ['tab', 'app', 'command', 'setting', 'bookmark', 'history'];
const GROUPS = { tab: 'Вкладки', app: 'Веб-приложения', command: 'Команды', setting: 'Настройки', bookmark: 'Закладки', history: 'История' };

// src: { tabs, apps, commands, settings, bookmarks, history } — у каждого элемента kind-зависимые поля, общие — title, sub, icon.
// Пустой запрос: открытые вкладки (последние сверху), веб-приложения и все команды. Иначе подходящее из каждой группы по порядку групп
function build(src, query) {
	const q = String(query || '').trim();
	const out = [];
	for (const kind of ORDER) {
		const list = (src[kind === 'history' ? 'history' : kind + 's'] || []).map((x) => ({ ...x, kind }));
		let picked;
		if (!q) {
			if (kind === 'tab') picked = list.slice().sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
			else if (kind === 'app' || kind === 'command') picked = list;
			else picked = [];
		} else {
			picked = list.map((x) => ({ x, s: bestScore(x.title, x.sub, q) })).filter((r) => r.s >= 0).sort((a, b) => b.s - a.s).slice(0, LIMITS[kind]).map((r) => r.x);
		}
		for (const x of picked) out.push({ ...x, group: GROUPS[kind] });
	}
	return out;
}

module.exports = { build, swapLayout, scoreOf, GROUPS };
