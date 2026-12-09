// Поток страницы калькулятора: держит ядро DarCalc и считает по запросам, чтобы тяжёлое уравнение не подвешивало страницу
importScripts('calc-core.js');

onmessage = (ev) => {
	const { id, path, args } = ev.data;
	try {
		const parts = path.split('.');
		const name = parts.pop();
		const owner = parts.reduce((o, k) => o[k], DarCalc);
		postMessage({ id, result: owner[name](...args) });
	} catch (e) {
		postMessage({ id, error: String((e && e.message) || e) });
	}
};
