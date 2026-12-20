// Страница problet://calc: свой интерфейс к ядру DarCalc. Ядро скачивается браузером (calcengine.js) и отдаётся как calc-core.js
const $ = (id) => document.getElementById(id);
const view = $('view');

// ---------- Ядро в потоке ----------
let worker = null;
let seq = 0;
const pending = new Map();
const TIMEOUT = 8000;

function startWorker() {
	worker = new Worker('calc-run.js');
	worker.onmessage = (ev) => {
		const p = pending.get(ev.data.id);
		if (!p) return;
		pending.delete(ev.data.id);
		clearTimeout(p.timer);
		if (ev.data.error) p.reject(new Error(ev.data.error));
		else p.resolve(ev.data.result);
	};
	worker.onerror = () => {
		for (const [, p] of pending) p.reject(new Error('Ядро калькулятора не запустилось'));
		pending.clear();
		worker = null;
	};
}

function core(path, ...args) {
	if (!worker) startWorker();
	return new Promise((resolve, reject) => {
		const id = ++seq;
		const timer = setTimeout(() => {
			pending.delete(id);
			worker.terminate();
			worker = null; // зависшее вычисление обрывается
			reject(new Error('Считается слишком долго, вычисление остановлено'));
		}, TIMEOUT);
		pending.set(id, { resolve, reject, timer });
		worker.postMessage({ id, path, args });
	});
}

// ---------- Разметка ----------
// replaceChildren превращает null в текст «null»: пустые узлы выкидываем
const nativeReplace = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
	return nativeReplace.apply(this, kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
};

function el(tag, props, ...kids) {
	const n = document.createElement(tag);
	for (const [k, v] of Object.entries(props || {})) {
		if (k === 'class') n.className = v;
		else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
		else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
	}
	for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
	return n;
}
const field = (label, input) => el('label', { class: 'f' }, label, input);
const later = (fn, ms = 250) => {
	let t = null;
	return (...a) => {
		clearTimeout(t);
		t = setTimeout(() => fn(...a), ms);
	};
};
const text = (v) => (typeof v === 'bigint' ? v.toString() : String(v));
const tags = (list) => el('div', { class: 'tags' }, list.map((v) => el('span', {}, text(v))));
const resultBox = (title) => el('div', { class: 'card' }, el('h4', {}, title));

function showError(box, e) {
	box.replaceChildren(el('div', { class: 'error' }, String((e && e.message) || e)));
}

// ---------- Вкладка «Уравнения» ----------
// Буквы-переменные по правилу ядра: его встроенные слова (pi, sin, arcsin, log_2…) на буквы не разбираются. Правило берётся при загрузке ядра
let letterRule = CalcLetters.fallback;
const latinLetters = (s) => letterRule(s).filter((c) => /^[a-z]$/i.test(c));
const lettersOf = (s) => [...new Set(latinLetters(s).map((c) => c.toLowerCase()))];

const eqState = { input: '', off: new Set(), values: {}, radians: false, fractions: false };

// Ответ ядра — общий вид («x = -0.5*b+5.5»), а числа после подстановки значений ядро кладёт в шаг «с подстановкой: x = 4»
function substitutedAnswer(res) {
	for (const s of res.steps || []) {
		const m = /^\s*с подстановкой:\s*(.+)$/.exec(s);
		if (m) return m[1].trim();
	}
	return res.answer;
}

function tabEquations(pane, preset) {
	if (preset !== undefined) eqState.input = preset;
	const input = el('input', { type: 'text', class: 'big', placeholder: '2x+3=11   x^2-4>0   x+y=5; x-y=1   2^10+√16', value: eqState.input, spellcheck: 'false', autocomplete: 'off' });
	const keys = el('div', { class: 'row keys' }, ['√', '²', 'π', '≤', '≥', '≠', '|x|', '^', '(', ')'].map((k) => el('button', { type: 'button', on: { click: () => {
		const s = input.selectionStart;
		const ins = k === '|x|' ? '||' : k === 'π' ? 'pi' : k;
		input.setRangeText(ins, s, input.selectionEnd, 'end');
		if (k === '|x|') input.setSelectionRange(s + 1, s + 1);
		input.focus();
		input.dispatchEvent(new Event('input'));
	} } }, k)));
	const chips = el('div', { class: 'vars' });
	const rad = el('input', { type: 'checkbox' });
	const frac = el('input', { type: 'checkbox' });
	rad.checked = eqState.radians;
	frac.checked = eqState.fractions;
	const out = resultBox('Ответ');
	const steps = el('details', {});
	const run = async () => {
		const q = input.value.trim();
		eqState.input = input.value;
		if (!q) {
			out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'muted' }, 'Введи выражение, уравнение, неравенство или систему через «;». Буквы по умолчанию считаются неизвестными.'));
			steps.replaceChildren();
			return;
		}
		const letters = lettersOf(q);
		const unknown = letters.filter((l) => !eqState.off.has(l));
		const values = {};
		for (const l of letters) if (eqState.off.has(l) && (eqState.values[l] || '').trim()) values[l] = eqState.values[l].trim();
		const relation = /[=<>≤≥≠]/.test(q);
		const opts = { unknown, values, radians: rad.checked, fractions: frac.checked };
		try {
			const res = await core(relation && unknown.length ? 'solve' : 'evaluate', q, opts);
			if (input.value.trim() !== q) return;
			if (!res.ok) {
				out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'error' }, res.error));
				steps.replaceChildren();
				return;
			}
			out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'answer' }, substitutedAnswer(res)));
			steps.replaceChildren(...(res.steps && res.steps.length ? [el('summary', {}, 'Решение по шагам'), el('ol', { class: 'steps' }, res.steps.map((s) => el('li', {}, s.replace(/^\d+\.\s*/, ''))))] : []));
		} catch (e) {
			showError(out, e);
			steps.replaceChildren();
		}
	};
	const drawLetters = () => {
		const letters = lettersOf(input.value);
		chips.replaceChildren(...letters.map((l) => {
			const isUnknown = !eqState.off.has(l);
			const cb = el('input', { type: 'checkbox', on: { change: () => {
				if (cb.checked) eqState.off.delete(l);
				else eqState.off.add(l);
				drawLetters();
				run();
			} } });
			cb.checked = isUnknown;
			const val = el('input', { type: 'text', value: eqState.values[l] || '', disabled: isUnknown, placeholder: isUnknown ? 'неизвестная' : 'число, дробь 3/4 или выражение', on: { input: (ev) => {
				eqState.values[l] = ev.target.value;
				runLater();
			} } });
			return el('div', { class: 'varrow' }, el('b', { class: 'vname' }, l), el('label', { class: 'row' }, cb, 'Неизвестная'), val);
		}));
	};
	const runLater = later(run);
	input.addEventListener('input', () => {
		drawLetters();
		runLater();
	});
	rad.addEventListener('change', () => {
		eqState.radians = rad.checked;
		run();
	});
	frac.addEventListener('change', () => {
		eqState.fractions = frac.checked;
		run();
	});
	pane.append(input, keys, chips, el('div', { class: 'row' }, el('label', { class: 'row' }, rad, 'Углы в радианах'), el('label', { class: 'row' }, frac, 'Ответ дробью')), out, steps);
	drawLetters();
	run();
	input.focus();
}

// ---------- НОД / НОК ----------
function tabGcd(pane) {
	const a = el('input', { type: 'text', value: '12', inputmode: 'numeric', autocomplete: 'off' });
	const b = el('input', { type: 'text', value: '18', inputmode: 'numeric', autocomplete: 'off' });
	const out = resultBox('Результат');
	const run = async () => {
		try {
			const r = await core('gcdLcm', a.value.trim() || '0', b.value.trim() || '0');
			out.replaceChildren(el('h4', {}, 'Результат'), el('div', { class: 'answer' }, 'НОД = ' + text(r.gcd) + '\nНОК = ' + text(r.lcm)), el('h4', {}, 'Общие делители' + (r.divisorsTruncated ? ' (список обрезан)' : '')), tags(r.divisors));
		} catch (e) {
			showError(out, /^[+-]?\d+$/.test(a.value.trim()) && /^[+-]?\d+$/.test(b.value.trim()) ? e : new Error('Введи два целых числа, отличных от нуля'));
		}
	};
	const runLater = later(run);
	a.addEventListener('input', runLater);
	b.addEventListener('input', runLater);
	pane.append(el('div', { class: 'row' }, el('div', { class: 'grow' }, field('Первое число', a)), el('div', { class: 'grow' }, field('Второе число', b))), out);
	run();
}

// ---------- Число ----------
function tabNumber(pane) {
	const input = el('input', { type: 'text', class: 'big', value: '360', placeholder: '360   0,1(6)   3/7   1.25', autocomplete: 'off', spellcheck: 'false' });
	const out = el('div', { class: 'pane', style: 'max-width:none' });
	const run = async () => {
		const q = input.value.trim();
		if (!q) {
			out.replaceChildren();
			return;
		}
		try {
			const r = await core('numberInfo', q);
			if (!r.ok) {
				out.replaceChildren(el('div', { class: 'error' }, r.error));
				return;
			}
			const cards = [el('div', { class: 'card' }, el('table', { class: 'facts' }, r.facts.map((f) => el('tr', {}, el('td', {}, f.label), el('td', {}, f.value)))))];
			const joined = (v, sep) => (Array.isArray(v) ? v.map(text).join(sep) : text(v));
			if (r.factorization) cards.push(el('div', { class: 'card' }, el('h4', {}, r.factorizationTitle || 'Разложение на множители'), el('div', { class: 'answer' }, joined(r.factorization, ' × '))));
			if (r.divisors) cards.push(el('div', { class: 'card' }, el('h4', {}, 'Делители'), el('div', {}, joined(r.divisors, ', '))));
			if (r.firstMultiples) cards.push(el('div', { class: 'card' }, el('h4', {}, 'Первые кратные'), el('div', {}, joined(r.firstMultiples, ', '))));
			if (r.decompositions) cards.push(el('div', { class: 'card' }, el('h4', {}, r.decompositionsTitle || 'Разложения'), el('div', { class: 'steps', style: 'max-height:320px;overflow:auto' }, joined(r.decompositions, '\n'))));
			out.replaceChildren(...cards);
		} catch (e) {
			showError(out, e);
		}
	};
	input.addEventListener('input', later(run));
	pane.append(input, out);
	run();
}

// ---------- Формулы ----------
let customFormulas = [];
function tabFormulas(pane) {
	const builtin = [];
	const select = el('select', {});
	const text1 = el('input', { type: 'text', placeholder: 'S = pi*r^2', autocomplete: 'off', spellcheck: 'false' });
	const vars = el('div', { class: 'row' });
	const out = resultBox('Ответ');
	const frac = el('input', { type: 'checkbox' });
	const save = el('button', { type: 'button' }, 'Сохранить формулу');
	const del = el('button', { type: 'button', class: 'danger' }, 'Удалить');
	const values = {};
	const letters = (f) => [...new Set(latinLetters(f))];
	let titles = {};
	const run = async () => {
		const f = text1.value.trim();
		if (!f) {
			out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'muted' }, 'Выбери формулу или впиши свою, заполни известные значения: пустая буква найдётся.'));
			return;
		}
		const given = {};
		for (const l of letters(f)) if ((values[l] || '').trim()) given[l] = values[l].trim();
		try {
			const r = await core('formulas.solve', f, given, { fractions: frac.checked });
			if (!r.ok) {
				out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'error' }, r.error));
				return;
			}
			out.replaceChildren(el('h4', {}, 'Ответ'), el('div', { class: 'answer' }, r.answer), r.general ? el('div', { class: 'muted' }, r.general) : null, r.steps && r.steps.length ? el('details', {}, el('summary', {}, 'Решение по шагам'), el('ol', { class: 'steps' }, r.steps.map((s) => el('li', {}, s.replace(/^\d+\.\s*/, ''))))) : null);
		} catch (e) {
			showError(out, e);
		}
	};
	const runLater = later(run);
	const drawVars = () => {
		vars.replaceChildren(...letters(text1.value).map((l) => el('label', { class: 'f', style: 'width:130px' }, l + (titles[l] ? ' — ' + titles[l] : ''), el('input', { type: 'text', value: values[l] || '', on: { input: (ev) => {
			values[l] = ev.target.value;
			runLater();
		} } }))));
	};
	const fill = () => {
		const [kind, i] = select.value.split(':');
		const f = kind === 'b' ? builtin[Number(i)] : kind === 'c' ? { text: customFormulas[Number(i)], vars: {} } : null;
		del.classList.toggle('hidden', kind !== 'c');
		if (!f) return;
		text1.value = f.text;
		titles = f.vars || {};
		for (const k of Object.keys(values)) delete values[k];
		drawVars();
		run();
	};
	const drawSelect = () => {
		select.replaceChildren(el('option', { value: 'n' }, 'Своя формула'), ...builtin.map((f, i) => el('option', { value: 'b:' + i }, f.name)), ...customFormulas.map((f, i) => el('option', { value: 'c:' + i }, 'Моя: ' + f)));
	};
	select.addEventListener('change', fill);
	text1.addEventListener('input', () => {
		select.value = 'n';
		del.classList.add('hidden');
		titles = {};
		drawVars();
		runLater();
	});
	frac.addEventListener('change', run);
	save.addEventListener('click', async () => {
		const f = text1.value.trim();
		if (!f || customFormulas.includes(f)) return;
		customFormulas = [...customFormulas, f].slice(-100);
		await problet.setSettings({ calcFormulas: customFormulas });
		drawSelect();
		select.value = 'c:' + (customFormulas.length - 1);
		del.classList.remove('hidden');
	});
	del.addEventListener('click', async () => {
		const [kind, i] = select.value.split(':');
		if (kind !== 'c') return;
		customFormulas = customFormulas.filter((_, k) => k !== Number(i));
		await problet.setSettings({ calcFormulas: customFormulas });
		drawSelect();
		select.value = 'n';
		del.classList.add('hidden');
	});
	pane.append(field('Формула', select), el('div', { class: 'row' }, el('div', { class: 'grow' }, text1), save, del), vars, el('label', { class: 'row' }, frac, 'Ответ дробью'), out);
	core('formulas.builtin').then((list) => {
		builtin.push(...list);
		drawSelect();
		if (builtin.length) {
			select.value = 'b:0';
			fill();
		}
	}).catch((e) => showError(out, e));
	del.classList.add('hidden');
	drawSelect();
}

// ---------- Величины ----------
const UNIT_NAMES = { length: 'Длина', area: 'Площадь', volume: 'Объём', mass: 'Масса', data: 'Данные', time: 'Время', temperature: 'Температура', numsys: 'Системы счисления' };
function tabUnits(pane) {
	const cat = el('select', {});
	const from = el('select', {});
	const to = el('select', {});
	const value = el('input', { type: 'text', class: 'big', value: '1', autocomplete: 'off' });
	const out = resultBox('Результат');
	let cats = {};
	const run = async () => {
		if (!cats[cat.value] || !from.value || !to.value) return;
		try {
			const r = await core('units.convert', cat.value, from.value, to.value, value.value.trim());
			out.replaceChildren(el('h4', {}, 'Результат'), r.ok ? el('div', { class: 'answer' }, r.result) : el('div', { class: 'error' }, r.error));
		} catch (e) {
			showError(out, e);
		}
	};
	const drawUnits = () => {
		const list = cats[cat.value].units;
		for (const s of [from, to]) s.replaceChildren(...list.map((u) => el('option', { value: u.id }, u.label)));
		from.value = list[0].id;
		to.value = list[Math.min(1, list.length - 1)].id;
		run();
	};
	cat.addEventListener('change', drawUnits);
	from.addEventListener('change', run);
	to.addEventListener('change', run);
	value.addEventListener('input', later(run, 150));
	const swap = el('button', { type: 'button', title: 'Поменять местами' }, '⇄');
	swap.addEventListener('click', () => {
		const f = from.value;
		from.value = to.value;
		to.value = f;
		run();
	});
	pane.append(field('Что переводим', cat), value, el('div', { class: 'row' }, el('div', { class: 'grow' }, field('Из', from)), swap, el('div', { class: 'grow' }, field('В', to))), out);
	core('units.categories').then((c) => {
		cats = c;
		cat.replaceChildren(...Object.keys(c).map((k) => el('option', { value: k }, UNIT_NAMES[k] || k)));
		drawUnits();
	}).catch((e) => showError(out, e));
}

// ---------- Множества ----------
function tabSets(pane) {
	const input = el('input', { type: 'text', class: 'big', value: 'x | x > 0', placeholder: 'x | x > 0     x, y | x - y > 0; x - y < 5', autocomplete: 'off', spellcheck: 'false' });
	const domain = el('select', {}, el('option', { value: 'Z' }, 'Целые числа'), el('option', { value: 'N0' }, 'Неотрицательные целые'), el('option', { value: 'N1' }, 'Натуральные'));
	const out = resultBox('Элементы');
	const more = el('button', { type: 'button' }, 'Показать ещё');
	const deepen = el('button', { type: 'button', class: 'hidden' }, 'Искать дольше');
	const check = el('input', { type: 'text', placeholder: '5   или   2, 5', autocomplete: 'off' });
	const member = el('div', { class: 'card' });
	let shown = 0;
	let items = [];
	const run = async (append) => {
		const from = append ? shown + 1 : 1;
		try {
			const r = await core('sets.elements', input.value.trim(), { domain: domain.value, from, to: from + 19 });
			if (!r.ok) {
				out.replaceChildren(el('h4', {}, 'Элементы'), el('div', { class: 'error' }, r.error));
				more.classList.add('hidden');
				deepen.classList.add('hidden');
				return;
			}
			items = append ? items.concat(r.elements) : r.elements;
			shown = items.length;
			out.replaceChildren(el('h4', {}, 'Элементы'), items.length ? tags(items.map((e) => (e.length === 1 ? text(e[0]) : '(' + e.map(text).join('; ') + ')'))) : el('div', { class: 'muted' }, 'Подходящих элементов не нашлось'), el('div', { class: 'muted' }, r.status || ''), r.warning ? el('div', {}, r.warning) : null, r.done ? el('div', { class: 'muted' }, 'Это все элементы множества') : null);
			more.classList.toggle('hidden', !!r.done || !items.length);
			deepen.classList.toggle('hidden', !r.canDeepen);
		} catch (e) {
			showError(out, e);
		}
	};
	const runCheck = async () => {
		if (!check.value.trim()) {
			member.replaceChildren(el('h4', {}, 'Входит ли в множество'), el('div', { class: 'muted' }, 'Впиши число или набор чисел'));
			return;
		}
		try {
			const r = await core('sets.contains', input.value.trim(), check.value.trim(), { domain: domain.value });
			member.replaceChildren(el('h4', {}, 'Входит ли в множество'), r.ok ? el('div', { class: 'answer' }, r.member === null ? 'Не удалось определить' : r.member ? 'Входит' : 'Не входит') : el('div', { class: 'error' }, r.error), r.text ? el('div', { class: 'muted' }, r.text) : null);
		} catch (e) {
			showError(member, e);
		}
	};
	const again = later(() => {
		run(false);
		runCheck();
	});
	input.addEventListener('input', again);
	domain.addEventListener('change', again);
	check.addEventListener('input', later(runCheck, 200));
	more.addEventListener('click', () => run(true));
	deepen.addEventListener('click', async () => {
		await core('sets.deepen');
		run(false);
	});
	pane.append(input, field('Где ищем', domain), out, el('div', { class: 'row' }, more, deepen), field('Проверить число', check), member);
	run(false);
	runCheck();
}

// ---------- Пространство ----------
const spaceState = { points: [], circles: [], nextId: 1, view: { cx: 0, cy: 0, scale: 40 }, includeUnnamed: false };

function tabSpace(pane) {
	pane.className = 'space';
	const side = el('div', { class: 'side' });
	const canvas = el('canvas', {});
	const out = el('div', { class: 'out' });
	let M = null;
	const toNum = (q) => Number(q.n) / Number(q.d);
	const pointsBox = el('div', {});
	const circlesBox = el('div', {});
	const used = () => spaceState.points.map((p) => p.nm);

	const parse = async (path, ...a) => core(path, ...a);

	const addPoint = async () => {
		const nm = await core('space.freeName', used(), await core('space.parseName', 'A'));
		spaceState.points.push({ id: spaceState.nextId++, nm, x: await core('space.parseCoord', '0'), y: await core('space.parseCoord', '0'), xs: '0', ys: '0' });
		drawLists();
		recompute();
	};
	const recompute = later(async () => {
		try {
			const state = { points: spaceState.points.map((p) => ({ id: p.id, nm: p.nm, x: p.x, y: p.y })), circles: spaceState.circles.filter((c) => c.r).map((c) => ({ id: c.id, centerId: c.centerId, r: c.r })), foundNames: {}, linePick: {} };
			M = await core('space.compute', state, { deterministic: true, includeUnnamed: spaceState.includeUnnamed });
			await describe();
			draw();
		} catch (e) {
			M = null;
			out.replaceChildren(el('div', { class: 'error' }, String(e.message || e)));
			draw();
		}
	}, 150);
	const names = new Map();
	const nameOf = async (nm) => (nm ? core('space.nameToString', nm) : '?');
	const describe = async () => {
		const blocks = [];
		const sec = (title, rows) => rows.length && blocks.push(el('div', { class: 'card' }, el('h4', {}, title), rows.map((r) => el('div', {}, r))));
		const lines = [];
		for (const l of M.lines) lines.push([el('b', {}, 'Прямая ' + l.title), ' через ' + (await Promise.all(l.pts.filter((p) => p.nm).map((p) => nameOf(p.nm)))).join(', ')]);
		sec('Прямые', lines);
		const segs = [];
		for (const s of M.segs) segs.push([el('b', {}, s.key), ' = ' + (await core('space.lengthText', s.len2))]);
		sec('Отрезки', segs);
		const figs = [];
		for (const f of M.figs) {
			const pts = (await Promise.all(f.pts.map((p) => nameOf(p.nm)))).join('');
			figs.push([el('b', {}, (f.kind || 'Фигура') + ' ' + pts), f.area ? ', площадь ' + (await core('space.coordToString', f.area)) : '']);
		}
		sec('Фигуры', figs);
		const angs = [];
		for (const a of M.angles.slice(0, 60)) angs.push([el('b', {}, '∠' + a.key), ' = ' + (await core('space.angleText', a.info, false))]);
		sec('Углы', angs);
		const circs = [];
		for (const c of M.circles) circs.push([el('b', {}, 'Окружность'), ' с центром ' + (await nameOf(c.center && c.center.nm)) + ', r = ' + (await core('space.coordToString', c.r))]);
		sec('Окружности', circs);
		if (M.notices && M.notices.length) blocks.push(el('div', { class: 'card muted' }, M.notices.join('\n')));
		out.replaceChildren(...blocks);
	};

	const drawLists = async () => {
		const rows = [];
		for (const p of spaceState.points) {
			const name = await core('space.nameToString', p.nm);
			rows.push(el('div', { class: 'list-row' },
				el('b', { style: 'width:28px' }, name),
				el('input', { type: 'text', value: p.xs, title: 'x', on: { input: async (ev) => {
					p.xs = ev.target.value;
					const v = await core('space.parseCoord', p.xs);
					ev.target.style.borderColor = v ? '' : 'var(--danger)';
					if (v) {
						p.x = v;
						recompute();
					}
				} } }),
				el('input', { type: 'text', value: p.ys, title: 'y', on: { input: async (ev) => {
					p.ys = ev.target.value;
					const v = await core('space.parseCoord', p.ys);
					ev.target.style.borderColor = v ? '' : 'var(--danger)';
					if (v) {
						p.y = v;
						recompute();
					}
				} } }),
				el('button', { type: 'button', class: 'danger', title: 'Удалить точку', on: { click: () => {
					spaceState.points = spaceState.points.filter((q) => q !== p);
					spaceState.circles = spaceState.circles.filter((c) => c.centerId !== p.id);
					drawLists();
					recompute();
				} } }, '×')));
		}
		pointsBox.replaceChildren(...rows);
		const crow = [];
		for (const c of spaceState.circles) {
			const sel = el('select', { style: 'width:80px' }, await Promise.all(spaceState.points.map(async (p) => el('option', { value: p.id }, await core('space.nameToString', p.nm)))));
			sel.value = String(c.centerId);
			sel.addEventListener('change', () => {
				c.centerId = Number(sel.value);
				recompute();
			});
			crow.push(el('div', { class: 'list-row' }, 'центр', sel, 'r', el('input', { type: 'text', value: c.rs, style: 'width:70px', on: { input: async (ev) => {
				c.rs = ev.target.value;
				const v = await core('space.parseCoord', c.rs);
				ev.target.style.borderColor = v && toNum(v) > 0 ? '' : 'var(--danger)';
				c.r = v && toNum(v) > 0 ? v : null;
				recompute();
			} } }), el('button', { type: 'button', class: 'danger', on: { click: () => {
				spaceState.circles = spaceState.circles.filter((q) => q !== c);
				drawLists();
				recompute();
			} } }, '×')));
		}
		circlesBox.replaceChildren(...crow);
	};

	const addCircle = async () => {
		if (!spaceState.points.length) return;
		spaceState.circles.push({ id: spaceState.nextId++, centerId: spaceState.points[0].id, r: await core('space.parseCoord', '1'), rs: '1' });
		drawLists();
		recompute();
	};

	// Холст: сетка, оси, прямые, окружности, точки. Колесо — масштаб, перетаскивание — сдвиг
	const v = spaceState.view;
	const fit = () => {
		const r = canvas.getBoundingClientRect();
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.max(10, Math.round(r.width * dpr));
		canvas.height = Math.max(10, Math.round(r.height * dpr));
		return { w: r.width, h: r.height, dpr };
	};
	const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
	function draw() {
		const { w, h, dpr } = fit();
		const ctx = canvas.getContext('2d');
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const X = (x) => w / 2 + (x - v.cx) * v.scale;
		const Y = (y) => h / 2 - (y - v.cy) * v.scale;
		const border = css('--border') || '#333';
		const strong = css('--border-strong') || '#555';
		const text1 = css('--text') || '#ddd';
		const accent = css('--accent') || '#7c8cff';
		let step = 1;
		while (step * v.scale < 28) step *= step.toString().startsWith('1') ? 2 : step.toString().startsWith('2') ? 2.5 : 2;
		while (step * v.scale > 120) step /= 2;
		ctx.lineWidth = 1;
		ctx.font = '11px system-ui, sans-serif';
		ctx.fillStyle = css('--muted') || '#999';
		const x0 = Math.floor((v.cx - w / 2 / v.scale) / step) * step;
		const x1 = v.cx + w / 2 / v.scale;
		const y0 = Math.floor((v.cy - h / 2 / v.scale) / step) * step;
		const y1 = v.cy + h / 2 / v.scale;
		const lab = (n) => String(Math.round(n * 1000) / 1000);
		for (let x = x0; x <= x1; x += step) {
			ctx.strokeStyle = Math.abs(x) < 1e-9 ? strong : border;
			ctx.beginPath();
			ctx.moveTo(Math.round(X(x)) + 0.5, 0);
			ctx.lineTo(Math.round(X(x)) + 0.5, h);
			ctx.stroke();
			if (Math.abs(x) > 1e-9) ctx.fillText(lab(x), X(x) + 3, Math.min(h - 4, Math.max(12, Y(0) + 12)));
		}
		for (let y = y0; y <= y1; y += step) {
			ctx.strokeStyle = Math.abs(y) < 1e-9 ? strong : border;
			ctx.beginPath();
			ctx.moveTo(0, Math.round(Y(y)) + 0.5);
			ctx.lineTo(w, Math.round(Y(y)) + 0.5);
			ctx.stroke();
			if (Math.abs(y) > 1e-9) ctx.fillText(lab(y), Math.min(w - 30, Math.max(4, X(0) + 4)), Y(y) - 3);
		}
		if (!M) return;
		const pos = (p) => [toNum(p.x), toNum(p.y)];
		ctx.strokeStyle = accent;
		ctx.fillStyle = accent;
		ctx.globalAlpha = 0.12;
		for (const f of M.figs) {
			ctx.beginPath();
			f.pts.forEach((p, i) => {
				const [x, y] = pos(p);
				if (i) ctx.lineTo(X(x), Y(y));
				else ctx.moveTo(X(x), Y(y));
			});
			ctx.closePath();
			ctx.fill();
		}
		ctx.globalAlpha = 1;
		ctx.lineWidth = 1.5;
		for (const l of M.lines) {
			const pts = l.pts.map(pos);
			if (pts.length < 2) continue;
			const a = pts[0];
			const b = pts[pts.length - 1];
			const dx = b[0] - a[0];
			const dy = b[1] - a[1];
			const len = Math.hypot(dx, dy) || 1;
			const far = (w + h) / v.scale;
			ctx.globalAlpha = 0.45;
			ctx.beginPath();
			ctx.moveTo(X(a[0] - (dx / len) * far), Y(a[1] - (dy / len) * far));
			ctx.lineTo(X(b[0] + (dx / len) * far), Y(b[1] + (dy / len) * far));
			ctx.stroke();
			ctx.globalAlpha = 1;
		}
		for (const c of M.circles) {
			const [cx, cy] = pos(c.center || c);
			ctx.beginPath();
			ctx.arc(X(cx), Y(cy), toNum(c.r) * v.scale, 0, Math.PI * 2);
			ctx.stroke();
		}
		ctx.font = '13px system-ui, sans-serif';
		for (const p of M.pts) {
			const [x, y] = pos(p);
			ctx.beginPath();
			ctx.arc(X(x), Y(y), p.user ? 4 : 3, 0, Math.PI * 2);
			ctx.fillStyle = p.user ? accent : (css('--muted') || '#999');
			ctx.fill();
			if (p.nm) {
				ctx.fillStyle = text1;
				ctx.fillText(nameText(p.nm), X(x) + 7, Y(y) - 7);
			}
		}
	}
	const sub = '₀₁₂₃₄₅₆₇₈₉';
	const nameText = (nm) => nm.L + (nm.n ? String(nm.n).split('').map((d) => sub[d]).join('') : '');
	let drag = null;
	canvas.addEventListener('pointerdown', (ev) => {
		drag = { x: ev.clientX, y: ev.clientY, cx: v.cx, cy: v.cy };
		canvas.setPointerCapture(ev.pointerId);
		canvas.classList.add('drag');
	});
	canvas.addEventListener('pointermove', (ev) => {
		if (!drag) return;
		v.cx = drag.cx - (ev.clientX - drag.x) / v.scale;
		v.cy = drag.cy + (ev.clientY - drag.y) / v.scale;
		draw();
	});
	const stop = () => {
		drag = null;
		canvas.classList.remove('drag');
	};
	canvas.addEventListener('pointerup', stop);
	canvas.addEventListener('pointercancel', stop);
	canvas.addEventListener('wheel', (ev) => {
		ev.preventDefault();
		const r = canvas.getBoundingClientRect();
		const mx = v.cx + (ev.clientX - r.left - r.width / 2) / v.scale;
		const my = v.cy - (ev.clientY - r.top - r.height / 2) / v.scale;
		v.scale = Math.min(4000, Math.max(2, v.scale * (ev.deltaY < 0 ? 1.15 : 1 / 1.15)));
		v.cx = mx - (ev.clientX - r.left - r.width / 2) / v.scale;
		v.cy = my + (ev.clientY - r.top - r.height / 2) / v.scale;
		draw();
	}, { passive: false });
	new ResizeObserver(draw).observe(canvas);

	const unnamed = el('input', { type: 'checkbox' });
	unnamed.checked = spaceState.includeUnnamed;
	unnamed.addEventListener('change', () => {
		spaceState.includeUnnamed = unnamed.checked;
		recompute();
	});
	side.append(
		el('div', { class: 'card' }, el('h4', {}, 'Точки'), pointsBox, el('button', { type: 'button', on: { click: addPoint } }, 'Добавить точку')),
		el('div', { class: 'card' }, el('h4', {}, 'Окружности'), circlesBox, el('button', { type: 'button', on: { click: addCircle } }, 'Добавить окружность')),
		el('label', { class: 'row' }, unnamed, 'Строить фигуры через безымянные найденные точки'),
		out,
	);
	pane.append(side, canvas);
	drawLists();
	recompute();
	if (!spaceState.points.length) addPoint();
}

// ---------- Вкладки ----------
const TABS = [
	['eq', 'Уравнения', tabEquations],
	['gcd', 'НОД / НОК', tabGcd],
	['num', 'Число', tabNumber],
	['formulas', 'Формулы', tabFormulas],
	['units', 'Величины', tabUnits],
	['sets', 'Множества', tabSets],
	['space', 'Пространство', tabSpace],
];
let current = 'eq';

function open(id, preset) {
	current = id;
	for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.id === id);
	const pane = el('div', { class: 'pane' });
	view.replaceChildren(pane);
	TABS.find((t) => t[0] === id)[2](pane, preset);
	pane.className = id === 'space' ? 'space' : 'pane';
}

// ---------- Запуск ----------
async function loadCore() {
	try {
		const r = await fetch('calc-core.js', { cache: 'no-store' });
		if (!r.ok) return false;
		letterRule = CalcLetters.fromCore(await r.text()) || CalcLetters.fallback;
		return true;
	} catch (e) {
		return false;
	}
}

async function start() {
	const params = new URLSearchParams(location.search);
	const q = params.get('q');
	for (const [id, title] of TABS) $('tabs').append(el('button', { 'data-id': id, role: 'tab', on: { click: () => open(id) } }, title));
	try {
		customFormulas = ((await problet.getSettings()).settings.calcFormulas) || [];
	} catch (e) { /* без настроек остаётся пустой список */ }
	if (!(await loadCore())) {
		$('boot').classList.remove('hidden');
		$('boot-text').textContent = 'Ядро калькулятора ещё не скачано: оно загружается из релиза «Ядро» репозитория DarCalc на GitHub. Нужен интернет.';
		const tryLoad = async () => {
			$('boot-retry').disabled = true;
			$('boot-text').textContent = 'Скачиваю ядро…';
			const res = await problet.calcCore().catch((e) => ({ ok: false, error: String(e.message || e) }));
			$('boot-retry').disabled = false;
			if (res.ok && (await loadCore())) {
				$('boot').classList.add('hidden');
				open(q ? 'eq' : current, q === null ? undefined : q);
				return;
			}
			$('boot-text').textContent = 'Не удалось скачать ядро: ' + (res.error || 'нет ответа') + '. Проверь соединение и нажми кнопку ещё раз.';
		};
		$('boot-retry').addEventListener('click', tryLoad);
		tryLoad();
		return;
	}
	open('eq', q === null ? undefined : q);
}
start();
