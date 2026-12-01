const $ = (id) => document.getElementById(id);
const sitesEl = $('sites');
let all = [];
const open = new Set();

const siteOf = (c) => String(c.domain || '').replace(/^\./, '');

function expires(c) {
	if (!c.expirationDate) return probletTr('до закрытия браузера');
	return probletTr('до ' + new Date(c.expirationDate * 1000).toLocaleString(probletLocale()));
}

function cookieRow(c) {
	const row = document.createElement('div');
	row.className = 'cookie';
	const name = document.createElement('div');
	name.className = 'cname';
	name.textContent = c.name;
	const del = document.createElement('button');
	del.textContent = 'Удалить';
	del.addEventListener('click', () => run(async () => {
		await problet.cookiesRemove(c.domain, c.path, c.name, c.secure);
		await load();
	}));
	const meta = document.createElement('div');
	meta.className = 'meta';
	meta.textContent = [c.path, expires(c), c.secure ? probletTr('только https') : '', c.httpOnly ? probletTr('недоступна скриптам') : '', c.sameSite && c.sameSite !== 'unspecified' ? 'SameSite ' + c.sameSite : ''].filter(Boolean).join(' · ');
	const val = document.createElement('div');
	val.className = 'val';
	val.textContent = c.value.length > 200 ? c.value.slice(0, 200) + '…' : c.value;
	row.append(name, del, meta, val);
	return row;
}

function render() {
	const q = $('search').value.trim().toLowerCase();
	const groups = new Map();
	for (const c of all) {
		if (q && !siteOf(c).toLowerCase().includes(q) && !c.name.toLowerCase().includes(q)) continue;
		const s = siteOf(c);
		if (!groups.has(s)) groups.set(s, []);
		groups.get(s).push(c);
	}
	sitesEl.textContent = '';
	for (const [site, list] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
		const box = document.createElement('div');
		box.className = 'site';
		const head = document.createElement('div');
		head.className = 'head';
		const name = document.createElement('span');
		name.className = 'name';
		name.textContent = site;
		const count = document.createElement('span');
		count.className = 'count';
		count.textContent = list.length;
		const del = document.createElement('button');
		del.textContent = 'Удалить все куки сайта';
		del.addEventListener('click', (e) => {
			e.stopPropagation();
			run(async () => {
				await problet.cookiesRemoveSite(site);
				await load();
			});
		});
		head.append(name, count, del);
		head.addEventListener('click', () => {
			if (open.has(site)) open.delete(site);
			else open.add(site);
			render();
		});
		box.append(head);
		if (open.has(site) || q) {
			const body = document.createElement('div');
			body.className = 'list';
			for (const c of list) body.append(cookieRow(c));
			box.append(body);
		}
		sitesEl.append(box);
	}
	$('status').textContent = probletTr(all.length ? 'Сайтов: ' + groups.size + ', кук: ' + all.length : 'Кук нет');
}

async function run(fn) {
	try {
		await fn();
	} catch (e) {
		$('status').textContent = String(e.message || e);
	}
}

async function load() {
	all = await problet.cookiesList();
	render();
}

$('search').addEventListener('input', render);
$('clear-all').addEventListener('click', () => run(async () => {
	if (!confirm(probletTr('Удалить все куки? Ты выйдешь из аккаунтов на сайтах.'))) return;
	await problet.cookiesClear();
	await load();
}));
run(load);
