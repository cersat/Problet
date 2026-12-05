// Блокнот: свой лист в .pmd сохраняется и переживает перезапуск, текстовые файлы открываются и сохраняются,
// просмотр показывает md и html без скриптов, код с видимыми пробелами, Tab вставляет табуляцию, файлы идут в блокнот по настройке
const fs = require('fs');
const os = require('os');
const path = require('path');
module.exports = {
	title: 'Блокнот: свой лист, файлы, просмотр md/html/кода, Tab, текстовый редактор по умолчанию',
	gui: true,
	async run(t) {
		const b = await t.browser();
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'np-'));
		const md = path.join(tmp, 'a.md');
		const html = path.join(tmp, 'b.html');
		const code = path.join(tmp, 'c.js');
		fs.writeFileSync(md, '# Заголовок\n\n**жирный** и [ссылка](https://example.com)\n\n- раз\n- два\n');
		fs.writeFileSync(html, '<h1 id="h">Привет</h1><script>document.title="взломано"</script><img src="x" onerror="alert(1)">');
		fs.writeFileSync(code, 'if (a) {\n\treturn 1;\n}\n');

		// Свой лист
		await b.go('problet://notepad/', 1200);
		await b.fe(`(async () => { const e = d.getElementById('editor'); e.innerHTML = '<b>важное</b> дело'; e.dispatchEvent(new w.Event('input')); })()`);
		await t.sleep(1200);
		const own = path.join(b.dir, 'notepad.pmd');
		t.check('свой лист пишется в notepad.pmd в папке Problet', fs.existsSync(own) && fs.readFileSync(own, 'utf8').includes('<b>важное</b>'), fs.existsSync(own) && fs.readFileSync(own, 'utf8'));

		// Разметка: скрипты из листа вычищаются
		await b.fe(`(async () => { const e = d.getElementById('editor'); e.innerHTML = 'a<script>1</script><i onclick="x()">b</i>'; e.dispatchEvent(new w.Event('input')); })()`);
		await t.sleep(1200);
		const saved = fs.readFileSync(own, 'utf8');
		t.check('скрипты и обработчики из листа не сохраняются', !/script|onclick/.test(saved) && saved.includes('<i>b</i>'), saved);

		// Кнопки разметки: слова вместо букв, третий заголовок и картинка
		await b.go('problet://notepad/', 1200);
		const marks = await b.fe(`[...d.querySelectorAll('#marks button')].map((x) => x.textContent)`);
		t.check('кнопки листа подписаны словами, есть Заголовок 3 и Картинка', ['Жирный', 'Курсив', 'Подчёркнутый', 'Заголовок 1', 'Заголовок 2', 'Заголовок 3', 'Картинка'].every((x) => marks.includes(x)) && !marks.some((x) => x.length <= 2), marks);
		await b.fe(`(async () => { const e = d.getElementById('editor'); e.focus(); e.innerHTML = '<div>абв</div>'; getSelection().selectAllChildren(e); [...d.querySelectorAll('#marks button')].find((x) => x.textContent === 'Заголовок 3').click(); })()`);
		t.check('Заголовок 3 делает h3', await b.fe(`!!d.querySelector('#editor h3')`));
		await b.fe(`(async () => { const e = d.getElementById('editor'); e.innerHTML = 'a<i>b</i>'; e.dispatchEvent(new w.Event('input')); })()`);
		await t.sleep(1200);

		// Ошибка в скрипте встроенной страницы показывается окном ошибки
		await b.fe(`(() => { w.dispatchEvent(new w.ErrorEvent('error', { message: 'проверочная ошибка страницы', error: new w.TypeError('проверочная ошибка страницы') })); })()`);
		await t.sleep(2500);
		b.errors.splice(0); // ошибка выше нарочная
		const errWin = (await b.targets()).find((x) => /error\.html/.test(x.url || ''));
		t.check('необработанная ошибка встроенной страницы открывает окно ошибки', !!errWin, (await b.targets()).map((x) => x.url));
		// Кнопка «Картинка» не падает: диалог открывается (в тесте его нет, поэтому ошибка не должна быть программной)
		const img = await b.fe(`(async () => { try { return typeof w.problet.notepadImage; } catch (e) { return String(e); } })()`);
		t.check('у страницы есть problet.notepadImage', img === 'function', img);

		// Markdown
		await b.go('problet://notepad/?f=' + encodeURIComponent(md), 1200);
		const mdv = await b.fe(`({ h1: d.querySelector('#view h1') && d.querySelector('#view h1').textContent, b: !!d.querySelector('#view b'), a: d.querySelector('#view a') && d.querySelector('#view a').getAttribute('href'), li: d.querySelectorAll('#view li').length, shown: !d.getElementById('view').classList.contains('hidden') })`);
		t.check('md открывается сразу в просмотре и разбирается', mdv.h1 === 'Заголовок' && mdv.b && mdv.a === 'https://example.com' && mdv.li === 2 && mdv.shown, mdv);

		// HTML без скриптов
		await b.go('problet://notepad/?f=' + encodeURIComponent(html), 1200);
		const hv = await b.fe(`(() => { const f = d.querySelector('#view iframe'); return { sandbox: f && f.getAttribute('sandbox'), doc: f && f.srcdoc }; })()`);
		t.check('html показывается во фрейме без скриптов', hv.sandbox === '' && hv.doc && !/<script|onerror/.test(hv.doc) && hv.doc.includes('Привет'), hv);

		// Код: без кнопок просмотра, Tab вставляет табуляцию
		await b.go('problet://notepad/?f=' + encodeURIComponent(code), 1200);
		const cm = await b.fe(`d.getElementById('modes').classList.contains('hidden')`);
		t.check('у кода и обычного текста нет кнопок «Редактор/Просмотр»', cm === true, cm);
		await b.fe(`(() => { const e = d.getElementById('editor'); e.focus(); const r = d.createRange(); r.selectNodeContents(e); r.collapse(true); const s = w.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
		await b.tb.ev(`1`);
		await t.sleep(200);
		await b.x('key', 'Tab');
		await t.sleep(300);
		const tab = await b.fe(`d.getElementById('editor').innerText.startsWith('\\t')`);
		t.check('Tab в коде вставляет табуляцию', tab === true, tab);
		await b.fe(`d.getElementById('save').click()`);
		await t.sleep(500);
		t.check('файл сохраняется на диск', fs.readFileSync(code, 'utf8').startsWith('\tif (a)'), fs.readFileSync(code, 'utf8'));

		// По настройке текстовые файлы из проводника идут в блокнот
		await b.go('problet://settings/', 1000);
		await b.fe(`w.problet.setSettings({ notepadDefault: true })`);
		await b.go('problet://files/?p=' + encodeURIComponent(tmp), 1200);
		await b.fe(`w.problet.filesLaunch(${JSON.stringify(md)}, '')`);
		await t.sleep(1000);
		const st = await b.st();
		t.check('с настройкой текстовый файл из проводника открывается в блокноте', !!st.src && st.src.includes('/notepad/') && decodeURIComponent(st.src).includes(md.replace(/\\/g, '/')), st);

		// Перезапуск: лист на месте
		await b.quit();
		const b2 = await t.browser({ keep: true });
		await b2.go('problet://notepad/', 1200);
		const again = await b2.fe(`d.getElementById('editor').innerHTML`);
		t.check('свой лист переживает перезапуск', /a<i>b<\/i>/.test(again), again);
		await b2.quit();
		// Кнопка «Открыть» в блокноте: выбранный файл открывается в нём же
		const b5 = await t.browser({ keep: true, env: { ...t.env, PROBLET_TEST_NOTEPAD_OPEN: code } });
		await b5.go('problet://notepad/', 1200);
		t.check('в блокноте есть кнопка «Открыть»', await b5.fe(`!!d.getElementById('open')`));
		await b5.fe(`d.getElementById('open').click()`);
		await t.sleep(1500);
		const st5 = await b5.st();
		t.check('«Открыть» переходит к выбранному файлу', !!st5.src && st5.src.includes('/notepad/') && decodeURIComponent(st5.src).includes(code.replace(/\\/g, '/')), st5);
		await b5.quit();
		// Файл, переданный из системы при запуске (двойной щелчок, «Открыть с помощью»), тоже идёт в блокнот; html остаётся страницей
		const page = path.join(tmp, 'страница.html');
		fs.writeFileSync(page, '<p id="x">страница</p>');
		const b3 = await t.browser({ keep: true, args: [md] });
		await t.sleep(1500);
		const st3 = await b3.st();
		t.check('файл из системы открывается в блокноте', !!st3.src && st3.src.includes('/notepad/') && decodeURIComponent(st3.src).includes(md.replace(/\\/g, '/')), st3);
		await b3.quit();
		const b4 = await t.browser({ keep: true, args: [page] });
		await t.sleep(1500);
		const st4 = await b4.st();
		t.check('html из системы открывается как страница, а не в блокноте', st4.addr.startsWith('file://') && !st4.virtual, st4);
		await b4.go('problet://settings/', 1200);
		await b4.fe(`w.problet.setSettings({ notepadDefault: false })`);
		await t.sleep(500);
		await b4.quit();
		// Файл .pmd открывается в блокноте всегда, даже когда «текстовые файлы в блокноте» выключено
		const pmd = path.join(tmp, 'лист.pmd');
		fs.writeFileSync(pmd, '<b>лист</b>');
		const b6 = await t.browser({ keep: true, args: [pmd] });
		await t.sleep(1500);
		const st6 = await b6.st();
		t.check('.pmd из системы открывается в блокноте независимо от настройки', !!st6.src && st6.src.includes('/notepad/') && decodeURIComponent(st6.src).includes(pmd.replace(/\\/g, '/')), st6);
		await b6.quit();
		// Теги: включённые подсвечиваются и снимаются тем же нажатием; автосохранение у каждого блокнота своё; Ctrl+S
		const b7 = await t.browser({ keep: true });
		await b7.go('problet://notepad/?f=' + encodeURIComponent(pmd), 1200);
		await b7.fe(`(() => { const e = d.getElementById('editor'); e.innerHTML = '<h1>тема</h1>'; e.focus(); const r = d.createRange(); r.selectNodeContents(e.firstChild); const s = w.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
		await t.sleep(300);
		const h1 = `[...d.querySelectorAll('#marks button')].find((x) => x.textContent === 'Заголовок 1')`;
		t.check('включённый тег подсвечен в панели', await b7.fe(`${h1}.classList.contains('on')`) === true);
		await b7.fe(`${h1}.click()`);
		await t.sleep(300);
		const off = await b7.fe(`({ html: d.getElementById('editor').innerHTML, on: ${h1}.classList.contains('on') })`);
		t.check('повторное нажатие снимает тег', !/<h1/.test(off.html) && off.on === false, off);
		t.check('у файла автосохранение по умолчанию выключено', await b7.fe(`d.getElementById('auto').checked`) === false);
		await b7.fe(`d.getElementById('editor').dispatchEvent(new w.Event('input'))`);
		await t.sleep(1000);
		t.check('без автосохранения файл не пишется сам', !/тема/.test(fs.readFileSync(pmd, 'utf8')) || fs.readFileSync(pmd, 'utf8') === '<b>лист</b>', fs.readFileSync(pmd, 'utf8'));
		await b7.fe(`d.getElementById('editor').focus()`);
		await b7.x('key', 'ctrl+s');
		await t.sleep(600);
		t.check('Ctrl+S сохраняет файл', /тема/.test(fs.readFileSync(pmd, 'utf8')), fs.readFileSync(pmd, 'utf8'));
		await b7.fe(`(() => { const a = d.getElementById('auto'); a.checked = true; a.dispatchEvent(new w.Event('change')); })()`);
		await b7.fe(`(() => { const e = d.getElementById('editor'); e.innerHTML = 'авто'; e.dispatchEvent(new w.Event('input')); })()`);
		await t.sleep(1200);
		t.check('с автосохранением файл пишется сам', /авто/.test(fs.readFileSync(pmd, 'utf8')), fs.readFileSync(pmd, 'utf8'));
		await b7.quit();
		t.check('в консоли нет ошибок', b.errors.length === 0 && b2.errors.length === 0, [...b.errors, ...b2.errors].slice(0, 5));
		fs.rmSync(tmp, { recursive: true, force: true });
	},
};
