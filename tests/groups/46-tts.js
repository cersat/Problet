// Чтение вслух: встроенный движок eSpeak NG (голоса, разбиение текста), горячая клавиша, пауза и стоп в адресной строке, выбор голоса в настройках
const engine = require('../../tts-engine');

module.exports = {
	title: 'Чтение вслух встроенными голосами',
	gui: true,
	async run(t) {
		// ---------- Движок без окна ----------
		const parts = engine.split('Привет! Это первый абзац.\n\nHello world. This is English.\n' + 'Очень длинное предложение без точки '.repeat(20));
		t.check('текст делится на куски по абзацам и предложениям', parts.length >= 4 && parts.every((p) => p.text.length <= 220), parts.map((p) => p.text.length));
		t.check('язык куска определяется по буквам', parts[0].lang === 'ru' && parts[1].lang === 'en-us', parts.slice(0, 2));
		t.check('пустой текст и одни знаки не читаются', engine.split('   \n\n ... !!! ').length === 0);
		t.check('голосов не меньше двух, неизвестный заменяется первым', engine.VOICES.length >= 2 && engine.voiceOf('нет').id === engine.VOICES[0].id);
		const sums = [];
		for (const v of engine.VOICES) {
			const r = await engine.synth({ text: 'Проверка голоса.', lang: 'ru' }, v.id);
			let h = 0;
			for (let i = 0; i < r.pcm.length; i += 7) h = (h * 31 + r.pcm[i]) | 0;
			sums.push(h);
			t.check('голос «' + v.label + '» озвучивает русский текст', r.rate > 8000 && r.pcm.length > r.rate * 0.4, { rate: r.rate, samples: r.pcm.length });
		}
		t.check('голоса звучат по-разному', new Set(sums).size === sums.length, sums);
		const en = await engine.synth({ text: 'Hello, this is a test.', lang: 'en-us' }, 'female');
		t.check('английский текст тоже озвучивается', en.pcm.length > en.rate * 0.4, en.pcm.length);
		engine.shutdown();

		// ---------- В браузере ----------
		const base = t.server.base;
		const b = await t.browser({});
		const key = async (combo, ms = 700) => {
			await b.activate();
			b.x('key', '--clearmodifiers', combo);
			await t.sleep(ms);
		};
		const ui = () => b.tb.ev(`({ shown: !document.getElementById('ttsstop').classList.contains('hidden'), icon: document.getElementById('ttspause').dataset.icon, ctx: tts.ctx ? tts.ctx.state : '', time: tts.ctx ? tts.ctx.currentTime : 0 })`);
		await b.go(base + '/tts', 1500);
		const p = await b.page((u) => u.startsWith(base + '/tts'));
		await p.ev('document.body.click()');
		await key('ctrl+alt+r', 300);
		await t.waitFor(async () => (await ui()).shown, 8000).catch(() => {});
		t.check('Ctrl+Alt+R начинает чтение: в адресной строке появляются пауза и стоп', (await ui()).shown, await ui());
		await t.waitFor(async () => (await ui()).time > 0.5, 8000).catch(() => {});
		t.check('звук идёт', (await ui()).time > 0.5, await ui());
		await b.tb.ev(`document.getElementById('ttspause').click()`);
		await t.sleep(500);
		const paused = await ui();
		t.check('пауза останавливает звук и меняет значок на «продолжить»', paused.icon === 'play' && paused.ctx === 'suspended', paused);
		await b.tb.ev(`document.getElementById('ttspause').click()`);
		await t.sleep(500);
		const resumed = await ui();
		t.check('повторное нажатие продолжает чтение', resumed.icon === 'pause' && resumed.ctx === 'running', resumed);
		await b.tb.ev(`document.getElementById('ttsstop').click()`);
		await t.sleep(500);
		const stopped = await ui();
		t.check('стоп убирает кнопки и освобождает звук', !stopped.shown && stopped.ctx === '', stopped);

		// Выделение читается вместо страницы: одно слово дочитывается за пару секунд, и кнопки прячутся сами
		await b.tb.ev(`(() => { const el = document.getElementById('ttsstop'); window.__tts = []; new MutationObserver(() => window.__tts.push([!el.classList.contains('hidden'), Date.now()])).observe(el, { attributes: true }); })()`);
		await p.ev(`(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('w')); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
		await key('ctrl+alt+r', 300);
		await t.waitFor(async () => (await b.tb.ev('window.__tts.length')) >= 2, 10000).catch(() => {});
		const marks = await b.tb.ev('window.__tts');
		const took = marks.length >= 2 && marks[0][0] && !marks[marks.length - 1][0] ? marks[marks.length - 1][1] - marks[0][1] : -1;
		t.check('выделенное слово дочитывается до конца, и кнопки прячутся сами', took > 0 && took < 4000, marks);

		// Та же клавиша во время чтения страницы останавливает его
		await p.ev('getSelection().removeAllRanges()');
		await key('ctrl+alt+r', 300);
		await t.waitFor(async () => (await ui()).shown, 8000).catch(() => {});
		const reading = (await ui()).shown;
		await key('ctrl+alt+r', 800);
		t.check('та же клавиша во время чтения останавливает его', reading && !(await ui()).shown, { reading, now: await ui() });

		// Выбор голоса в настройках
		await b.go('problet://settings', 1500);
		const sel = await b.fe(`(() => { const s = d.querySelector('select[data-setting="ttsVoice"]'); return s ? { n: s.options.length, v: s.value } : null; })()`);
		t.check('в настройках есть выбор голоса, по умолчанию мужской', sel && sel.n === engine.VOICES.length && sel.v === 'male', sel);
		await b.fe(`(() => { const s = d.querySelector('select[data-setting="ttsVoice"]'); s.value = 'female'; s.dispatchEvent(new w.Event('change', { bubbles: true })); })()`);
		await t.sleep(500);
		t.check('выбранный голос сохраняется', (await b.fe('w.problet.getSettings()')).settings.ttsVoice === 'female');
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors);
	},
};
