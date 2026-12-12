// Встроенный синтез речи для «Прочитать вслух»: голоса, разбиение текста на куски и поток с движком eSpeak NG.
// Работает без сети и без системных голосов: движок лежит в node_modules (@echogarden/espeak-ng-emscripten)
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Worker } = require('worker_threads');

// Голос = вариант eSpeak поверх языка куска текста (ru или en-us)
const VOICES = [
	{ id: 'male', label: 'Мужской', variant: 'm1' },
	{ id: 'male2', label: 'Мужской 2', variant: 'm3' },
	{ id: 'female', label: 'Женский', variant: 'f2' },
	{ id: 'female2', label: 'Женский 2', variant: 'f4' },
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
		else w.resolve({ pcm: m.pcm, rate: m.rate });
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

// Кусок текста -> { pcm: Int16Array (моно), rate }
function synth(chunk, voiceId) {
	clearTimeout(idleTimer);
	const id = nextId++;
	return new Promise((resolve, reject) => {
		waiting.set(id, { resolve, reject });
		getThread().postMessage({ id, text: chunk.text, voice: chunk.lang + '+' + voiceOf(voiceId).variant });
	});
}

function shutdown() {
	clearTimeout(idleTimer);
	if (thread) thread.terminate();
}

module.exports = { VOICES, voiceOf, split, langOf, synth, shutdown };
