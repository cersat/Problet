// Терминал: ядро экрана разбирает управляющие последовательности (цвета, курсор, стирание, прокрутка, второй экран, ответы программе),
// страница problet://terminal запускает настоящую оболочку с псевдотерминалом: оба режима ввода, цвета, завершение и перезапуск
const path = require('path');
const core = require(path.join(__dirname, '..', '..', 'pages', 'termcore.js'));

module.exports = {
	title: 'Терминал: ядро экрана и страница problet://terminal',
	gui: true,
	async run(t) {
		const mk = (cols = 20, rows = 5) => {
			const log = { reply: [], scrolled: [], title: [], alt: [] };
			const term = new core.Term(cols, rows, { reply: (x) => log.reply.push(x), scrolled: (r) => log.scrolled.push(r.ch.join('').trim()), title: (x) => log.title.push(x), alt: (x) => log.alt.push(x) });
			return { term, log };
		};
		const style = (term, y, x) => term.styles[term.screen[y].st[x]];

		let { term, log } = mk();
		term.write('abc\r\ndef');
		t.check('текст и перевод строки', term.lineText(0) === 'abc' && term.lineText(1) === 'def' && term.cx === 3 && term.cy === 1, [term.lineText(0), term.lineText(1), term.cx, term.cy]);
		term.write('\x1b[1;31mR\x1b[0mN');
		t.check('цвет из 16 и сброс', style(term, 1, 3).f === 1 && (style(term, 1, 3).a & 1) === 1 && style(term, 1, 4).f === null && style(term, 1, 4).a === 0, [style(term, 1, 3), style(term, 1, 4)]);
		term.write('\x1b[38;5;200;48;5;17mA\x1b[38;2;10;20;30;48;2;1;2;3mB\x1b[38:2::255:128:0mC\x1b[0m');
		t.check('256 цветов и истинный цвет (и через «;», и через «:»)', style(term, 1, 5).f === 200 && style(term, 1, 5).b === 17 && style(term, 1, 6).f === '#0a141e' && style(term, 1, 6).b === '#010203' && style(term, 1, 7).f === '#ff8000', [style(term, 1, 5), style(term, 1, 6), style(term, 1, 7)]);
		t.check('палитра: яркие цвета и серая шкала', core.paletteColor(9) === '#f14c4c' && core.paletteColor(16) === '#000000' && core.paletteColor(231) === '#ffffff' && core.paletteColor(232) === '#080808', [core.paletteColor(9), core.paletteColor(16), core.paletteColor(231), core.paletteColor(232)]);
		const css = core.styleCss({ f: 1, b: '#010203', a: 1 | 8 });
		t.check('стиль в CSS: цвета, жирный, подчёркивание; инверсия меняет цвета местами', /color:#cd3131;/.test(css) && /background:#010203;/.test(css) && /font-weight:700/.test(css) && /underline/.test(css) && /color:#010203;background:#cd3131;/.test(core.styleCss({ f: 1, b: '#010203', a: 16 })), css);

		({ term } = mk());
		term.write('hello world\x1b[1;1H\x1b[2K\x1b[3;5Hxy');
		t.check('позиция курсора и стирание строки', term.lineText(0) === '' && term.screen[2].ch[4] === 'x' && term.screen[2].ch[5] === 'y', [term.lineText(0), term.screen[2].ch.join('')]);
		term.write('\x1b[2J\x1b[Hone\r\ntwo\x1b[1A\x1b[K\x1b[3Cz\x1b[4D');
		t.check('очистка экрана, движение курсора, стирание до конца строки', term.lineText(1) === 'two' && term.lineText(0) === 'one   z' && term.screen[0].ch[6] === 'z' && term.cx === 3, [term.lineText(0), term.lineText(1), term.cx]);

		({ term, log } = mk(10, 3));
		term.write('1\r\n2\r\n3\r\n4\r\n5');
		t.check('прокрутка: верхние строки уходят в историю', term.lineText(0) === '3' && term.lineText(2) === '5' && log.scrolled.join(',') === '1,2', [log.scrolled, term.lineText(0)]);
		term.write('\x1b[2;3r\x1b[2;1H\x1bM');
		t.check('область прокрутки не трогает строки вне неё, обратный индекс сдвигает внутри', term.lineText(0) === '3' && term.lineText(1) === '' && term.lineText(2) === '4' && log.scrolled.length === 2, [term.lineText(0), term.lineText(2), log.scrolled]);

		({ term, log } = mk(10, 3));
		term.write('main\x1b[?1049h\x1b[Halt');
		t.check('второй экран: пустой, а прежний возвращается', term.altOn && term.lineText(0) === 'alt' && log.alt[0] === true, [term.altOn, term.lineText(0)]);
		term.write('\x1b[?1049l');
		t.check('выход из второго экрана восстанавливает текст и курсор', !term.altOn && term.lineText(0) === 'main' && term.cx === 4 && log.alt[1] === false, [term.altOn, term.lineText(0), term.cx]);

		({ term, log } = mk(10, 4));
		term.write('ab\x1b[6n\x1b[c\x1b]0;моё имя\x07');
		t.check('ответы программе (позиция курсора, тип терминала) и заголовок окна', log.reply[0] === '\x1b[1;3R' && /^\x1b\[\?\d+/.test(log.reply[1]) && log.title[0] === 'моё имя', [log.reply, log.title]);
		term.write('\x1b(0lqk\x1b(B');
		t.check('рисунки линий для рамок', term.lineText(0).endsWith('┌─┐'), term.lineText(0));
		term.write('\x1b[?1h');
		t.check('стрелки в прикладном режиме идут как ESC O', term.cursorKey('A') === '\x1bOA', term.cursorKey('A'));
		({ term } = mk(5, 3));
		term.write('12345X');
		t.check('перенос длинной строки', term.lineText(0) === '12345' && term.lineText(1) === 'X', [term.lineText(0), term.lineText(1)]);
		term.write('\x1b[1;2H\x1b[2P');
		t.check('удаление знаков сдвигает остаток', term.lineText(0) === '145', term.lineText(0));
		term.resize(8, 2);
		t.check('изменение размера обрезает и добавляет', term.cols === 8 && term.rows === 2 && term.screen.every((r) => r.ch.length === 8), [term.cols, term.rows]);

		// ---------- Страница ----------
		if (process.platform === 'win32') return;
		const b = await t.browser();
		await b.go('problet://terminal/', 2500);
		const info = await b.fe(`({ name: d.getElementById('name').textContent, size: d.getElementById('size').textContent, rows: d.querySelectorAll('#live > div').length })`);
		t.check('терминал запустил оболочку и подобрал размер', !!info.name && /^\d+×\d+$/.test(info.size) && info.rows > 5, info);
		const live = () => b.fe(`d.getElementById('live').textContent`);
		await b.fe(`d.getElementById('kb').focus()`);
		b.x('type', '--delay', '20', 'echo vvod$((6*7))');
		b.x('key', 'Return');
		await t.sleep(1200);
		t.check('посимвольный ввод: команда выполняется, вывод на экране', /vvod42/.test(await live()), (await live()).slice(0, 300));
		b.x('type', '--delay', '20', "printf '\\033[38;2;1;2;3mCOLORTEXT\\033[0m\\n'");
		b.x('key', 'Return');
		await t.sleep(1200);
		const colored = await b.fe(`[...d.querySelectorAll('#live span')].some((s) => s.textContent === 'COLORTEXT' && s.style.color === 'rgb(1, 2, 3)')`);
		t.check('цвета из программы доходят до экрана', colored === true);
		t.check('переключателя режимов и строки внизу нет: режим выбирает программа', await b.fe(`!d.getElementById('m-line') && !d.getElementById('linebar') && !d.getElementById('line')`) === true);
		// Режим выбирает программа: построчное чтение (read) получает строку после Enter, а посимвольное (stty raw) каждую клавишу сразу
		b.x('type', '--delay', '20', "read -r A; echo LINE=$A");
		b.x('key', 'Return');
		await t.sleep(500);
		b.x('type', '--delay', '20', 'abc');
		await t.sleep(500);
		t.check('построчное чтение: до Enter программа ничего не получила, но символы видны', !/LINE=abc/.test(await live()) && /abc/.test(await live()));
		b.x('key', 'Return');
		await t.sleep(700);
		t.check('построчное чтение: после Enter строка получена целиком', /LINE=abc/.test(await live()), (await live()).slice(-300));
		b.x('type', '--delay', '20', "stty -icanon -echo; C=$(dd bs=1 count=1 2>/dev/null); stty sane; echo CHAR=$C");
		b.x('key', 'Return');
		await t.sleep(700);
		b.x('type', '--delay', '20', 'z');
		await t.sleep(900);
		t.check('посимвольное чтение: символ получен без Enter', /CHAR=z/.test(await live()), (await live()).slice(-300));
		await b.fe(`(() => { const k = d.getElementById('kb'); k.value = 'exit'; k.dispatchEvent(new Event('input')); k.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
		await t.sleep(1500);
		t.check('после выхода оболочки терминал предлагает запустить заново', /Enter/.test(await live()), (await live()).slice(-400));
		await b.fe(`d.getElementById('kb').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
		await t.sleep(1500);
		const again = await b.fe(`d.getElementById('live').textContent.includes('Enter')`);
		t.check('Enter запускает оболочку заново', again === false, again);
		// Подгонка размера в ResizeObserver не должна менять размер самой области: раньше полоса прокрутки то появлялась, то пропадала,
		// и при изменении высоты окна выскакивало окно «Ошибка страницы: ResizeObserver loop completed with undelivered notifications»
		await b.fe(`(w.__roErr = [], w.addEventListener('error', (e) => w.__roErr.push(e.message)), 1)`);
		const win = b.winId();
		for (let h = 500; h < 700; h += 7) {
			b.x('windowsize', win, '900', String(h));
			await t.sleep(100);
		}
		await t.sleep(500);
		const roErr = await b.fe(`w.__roErr`);
		const sizeAfter = await b.fe(`d.getElementById('size').textContent`);
		t.check('изменение высоты окна: размер подгоняется без ошибки ResizeObserver', roErr.length === 0 && /^\d+×\d+$/.test(sizeAfter), { roErr: roErr.slice(0, 3), sizeAfter });
		t.check('в консоли нет ошибок', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
