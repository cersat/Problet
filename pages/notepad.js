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
// Автосохранение у каждого блокнота своё: у собственного листа по умолчанию включено, у файлов — выключено
const AUTO_KEY = 'np-auto:' + (file || '');
let autoSave = (() => {
	try {
		const v = localStorage.getItem(AUTO_KEY);
		return v === null ? !file : v === '1';
	} catch (e) {
		return !file;
	}
})();
$('auto').checked = autoSave;
$('auto').addEventListener('change', () => {
	autoSave = $('auto').checked;
	try {
		localStorage.setItem(AUTO_KEY, autoSave ? '1' : '0');
	} catch (e) { /* без хранилища выбор живёт до закрытия вкладки */ }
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
const blockIs = (tag) => {
	const sel = getSelection();
	let n = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
	while (n && n !== ed) {
		if (n.nodeType === 1 && n.tagName.toLowerCase() === tag) return true;
		n = n.parentNode;
	}
	return false;
};
const block = (tag) => () => document.execCommand('formatBlock', false, blockIs(tag) ? 'div' : tag);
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
