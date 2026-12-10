// Свойства файла/папки в проводнике: пункт в контекстном меню, кнопка в тулбаре, Alt+Enter; у папки — рекурсивный размер
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Проводник: свойства файла и папки',
	gui: true,
	async run(t) {
		const dir = path.join(t.dir, 'props-test');
		fs.mkdirSync(path.join(dir, 'подпапка'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'подпапка', 'a.txt'), 'x'.repeat(1234));
		fs.writeFileSync(path.join(dir, 'файл.txt'), 'y'.repeat(500));
		const b = await t.browser({});
		await b.go(dir, 1500);
		const mdown = (sel) => `(() => { const row = [...d.querySelectorAll('.row')].find((r) => r.textContent.includes('${sel}')); row.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0 })); })()`;
		const altEnter = `d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }))`;

		await b.fe(mdown('файл.txt'));
		await b.fe(altEnter);
		await t.waitFor(() => b.fe(`!d.getElementById('props').classList.contains('hidden')`), 2000);
		const fileProps = await b.fe(`d.getElementById('props-body').innerText`);
		t.check('свойства файла: тип и точный размер в байтах', /Файл/.test(fileProps) && /500 Б/.test(fileProps), fileProps);
		await b.fe(`d.getElementById('props-close').click()`);
		t.check('окно свойств закрылось', await b.fe(`d.getElementById('props').classList.contains('hidden')`));

		await b.fe(mdown('подпапка'));
		await b.fe(`d.getElementById('t-props').click()`); // кнопка в тулбаре делает то же самое
		await t.waitFor(() => b.fe(`!d.getElementById('props').classList.contains('hidden')`), 2000);
		const dirProps = await b.fe(`d.getElementById('props-body').innerText`);
		t.check('свойства папки: тип, рекурсивный размер и число вложенных файлов', /Папка/.test(dirProps) && /1[.,]2\d? КБ/.test(dirProps) && /файлов: 1/.test(dirProps), dirProps);
	},
};
