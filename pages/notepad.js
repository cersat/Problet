// Блокнот Problet: problet://notepad/ — свой лист (файл .pmd в папке Problet) или текстовый файл: problet://notepad/?f=<путь>
const $ = (id) => document.getElementById(id);
const file = new URLSearchParams(location.search).get('f') || '';
const ed = $('editor');
const view = $('view');
let kind = 'pmd'; // pmd — разметка HTML, md, html, code, text
let path = '';
let dirty = false;
let timer = 0;

const CODE = 'js mjs ts json css xml py c h cpp hpp java rs go sh yml yaml toml ini conf cfg csv tsv log';
const extOf = (p) => (p.includes('.') ? p.split('.').pop().toLowerCase() : '');
function kindOf(p) {
	if (!p) return 'pmd';
	const e = extOf(p);
	if (e === 'pmd') return 'pmd';
	if (e === 'md') return 'md';
	if (e === 'html' || e === 'htm' || e === 'xhtml') return 'html';
	return CODE.split(' ').includes(e) ? 'code' : 'text';
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Убирает из чужой разметки всё, что исполняется: скрипты, встроенные страницы, обработчики событий, javascript:
function clean(html) {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	doc.querySelectorAll('script,iframe,object,embed,frame,frameset,link[rel=import],meta[http-equiv]').forEach((n) => n.remove());
	for (const n of doc.querySelectorAll('*')) {
		for (const a of [...n.attributes]) {
			if (/^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
		}
	}
	return doc.body.innerHTML;
}

// Небольшой разбор markdown: заголовки, списки, цитаты, блоки кода, жирный, курсив, код, ссылки
function inline(s) {
	s = esc(s);
	s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
	s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<i>$2</i>');
	s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2" style="max-width:100%">');
	s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
	return s;
}
function renderMd(src) {
	const out = [];
	const lines = src.replace(/\r/g, '').split('\n');
	let list = '';
	let para = [];
	const endPara = () => {
		if (para.length) out.push('<p>' + para.map(inline).join('<br>') + '</p>');
		para = [];
	};
	const endList = () => {
		if (list) out.push('</' + list + '>');
		list = '';
	};
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (/^```/.test(l)) {
			endPara();
			endList();
			const code = [];
			for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
			out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
			continue;
		}
		let m = /^(#{1,6})\s+(.*)$/.exec(l);
		if (m) {
			endPara();
			endList();
			out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>');
			continue;
		}
		m = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(l);
		if (m) {
			endPara();
			const tag = /\d/.test(m[1]) ? 'ol' : 'ul';
			if (list !== tag) {
				endList();
				out.push('<' + tag + '>');
				list = tag;
			}
			out.push('<li>' + inline(m[2]) + '</li>');
			continue;
		}
		if (/^>\s?/.test(l)) {
			endPara();
			endList();
			out.push('<blockquote>' + inline(l.replace(/^>\s?/, '')) + '</blockquote>');
			continue;
		}
		if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
			endPara();
			endList();
			out.push('<hr>');
			continue;
		}
		if (!l.trim()) {
			endPara();
			endList();
			continue;
		}
		endList();
		para.push(l);
	}
	endPara();
	endList();
	return clean(out.join('\n'));
}

const getText = () => (kind === 'pmd' ? clean(ed.innerHTML) : ed.innerText.replace(/\n$/, ''));
function setText(t) {
	if (kind === 'pmd') ed.innerHTML = clean(t);
	else ed.textContent = t;
}

function showView() {
	const t = getText();
	view.className = '';
	view.textContent = '';
	if (kind === 'md') view.innerHTML = renderMd(t);
	else {
		view.className = 'frame';
		const f = document.createElement('iframe');
		f.setAttribute('sandbox', '');
		f.srcdoc = '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'">' + clean(t);
		view.append(f);
	}
}

function mode(m) {
	const v = m === 'view';
	if (v) showView();
	view.classList.toggle('hidden', !v);
	ed.classList.toggle('hidden', v);
	$('m-edit').classList.toggle('on', !v);
	$('m-view').classList.toggle('on', v);
	$('marks').classList.toggle('hidden', v);
	if (!v) ed.focus();
}
$('m-edit').addEventListener('click', () => mode('edit'));
$('m-view').addEventListener('click', () => mode('view'));

function state(t, bad) {
	$('state').textContent = t;
	$('state').style.color = bad ? 'var(--danger)' : '';
}
async function save() {
	clearTimeout(timer);
	try {
		await problet.notepadWrite(file, getText());
		dirty = false;
		state('Сохранено');
	} catch (e) {
		state(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), true);
	}
}
$('save').addEventListener('click', save);
// Открыть другой файл: несохранённое в текущем сначала записывается, потом блокнот переходит на выбранный
async function openFile() {
	try {
		const p = await problet.notepadOpen();
		if (!p) return;
		if (dirty) await save();
		location.href = 'problet://notepad/?f=' + encodeURIComponent(p);
	} catch (e) {
		state(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), true);
	}
}
$('open').addEventListener('click', openFile);
ed.addEventListener('input', () => {
	dirty = true;
	state('Не сохранено');
	clearTimeout(timer);
	if (autoSave) timer = setTimeout(save, 600);
});
// Автосохранение у каждого блокнота своё: у собственного листа по умолчанию включено, у файлов — выключено.
// Выбор лежит в настройках браузера, а не в localStorage виртуальной страницы: тот после перезапуска пуст
const AUTO_KEY = file || '';
let autoSave = !file;
let autoMap = {};
$('auto').checked = autoSave;
problet.getSettings().then((r) => {
	autoMap = (r.settings && r.settings.notepadAuto) || {};
	if (Object.hasOwn(autoMap, AUTO_KEY)) {
		autoSave = autoMap[AUTO_KEY];
		$('auto').checked = autoSave;
	}
}).catch(() => { /* без настроек остаётся значение по умолчанию */ });
$('auto').addEventListener('change', () => {
	autoSave = $('auto').checked;
	autoMap = { ...autoMap, [AUTO_KEY]: autoSave };
	problet.setSettings({ notepadAuto: autoMap }).catch(() => {});
	if (autoSave && dirty) save();
});
addEventListener('keydown', (ev) => {
	if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyS') {
		ev.preventDefault();
		save();
	}
	if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyO') {
		ev.preventDefault();
		openFile();
	}
});
// Вставка всегда текстом: чужая разметка и блоки в лист не попадают
ed.addEventListener('paste', (ev) => {
	const text = ev.clipboardData && ev.clipboardData.getData('text/plain');
	if (text === undefined || text === null) return;
	ev.preventDefault();
	document.execCommand('insertText', false, text);
});
// Tab в тексте и коде вставляет табуляцию, а не уводит фокус
ed.addEventListener('keydown', (ev) => {
	if (ev.key === 'Tab' && !ev.ctrlKey && !ev.altKey && kind !== 'pmd') {
		ev.preventDefault();
		document.execCommand('insertText', false, '\t');
	}
});
addEventListener('beforeunload', (ev) => {
	if (!dirty) return;
	if (autoSave) problet.notepadWrite(file, getText());
	else ev.preventDefault(); // без автосохранения браузер спросит, закрывать ли с несохранёнными изменениями
});

// Кнопки разметки: в листе pmd оформляют текст, в md вставляют знаки разметки, в остальных файлах их нет
const pickImage = async (md) => {
	try {
		const r = await problet.notepadImage();
		if (!r) return;
		if (md) document.execCommand('insertText', false, '![' + r.name + '](' + r.url + ')');
		else document.execCommand('insertImage', false, r.data);
		ed.dispatchEvent(new Event('input'));
	} catch (e) {
		state(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), true);
	}
};
// Блок под курсором: включённый заголовок, код или цитата снимается тем же нажатием (блок становится абзацем)
const blockOf = (tag) => {
	const sel = getSelection();
	let n = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
	while (n && n !== ed) {
		if (n.nodeType === 1 && n.tagName.toLowerCase() === tag) return n;
		n = n.parentNode;
	}
	return null;
};
const inTag = (sel) => {
	const s = getSelection();
	const n = s.rangeCount ? s.getRangeAt(0).startContainer : null;
	const el = n && (n.nodeType === 1 ? n : n.parentNode);
	const hit = el && el.closest && el.closest(sel);
	return hit && ed.contains(hit) ? hit : null;
};
const blockIs = (tag) => !!blockOf(tag);
// Снимаем блок сами: formatBlock('div') у заголовка прямо в корне листа ничего не делает
const unblock = (el) => {
	const sel = getSelection();
	const r = sel.getRangeAt(0);
	const div = document.createElement('div');
	while (el.firstChild) div.appendChild(el.firstChild);
	if (!div.firstChild) div.appendChild(document.createElement('br'));
	const [sc, so, ec, eo] = [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
	el.replaceWith(div);
	const nr = document.createRange();
	const fix = (c) => (c === el ? div : c);
	nr.setStart(fix(sc), so);
	nr.setEnd(fix(ec), eo);
	sel.removeAllRanges();
	sel.addRange(nr);
	ed.dispatchEvent(new Event('input'));
};
const block = (tag) => () => {
	const el = blockOf(tag);
	if (el) unblock(el);
	else document.execCommand('formatBlock', false, tag);
};
// Окно с полями для кнопок «Ссылка» и «Сноска»: возвращает введённое или null, если отменили
function ask(title, fields, check) {
	const dlg = $('np-dlg');
	$('np-title').textContent = title;
	for (const n of [1, 2, 3]) {
		const f = fields[n - 1];
		$('np-l' + n).classList.toggle('hidden', !f);
		if (!f) continue;
		$('np-t' + n).textContent = f.label;
		if (n < 3) $('np-f' + n).value = f.value || '';
	}
	const sel = $('np-f3');
	sel.textContent = '';
	if (fields[2]) {
		fields[2].options.forEach((o, i) => sel.append(new Option(o, String(i))));
		sel.value = String(fields[2].value || 0);
	}
	$('np-err').textContent = '';
	return new Promise((resolve) => {
		const form = $('np-form');
		const done = (v) => {
			form.removeEventListener('submit', onSubmit);
			$('np-cancel').removeEventListener('click', onCancel);
			dlg.removeEventListener('cancel', onCancel);
			dlg.close();
			resolve(v);
		};
		const onCancel = (ev) => {
			if (ev) ev.preventDefault();
			done(null);
		};
		const onSubmit = (ev) => {
			ev.preventDefault();
			const v = { a: $('np-f1').value.trim(), b: $('np-f2').value.trim(), i: Number(sel.value) };
			const bad = check(v);
			if (bad) {
				$('np-err').textContent = bad;
				return;
			}
			done(v);
		};
		form.addEventListener('submit', onSubmit);
		$('np-cancel').addEventListener('click', onCancel);
		dlg.addEventListener('cancel', onCancel);
		dlg.showModal();
		$(fields[0].focus || 'np-f1').focus();
	});
}
// Место вставки запоминается до окна: пока оно открыто, выделение в листе может сброситься
const holdRange = () => {
	const sel = getSelection();
	const r = sel.rangeCount && ed.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : lastRange;
	return () => {
		ed.focus();
		if (!r) return;
		sel.removeAllRanges();
		sel.addRange(r);
	};
};
const urlOf = (s) => {
	const v = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s;
	try {
		const u = new URL(v);
		return /^(https?|mailto|ftp):$/.test(u.protocol) ? u.href : '';
	} catch (e) {
		return '';
	}
};
async function addLink(md) {
	const restoreRange = holdRange();
	const own = getSelection().toString();
	const r = await ask('Ссылка', [{ label: 'Адрес', focus: 'np-f1' }, { label: 'Текст ссылки', value: own }], (v) => (urlOf(v.a) ? '' : 'Нужен адрес вида https://example.com'));
	if (!r) return;
	restoreRange();
	const url = urlOf(r.a);
	const text = r.b || url;
	if (md) document.execCommand('insertText', false, '[' + text + '](' + url + ')');
	else document.execCommand('insertHTML', false, '<a href="' + esc(url).replace(/"/g, '&quot;') + '">' + esc(text) + '</a>&nbsp;');
	ed.dispatchEvent(new Event('input'));
}
// Строки листа для сносок: листовые блоки и голый текст в корне; сноска помнит содержимое строки, а не номер
const BLOCKS = 'div,p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,td,th';
function lineItems() {
	const out = [];
	for (const n of ed.childNodes) if (n.nodeType === 3 && n.textContent.trim()) out.push({ text: n.textContent.trim(), node: n });
	for (const el of ed.querySelectorAll(BLOCKS)) {
		if (el.querySelector(BLOCKS) || !el.textContent.trim()) continue;
		out.push({ text: el.textContent.trim(), node: el });
	}
	return out.sort((a, b) => (a.node.compareDocumentPosition(b.node) & 4 ? -1 : 1));
}
const same = (a, b) => a.replace(/\s+/g, ' ') === b.replace(/\s+/g, ' ');
function findLine(text) {
	const items = lineItems();
	let hit = items.find((x) => same(x.text, text));
	if (!hit) hit = items.find((x) => x.text.startsWith(text.slice(0, 24)) || text.startsWith(x.text.slice(0, 24))); // строку поправили, но начало прежнее
	if (!hit) hit = items.find((x) => x.text.includes(text.slice(0, 24)));
	return hit && hit.node;
}
function jumpTo(text) {
	const node = findLine(text);
	if (!node) {
		state('Строка, к которой относилась сноска, изменена или удалена', true);
		return;
	}
	const el = node.nodeType === 1 ? node : node.parentNode;
	if (node.nodeType === 1) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
	else el.scrollTo({ top: 0 });
	const r = document.createRange();
	r.selectNodeContents(node);
	const sel = getSelection();
	sel.removeAllRanges();
	sel.addRange(r);
	if (node.nodeType === 1) {
		node.classList.add('np-flash');
		setTimeout(() => node.classList.remove('np-flash'), 1500);
	}
}
async function addNote() {
	const restoreRange = holdRange();
	const items = lineItems();
	if (!items.length) {
		state('В листе нет строк, к которым можно сделать сноску', true);
		return;
	}
	const sel = getSelection();
	let cur = 0;
	if (sel.rangeCount) {
		const i = items.findIndex((x) => x.node.contains(sel.anchorNode));
		if (i >= 0) cur = i;
	}
	const options = items.map((x, i) => (i + 1) + '. ' + (x.text.length > 70 ? x.text.slice(0, 70) + '…' : x.text));
	const r = await ask('Сноска', [{ label: 'Текст сноски', focus: 'np-f1' }, null, { label: 'Строка', options, value: cur }], (v) => (v.a ? '' : 'Впишите текст сноски'));
	if (!r) return;
	restoreRange();
	const n = ed.querySelectorAll('a.fn').length + 1;
	const line = items[r.i].text;
	document.execCommand('insertHTML', false, '<a class="fn" href="#" data-line="' + esc(line).replace(/"/g, '&quot;') + '" title="' + esc(r.a).replace(/"/g, '&quot;') + '">[' + n + ']</a>&nbsp;');
	ed.dispatchEvent(new Event('input'));
}
// Моноширинный: выделенный текст оборачивается в code, повторное нажатие снимает
function mono() {
	const sel = getSelection();
	if (!sel.rangeCount) return;
	const r = sel.getRangeAt(0);
	let n = r.startContainer;
	while (n && n !== ed && !(n.nodeType === 1 && n.tagName === 'CODE')) n = n.parentNode;
	if (n && n !== ed) {
		const text = document.createDocumentFragment();
		while (n.firstChild) text.appendChild(n.firstChild);
		n.replaceWith(text);
		return;
	}
	// Вручную: insertHTML превращает code в span со стилями
	const code = document.createElement('code');
	code.textContent = r.collapsed ? '\u200b' : sel.toString();
	r.deleteContents();
	r.insertNode(code);
	const nr = document.createRange();
	nr.selectNodeContents(code);
	sel.removeAllRanges();
	sel.addRange(nr);
}
ed.addEventListener('click', (ev) => {
	const a = ev.target.closest && ev.target.closest('a');
	if (!a || !ed.contains(a)) return;
	if (a.classList.contains('fn')) {
		ev.preventDefault();
		jumpTo(a.dataset.line || '');
	} else if (kind === 'pmd') ev.preventDefault();
});
// [название, подсказка, действие, включён ли тег под курсором]
const RICH = [
	['Жирный', 'Жирный текст', () => document.execCommand('bold'), () => document.queryCommandState('bold')],
	['Курсив', 'Курсивный текст', () => document.execCommand('italic'), () => document.queryCommandState('italic')],
	['Подчёркнутый', 'Подчёркнутый текст', () => document.execCommand('underline'), () => document.queryCommandState('underline')],
	['Заголовок 1', 'Крупный заголовок', block('h1'), () => blockIs('h1')],
	['Заголовок 2', 'Заголовок', block('h2'), () => blockIs('h2')],
	['Заголовок 3', 'Малый заголовок', block('h3'), () => blockIs('h3')],
	['Список', 'Маркированный список', () => document.execCommand('insertUnorderedList'), () => document.queryCommandState('insertUnorderedList')],
	['Нумерация', 'Нумерованный список', () => document.execCommand('insertOrderedList'), () => document.queryCommandState('insertOrderedList')],
	['Код', 'Блок кода', block('pre'), () => blockIs('pre')],
	['Цитата', 'Цитата', block('blockquote'), () => blockIs('blockquote')],
	['Моноширинный', 'Моноширинный шрифт для выделенного текста', mono, () => !!inTag('code')],
	['Ссылка', 'Вставить ссылку: адрес и текст', () => addLink(false), () => !!inTag('a:not(.fn)')],
	['Сноска', 'Сноска к строке листа: по щелчку откроется эта строка', addNote, () => !!inTag('a.fn')],
	['Картинка', 'Вставить картинку: откроется выбор файла', () => pickImage(false)],
];
const wrap = (a, b = a) => () => {
	const s = getSelection().toString();
	document.execCommand('insertText', false, a + (s || 'текст') + b);
};
const MD = [
	['Жирный', 'Жирный текст', wrap('**')],
	['Курсив', 'Курсивный текст', wrap('*')],
	['Заголовок 1', 'Крупный заголовок', wrap('# ', '')],
	['Заголовок 2', 'Заголовок', wrap('## ', '')],
	['Заголовок 3', 'Малый заголовок', wrap('### ', '')],
	['Список', 'Маркированный список', wrap('- ', '')],
	['Код', 'Код', wrap('`')],
	['Цитата', 'Цитата', wrap('> ', '')],
	['Ссылка', 'Вставить ссылку: адрес и текст', () => addLink(true)],
	['Картинка', 'Вставить картинку: откроется выбор файла', () => pickImage(true)],
];
function buildMarks() {
	const list = kind === 'pmd' ? RICH : kind === 'md' ? MD : [];
	$('marks').textContent = '';
	marked = [];
	for (const [txt, title, run, active] of list) {
		const b = document.createElement('button');
		b.textContent = txt;
		b.title = title;
		b.addEventListener('mousedown', (ev) => ev.preventDefault()); // выделение в редакторе не пропадает
		b.addEventListener('click', () => {
			ed.focus();
			run();
			ed.dispatchEvent(new Event('input'));
			showMarks();
		});
		if (active) marked.push([b, active]);
		$('marks').append(b);
	}
}
// Включённые теги светятся в панели, пока курсор стоит в оформленном тексте
let marked = [];
function showMarks() {
	for (const [b, active] of marked) b.classList.toggle('on', document.activeElement === ed && active());
}
document.addEventListener('selectionchange', showMarks);

// Курсор помнится, чтобы после потери фокуса (например, окном браузера) печать продолжалась с того же места
let lastRange = null;
document.addEventListener('selectionchange', () => {
	const sel = getSelection();
	if (sel.rangeCount && ed.contains(sel.anchorNode)) lastRange = sel.getRangeAt(0).cloneRange();
});
ed.addEventListener('focusout', () => setTimeout(() => {
	if (document.hasFocus() && !ed.classList.contains('hidden') && (!document.activeElement || document.activeElement === document.body)) {
		ed.focus();
		if (lastRange) {
			const sel = getSelection();
			sel.removeAllRanges();
			sel.addRange(lastRange);
		}
	}
}, 0));

(async () => {
	kind = kindOf(file);
	ed.contentEditable = kind === 'pmd' ? 'true' : 'plaintext-only';
	if (kind === 'code' || kind === 'text') ed.classList.add(kind);
	buildMarks();
	$('modes').classList.toggle('hidden', kind !== 'md' && kind !== 'html'); // просмотр есть только у того, что показывается иначе, чем редактируется
	try {
		const r = await problet.notepadRead(file);
		path = r.path;
		setText(r.text);
		$('name').textContent = r.own ? 'Мой блокнот' : r.path.split(/[\\/]/).pop();
		$('name').title = r.path;
		document.title = $('name').textContent + ' — Блокнот';
		if (kind === 'md' || kind === 'html') mode('view');
		else ed.focus();
	} catch (e) {
		state(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), true);
		ed.contentEditable = 'false';
		$('save').disabled = true;
	}
})();
