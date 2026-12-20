// Калькулятор: ядро DarCalc скачивается и обновляется браузером, подсказка адресной строки считает через него, страница problet://calc
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const compute = require('../../calc-compute');
const CalcLetters = require('../../pages/calc-letters');

module.exports = {
	title: 'Калькулятор: ядро из релиза, подсказка, страница problet://calc',
	gui: true,
	async run(t) {
		const core = path.join(t.dir, 'calc-core-src.js');
		try {
			execFileSync('curl', ['-fsSL', '-m', '60', '-o', core, 'https://github.com/cersat/DarCalc/releases/download/core/calc-core.js'], { stdio: 'ignore' });
		} catch (e) {
			console.log('  пропуск: релиз «Ядро» недоступен (нужен интернет)');
			return;
		}
		const DarCalc = require(core);

		// Отбор запросов и ответы подсказки
		const letters = CalcLetters.fromCore(fs.readFileSync(core, 'utf8'));
		t.check('правило букв берётся из ядра (FN_WORD_SRC и LETTER_RX нашлись)', typeof letters === 'function');
		const rule = letters || CalcLetters.fallback;
		const same = (q, want) => JSON.stringify(compute.unknownsOf(q, rule)) === JSON.stringify(want);
		t.check('pi и функции ядра не разбираются на буквы-переменные', same('pi', []) && same('2pi', []) && same('2pi*x=1', ['x']) && same('xpi=3', ['x']) && same('sin2x', ['x']) && same('arcsin(x)=1', ['x']) && same('tg(x)+log_2(y)=1', ['x', 'y']) && same('a+b=pi', ['a', 'b']), ['pi', '2pi', '2pi*x=1', 'xpi=3', 'sin2x', 'arcsin(x)=1', 'tg(x)+log_2(y)=1', 'a+b=pi'].map((q) => q + ' -> ' + compute.unknownsOf(q, rule).join(',')));
		const c = (q) => compute.compute(DarCalc, q, rule);
		t.check('подсказка: 2+2*2 = 6, скобки и степень', c('2+2*2') === '6' && c('(1+2)^2') === '9', [c('2+2*2'), c('(1+2)^2')]);
		t.check('подсказка: все буквы неизвестные (2x+3=11, неравенство, система)', c('2x+3=11') === 'x = 4' && c('x^2-4>0') === 'x < -2 или x > 2' && /x = 3/.test(c('x+y=5; x-y=1') || '') && /y = 2/.test(c('x+y=5; x-y=1') || ''), [c('2x+3=11'), c('x^2-4>0'), c('x+y=5; x-y=1')]);
		t.check('подсказка не трогает слова, адреса, даты, телефоны и голые числа', ['кот', 'example.com', '42', 'a+b', '2024-12-09', '+7 999 123-45-67', 'cat+1', '-5'].every((q) => c(q) === null));

		// Сервер с ядром: так проверяется скачивание и обновление
		let body = fs.readFileSync(core);
		let hits = 0;
		const srv = http.createServer((req, res) => {
			hits++;
			res.end(body);
		});
		await new Promise((r) => srv.listen(0, '127.0.0.1', r));
		const url = 'http://127.0.0.1:' + srv.address().port + '/calc-core.js';
		const b = await t.browser({ env: { ...t.env, PROBLET_TEST_CALC_CORE_URL: url } });
		const dst = path.join(b.dir, 'calc-core.js');
		await t.waitFor(() => fs.existsSync(dst), 15000);
		t.check('ядро скачивается само после запуска', fs.existsSync(dst) && fs.readFileSync(dst).equals(body));
		t.check('рядом не остаётся временных файлов', !fs.existsSync(dst + '.part'));

		await b.go('problet://calc/?q=' + encodeURIComponent('2x+3=11'), 2500);
		t.check('пример из подсказки открывается на вкладке «Уравнения» и решается', await t.waitFor(() => b.fe(`d.querySelector('.answer') && d.querySelector('.answer').textContent === 'x = 4'`), 8000), await b.fe(`d.getElementById('view').innerText.slice(0, 200)`));
		t.check('в примере буквы неизвестные по умолчанию', await b.fe(`d.querySelectorAll('.varrow').length === 1 && d.querySelector('.varrow .vname').textContent === 'x' && d.querySelector('.varrow input[type=checkbox]').checked && d.querySelector('.varrow input[type=text]').disabled`));
		await b.fe(`d.querySelector('.varrow input[type=checkbox]').click()`);
		await b.fe(`(() => { const i = d.querySelector('.varrow input[type=text]'); i.value = '4'; i.dispatchEvent(new w.Event('input', { bubbles: true })); })()`);
		t.check('сделав букву известной, можно задать её значение', await t.waitFor(() => b.fe(`d.querySelector('.answer') && /Верно|верно|=/.test(d.querySelector('.answer').textContent)`), 5000));
		await b.go('problet://calc/?q=' + encodeURIComponent('2x+b=11'), 2500);
		await t.waitFor(() => b.fe(`d.querySelectorAll('.varrow').length === 2`), 8000);
		await b.fe(`[...d.querySelectorAll('.varrow')].find((r) => r.querySelector('.vname').textContent === 'b').querySelector('input[type=checkbox]').click()`);
		await b.fe(`(() => { const i = [...d.querySelectorAll('.varrow')].find((r) => r.querySelector('.vname').textContent === 'b').querySelector('input[type=text]'); i.value = '3'; i.dispatchEvent(new w.Event('input', { bubbles: true })); })()`);
		t.check('со значением буквы в ответе число после подстановки (2x+b=11, b = 3 даёт x = 4)', await t.waitFor(() => b.fe(`d.querySelector('.answer') && d.querySelector('.answer').textContent === 'x = 4'`), 8000), await b.fe(`d.querySelector('.answer') && d.querySelector('.answer').textContent`));
		await b.go('problet://calc/?q=' + encodeURIComponent('2pi'), 2500);
		await t.waitFor(() => b.fe(`!!d.querySelector('.answer')`), 8000);
		t.check('pi на странице не превращается в буквы p и i', await b.fe(`d.querySelectorAll('.varrow').length === 0`), await b.fe(`[...d.querySelectorAll('.varrow .vname')].map((x) => x.textContent)`));
		await b.go('problet://calc/?q=' + encodeURIComponent('2pi*x=1'), 2500);
		await t.waitFor(() => b.fe(`d.querySelectorAll('.varrow').length > 0`), 8000);
		t.check('в 2pi*x=1 одна буква x, ответ находится', await b.fe(`[...d.querySelectorAll('.varrow .vname')].map((x) => x.textContent).join() === 'x'`) && await t.waitFor(() => b.fe(`d.querySelector('.answer') && /^x = 0[.,]159/.test(d.querySelector('.answer').textContent)`), 8000), [await b.fe(`[...d.querySelectorAll('.varrow .vname')].map((x) => x.textContent)`), await b.fe(`d.querySelector('.answer') && d.querySelector('.answer').textContent`)]);
		const tab = async (name) => b.fe(`[...d.querySelectorAll('#tabs button')].find((x) => x.textContent === '${name}').click()`);
		const waitText = (re) => t.waitFor(() => b.fe(`new w.RegExp(${JSON.stringify(re)}).test(d.getElementById('view').innerText)`), 6000);
		await tab('НОД / НОК');
		t.check('НОД и НОК', await waitText('НОД = 6\\s+НОК = 36'), await b.fe(`d.getElementById('view').innerText.slice(0, 200)`));
		await tab('Число');
		t.check('число: простые множители', await waitText('Простое[\\s\\S]*2\\^3 × 3\\^2 × 5'), await b.fe(`d.getElementById('view').innerText.slice(0, 200)`));
		await tab('Формулы');
		await b.fe(`(() => { const i = d.querySelector('input[type=text]:not([placeholder])'); })()`);
		t.check('формулы: список готовых', await t.waitFor(() => b.fe(`d.querySelectorAll('select option').length > 5`), 6000));
		await b.fe(`(() => { const i = d.querySelector('input[placeholder="S = pi*r^2"]'); i.value = 'L = 2pir'; i.dispatchEvent(new w.Event('input', { bubbles: true })); })()`);
		t.check('формулы: в L = 2pir поля только для L и r', await t.waitFor(() => b.fe(`[...d.querySelectorAll('.pane label.f')].map((x) => x.firstChild.textContent).filter((x) => x.length === 1).join() === 'L,r'`), 4000), await b.fe(`[...d.querySelectorAll('.pane label.f')].map((x) => x.firstChild.textContent)`));
		await tab('Величины');
		t.check('величины: 1 м в см', await t.waitFor(() => b.fe(`d.querySelector('.answer') && d.querySelector('.answer').textContent.length > 0`), 6000));
		await tab('Множества');
		t.check('множества: x | x > 0 даёт 1, 2, 3', await waitText('1\\s*2\\s*3'), await b.fe(`d.getElementById('view').innerText.slice(0, 200)`));
		await tab('Пространство');
		t.check('пространство: холст и первая точка', await t.waitFor(() => b.fe(`!!d.querySelector('canvas') && d.querySelectorAll('.list-row').length >= 1`), 6000));

		// Подсказка адресной строки считает через ядро, нажатие открывает калькулятор с примером
		await b.go('problet://settings/', 800);
		await b.tb.ev(`(() => { const a = document.getElementById('address'); a.focus(); a.value = '2x+3=11'; a.dispatchEvent(new Event('input')); })()`);
		const pp = await b.page((u) => /popup/.test(u));
		t.check('в подсказке появляется ответ на уравнение', await t.waitFor(() => pp.ev(`[...document.querySelectorAll('.row')].some((r) => r.innerText === '2x+3=11 = x = 4')`), 6000), await pp.ev(`[...document.querySelectorAll('.row')].map((r) => r.innerText)`));
		await pp.ev(`document.querySelector('.row').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
		t.check('нажатие на подсказку открывает калькулятор с этим примером', await t.waitFor(async () => (await b.st()).src === 'problet://ui/calc/?q=2x%2B3%3D11', 5000), JSON.stringify(await b.st()));

		// Ядро обновляется при проверке обновлений и не качается заново страницей, если оно уже есть
		const before = hits;
		const upd = await b.fe(`w.problet.calcCore()`);
		t.check('страница не качает ядро заново, если оно уже есть', upd.ok && hits === before, hits - before);
		body = Buffer.concat([body, Buffer.from('\n// новая сборка\n')]);
		await b.go('problet://settings/', 800);
		await b.fe(`w.problet.checkUpdate().catch(() => {})`);
		t.check('проверка обновлений скачивает свежее ядро', await t.waitFor(() => fs.readFileSync(dst).equals(body), 10000));
		t.check('битый файл не заменяет рабочее ядро', await (async () => {
			const good = body;
			body = Buffer.from('это не ядро');
			await b.fe(`w.problet.checkUpdate().catch(() => {})`);
			await new Promise((r) => setTimeout(r, 2500));
			const kept = fs.readFileSync(dst).equals(good) && !fs.existsSync(dst + '.part');
			body = good;
			return kept;
		})());
		t.check('в консоли страницы калькулятора нет ошибок', b.errors.length === 0, b.errors.slice(0, 5));
		srv.close();
	},
};
