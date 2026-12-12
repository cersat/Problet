// «Прочитать вслух»: главный процесс синтезирует текст по кускам (tts-engine.js), а панель браузера (renderer.js) их проигрывает.
// Панель просит следующий кусок, когда доиграла предыдущий, поэтому длинная страница не синтезируется вся сразу
const engine = require('./tts-engine');

// Текст для чтения со страницы: выделение или основная часть страницы
const PAGE_TEXT_JS = `(() => {
	const root = document.querySelector('article, main, [role="main"]') || document.body;
	return root ? root.innerText : '';
})()`;
const SELECTION_JS = `String(getSelection() || '').trim()`;
const WORLD = 1005;

function create({ target, voice, log }) {
	let sid = 0;
	let chunks = [];
	let next = 0;
	let on = false;
	let paused = false;
	let queue = Promise.resolve();

	const send = (channel, msg) => {
		const wc = target();
		if (wc && !wc.isDestroyed()) wc.send(channel, msg);
	};
	const state = () => send('tts:state', { sid, on, paused });

	function start(text) {
		const list = engine.split(text);
		if (!list.length) return false;
		sid++;
		chunks = list;
		next = 0;
		on = true;
		paused = false;
		state();
		return true;
	}
	function stop() {
		if (!on) return;
		sid++;
		chunks = [];
		on = false;
		paused = false;
		state();
	}
	function togglePause() {
		if (!on) return;
		paused = !paused;
		state();
	}
	// Панель просит следующий кусок. Куски отдаются строго по очереди, после последнего — признак конца
	function need(id) {
		queue = queue.then(async () => {
			if (id !== sid || !on) return;
			while (next < chunks.length) {
				const chunk = chunks[next++];
				try {
					const r = await engine.synth(chunk, voice());
					if (id === sid) send('tts:audio', { sid: id, pcm: r.pcm, rate: r.rate });
					return;
				} catch (e) {
					log('синтез речи', e); // кусок не озвучился — переходим к следующему
					if (id !== sid) return;
				}
			}
			send('tts:audio', { sid: id, end: true });
		});
	}
	function done(id) {
		if (id === sid) stop();
	}

	async function textOf(wc, what) {
		// Внутренние страницы (виртуальные вкладки) умеют только executeJavaScript: это наши страницы, отдельный мир им не нужен
		const run = async (code) => (typeof wc.executeJavaScriptInIsolatedWorld === 'function' ? wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]) : wc.executeJavaScript(code));
		if (what === 'auto') {
			const sel = await run(SELECTION_JS).catch(() => '');
			if (sel) return sel;
		}
		return String((await run(PAGE_TEXT_JS).catch(() => '')) || '');
	}
	// what: 'auto' — выделение, а если его нет, вся страница; 'page' — вся страница
	async function readPage(wc, what = 'page') {
		if (!wc || wc.isDestroyed()) return false;
		return start(await textOf(wc, what));
	}

	return {
		start,
		stop,
		togglePause,
		need,
		done,
		readPage,
		active: () => on,
		shutdown: () => {
			stop();
			engine.shutdown();
		},
	};
}

module.exports = { create, VOICES: engine.VOICES };
