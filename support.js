// Обращения в поддержку: ошибка или идея отправляется на сервер Problet, а он создаёт issue в репозитории на GitHub по своим шаблонам.
// Сведения о версии и системе прикладываются, только если человек этого хочет; пароли, адреса страниц и содержимое браузера не отправляются
const os = require('os');

const LIMITS = { title: 100, what: 4000, steps: 3000, expected: 2000, extra: 2000, idea: 4000, why: 2000, others: 2000, link: 300, about: 2000 };
const MAIN = { bug: 'what', idea: 'idea', addon: 'about' };
const FIELDS = { bug: ['what', 'steps', 'expected', 'extra'], idea: ['idea', 'why', 'others'], addon: ['link', 'about'] };

const clip = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max);

// Что прикладывается к обращению: версия, поток, система
function details(channel) {
	const { app } = require('electron');
	const name = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] || '';
	return { version: app.getVersion(), channel: channel === 'stable' ? 'stable' : 'beta', os: name, system: os.type() + ' ' + os.release() + ', ' + process.arch + (process.env.APPIMAGE ? ', AppImage' : '') };
}

// raw: { kind: 'bug' | 'idea', title, поля формы }; info — сведения о версии и системе или null, если человек не захотел их прикладывать
function build(raw, info) {
	const kind = raw && ['idea', 'bug', 'addon'].includes(raw.kind) ? raw.kind : '';
	if (!kind) throw new Error('Выбери, что отправляешь: ошибку или идею');
	const title = clip(raw.title, LIMITS.title).replace(/\s+/g, ' ');
	if (title.length < 5) throw new Error('Заголовок: не короче 5 символов');
	const out = { kind, title };
	for (const f of FIELDS[kind]) out[f] = clip(raw[f], LIMITS[f]);
	if (out[MAIN[kind]].length < 10) throw new Error('Опиши подробнее: не короче 10 символов');
	if (kind === 'addon' && !/^https:\/\/[^\s]+$/.test(out.link)) throw new Error('Ссылка на аддон: адрес https:// репозитория или файла addon.json');
	if (info && kind !== 'addon') out.info = info;
	return out;
}

async function send(raw, channel) {
	const { net } = require('electron');
	const sync = require('./sync');
	const body = build(raw, raw && raw.attach !== false ? details(channel) : null);
	if (body.kind === 'addon') return sync.suggestAddon(body); // аддон предлагает только вошедший в аккаунт: сервер создаёт pull request
	let res;
	try {
		res = await net.fetch(sync.siteUrl('api/support'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
	} catch (e) {
		throw new Error('Сервер Problet недоступен');
	}
	let json = {};
	try {
		json = await res.json();
	} catch (e) { /* пустой ответ */ }
	if (!res.ok) throw new Error(json.error || 'Сервер ответил ' + res.status);
	return { number: Number(json.number) || 0, url: /^https:\/\/github\.com\//.test(json.url || '') ? json.url : '' };
}

module.exports = { send, build, details };
