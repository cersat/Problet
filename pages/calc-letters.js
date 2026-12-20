// Какие буквы выражения — переменные. Правило берётся из текста самого ядра DarCalc (FN_WORD_SRC и LETTER_RX):
// встроенные слова ядра (pi, sin, arcsin, tg, log_2…) переменными не считаются, каждая остальная буква — своя переменная.
// Подключается и страницей калькулятора (глобальный CalcLetters), и главным процессом (require)
(function (root) {
	'use strict';

	// Содержимое строки в одинарных кавычках из исходника ядра
	const STR = "'((?:[^'\\\\]|\\\\.)*)'";
	function unquote(s) {
		try {
			return JSON.parse('"' + s.replace(/\\'/g, "'").replace(/"/g, '\\"') + '"');
		} catch (e) {
			return null;
		}
	}

	function scan(source, flags, text) {
		const out = [];
		for (const m of String(text).match(new RegExp(source, flags)) || []) if (m.length === 1 && !out.includes(m)) out.push(m);
		return out;
	}

	// Функция «текст -> буквы-переменные по порядку появления» по исходнику ядра или null, если в нём не нашлось правила
	function fromCore(src) {
		const fn = new RegExp('\\bconst FN_WORD_SRC = ' + STR).exec(src);
		const rx = new RegExp('\\bconst LETTER_RX = \\(\\) => new RegExp\\(FN_WORD_SRC \\+ ' + STR + ", '(\\w*)'\\)").exec(src);
		if (!fn || !rx) return null;
		const head = unquote(fn[1]);
		const tail = unquote(rx[1]);
		if (head === null || tail === null) return null;
		const source = head + tail;
		try {
			new RegExp(source, rx[2]);
		} catch (e) {
			return null;
		}
		return (text) => scan(source, rx[2], text);
	}

	// Ядро без такого правила: хотя бы pi не разбирается на буквы
	const fallback = (text) => scan('pi|[a-z]', 'gi', text);

	const api = { fromCore, fallback };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.CalcLetters = api;
})(this);
