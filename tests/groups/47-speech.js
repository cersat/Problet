// speechSynthesis для сайтов: голоса Problet, события фразы (start, boundary, end), очередь, отмена, пауза, CSP сайта и внутренние страницы
module.exports = {
	title: 'speechSynthesis на сайтах встроенными голосами',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const b = await t.browser({});
		// Сайт со строгой CSP: подмена ставится браузером и от CSP не зависит
		await b.go(base + '/csp', 1500);
		const p = await b.page((u) => u.startsWith(base + '/csp'));
		const ev = async (code) => JSON.parse(await p.ev(`(async () => JSON.stringify(await (${code})))()`));

		const hidden = await ev(`({ bridge: Object.getOwnPropertyNames(window).filter((k) => /problet/i.test(k) && /speech/i.test(k)) })`);
		t.check('мост к браузеру странице не виден', hidden.bridge.length === 0, hidden);

		const changed = await ev(`new Promise((res) => { speechSynthesis.onvoiceschanged = () => res(speechSynthesis.getVoices().length); setTimeout(() => res(-1), 3000); })`);
		t.check('событие voiceschanged приходит', changed > 0, changed);
		const v = await ev(`speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang, uri: v.voiceURI, local: v.localService, def: v.default, own: v instanceof SpeechSynthesisVoice }))`);
		t.check('getVoices отдаёт 8 голосов Problet: 4 русских и 4 английских', v.length === 8 && v.filter((x) => x.lang === 'ru-RU').length === 4 && v.filter((x) => x.lang === 'en-US').length === 4, v);
		t.check('у голосов разные имена и voiceURI, все локальные', new Set(v.map((x) => x.name)).size === 8 && new Set(v.map((x) => x.uri)).size === 8 && v.every((x) => x.local && x.own && /^Problet /.test(x.name)), v);
		t.check('голос по умолчанию один: из настроек на языке интерфейса', v.filter((x) => x.def).length === 1 && v[0].def && v[0].lang === 'ru-RU' && /Мужской \(/.test(v[0].name), v);

		// Фраза целиком: события по порядку, слова с позициями в тексте
		const run = (setup) => ev(`new Promise((res) => {
			const log = [];
			const u = new SpeechSynthesisUtterance('Привет, мир. Как дела?');
			${setup}
			const t0 = performance.now();
			let speaking = null;
			u.onstart = (e) => { log.push(['start', e.charIndex]); speaking = speechSynthesis.speaking; };
			u.addEventListener('boundary', (e) => log.push(['boundary', e.name, e.charIndex, e.charLength, u.text.substr(e.charIndex, e.charLength)]));
			u.onend = (e) => res({ log, speaking, after: speechSynthesis.speaking, elapsed: e.elapsedTime, wall: performance.now() - t0, type: e.constructor.name, same: e.utterance === u });
			u.onerror = (e) => res({ error: e.error, log });
			speechSynthesis.speak(u);
			setTimeout(() => res({ timeout: true, log }), 15000);
		})`);
		const one = await run(`u.voice = speechSynthesis.getVoices().find((v) => v.lang === 'ru-RU' && /Женский \\(/.test(v.name));`);
		t.check('фраза проговаривается: start, затем end', one.log && one.log[0] && one.log[0][0] === 'start' && one.elapsed > 500 && !one.error && !one.timeout, one);
		t.check('во время речи speaking — true, после конца — false', one.speaking === true && one.after === false, one);
		const words = (one.log || []).filter((x) => x[0] === 'boundary').map((x) => x[4]);
		t.check('события boundary называют слова фразы', words.join(' ') === 'Привет мир Как дела', one.log);
		t.check('события — SpeechSynthesisEvent с нужной фразой', one.type === 'SpeechSynthesisEvent' && one.same, one);
		const fast = await run(`u.rate = 2; u.lang = 'ru-RU';`);
		t.check('rate 2 говорит заметно быстрее', fast.elapsed > 0 && fast.elapsed < one.elapsed * 0.75, { normal: one.elapsed, fast: fast.elapsed });
		const quiet = await run(`u.volume = 0; u.pitch = 2;`);
		t.check('volume и pitch не ломают речь', quiet.elapsed > 0 && !quiet.error, quiet);

		// Очередь и отмена
		const q = await ev(`new Promise((res) => {
			const a = new SpeechSynthesisUtterance('Первая длинная фраза, которую отменят на середине. '.repeat(3));
			const c = new SpeechSynthesisUtterance('Вторая фраза.');
			const out = {};
			a.onstart = () => { out.pending = speechSynthesis.pending; speechSynthesis.cancel(); out.after = { speaking: speechSynthesis.speaking, pending: speechSynthesis.pending }; };
			a.onerror = (e) => { out.a = e.error + ':' + e.constructor.name; };
			c.onerror = (e) => { out.c = e.error; };
			a.onend = () => { out.aEnd = true; };
			c.onstart = () => { out.cStart = true; };
			speechSynthesis.speak(a);
			speechSynthesis.speak(c);
			setTimeout(() => res(out), 2500);
		})`);
		t.check('вторая фраза ждёт в очереди (pending)', q.pending === true, q);
		t.check('cancel: текущая фраза — ошибка interrupted, ждущая — canceled', q.a === 'interrupted:SpeechSynthesisErrorEvent' && q.c === 'canceled' && !q.aEnd && !q.cStart, q);
		t.check('после cancel ничего не говорится и очередь пуста', q.after && !q.after.speaking && !q.after.pending, q);

		// Пауза и продолжение
		const pr = await ev(`new Promise((res) => {
			const u = new SpeechSynthesisUtterance('Длинный текст для паузы, его хватит надолго. '.repeat(4));
			const out = { log: [] };
			u.onstart = () => setTimeout(() => speechSynthesis.pause(), 300);
			u.onpause = () => { out.log.push('pause'); out.paused = speechSynthesis.paused; out.speaking = speechSynthesis.speaking; setTimeout(() => speechSynthesis.resume(), 500); };
			u.onresume = () => { out.log.push('resume'); out.pausedAfter = speechSynthesis.paused; setTimeout(() => { speechSynthesis.cancel(); res(out); }, 300); };
			speechSynthesis.speak(u);
			setTimeout(() => res(out), 10000);
		})`);
		t.check('pause и resume дают события pause и resume', pr.log.join() === 'pause,resume', pr);
		t.check('на паузе paused — true, speaking — true; после resume paused — false', pr.paused === true && pr.speaking === true && pr.pausedAfter === false, pr);

		// Ошибки использования, как у Chromium
		const bad = await ev(`(() => {
			const out = {};
			try { speechSynthesis.speak({ text: 'x' }); out.speak = 'нет ошибки'; } catch (e) { out.speak = e.constructor.name; }
			try { new SpeechSynthesisUtterance('x').voice = { name: 'x' }; out.voice = 'нет ошибки'; } catch (e) { out.voice = e.constructor.name; }
			try { new SpeechSynthesisVoice(); out.ctor = 'нет ошибки'; } catch (e) { out.ctor = e.constructor.name; }
			return out;
		})()`);
		t.check('неверные аргументы дают TypeError', bad.speak === 'TypeError' && bad.voice === 'TypeError' && bad.ctor === 'TypeError', bad);
		const long = await ev(`new Promise((res) => { const u = new SpeechSynthesisUtterance('а'.repeat(40000)); u.onerror = (e) => res(e.error); u.onend = () => res('end'); speechSynthesis.speak(u); setTimeout(() => res('нет ответа'), 3000); })`);
		t.check('слишком длинный текст — ошибка text-too-long', long === 'text-too-long', long);
		const empty = await ev(`new Promise((res) => { const u = new SpeechSynthesisUtterance('  ...  '); const log = []; u.onstart = () => log.push('start'); u.onend = () => { log.push('end'); res(log); }; speechSynthesis.speak(u); setTimeout(() => res(log), 3000); })`);
		t.check('фраза без слов сразу начинается и заканчивается', empty.join() === 'start,end', empty);

		// Внутренняя страница problet:// — та же подмена
		await b.go('problet://settings', 1500);
		const inner = await b.fe(`new Promise((res) => {
			const vs = w.speechSynthesis.getVoices();
			const u = new w.SpeechSynthesisUtterance('Кот');
			u.onend = () => res({ n: vs.length, end: true });
			u.onerror = (e) => res({ n: vs.length, error: e.error });
			w.speechSynthesis.speak(u);
			setTimeout(() => res({ n: vs.length, timeout: true }), 8000);
		})`);
		t.check('на внутренних страницах speechSynthesis тоже говорит голосами Problet', inner.n === 8 && inner.end === true, inner);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors);
	},
};
