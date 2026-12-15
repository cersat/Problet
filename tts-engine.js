// Встроенный синтез речи для «Прочитать вслух»: голоса, разбиение текста на куски и поток с движком eSpeak NG.
// Работает без сети и без системных голосов: движок лежит в node_modules (@echogarden/espeak-ng-emscripten)
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Worker } = require('worker_threads');

// Голос = вариант eSpeak поверх языка куска текста (ru или en-us)
const VOICES = [
	{ id: 'male', label: 'Мужской', labelEn: 'Male', variant: 'm1' },
	{ id: 'male2', label: 'Мужской 2', labelEn: 'Male 2', variant: 'm3' },
	{ id: 'female', label: 'Женский', labelEn: 'Female', variant: 'f2' },
	{ id: 'female2', label: 'Женский 2', labelEn: 'Female 2', variant: 'f4' },
];
const voiceOf = (id) => VOICES.find((v) => v.id === id) || VOICES[0];

const CHUNK = 220; // столько символов в куске: первый звук приходит быстро, а паузы между кусками незаметны
const MAX_TEXT = 200000;

// Язык куска по буквам: кириллицы больше — русский, иначе английский
function langOf(text) {
	const cyr = (text.match(/[Ѐ-ӿ]/g) || []).length;
	const lat = (text.match(/[A-Za-z]/g) || []).length;
	return cyr >= lat && cyr > 0 ? 'ru' : 'en-us';
}

// Текст делится по предложениям; длинное предложение режется по пробелам
function split(text) {
	const clean = String(text || '').slice(0, MAX_TEXT).replace(/\r/g, '').replace(/[ \t ]+/g, ' ');
	const sentences = clean.match(/[^.!?…\n]+[.!?…]*|\n+/g) || [];
	const out = [];
	let cur = '';
	const push = () => {
		if (/[\p{L}\p{N}]/u.test(cur)) out.push(cur.trim());
		cur = '';
	};
	for (let s of sentences) {
		if (/^\n+$/.test(s)) {
			push(); // абзац — граница куска
			continue;
		}
		while (s.length > CHUNK) {
			let cut = s.lastIndexOf(' ', CHUNK);
			if (cut < CHUNK / 2) cut = CHUNK;
			if (cur) push();
			cur = s.slice(0, cut);
			push();
			s = s.slice(cut);
		}
		if (cur && cur.length + s.length > CHUNK) push();
		cur += s;
	}
	push();
	return out.map((t) => ({ text: t, lang: langOf(t) }));
}

// Разбиение для speechSynthesis: куски — отрезки исходного текста со своим началом, чтобы позиции слов (boundary) совпадали с текстом сайта
function splitAt(text) {
	const src = String(text || '');
	const out = [];
	let start = -1;
	let end = 0;
	const push = () => {
		if (start >= 0 && /[\p{L}\p{N}]/u.test(src.slice(start, end))) out.push({ at: start, len: end - start });
		start = -1;
	};
	const re = /[^.!?…\n]+[.!?…]*[ \t]*|\n+/g;
	let m;
	while ((m = re.exec(src))) {
		if (/^\n+$/.test(m[0])) {
			push();
			continue;
		}
		let at = m.index;
		let len = m[0].length;
		while (len > CHUNK) {
			let cut = src.lastIndexOf(' ', at + CHUNK) - at;
			if (cut < CHUNK / 2) cut = CHUNK;
			push();
			start = at;
			end = at + cut;
			push();
			at += cut;
			len -= cut;
		}
		if (start >= 0 && at + len - start > CHUNK) push();
		if (start < 0) start = at;
		end = at + len;
	}
	push();
	return out;
}

function moduleUrl() {
	// В собранном браузере движок распакован рядом с app.asar (asarUnpack), чтобы поток читал его как обычные файлы
	const file = require.resolve('@echogarden/espeak-ng-emscripten/espeak-ng.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
	return pathToFileURL(file).href;
}

const IDLE_MS = 60000; // поток без работы закрывается: движок держит в памяти десятки мегабайт
let thread = null;
let idleTimer = null;
let nextId = 1;
const waiting = new Map();

function failAll(err) {
	for (const w of waiting.values()) w.reject(err);
	waiting.clear();
}
function getThread() {
	if (thread) return thread;
	const code = fs.readFileSync(path.join(__dirname, 'tts-worker.js'), 'utf8'); // файл может лежать в app.asar: читаем его сами
	thread = new Worker(code, { eval: true, workerData: { moduleUrl: moduleUrl() } });
	thread.on('message', (m) => {
		const w = waiting.get(m.id);
		if (!w) return;
		waiting.delete(m.id);
		if (m.error) w.reject(new Error(m.error));
		else w.resolve({ pcm: m.pcm, rate: m.rate, words: m.words || [] });
		armIdle();
	});
	const dead = (err) => {
		thread = null;
		failAll(err instanceof Error ? err : new Error('поток синтеза речи завершился'));
	};
	thread.on('error', dead);
	thread.on('exit', dead);
	return thread;
}
function armIdle() {
	clearTimeout(idleTimer);
	if (waiting.size) return;
	idleTimer = setTimeout(() => {
		if (thread && !waiting.size) thread.terminate();
	}, IDLE_MS);
	if (idleTimer.unref) idleTimer.unref();
}

// Скорость и высота голоса eSpeak: обычные 175 слов в минуту и 50
const RATE = 175;
const PITCH = 50;
const clamp = (v, lo, hi, def) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

// Кусок текста -> { pcm: Int16Array (моно), rate, words: [{ at, len, ms }] }.
// opts.rate и opts.pitch — как у speechSynthesis: 1 — обычные; at и len слов — позиции в тексте куска
function synth(chunk, voiceId, opts = {}) {
	clearTimeout(idleTimer);
	const id = nextId++;
	const rate = Math.round(RATE * clamp(Number(opts.rate), 0.1, 10, 1));
	const pitch = Math.round(PITCH * clamp(Number(opts.pitch), 0, 2, 1));
	return new Promise((resolve, reject) => {
		waiting.set(id, { resolve, reject });
		getThread().postMessage({ id, text: chunk.text, voice: chunk.lang + '+' + voiceOf(voiceId).variant, rate: clamp(rate, 80, 450, RATE), pitch: clamp(pitch, 0, 99, PITCH) });
	});
}

function shutdown() {
	clearTimeout(idleTimer);
	if (thread) thread.terminate();
}

module.exports = { VOICES, voiceOf, split, splitAt, langOf, synth, shutdown, CHUNK };
