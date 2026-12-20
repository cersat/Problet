// Что считать в подсказке адресной строки: отбор запросов, похожих на математику, и вызов ядра DarCalc.
// Ядро скачивается из релиза «Ядро» (calcengine.js) и сюда приходит готовым объектом, поэтому здесь его нет.

const WORD_OK = /^(?:asin|acos|atan|sin|cos|tan|ctg|sqrt|log2|log|ln|lg|abs|pi|[a-z])$/i;
const ALLOWED = /^[0-9a-z+\-*/:^=<>≤≥≠().,;|!%√π²³×÷−–\s#]+$/i;
const MAX_LEN = 120;

// Похоже ли на математику: есть цифра, знак действия или сравнения, нет слов, адресов, дат и телефонов
function looksLikeMath(q) {
	const s = String(q || '').trim();
	if (!s || s.length > MAX_LEN || !ALLOWED.test(s)) return false;
	if (/:\/\//.test(s) || !/[0-9√π]/.test(s)) return false;
	if (!/[+\-*/:^=<>≤≥≠!%√|×÷−–]|[a-z0-9)]\(/i.test(s)) return false;
	if (/\d\s+\d/.test(s)) return false; // телефон, номер
	if (/^\d{1,4}[-./]\d{1,2}[-./]\d{1,4}$/.test(s)) return false; // дата
	if (/^[+-]?\d[\d\s]*$/.test(s)) return false;
	for (const run of s.match(/[a-z]+/gi) || []) if (!WORD_OK.test(run)) return false;
	return true;
}

const normalize = (t) => String(t).replace(/\s+/g, '').replace(/[−–]/g, '-').replace(/[×]/g, '*').replace(/[÷]/g, '/').toLowerCase();

// Все буквы запроса считаются неизвестными: подсказка отвечает «чему равны эти буквы».
// letters — правило ядра (pages/calc-letters.js): его встроенные слова вроде pi и sin на буквы не разбираются
function unknownsOf(q, letters) {
	return [...new Set(letters(String(q)).filter((c) => /^[a-z]$/i.test(c)).map((c) => c.toLowerCase()))];
}

// Строка ответа для подсказки или null, если сказать нечего
function compute(core, q, letters) {
	if (!looksLikeMath(q)) return null;
	const text = String(q).trim();
	const vars = unknownsOf(text, letters);
	const relation = /[=<>≤≥≠]/.test(text);
	let res;
	try {
		res = relation && vars.length ? core.solve(text, { unknown: vars }) : core.evaluate(text);
	} catch (e) {
		return null;
	}
	if (!res || !res.ok || !res.answer) return null;
	const answer = String(res.answer).trim();
	if (!answer || answer.length > 200 || normalize(answer) === normalize(text)) return null;
	return answer;
}

module.exports = { looksLikeMath, unknownsOf, compute };
