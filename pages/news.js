// Новости Problet: сохранённая копия /news с сервера. Из блоков с lang остаётся язык интерфейса (иначе en, иначе первый),
// на <html> новостей ставятся акцентные цвета браузера. Скрипты в новостях не работают, ссылки открываются новой вкладкой
const frame = document.getElementById('news');
const VARS = ['--accent', '--accent-soft', '--on-accent'];

function prepare(html) {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	const ui = document.documentElement.dataset.lang === 'en' ? 'en' : 'ru';
	const base = (l) => String(l || '').toLowerCase().split('-')[0];
	const blocks = [...doc.body.children].filter((el) => el.hasAttribute('lang'));
	if (blocks.length) {
		const langs = [...new Set(blocks.map((el) => base(el.getAttribute('lang'))))];
		const pick = langs.includes(ui) ? ui : langs.includes('en') ? 'en' : langs[0];
		for (const el of blocks) if (base(el.getAttribute('lang')) !== pick) el.remove();
		doc.documentElement.lang = pick;
	} else if (!doc.documentElement.lang) doc.documentElement.lang = ui;
	for (const el of doc.querySelectorAll('script, base, meta[http-equiv]')) el.remove();
	const css = getComputedStyle(document.documentElement);
	for (const v of VARS) {
		const value = css.getPropertyValue(v).trim();
		if (value) doc.documentElement.style.setProperty(v, value);
	}
	doc.documentElement.dataset.theme = document.documentElement.dataset.theme || 'dark';
	const target = doc.createElement('base');
	target.target = '_blank';
	doc.head.prepend(target);
	return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

let last = null;
function show(html) {
	if (!html || !html.trim()) {
		frame.hidden = true;
		document.getElementById('empty').hidden = false;
		return;
	}
	const out = prepare(html);
	if (out === last) return;
	last = out;
	frame.srcdoc = out;
	frame.hidden = false;
	document.getElementById('empty').hidden = true;
}

let raw = null;
problet.newsGet().then((r) => {
	raw = r.html || '';
	show(raw);
});
// Сменили язык или цвет — пересобираем новости с новыми
new MutationObserver(() => raw !== null && show(raw)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang', 'data-theme', 'style'] });
