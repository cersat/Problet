// Поток синтеза речи: движок eSpeak NG (собран в JavaScript, работает без сети) превращает текст в звук.
// Запускается из tts-engine.js; путь к модулю движка приходит в workerData
const { parentPort, workerData } = require('worker_threads');

let worker = null;
// Вне потока (файл просто подключили) ничего не делаем
const ready = parentPort && workerData ? import(workerData.moduleUrl).then((m) => m.default()).then((mod) => {
	worker = new mod.eSpeakNGWorker();
}) : null;

if (ready) ready.catch(() => {}); // ошибка загрузки движка уходит ответом на каждый запрос ниже
if (ready) parentPort.on('message', async (msg) => {
	try {
		await ready;
		if (worker.set_voice(msg.voice) !== 0) throw new Error('голос не найден: ' + msg.voice);
		const parts = [];
		let length = 0;
		worker.synthesize(msg.text, (samples) => {
			parts.push(samples);
			length += samples.length;
			return false; // false — продолжать синтез
		});
		const pcm = new Int16Array(length);
		let at = 0;
		for (const p of parts) {
			pcm.set(p, at);
			at += p.length;
		}
		parentPort.postMessage({ id: msg.id, pcm, rate: worker.get_samplerate() }, [pcm.buffer]);
	} catch (e) {
		parentPort.postMessage({ id: msg.id, error: String((e && e.message) || e) });
	}
});
