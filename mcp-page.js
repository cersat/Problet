// Помощник MCP на странице: описывает её для нейросети и находит элементы, которые она назвала.
// Функция pageAgent превращается в текст и выполняется в отдельном мире скриптов страницы: сайт её не видит и подменить не может.
// Каждому элементу, с которым можно что-то сделать, даётся номер e1, e2…; номер живёт, пока открыта страница

function pageAgent(cmd, arg) {
	const st = window.__probletMcp || (window.__probletMcp = { n: 0, byRef: new Map(), refs: new WeakMap() });
	const MAX = 400000; // больше текста со страницы не собираем
	const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
	const cut = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
	const styleOf = (el) => el.ownerDocument.defaultView.getComputedStyle(el);

	function refOf(el) {
		let r = st.refs.get(el);
		if (!r) {
			r = 'e' + ++st.n;
			st.refs.set(el, r);
			st.byRef.set(r, new WeakRef(el));
		}
		return r;
	}
	function find(ref) {
		const w = st.byRef.get(ref);
		const el = w && w.deref();
		if (!el || !el.isConnected) throw new Error('No element ' + ref + ' on the page: take a new browser_snapshot');
		return el;
	}

	// Значения паролей, кодов входа и карт наружу не отдаются, даже если сайт показал их открытым текстом
	const secret = (el) => el.type === 'password' || /password|one-time-code|cc-(number|csc|exp)/i.test(el.autocomplete || '') || /passw|passcode|\botp|totp|\bcvc|\bcvv|2fa/i.test((el.name || '') + ' ' + (el.id || ''));

	const TEXT_INPUTS = ['text', 'search', 'email', 'tel', 'url', 'number', 'password', 'date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'];
	const ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'];
	function kindOf(el) {
		const tag = el.localName;
		const role = squash(el.getAttribute('role')).split(' ')[0];
		if (ROLES.includes(role)) return role;
		if (tag === 'a' && el.hasAttribute('href')) return 'link';
		if (tag === 'button' || tag === 'summary') return 'button';
		if (tag === 'select') return 'select';
		if (tag === 'textarea') return 'textbox';
		if (tag === 'input') {
			if (el.type === 'hidden') return '';
			if (el.type === 'checkbox' || el.type === 'radio') return el.type;
			if (el.type === 'file') return 'file';
			return TEXT_INPUTS.includes(el.type) ? 'textbox' : 'button';
		}
		if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return 'textbox';
		if (el.hasAttribute('onclick') || (el.tabIndex >= 0 && el.hasAttribute('tabindex'))) return 'clickable';
		// Кнопка из обычного блока: курсор-рука появился именно на нём, а не достался от родителя
		if (styleOf(el).cursor === 'pointer' && !(el.parentElement && styleOf(el.parentElement).cursor === 'pointer') && tag !== 'label') return 'clickable';
		return '';
	}
	function nameOf(el) {
		const by = squash(el.getAttribute('aria-labelledby'));
		const label = by ? by.split(' ').map((id) => { const x = el.getRootNode().getElementById(id); return x ? x.innerText : ''; }).join(' ') : '';
		const own = squash(label) || squash(el.getAttribute('aria-label'));
		if (own) return own;
		if (el.labels && el.labels.length) {
			const t = squash([...el.labels].map((l) => l.innerText).join(' '));
			if (t) return t;
		}
		if (el.localName === 'input' && ['submit', 'button', 'reset'].includes(el.type)) return squash(el.value) || el.type;
		if (el.placeholder) return squash(el.placeholder);
		const text = ['input', 'select', 'textarea'].includes(el.localName) || el.isContentEditable ? '' : squash(el.innerText);
		if (text) return text;
		const img = el.querySelector && el.querySelector('img[alt]:not([alt=""]), svg title');
		return squash(el.title) || (img ? squash(img.alt || img.textContent) : '') || squash(el.name);
	}
	function stateOf(el, kind) {
		const out = [];
		if (kind === 'textbox' || kind === 'searchbox' || kind === 'spinbutton' || kind === 'slider') {
			const v = 'value' in el ? el.value : el.innerText;
			if (v) out.push(secret(el) ? 'filled, value hidden' : 'value=' + JSON.stringify(cut(squash(v), 300)));
			if (el.type && el.type !== 'text' && el.type !== 'textarea') out.push('type=' + el.type);
		}
		if (kind === 'select') {
			out.push('value=' + JSON.stringify(squash([...el.selectedOptions].map((o) => o.label).join(', '))));
			out.push('options=' + JSON.stringify([...el.options].slice(0, 60).map((o) => cut(squash(o.label), 80))));
			if (el.options.length > 60) out.push('+' + (el.options.length - 60) + ' more options');
		}
		if (el.checked === true || el.getAttribute('aria-checked') === 'true') out.push('checked');
		if (el.getAttribute('aria-selected') === 'true') out.push('selected');
		if (el.hasAttribute('aria-expanded')) out.push(el.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed');
		if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.push('disabled');
		if (el.readOnly) out.push('readonly');
		if (el.required) out.push('required');
		return out;
	}

	function outline(onlyActions) {
		const lines = [];
		let size = 0;
		let buf = '';
		const add = (depth, s) => {
			if (size > MAX) return;
			const line = '  '.repeat(Math.min(depth, 12)) + '- ' + s;
			size += line.length + 1;
			lines.push(line);
		};
		const flush = (depth) => {
			const t = squash(buf);
			buf = '';
			if (t && !onlyActions) add(depth, 'text: ' + cut(t, 2000));
		};
		const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'title', 'svg', 'canvas', 'object', 'embed']);
		function kids(el, depth) {
			const list = el.shadowRoot ? el.shadowRoot.childNodes : el.localName === 'slot' && el.assignedNodes().length ? el.assignedNodes() : el.childNodes;
			for (const n of list) walk(n, depth);
		}
		function walk(n, depth) {
			if (size > MAX) return;
			if (n.nodeType === 3) {
				if (styleOf(n.parentElement || n.getRootNode().host).visibility === 'visible') buf += n.data;
				return;
			}
			if (n.nodeType !== 1 || SKIP.has(n.localName) || n.getAttribute('aria-hidden') === 'true') return;
			const s = styleOf(n);
			if (s.display === 'none' || (s.contentVisibility === 'hidden')) return;
			const shown = s.visibility === 'visible';
			if (n.localName === 'br') {
				buf += ' ';
				return;
			}
			if (n.localName === 'iframe') {
				flush(depth);
				let doc = null;
				try {
					doc = n.contentDocument;
				} catch (e) { /* рамка чужого сайта */ }
				if (doc && doc.body) {
					add(depth, 'iframe');
					walk(doc.body, depth + 1);
					flush(depth + 1);
				} else if (shown && n.src && n.getBoundingClientRect().width > 5) add(depth, 'iframe from another site, not readable: ' + cut(n.src.split(/[?#]/)[0], 200));
				return;
			}
			if (n.localName === 'img') {
				const alt = squash(n.alt);
				if (alt && shown) buf += ' [image: ' + cut(alt, 200) + '] ';
				return;
			}
			const kind = shown ? kindOf(n) : '';
			if (kind) {
				flush(depth);
				const name = cut(nameOf(n), 300);
				const state = stateOf(n, kind);
				add(depth, kind + (name ? ' ' + JSON.stringify(name) : '') + ' [' + refOf(n) + ']' + (state.length ? ' ' + state.join(' ') : '') + (kind === 'link' && /^https?:/.test(n.href || '') ? ' -> ' + cut(n.href, 300) : ''));
				// Внутри кнопки-блока могут лежать свои кнопки и поля: их показываем, а текст уже сказан в названии
				if (!['select', 'textbox', 'file'].includes(kind) && (n.shadowRoot || n.querySelector('a[href], button, input, select, textarea, [role], [onclick]'))) {
					const before = lines.length;
					kids(n, depth + 1);
					buf = '';
					for (let i = lines.length - 1; i >= before; i--) if (/^\s*- text: /.test(lines[i])) lines.splice(i, 1);
				}
				return;
			}
			const h = /^h([1-6])$/.exec(n.localName);
			if (h && shown) {
				flush(depth);
				if (!onlyActions) add(depth, 'heading ' + h[1] + ': ' + cut(squash(n.innerText), 300));
				if (n.querySelector('a[href], button')) {
					kids(n, depth + 1);
					buf = '';
				}
				return;
			}
			const block = !/^(inline|contents|ruby)/.test(s.display);
			if (block) flush(depth);
			kids(n, depth);
			if (block) flush(depth);
			else buf += ' ';
		}
		if (document.body) walk(document.body, 0);
		flush(0);
		return lines.join('\n') + (size > MAX ? '\n- (the page is longer, the rest is cut off)' : '');
	}

	// Середина элемента в координатах всей страницы вкладки: рамки внутри страницы сдвигают начало отсчёта
	function pointOf(el) {
		el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
		const boxes = [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
		if (!boxes.length) throw new Error('The element is not visible');
		const view = el.ownerDocument.defaultView;
		const r = boxes.find((b) => b.bottom > 0 && b.right > 0 && b.top < view.innerHeight && b.left < view.innerWidth) || boxes[0];
		const left = Math.max(r.left, 0);
		const top = Math.max(r.top, 0);
		let x = (left + Math.min(r.right, view.innerWidth)) / 2;
		let y = (top + Math.min(r.bottom, view.innerHeight)) / 2;
		let hit = el.getRootNode().elementFromPoint(x, y);
		if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !(el.shadowRoot && el.shadowRoot.contains(hit)) && !(el.labels && [...el.labels].some((l) => l.contains(hit)))) {
			const what = hit.localName + (hit.id ? '#' + hit.id : '') + (squash(hit.innerText) ? ' "' + cut(squash(hit.innerText), 80) + '"' : '');
			throw new Error('The element is covered by another one: ' + what + '. Close it or scroll first');
		}
		for (let w = view; w !== window; w = w.parent) {
			const f = w.frameElement.getBoundingClientRect();
			x += f.left + w.frameElement.clientLeft;
			y += f.top + w.frameElement.clientTop;
		}
		return { x, y };
	}

	function setValue(el, value) {
		const proto = el.localName === 'textarea' ? HTMLTextAreaElement : el.localName === 'select' ? HTMLSelectElement : HTMLInputElement;
		Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
	}

	if (cmd === 'outline') return outline(arg.onlyActions);
	if (cmd === 'text') return document.body ? document.body.innerText.replace(/\n{3,}/g, '\n\n').slice(0, MAX) : '';
	if (cmd === 'has') return !!document.body && document.body.innerText.toLowerCase().includes(arg.text.toLowerCase());
	if (cmd === 'point') {
		const el = find(arg.ref);
		if (el.disabled) throw new Error('The element is disabled');
		return pointOf(el);
	}
	if (cmd === 'focus') {
		find(arg.ref).focus();
		return true;
	}
	if (cmd === 'type') {
		const el = find(arg.ref);
		const field = el.localName === 'input' || el.localName === 'textarea';
		if (!field && !el.isContentEditable) throw new Error('Text cannot be typed into this element');
		if (field && (el.disabled || el.readOnly)) throw new Error('The field is ' + (el.disabled ? 'disabled' : 'read-only'));
		if (el.type === 'file') throw new Error('Files are chosen by the user, not by an assistant');
		el.scrollIntoView({ block: 'center', behavior: 'instant' });
		el.focus();
		if (['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'].includes(el.type)) {
			setValue(el, arg.text);
			if (arg.text && !el.value) throw new Error('The field did not accept this value: type=' + el.type);
			return true;
		}
		const doc = el.ownerDocument;
		if (arg.append) {
			if (field && el.type !== 'number' && el.type !== 'email') el.setSelectionRange(el.value.length, el.value.length);
			else if (!field) doc.getSelection().selectAllChildren(el), doc.getSelection().collapseToEnd();
		} else if (field) el.select();
		else doc.getSelection().selectAllChildren(el);
		// Вставка как с клавиатуры: сайты на React и подобных её замечают
		if (arg.text) doc.execCommand('insertText', false, arg.text);
		else if (!arg.append) doc.execCommand('delete');
		if (field && !arg.append && el.type !== 'number' && el.value !== arg.text && !el.value) setValue(el, arg.text);
		return true;
	}
	if (cmd === 'select') {
		const el = find(arg.ref);
		if (el.localName !== 'select') throw new Error('This element is not a dropdown list: click it instead');
		if (el.disabled) throw new Error('The list is disabled');
		const o = [...el.options].find((x) => squash(x.label) === squash(arg.option)) || [...el.options].find((x) => x.value === arg.option);
		if (!o) throw new Error('No such option. Options: ' + [...el.options].slice(0, 60).map((x) => squash(x.label)).join(', '));
		el.focus();
		setValue(el, o.value);
		return squash(o.label);
	}
	if (cmd === 'scroll') {
		if (arg.ref) find(arg.ref).scrollIntoView({ block: 'center', behavior: 'instant' });
		else window.scrollBy({ top: (arg.direction === 'up' ? -1 : 1) * innerHeight * 0.85, behavior: 'instant' });
		const root = document.scrollingElement || document.documentElement;
		return { top: Math.round(root.scrollTop), height: root.scrollHeight, view: innerHeight };
	}
	throw new Error('Unknown command');
}

const codeFor = (cmd, arg) => '(' + pageAgent.toString() + ')(' + JSON.stringify(cmd) + ',' + JSON.stringify(arg || {}) + ')';

module.exports = { codeFor };
