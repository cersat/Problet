// Ядро калькулятора DarCalc: скачивается из релиза «Ядро» репозитория cersat/DarCalc, лежит в папке данных и обновляется при каждой проверке обновлений.
// Работает в отдельном потоке: тяжёлое уравнение не подвесит браузер, а подсказка просто не появится.

const { app, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { looksLikeMath } = require('./calc-compute');

const CORE_URL = 'https://github.com/cersat/DarCalc/releases/download/core/calc-core.js';
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT = 2500;

const file = () => path.join(app.getPath('userData'), 'calc-core.js');
const has = () => fs.existsSync(file());

let worker = null;
let seq = 0;
const waiting = new Map();

function stopWorker() {
	if (!worker) return;
	const w = worker;
	worker = null;
	w.terminate().catch(() => {});
	for (const [, p] of waiting) p.resolve(null);
	waiting.clear();
}

function startWorker(target) {
	const w = new Worker(path.join(__dirname, 'calc-worker.js'), { workerData: { file: target } });
	w.on('message', (m) => {
		const p = waiting.get(m.id);
		if (!p) return;
		waiting.delete(m.id);
		p.resolve(m);
	});
	w.on('error', () => {
		if (worker === w) worker = null;
	});
	w.on('exit', () => {
		if (worker === w) worker = null;
	});
	return w;
}

function ask(msg, timeout, target) {
	return new Promise((resolve) => {
		const w = target ? startWorker(target) : worker || (worker = startWorker(file()));
		const id = ++seq;
		const timer = setTimeout(() => {
			waiting.delete(id);
			if (target) w.terminate().catch(() => {});
			else stopWorker(); // зависшее вычисление: поток пересоздаётся
			resolve(null);
		}, timeout);
		waiting.set(id, {
			resolve: (m) => {
				clearTimeout(timer);
				if (target) w.terminate().catch(() => {});
				resolve(m);
			},
		});
		w.postMessage({ ...msg, id });
	});
}

// Ответ подсказки для запроса или null; ядра нет — null
async function compute(q) {
	if (!looksLikeMath(q) || !has()) return null;
	const m = await ask({ q }, TIMEOUT);
	return m && typeof m.result === 'string' ? m.result : null;
}

let updating = null;
// Скачивает свежее ядро. Файл заменяется, только если он прошёл проверку; changed — отличается ли от прежнего
function update() {
	if (updating) return updating;
	updating = (async () => {
		const target = file();
		const tmp = target + '.part';
		try {
			const ctl = new AbortController();
			const timer = setTimeout(() => ctl.abort(), 30000);
			let buf;
			try {
				const res = await net.fetch(process.env.PROBLET_TEST_CALC_CORE_URL || CORE_URL, { signal: ctl.signal, bypassCustomProtocolHandlers: true });
				if (!res.ok) throw new Error('Сервер ответил кодом ' + res.status);
				buf = Buffer.from(await res.arrayBuffer());
			} finally {
				clearTimeout(timer);
			}
			if (!buf.length || buf.length > MAX_BYTES || !buf.subarray(0, 4000).toString('utf8').includes('DarCalc')) throw new Error('Скачанный файл не похож на ядро калькулятора');
			const old = has() ? fs.readFileSync(target) : null;
			if (old && old.equals(buf)) return { ok: true, changed: false };
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(tmp, buf);
			const check = await ask({ sanity: true }, 8000, tmp);
			if (!check || !check.ok) throw new Error('Скачанное ядро не прошло проверку' + (check && check.error ? ': ' + check.error : ''));
			fs.renameSync(tmp, target);
			stopWorker(); // новый поток подхватит новый файл
			return { ok: true, changed: true };
		} catch (e) {
			fs.rmSync(tmp, { force: true });
			return { ok: false, changed: false, error: String((e && e.message) || e) };
		}
	})().finally(() => {
		updating = null;
	});
	return updating;
}

// Есть ли ядро; нет — пробует скачать (нужно странице калькулятора)
async function ensure() {
	if (has()) return { ok: true };
	return update();
}

module.exports = { file, has, compute, update, ensure, stopWorker };
