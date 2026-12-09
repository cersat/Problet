// Поток для ядра DarCalc: считает подсказки калькулятора, не подвешивая главный процесс. Ядро — скачанный файл (calcengine.js)
const { parentPort, workerData } = require('worker_threads');
const { compute } = require('./calc-compute');

let core = null;
let loadError = '';
try {
	if (!parentPort) throw new Error('не поток');
	core = require(workerData.file);
} catch (e) {
	loadError = String((e && e.message) || e);
}

if (parentPort) parentPort.on('message', (m) => {
	if (m.sanity) {
		// проверка только что скачанного файла
		let ok = false;
		try {
			ok = !!core && core.solve('2x+3=11').answer === 'x = 4' && core.evaluate('2+2*2').answer === '6';
		} catch (e) { /* ядро не прошло проверку */ }
		parentPort.postMessage({ id: m.id, ok, error: ok ? '' : loadError || 'ядро не прошло проверку' });
		return;
	}
	parentPort.postMessage({ id: m.id, result: core ? compute(core, m.q) : null });
});
