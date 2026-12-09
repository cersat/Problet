// Проводник, таблица символов и SVG-редактор: проводник показывает папку (юникод, пробелы), адрес папки открывает его,
// символ из таблицы вставляется в поле на странице, svg-файл открывается в редакторе и сохраняется
const fs = require('fs');
const path = require('path');

module.exports = {
	title: 'Проводник, таблица символов, SVG-редактор',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const dir = path.join(t.dir, 'папка с пробелом');
		fs.mkdirSync(path.join(dir, 'вложенная'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'заметка.txt'), 'текст');
		fs.writeFileSync(path.join(dir, 'рисунок.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>');
		// Закладки файлового менеджера системы (GTK) показываются в боковой панели проводника
		const home = path.join(t.dir, 'home');
		fs.mkdirSync(path.join(home, '.config', 'gtk-3.0'), { recursive: true });
		fs.writeFileSync(path.join(home, '.config', 'gtk-3.0', 'bookmarks'), 'file://' + encodeURI(dir) + ' Моя закладка\nsftp://server.test/data Сервер\nfile:///нет-такой-папки Пропавшая\n');
		const b = await t.browser({ env: { ...t.env, HOME: home } });
		await b.go(dir, 1500);
		const pl = await b.fe(`w.problet.filesPlaces()`);
		t.check('проводник: закладки системы в боковой панели (чужие и неподключённые не показываются)', process.platform !== 'linux' || (pl.bookmarks.length === 1 && pl.bookmarks[0].name === 'Моя закладка' && pl.bookmarks[0].path === dir), pl.bookmarks);
		if (process.platform === 'linux') {
			const after = await b.fe(`w.problet.filesPin(${JSON.stringify(dir)}, false).then(() => w.problet.filesPlaces())`);
			const left = fs.readFileSync(path.join(home, '.config', 'gtk-3.0', 'bookmarks'), 'utf8');
			t.check('проводник: закладку системы можно открепить (строка уходит из файла, чужие остаются)', after.bookmarks.length === 0 && !left.includes('Моя закладка') && left.includes('sftp://server.test/data'), left);
		}
		t.check('проводник: список сети есть', Array.isArray(pl.network));
		// Google Диск через GNOME Online Accounts: имена в пути — идентификаторы, людям показываем имена из GIO
		if (process.platform === 'linux' && process.getuid) {
			const gv = path.join('/run/user', String(process.getuid()), 'gvfs', 'google-drive:host=test.example', '0AbCdEfId');
			let made = true;
			try {
				fs.mkdirSync(gv, { recursive: true });
			} catch (e) {
				made = false;
			}
			if (made) {
				fs.writeFileSync(path.join(gv, '1xYzIdOfFile'), 'x');
				fs.mkdirSync(path.join(gv, '1AnotherFolderId'));
				const bin = path.join(t.dir, 'fakebin');
				fs.mkdirSync(bin, { recursive: true });
				fs.writeFileSync(path.join(bin, 'gio'), '#!/bin/sh\nprintf "1xYzIdOfFile\\t1\\t(regular)\\tstandard::display-name=Отчёт за год.docx\\n1AnotherFolderId\\t0\\t(directory)\\tstandard::display-name=Фото\\n"\n', { mode: 0o755 });
				const bg = await t.browser({ env: { ...t.env, PATH: bin + path.delimiter + process.env.PATH } });
				await bg.go('problet://files/', 1000);
				const gl = await bg.fe(`w.problet.filesList(${JSON.stringify(gv)})`);
				t.check('Google Диск в проводнике: показаны имена файлов, а не идентификаторы', gl.entries.some((e) => e.name === 'Отчёт за год.docx' && e.path.endsWith('1xYzIdOfFile')) && gl.entries.some((e) => e.name === 'Фото' && e.dir), JSON.stringify(gl.entries.map((e) => e.name)));
				await bg.quit();
				fs.rmSync(path.join('/run/user', String(process.getuid()), 'gvfs', 'google-drive:host=test.example'), { recursive: true, force: true });
			}
		}
		let s = await b.st();
		t.check('путь к папке открывает проводник', /problet:\/\/files/.test(s.addr) || /files/.test(s.src || ''), s);
		const names = await b.fe(`[...d.querySelectorAll('#list .row, #list [data-path], .row')].map(e => e.textContent)`);
		t.check('проводник показывает файлы и папки с юникодом', ['заметка.txt', 'рисунок.svg', 'вложенная'].every((n) => names.some((x) => x.includes(n))), names.slice(0, 10));
		const list = await b.fe(`w.problet.filesList(${JSON.stringify(dir)})`);
		t.check('у записей есть путь и адрес file://', list.entries.length === 3 && list.entries.every((e) => e.path && e.url.startsWith('file:///')), list.entries.map((e) => e.name));

		// Корзина системы (Linux): список с прежними путями, возврат, удаление насовсем с записью, очистка
		if (process.platform === 'linux') {
			const trash = path.join(t.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'Trash');
			fs.mkdirSync(path.join(trash, 'files'), { recursive: true });
			fs.mkdirSync(path.join(trash, 'info'), { recursive: true });
			const back = path.join(t.dir, 'возврат');
			fs.mkdirSync(back, { recursive: true });
			for (const n of ['a.txt', 'b.txt', 'c.txt']) {
				fs.writeFileSync(path.join(trash, 'files', n), n);
				fs.writeFileSync(path.join(trash, 'info', n + '.trashinfo'), '[Trash Info]\nPath=' + encodeURI(path.join(back, n)) + '\nDeletionDate=2026-12-01T10:00:00\n');
			}
			const tl = await b.fe(`w.problet.filesList(${JSON.stringify(path.join(trash, 'files'))})`);
			t.check('корзина: список помечен и у записей есть прежний путь', tl.trash === true && tl.canRestore === true && tl.entries.length === 3 && tl.entries.every((e) => e.orig && e.orig.startsWith(back)), tl);
			const pl2 = await b.fe(`w.problet.filesPlaces()`);
			t.check('корзина есть в боковой панели', pl2.trash && pl2.trash.path === path.join(trash, 'files'), pl2.trash);
			await b.fe(`w.problet.filesOp('restore', { paths: [${JSON.stringify(path.join(trash, 'files', 'a.txt'))}] })`);
			t.check('«Вернуть на место» кладёт файл обратно и убирает запись', fs.readFileSync(path.join(back, 'a.txt'), 'utf8') === 'a.txt' && !fs.existsSync(path.join(trash, 'files', 'a.txt')) && !fs.existsSync(path.join(trash, 'info', 'a.txt.trashinfo')));
			await b.fe(`w.problet.filesOp('delete', { paths: [${JSON.stringify(path.join(trash, 'files', 'b.txt'))}] })`);
			t.check('удаление из корзины убирает и запись', !fs.existsSync(path.join(trash, 'files', 'b.txt')) && !fs.existsSync(path.join(trash, 'info', 'b.txt.trashinfo')));
			await b.fe(`w.problet.filesOp('empty-trash', {})`);
			t.check('очистка корзины', fs.readdirSync(path.join(trash, 'files')).length === 0 && !fs.existsSync(path.join(trash, 'info', 'c.txt.trashinfo')));
		}

		await b.go(path.join(dir, 'рисунок.svg'), 1500);
		s = await b.st();
		t.check('svg открывается в редакторе', /svgedit/.test(s.addr) || /svgedit/.test(s.src || ''), s);
		const svg = await b.fe(`w.problet.svgRead(${JSON.stringify(path.join(dir, 'рисунок.svg'))})`);
		t.check('редактор читает файл', JSON.stringify(svg).includes('rect'), svg);
		const out = path.join(dir, 'новый.svg');
		await b.fe(`w.problet.svgWrite(${JSON.stringify(out)}, '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>')`).catch((e) => e.message);
		t.check('редактор сохраняет svg', fs.existsSync(out) && fs.readFileSync(out, 'utf8').includes('circle'));
		const bad = await b.fe(`w.problet.svgWrite(${JSON.stringify(path.join(dir, 'x.exe'))}, '<svg/>').then(() => 'принято', () => 'отказ')`);
		t.check('редактор не пишет файлы с чужим расширением', bad === 'отказ', bad);

		// Таблица символов: символ вставляется в поле на странице
		await b.go(base + '/login', 1500);
		const pg = await b.page((u) => u === base + '/login');
		await pg.ev(`document.getElementById('l').focus()`);
		await b.go('problet://chars/', 1200).catch(() => {});
		s = await b.st();
		t.check('таблица символов открывается', s.virtual && /chars/.test(s.src || ''), s);
		const cats = await b.fe(`d.body.innerText.length`);
		t.check('в таблице есть символы', cats > 200, cats);
		// Подсказка по умолчанию — код Unicode, с настройкой — название
		const euro = await b.fe(`(() => { d.querySelector('#cats button:nth-child(2)').click(); return [...d.querySelectorAll('#grid button')].map((x) => x.textContent + '|' + x.title).filter((x) => x[0] === '€')[0]; })()`);
		t.check('по умолчанию при наведении виден код Unicode', /U\+20AC/.test(euro || ''), euro);
		await b.fe(`w.problet.setSettings({ btnOptions: { chars: { names: true } } })`);
		await b.go('problet://chars/', 1500).catch(() => {});
		const named = await b.fe(`(async () => { await new Promise((r) => setTimeout(r, 500)); d.querySelector('#cats button:nth-child(2)').click(); return [...d.querySelectorAll('#grid button')].map((x) => x.textContent + '|' + x.title).filter((x) => x[0] === '€')[0]; })()`);
		t.check('с настройкой при наведении виден название, а не код', /Евро/i.test(named || '') && !/U\+/.test(named || ''), named);
		await b.fe(`w.problet.setSettings({ btnOptions: { chars: { names: false } } })`);
		// Выбор символа в окошке таблицы вставляет его в поле на странице (раньше падало: wc.insertText is not a function)
		await b.go(base + '/login', 1500);
		const login = await b.page((u) => u === base + '/login');
		await login.ev(`document.getElementById('l').focus(); 1`);
		await b.tb.ev(`document.getElementById('chars').click()`);
		await t.sleep(1500);
		let popup = null;
		for (const tg of (await b.targets()).filter((x) => x.url.includes('chars') && x.url.includes('popup=1'))) {
			const c = await require('../lib/browser').connect(tg);
			if ((await c.ev('document.visibilityState').catch(() => 'hidden')) === 'visible') {
				popup = c;
				break;
			}
			c.close();
		}
		t.check('окошко таблицы символов открывается', !!popup);
		if (popup) {
			const r = await popup.ev(`problet.charPick('→').then(() => 'ok', (e) => String(e.message || e))`);
			await t.sleep(800);
			const val = await login.ev(`document.getElementById('l').value`);
			t.check('выбранный символ вставился в поле страницы без ошибки', r === 'ok' && val === '→', [r, val]);
		}
		// Во встроенный блокнот символы и эмодзи тоже вставляются (внутренняя страница лежит внутри панели браузера)
		const popupOf = async () => {
			for (const tg of (await b.targets()).filter((x) => x.url.includes('chars') && x.url.includes('popup=1'))) {
				const c = await require('../lib/browser').connect(tg);
				if ((await c.ev('document.visibilityState').catch(() => 'hidden')) === 'visible') return c;
				c.close();
			}
			return null;
		};
		await b.go('problet://notepad/', 1500);
		await b.fe(`(d.getElementById('editor').focus(), 1)`);
		await b.tb.ev(`document.getElementById('chars').click()`);
		await t.sleep(1200);
		let pp = await popupOf();
		if (pp) {
			await pp.ev(`problet.charPick('😀').then(() => 1)`);
			await t.sleep(700);
			t.check('эмодзи вставился в блокнот', (await b.fe(`d.getElementById('editor').textContent`)).includes('😀'));
			t.check('по умолчанию окошко после выбора закрывается', (await popupOf()) === null);
		} else t.check('окошко таблицы над блокнотом открылось', false);
		// Настройка «не закрывать»: окошко остаётся, символы вставляются подряд
		await b.fe(`w.problet.setSettings({ btnOptions: { chars: { keep: true } } })`);
		await b.fe(`(d.getElementById('editor').focus(), 1)`);
		await b.tb.ev(`document.getElementById('chars').click()`);
		await t.sleep(1200);
		pp = await popupOf();
		if (pp) {
			await pp.ev(`problet.charPick('→').then(() => 1)`);
			await t.sleep(500);
			await pp.ev(`problet.charPick('€').then(() => 1)`);
			await t.sleep(500);
			const txt = await b.fe(`d.getElementById('editor').textContent`);
			t.check('с настройкой окошко остаётся открытым, символы вставляются подряд', txt.includes('→') && txt.includes('€') && (await popupOf()) !== null, txt);
		} else t.check('окошко таблицы открылось с настройкой', false);
		await b.fe(`w.problet.setSettings({ btnOptions: { chars: { keep: false } } })`);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
		await b.quit();
		if (process.platform === 'linux') {
			// trash:/// от других программ открывается проводником в папке корзины
			const bt = await t.browser({ keep: true, args: ['trash:///'] });
			await t.sleep(1500);
			const stT = await bt.st();
			t.check('trash:/// открывает корзину в проводнике', !!stT.src && stT.src.includes('/files/') && decodeURIComponent(stT.src).includes('/Trash/files'), stT);
			await bt.quit();
		}
	},
};
