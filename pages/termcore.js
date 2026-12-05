// Ядро терминала Problet: разбор управляющих последовательностей (ANSI/VT100/xterm) и экран из ячеек. Без работы со страницей:
// в окне подключается как обычный скрипт (глобальный Term), в тестах — через require.
// Ячейка — символ и номер стиля; стиль — { f: цвет текста, b: цвет фона, a: признаки }. Цвет: null (по умолчанию), число 0-255 (палитра) или '#rrggbb'.
(function () {
	const A_BOLD = 1;
	const A_DIM = 2;
	const A_ITALIC = 4;
	const A_UNDERLINE = 8;
	const A_INVERSE = 16;
	const A_STRIKE = 32;
	const A_HIDDEN = 64;

	// 16 цветов палитры xterm
	const BASE16 = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff'];
	function paletteColor(n) {
		if (n < 16) return BASE16[n];
		if (n < 232) {
			const k = n - 16;
			const lv = (v) => (v ? 55 + v * 40 : 0);
			return '#' + [Math.floor(k / 36), Math.floor(k / 6) % 6, k % 6].map((v) => lv(v).toString(16).padStart(2, '0')).join('');
		}
		const g = (8 + (n - 232) * 10).toString(16).padStart(2, '0');
		return '#' + g + g + g;
	}

	// Рисунки линий (набор DEC Special Graphics), которыми рисуют рамки ncurses и mc
	const LINES = { '`': '◆', a: '▒', f: '°', g: '±', j: '┘', k: '┐', l: '┌', m: '└', n: '┼', o: '⎺', p: '⎻', q: '─', r: '⎼', s: '⎽', t: '├', u: '┤', v: '┴', w: '┬', x: '│', y: '≤', z: '≥', '{': 'π', '|': '≠', '}': '£', '~': '·' };

	class Term {
		// hooks: { reply(text) — ответы программе, title(text), scrolled(row) — строка ушла вверх с основного экрана, alt(on), bell() }
		constructor(cols, rows, hooks) {
			this.hooks = hooks || {};
			this.styles = [{ f: null, b: null, a: 0 }];
			this.styleIds = new Map([['null|null|0', 0]]);
			this.cols = Math.max(2, cols | 0);
			this.rows = Math.max(1, rows | 0);
			this.pen = { f: null, b: null, a: 0 };
			this.cx = 0;
			this.cy = 0;
			this.wrap = false;
			this.top = 0;
			this.bot = this.rows - 1;
			this.saved = null;
			this.altOn = false;
			this.mainScreen = null;
			this.modes = { appCursor: false, autowrap: true, cursor: true, bracketed: false, origin: false, insert: false };
			this.charsets = ['B', 'B'];
			this.gl = 0;
			this.state = 0; // 0 текст, 1 после ESC, 2 CSI, 3 OSC, 4 ESC и промежуточный знак, 5 строка, которую пропускаем (DCS, APC, PM)
			this.buf = '';
			this.dirty = new Set();
			this.allDirty = true;
			this.screen = this.blankScreen();
			this.tabs = new Set();
			for (let i = 8; i < this.cols; i += 8) this.tabs.add(i);
		}

		styleId(f, b, a) {
			const key = f + '|' + b + '|' + a;
			let id = this.styleIds.get(key);
			if (id === undefined) {
				id = this.styles.length;
				this.styles.push({ f, b, a });
				this.styleIds.set(key, id);
			}
			return id;
		}

		penId() {
			return this.styleId(this.pen.f, this.pen.b, this.pen.a);
		}

		blankRow(style) {
			return { ch: new Array(this.cols).fill(' '), st: new Array(this.cols).fill(style || 0) };
		}

		blankScreen() {
			return Array.from({ length: this.rows }, () => this.blankRow());
		}

		// Фон стирания — текущий фон пера
		eraseStyle() {
			return this.pen.b === null ? 0 : this.styleId(null, this.pen.b, 0);
		}

		mark(y) {
			this.dirty.add(y);
		}

		// Забирает список изменённых строк; null — перерисовать всё
		take() {
			const r = this.allDirty ? null : [...this.dirty];
			this.dirty.clear();
			this.allDirty = false;
			return r;
		}

		resize(cols, rows) {
			cols = Math.max(2, cols | 0);
			rows = Math.max(1, rows | 0);
			if (cols === this.cols && rows === this.rows) return;
			const fit = (screen, keepBottom) => {
				for (const r of screen) {
					if (r.ch.length > cols) {
						r.ch.length = cols;
						r.st.length = cols;
					}
					while (r.ch.length < cols) {
						r.ch.push(' ');
						r.st.push(0);
					}
				}
				if (screen.length > rows) {
					const extra = screen.length - rows;
					// на основном экране верх уходит в историю, пока курсор не окажется внутри
					const cut = keepBottom ? Math.min(extra, Math.max(0, this.cy - rows + 1)) : 0;
					for (let i = 0; i < cut; i++) if (this.hooks.scrolled) this.hooks.scrolled(screen[i]);
					screen.splice(0, cut);
					this.cy -= cut;
					screen.length = rows;
				}
				while (screen.length < rows) screen.push(this.blankRow.call({ cols }, 0));
			};
			this.cols = cols;
			fit(this.screen, !this.altOn);
			this.rows = rows;
			if (this.mainScreen) fit(this.mainScreen, false);
			this.top = 0;
			this.bot = rows - 1;
			this.cx = Math.min(this.cx, cols - 1);
			this.cy = Math.max(0, Math.min(this.cy, rows - 1));
			this.wrap = false;
			this.tabs = new Set();
			for (let i = 8; i < cols; i += 8) this.tabs.add(i);
			this.allDirty = true;
		}

		// ---------- вывод ----------

		write(text) {
			for (const ch of String(text)) this.feed(ch);
			if (this.hooks.changed) this.hooks.changed();
		}

		feed(ch) {
			const c = ch.codePointAt(0);
			switch (this.state) {
				case 0:
					if (c < 0x20 || c === 0x7f) return this.control(c);
					return this.print(ch);
				case 1:
					return this.escape(ch);
				case 2:
					if (c === 0x1b) {
						this.state = 1;
						return undefined;
					}
					if (c < 0x20) return this.control(c); // управляющие знаки внутри последовательности выполняются сразу
					this.buf += ch;
					if (c >= 0x40 && c <= 0x7e) {
						const seq = this.buf;
						this.buf = '';
						this.state = 0;
						this.csi(seq);
					} else if (this.buf.length > 64) {
						this.buf = '';
						this.state = 0;
					}
					return undefined;
				case 3:
					if (c === 0x07 || c === 0x9c) return this.endString();
					if (c === 0x1b) {
						this.state = 6; // ожидаем «\» после ESC
						return undefined;
					}
					if (this.buf.length < 4096) this.buf += ch;
					return undefined;
				case 6:
					if (ch === '\\') return this.endString();
					this.buf += '\x1b' + ch; // это был не конец строки
					this.state = 3;
					return undefined;
				case 4: {
					const set = this.pendingCharset;
					this.state = 0;
					if (set !== undefined) this.charsets[set] = ch;
					return undefined;
				}
				case 5:
					if (c === 0x07) this.state = 0;
					else if (c === 0x1b) this.state = 7;
					return undefined;
				case 7:
					this.state = ch === '\\' ? 0 : 5;
					return undefined;
				default:
					this.state = 0;
					return undefined;
			}
		}

		endString() {
			const text = this.buf;
			this.buf = '';
			this.state = 0;
			const m = /^(\d+);([\s\S]*)$/.exec(text);
			if (m && (m[1] === '0' || m[1] === '2') && this.hooks.title) this.hooks.title(m[2].slice(0, 200));
		}

		control(c) {
			switch (c) {
				case 0x07:
					if (this.hooks.bell) this.hooks.bell();
					break;
				case 0x08:
					if (this.cx > 0) this.cx--;
					this.wrap = false;
					break;
				case 0x09: {
					let x = this.cx + 1;
					while (x < this.cols - 1 && !this.tabs.has(x)) x++;
					this.cx = Math.min(x, this.cols - 1);
					break;
				}
				case 0x0a:
				case 0x0b:
				case 0x0c:
					this.lf();
					break;
				case 0x0d:
					this.cx = 0;
					this.wrap = false;
					break;
				case 0x0e:
					this.gl = 1;
					break;
				case 0x0f:
					this.gl = 0;
					break;
				case 0x1b:
					this.state = 1;
					break;
				case 0x18:
				case 0x1a:
					this.state = 0;
					this.buf = '';
					break;
				default:
					break;
			}
		}

		print(ch) {
			if (this.charsets[this.gl] === '0' && LINES[ch]) ch = LINES[ch];
			if (this.wrap && this.modes.autowrap) {
				this.cx = 0;
				this.lf();
			}
			this.wrap = false;
			const row = this.screen[this.cy];
			if (this.modes.insert) {
				row.ch.splice(this.cx, 0, ch);
				row.st.splice(this.cx, 0, this.penId());
				row.ch.length = this.cols;
				row.st.length = this.cols;
			} else {
				row.ch[this.cx] = ch;
				row.st[this.cx] = this.penId();
			}
			this.mark(this.cy);
			if (this.cx >= this.cols - 1) this.wrap = true;
			else this.cx++;
		}

		lf() {
			if (this.cy === this.bot) this.scrollUp(1);
			else if (this.cy < this.rows - 1) this.cy++;
		}

		ri() {
			if (this.cy === this.top) this.scrollDown(1);
			else if (this.cy > 0) this.cy--;
		}

		scrollUp(n) {
			for (let i = 0; i < n; i++) {
				const [gone] = this.screen.splice(this.top, 1);
				this.screen.splice(this.bot, 0, this.blankRow(this.eraseStyle()));
				if (this.top === 0 && !this.altOn && this.hooks.scrolled) this.hooks.scrolled(gone);
			}
			for (let y = this.top; y <= this.bot; y++) this.mark(y);
		}

		scrollDown(n) {
			for (let i = 0; i < n; i++) {
				this.screen.splice(this.bot, 1);
				this.screen.splice(this.top, 0, this.blankRow(this.eraseStyle()));
			}
			for (let y = this.top; y <= this.bot; y++) this.mark(y);
		}

		escape(ch) {
			this.state = 0;
			switch (ch) {
				case '[':
					this.state = 2;
					this.buf = '';
					break;
				case ']':
					this.state = 3;
					this.buf = '';
					break;
				case 'P':
				case '_':
				case '^':
				case 'X':
					this.state = 5;
					break;
				case '(':
				case ')':
					this.pendingCharset = ch === '(' ? 0 : 1;
					this.state = 4;
					break;
				case '*':
				case '+':
				case '#':
				case '%':
					this.pendingCharset = undefined;
					this.state = 4;
					break;
				case '7':
					this.saveCursor();
					break;
				case '8':
					this.restoreCursor();
					break;
				case 'D':
					this.lf();
					break;
				case 'E':
					this.cx = 0;
					this.lf();
					break;
				case 'M':
					this.ri();
					break;
				case 'H':
					this.tabs.add(this.cx);
					break;
				case 'c':
					this.reset();
					break;
				case '=':
				case '>':
					break;
				default:
					break;
			}
		}

		reset() {
			this.pen = { f: null, b: null, a: 0 };
			this.modes = { appCursor: false, autowrap: true, cursor: true, bracketed: false, origin: false, insert: false };
			this.charsets = ['B', 'B'];
			this.gl = 0;
			if (this.altOn) this.setAlt(false);
			this.top = 0;
			this.bot = this.rows - 1;
			this.screen = this.blankScreen();
			this.cx = 0;
			this.cy = 0;
			this.wrap = false;
			this.allDirty = true;
		}

		saveCursor() {
			this.saved = { cx: this.cx, cy: this.cy, pen: { ...this.pen }, charsets: [...this.charsets], gl: this.gl, wrap: this.wrap, origin: this.modes.origin };
		}

		restoreCursor() {
			const s = this.saved;
			if (!s) {
				this.cx = 0;
				this.cy = 0;
				return;
			}
			this.cx = Math.min(s.cx, this.cols - 1);
			this.cy = Math.min(s.cy, this.rows - 1);
			this.pen = { ...s.pen };
			this.charsets = [...s.charsets];
			this.gl = s.gl;
			this.wrap = s.wrap;
			this.modes.origin = s.origin;
		}

		setAlt(on) {
			if (on === this.altOn) return;
			this.altOn = on;
			if (on) {
				this.mainScreen = this.screen;
				this.screen = this.blankScreen();
				this.saveCursor();
			} else {
				this.screen = this.mainScreen || this.blankScreen();
				this.mainScreen = null;
				this.restoreCursor();
			}
			this.top = 0;
			this.bot = this.rows - 1;
			this.allDirty = true;
			if (this.hooks.alt) this.hooks.alt(on);
		}

		// ---------- CSI ----------

		csi(seq) {
			const final = seq[seq.length - 1];
			let body = seq.slice(0, -1);
			let prefix = '';
			if (/^[<=>?]/.test(body)) {
				prefix = body[0];
				body = body.slice(1);
			}
			const inter = /[ -/]+$/.exec(body);
			if (inter) body = body.slice(0, -inter[0].length);
			const raw = body.split(';');
			const p = raw.map((x) => {
				const n = parseInt(x, 10);
				return Number.isFinite(n) ? n : 0;
			});
			const n1 = Math.max(1, p[0] || 0);
			const cols = this.cols;
			const rows = this.rows;
			const rowOf = (y) => this.screen[y];
			const clampY = (y) => Math.max(0, Math.min(rows - 1, y));
			const clampX = (x) => Math.max(0, Math.min(cols - 1, x));
			if (prefix === '?' && (final === 'h' || final === 'l')) {
				for (const mode of p) this.privateMode(mode, final === 'h');
				return;
			}
			if (prefix === '>' && final === 'c') {
				this.reply('\x1b[>0;0;0c');
				return;
			}
			if (prefix) return;
			if (inter && !(inter[0] === ' ' && final === 'q')) return;
			switch (final) {
				case 'A':
					this.cy = Math.max(this.cy < this.top ? 0 : this.top, this.cy - n1);
					this.wrap = false;
					break;
				case 'B':
				case 'e':
					this.cy = Math.min(this.cy > this.bot ? rows - 1 : this.bot, this.cy + n1);
					this.wrap = false;
					break;
				case 'C':
				case 'a':
					this.cx = clampX(this.cx + n1);
					this.wrap = false;
					break;
				case 'D':
					this.cx = clampX(this.cx - n1);
					this.wrap = false;
					break;
				case 'E':
					this.cy = clampY(this.cy + n1);
					this.cx = 0;
					this.wrap = false;
					break;
				case 'F':
					this.cy = clampY(this.cy - n1);
					this.cx = 0;
					this.wrap = false;
					break;
				case 'G':
				case '`':
					this.cx = clampX(n1 - 1);
					this.wrap = false;
					break;
				case 'd':
					this.cy = clampY(n1 - 1 + (this.modes.origin ? this.top : 0));
					this.wrap = false;
					break;
				case 'H':
				case 'f': {
					const y = Math.max(1, p[0] || 1) - 1 + (this.modes.origin ? this.top : 0);
					this.cy = this.modes.origin ? Math.min(y, this.bot) : clampY(y);
					this.cx = clampX(Math.max(1, p[1] || 1) - 1);
					this.wrap = false;
					break;
				}
				case 'J':
					this.eraseDisplay(p[0] || 0);
					break;
				case 'K':
					this.eraseLine(p[0] || 0);
					break;
				case 'L':
					if (this.cy >= this.top && this.cy <= this.bot) {
						for (let i = 0; i < Math.min(n1, this.bot - this.cy + 1); i++) {
							this.screen.splice(this.bot, 1);
							this.screen.splice(this.cy, 0, this.blankRow(this.eraseStyle()));
						}
						for (let y = this.cy; y <= this.bot; y++) this.mark(y);
						this.cx = 0;
					}
					break;
				case 'M':
					if (this.cy >= this.top && this.cy <= this.bot) {
						for (let i = 0; i < Math.min(n1, this.bot - this.cy + 1); i++) {
							this.screen.splice(this.cy, 1);
							this.screen.splice(this.bot, 0, this.blankRow(this.eraseStyle()));
						}
						for (let y = this.cy; y <= this.bot; y++) this.mark(y);
						this.cx = 0;
					}
					break;
				case '@': {
					const row = rowOf(this.cy);
					const n = Math.min(n1, cols - this.cx);
					row.ch.splice(this.cx, 0, ...new Array(n).fill(' '));
					row.st.splice(this.cx, 0, ...new Array(n).fill(this.eraseStyle()));
					row.ch.length = cols;
					row.st.length = cols;
					this.mark(this.cy);
					break;
				}
				case 'P': {
					const row = rowOf(this.cy);
					const n = Math.min(n1, cols - this.cx);
					row.ch.splice(this.cx, n);
					row.st.splice(this.cx, n);
					while (row.ch.length < cols) {
						row.ch.push(' ');
						row.st.push(this.eraseStyle());
					}
					this.mark(this.cy);
					break;
				}
				case 'X': {
					const row = rowOf(this.cy);
					for (let x = this.cx; x < Math.min(cols, this.cx + n1); x++) {
						row.ch[x] = ' ';
						row.st[x] = this.eraseStyle();
					}
					this.mark(this.cy);
					break;
				}
				case 'S':
					this.scrollUp(n1);
					break;
				case 'T':
					this.scrollDown(n1);
					break;
				case 'm':
					this.sgr(raw);
					break;
				case 'r': {
					const t = Math.max(1, p[0] || 1) - 1;
					const b = Math.min(rows, p[1] || rows) - 1;
					if (b > t) {
						this.top = t;
						this.bot = b;
						this.cx = 0;
						this.cy = this.modes.origin ? t : 0;
						this.wrap = false;
					}
					break;
				}
				case 's':
					this.saveCursor();
					break;
				case 'u':
					this.restoreCursor();
					break;
				case 'h':
				case 'l':
					for (const mode of p) if (mode === 4) this.modes.insert = final === 'h';
					break;
				case 'g':
					if (p[0] === 3) this.tabs.clear();
					else if (!p[0]) this.tabs.delete(this.cx);
					break;
				case 'n':
					if (p[0] === 5) this.reply('\x1b[0n');
					else if (p[0] === 6) this.reply('\x1b[' + (this.cy + 1 - (this.modes.origin ? this.top : 0)) + ';' + (this.cx + 1) + 'R');
					break;
				case 'c':
					if (!p[0]) this.reply('\x1b[?62;c');
					break;
				case 't':
					if (p[0] === 18) this.reply('\x1b[8;' + rows + ';' + cols + 't');
					break;
				default:
					break;
			}
		}

		reply(text) {
			if (this.hooks.reply) this.hooks.reply(text);
		}

		privateMode(mode, on) {
			switch (mode) {
				case 1:
					this.modes.appCursor = on;
					break;
				case 6:
					this.modes.origin = on;
					this.cx = 0;
					this.cy = on ? this.top : 0;
					break;
				case 7:
					this.modes.autowrap = on;
					break;
				case 25:
					this.modes.cursor = on;
					break;
				case 47:
				case 1047:
					this.setAlt(on);
					break;
				case 1048:
					if (on) this.saveCursor();
					else this.restoreCursor();
					break;
				case 1049:
					this.setAlt(on);
					break;
				case 2004:
					this.modes.bracketed = on;
					break;
				default:
					break;
			}
		}

		eraseRange(y, x0, x1) {
			const row = this.screen[y];
			const s = this.eraseStyle();
			for (let x = x0; x < x1; x++) {
				row.ch[x] = ' ';
				row.st[x] = s;
			}
			this.mark(y);
		}

		eraseDisplay(mode) {
			if (mode === 0) {
				this.eraseRange(this.cy, this.cx, this.cols);
				for (let y = this.cy + 1; y < this.rows; y++) this.eraseRange(y, 0, this.cols);
			} else if (mode === 1) {
				for (let y = 0; y < this.cy; y++) this.eraseRange(y, 0, this.cols);
				this.eraseRange(this.cy, 0, this.cx + 1);
			} else if (mode === 2 || mode === 3) {
				for (let y = 0; y < this.rows; y++) this.eraseRange(y, 0, this.cols);
				if (mode === 3 && this.hooks.clearHistory) this.hooks.clearHistory();
			}
		}

		eraseLine(mode) {
			if (mode === 0) this.eraseRange(this.cy, this.cx, this.cols);
			else if (mode === 1) this.eraseRange(this.cy, 0, this.cx + 1);
			else if (mode === 2) this.eraseRange(this.cy, 0, this.cols);
		}

		sgr(raw) {
			const pen = this.pen;
			const list = raw.length ? raw : ['0'];
			for (let i = 0; i < list.length; i++) {
				const parts = list[i].split(':');
				const n = parseInt(parts[0], 10) || 0;
				if (n === 0) {
					pen.f = null;
					pen.b = null;
					pen.a = 0;
				} else if (n === 1) pen.a |= A_BOLD;
				else if (n === 2) pen.a |= A_DIM;
				else if (n === 3) pen.a |= A_ITALIC;
				else if (n === 4) pen.a |= A_UNDERLINE;
				else if (n === 7) pen.a |= A_INVERSE;
				else if (n === 8) pen.a |= A_HIDDEN;
				else if (n === 9) pen.a |= A_STRIKE;
				else if (n === 22) pen.a &= ~(A_BOLD | A_DIM);
				else if (n === 23) pen.a &= ~A_ITALIC;
				else if (n === 24) pen.a &= ~A_UNDERLINE;
				else if (n === 27) pen.a &= ~A_INVERSE;
				else if (n === 28) pen.a &= ~A_HIDDEN;
				else if (n === 29) pen.a &= ~A_STRIKE;
				else if (n >= 30 && n <= 37) pen.f = n - 30;
				else if (n === 39) pen.f = null;
				else if (n >= 40 && n <= 47) pen.b = n - 40;
				else if (n === 49) pen.b = null;
				else if (n >= 90 && n <= 97) pen.f = n - 90 + 8;
				else if (n >= 100 && n <= 107) pen.b = n - 100 + 8;
				else if (n === 38 || n === 48) {
					// 38;5;N и 38;2;R;G;B, а также вариант через двоеточия 38:2::R:G:B
					let kind;
					let vals;
					if (parts.length > 1) {
						kind = parseInt(parts[1], 10);
						vals = parts.slice(2).map((x) => parseInt(x, 10) || 0);
						if (kind === 2 && vals.length >= 4) vals = vals.slice(1); // пустое поле цветового пространства
					} else {
						kind = parseInt(list[i + 1], 10);
						if (kind === 5) {
							vals = [parseInt(list[i + 2], 10) || 0];
							i += 2;
						} else if (kind === 2) {
							vals = [parseInt(list[i + 2], 10) || 0, parseInt(list[i + 3], 10) || 0, parseInt(list[i + 4], 10) || 0];
							i += 4;
						} else {
							i += 1;
						}
					}
					let color = null;
					if (kind === 5 && vals && vals[0] >= 0 && vals[0] <= 255) color = vals[0];
					else if (kind === 2 && vals && vals.length >= 3) color = '#' + vals.slice(0, 3).map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
					if (color !== null) {
						if (n === 38) pen.f = color;
						else pen.b = color;
					}
				}
			}
		}

		// Текст строки без хвостовых пробелов (для проверок и копирования)
		lineText(y) {
			return this.screen[y].ch.join('').replace(/\s+$/, '');
		}

		// Ключи нажатий, зависящие от режима (стрелки в «прикладном» режиме идут как ESC O)
		cursorKey(letter) {
			return this.modes.appCursor ? '\x1bO' + letter : '\x1b[' + letter;
		}
	}

	// CSS-значение цвета ячейки: палитра, #rrggbb или null (цвет по умолчанию)
	function cssColor(c) {
		if (c === null || c === undefined) return null;
		return typeof c === 'number' ? paletteColor(c) : c;
	}

	// Стиль в виде строки для атрибута style: инверсия меняет цвета местами, затемнение приглушает текст
	function styleCss(st) {
		let fg = cssColor(st.f);
		let bg = cssColor(st.b);
		if (st.a & A_INVERSE) {
			const f = fg || 'var(--t-fg)';
			const b = bg || 'var(--t-bg)';
			fg = b;
			bg = f;
		}
		let css = '';
		if (st.a & A_HIDDEN) fg = bg || 'var(--t-bg)';
		if (fg) css += 'color:' + fg + ';';
		if (bg) css += 'background:' + bg + ';';
		if (st.a & A_BOLD) css += 'font-weight:700;';
		if (st.a & A_DIM) css += 'opacity:.6;';
		if (st.a & A_ITALIC) css += 'font-style:italic;';
		const deco = [(st.a & A_UNDERLINE) && 'underline', (st.a & A_STRIKE) && 'line-through'].filter(Boolean);
		if (deco.length) css += 'text-decoration:' + deco.join(' ') + ';';
		return css;
	}

	const api = { Term, paletteColor, styleCss };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else Object.assign(globalThis, api);
})();
