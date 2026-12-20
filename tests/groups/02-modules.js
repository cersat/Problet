// Модули главного процесса по отдельности, без окна: настройки, закладки, поиск, калькулятор, CSV паролей, хранилище паролей,
// версии обновлений, подпись браузера (User-Agent)
const fs = require('fs');
const path = require('path');
const stub = require('../lib/stub');

module.exports = {
	title: 'Модули без окна: настройки, закладки, поиск, калькулятор, пароли, обновления, User-Agent',
	async run(t) {
		stub.install(path.join(t.dir, 'stub'));
		const refuse = (fn) => {
			try {
				fn();
				return false;
			} catch (e) {
				return true;
			}
		};

		// ---------- Настройки ----------
		const dataDir = path.join(t.dir, 'store');
		fs.mkdirSync(dataDir, { recursive: true });
		let store = stub.fresh('store.js');
		store.init(dataDir);
		const s0 = store.getSettings();
		t.check('настройки по умолчанию: поиск DuckDuckGo, язык — как в системе', s0.engine === 'duckduckgo' && s0.language === 'auto', { engine: s0.engine, language: s0.language });
		t.check('выравнивание вкладок по умолчанию — внизу', s0.tabsAlign === 'bottom', s0.tabsAlign);
		t.check('неизвестный поисковик отклоняется', refuse(() => store.setSettings({ engine: 'нет-такого' })));
		t.check('кривой шаблон поиска отклоняется', refuse(() => store.setSettings({ engine: 'custom', customTemplate: 'ftp://x' })));
		store.setSettings({ engine: 'custom', customTemplate: 'https://example.com/?q=%s' });
		t.check('свой шаблон поиска', store.searchUrl('кот и пёс') === 'https://example.com/?q=' + encodeURIComponent('кот и пёс'), store.searchUrl('кот и пёс'));
		store.setSettings({ tabsAlign: 'center', language: 'en' });
		t.check('выбор из списка сохраняется', store.getSettings().tabsAlign === 'center' && store.getSettings().language === 'en');
		t.check('значение вне списка не принимается', refuse(() => store.setSettings({ tabsAlign: 'вбок' })) && store.getSettings().tabsAlign === 'center');
		store.setSafe(true);
		t.check('безопасный режим подменяет настройки, но не сами сохранённые', store.isSafe() && store.rawSettings().language === 'en');
		store.setSafe(false);

		// ---------- Кнопки на панелях: без скрытых, копии, промежутки, надписи, значки ----------
		const lay0 = store.getSettings().btnLayout;
		const onPanels = (lay) => ['tabs', 'toolbar', 'bmbar', 'extra', 'side'].flatMap((k) => lay[k]);
		t.check('кнопок «скрытых» нет: в раскладке только панели', !Object.hasOwn(lay0, 'hidden') && !onPanels(lay0).includes('darkpage') && onPanels(lay0).includes('flex'), lay0);
		const withBtn = (id, key = 'toolbar') => ({ ...lay0, [key]: [...lay0[key], id] });
		store.setSettings({ btnLayout: withBtn('clock') });
		store.setSettings({ btnLayout: { ...store.getSettings().btnLayout, toolbar: [...store.getSettings().btnLayout.toolbar, 'clock~2', 'flex~3', 'gap', 'text', 'icon', 'reload~2'] } });
		const lay1 = store.getSettings().btnLayout;
		t.check('копии кнопок и промежутки ставятся на панель', ['clock', 'clock~2', 'flex~3', 'gap', 'text', 'icon', 'reload~2'].every((x) => lay1.toolbar.includes(x)), lay1.toolbar);
		t.check('переменных промежутков на панели можно несколько', store.getSettings().btnLayout.toolbar.filter((x) => x.startsWith('flex')).length >= 1 && refuse(() => store.setSettings({ btnLayout: { ...lay1, tabs: [...lay1.tabs, 'flex~9', 'flex~8'] } })) === false);
		t.check('кнопку на окно в одном экземпляре нельзя размножить', refuse(() => store.setSettings({ btnLayout: { ...lay1, toolbar: [...lay1.toolbar, 'spaces~2'] } })));
		t.check('копия с номером 1 и неизвестный тип отклоняются', refuse(() => store.setSettings({ btnLayout: { ...lay1, toolbar: [...lay1.toolbar, 'clock~1'] } })) && refuse(() => store.setSettings({ btnLayout: { ...lay1, toolbar: [...lay1.toolbar, 'nothing'] } })));
		const o1 = store.getSettings().btnOptions;
		t.check('у копий часов, надписи и значка свои настройки', o1['clock~2'] && o1['clock~2'].tz === '' && o1.text.text === 'Текст' && o1.icon.svg === '' && !o1['reload~2'], Object.keys(o1));
		store.setSettings({ btnOptions: { 'clock~2': { tz: 'UTC+4' }, 'text': { text: '  Привет  ' } } });
		t.check('часовой пояс и надпись сохраняются у своего экземпляра', store.getSettings().btnOptions['clock~2'].tz === '+4' && store.getSettings().btnOptions.clock.tz === '' && store.getSettings().btnOptions.text.text === 'Привет');
		t.check('пустая надпись и чужой рисунок отклоняются', refuse(() => store.setSettings({ btnOptions: { text: { text: '   ' } } })) && refuse(() => store.setSettings({ btnOptions: { icon: { svg: 'data:text/html;base64,AA==' } } })));
		t.check('настройки кнопки, которой нет на панели, не принимаются', refuse(() => store.setSettings({ btnOptions: { 'clock~7': { tz: '+1' } } })));
		store.setSettings({ btnLayout: { ...lay1, toolbar: lay1.toolbar.filter((x) => x !== 'clock~2') } });
		t.check('у убранной копии настроек не остаётся', !Object.hasOwn(store.getSettings().btnOptions, 'clock~2'));
		store.setSettings({ btnLayout: { ...store.getSettings().btnLayout, toolbar: store.getSettings().btnLayout.toolbar.filter((x) => x !== 'settings') } });
		t.check('кнопки можно убрать совсем', !onPanels(store.getSettings().btnLayout).includes('settings'));
		store.setSettings({ hotkeys: { ...store.getSettings().hotkeys, settings: '' } });
		t.check('кнопку настроек без сочетания клавиш убрать нельзя: до настроек не добраться', onPanels(store.getSettings().btnLayout).includes('settings'));
		store.setSettings({ hotkeys: {} });
		const main = store.getSettings().btnLayout;
		const noAddr = { ...main, toolbar: main.toolbar.filter((x) => x !== 'm:address') };
		t.check('адресную строку, вкладки и закладки убрать нельзя', refuse(() => store.setSettings({ btnLayout: noAddr })) && refuse(() => store.setSettings({ btnLayout: { ...main, tabs: main.tabs.filter((x) => x !== 'm:tabs') } })) && refuse(() => store.setSettings({ btnLayout: { ...main, bmbar: main.bmbar.filter((x) => x !== 'm:bookmarks') } })));
		t.check('главный элемент нельзя переселить на другую панель', refuse(() => store.setSettings({ btnLayout: { ...main, toolbar: main.toolbar.filter((x) => x !== 'm:address'), bmbar: [...main.bmbar, 'm:address'] } })));
		const moved = { ...main, toolbar: ['m:address', ...main.toolbar.filter((x) => x !== 'm:address')] };
		store.setSettings({ btnLayout: moved });
		t.check('главный элемент можно двигать по панели', store.getSettings().btnLayout.toolbar[0] === 'm:address');
		const moved2 = { ...main, toolbar: [...main.toolbar.filter((x) => x !== 'm:address'), 'm:address'] };
		store.setSettings({ btnLayout: moved2 });
		t.check('и ставить в конец', store.getSettings().btnLayout.toolbar.at(-1) === 'm:address');
		// Убранная кнопка расширения не возвращается сама
		const ext = 'x:' + 'a'.repeat(32);
		store.setSettings({ btnLayout: { ...store.getSettings().btnLayout, toolbar: [...store.getSettings().btnLayout.toolbar, ext] } });
		store.setSettings({ btnLayout: { ...store.getSettings().btnLayout, toolbar: store.getSettings().btnLayout.toolbar.filter((x) => x !== ext) }, extOff: [ext] });
		t.check('убранная кнопка расширения запоминается', store.getSettings().extOff.join() === ext && refuse(() => store.setSettings({ extOff: 'x' })));
		store.setSettings({ btnLayout: { ...store.getSettings().btnLayout, toolbar: [...store.getSettings().btnLayout.toolbar, ext] } });
		t.check('поставленная обратно кнопка расширения из убранных уходит', store.getSettings().extOff.length === 0);
		// Раскладка из версии со скрытыми кнопками
		const legacyLay = { tabs: ['spaces', 'm:tabs', 'newtab', 'sp1', 'winctl'], toolbar: ['back', 'forward', 'reload', 'm:address', 'chars', 'bookmarks', 'passwords', 'history', 'downloads', 'settings', 'clock'], bmbar: ['m:bookmarks', 'sp3'], extra: [], side: [], hidden: ['sp2', 'sp4', 'sp5', 'notepad', 'darkpage', 'translate', 'date'] };
		store.syncSettingsApply({ btnLayout: legacyLay });
		const mig = store.getSettings().btnLayout;
		t.check('старая раскладка: промежутки sp стали flex, скрытые убраны, пропавшая кнопка вернулась на место', !Object.hasOwn(mig, 'hidden') && mig.tabs.includes('flex') && mig.bmbar.includes('flex~3') && mig.toolbar.includes('clock') && !onPanels(mig).includes('darkpage') && !onPanels(mig).includes('notepad') && mig.toolbar.indexOf('update') === mig.toolbar.indexOf('m:address') + 1, mig);
		store.setSettings({ btnLayout: lay0 });

		// ---------- Закладки ----------
		const bm = store.addBookmark({ url: 'https://example.com/', title: 'Пример' });
		t.check('закладка добавляется', !!bm && store.bookmarksState().bookmarks.some((b) => b.url === 'https://example.com/'));
		t.check('закладка с javascript: отклоняется', refuse(() => store.addBookmark({ url: 'javascript:alert(1)', title: 'x' })));
		const folder = store.addFolder('Папка');
		t.check('папка создаётся', !!folder && store.bookmarksState().folders.some((f) => f.name === 'Папка'));
		store.removeBookmark(store.bookmarksState().bookmarks.find((b) => b.url === 'https://example.com/').id);
		t.check('закладка удаляется', !store.bookmarksState().bookmarks.some((b) => b.url === 'https://example.com/'));

		// ---------- Перенос данных ----------
		store.addBookmark({ url: 'https://problet.test/', title: 'Тест' });
		const dump = store.exportData();
		t.check('экспорт содержит настройки и закладки', dump.app === 'problet' && dump.bookmarks.length >= 1 && dump.settings.language === 'en');
		store.flush();
		const other = path.join(t.dir, 'store2');
		fs.mkdirSync(other, { recursive: true });
		store = stub.fresh('store.js');
		store.init(other);
		store.importData(JSON.parse(JSON.stringify(dump)), 'replace');
		t.check('импорт «заменить» переносит закладки и настройки', store.bookmarksState().bookmarks.some((b) => b.url === 'https://problet.test/') && store.getSettings().language === 'en');
		store = stub.fresh('store.js');
		store.init(dataDir);
		t.check('настройки пережили перезапуск модуля', store.getSettings().tabsAlign === 'center' && store.getSettings().engine === 'custom');

		// ---------- CSV паролей ----------
		const csv = stub.fresh('passcsv.js');
		const rows = [{ origin: 'https://a.test', username: 'я, "кавычки"', password: 'p,a"ss\nword' }];
		const back = csv.parse(csv.toCsv(rows));
		const list = Array.isArray(back) ? back : back.entries || back.rows || [];
		t.check('CSV паролей: запятые, кавычки и переносы переживают туда-обратно', list.length === 1 && list[0].username === rows[0].username && list[0].password === rows[0].password, list);

		// ---------- Хранилище паролей ----------
		const vdir = path.join(t.dir, 'vault');
		fs.mkdirSync(vdir, { recursive: true });
		let vault = stub.fresh('vault.js');
		vault.init(vdir);
		t.check('короткий мастер-пароль не принимается', refuse(() => vault.create('1')));
		vault.create('мастер-пароль-1');
		const id = vault.add({ origin: 'https://site.test', username: 'кот', password: 'секрет' }).id;
		t.check('пароль добавляется и читается', vault.reveal(id) === 'секрет' && vault.forOrigin('https://www.site.test')[0].password === 'секрет');
		vault.add({ origin: 'https://site.test', username: 'кот', password: 'новый' });
		t.check('тот же сайт и логин — обновление, а не дубль', vault.list().length === 1 && vault.reveal(id) === 'новый');
		vault.lock();
		t.check('после запирания пароли недоступны', !vault.isUnlocked() && refuse(() => vault.reveal(id)));
		t.check('чужой мастер-пароль не открывает', refuse(() => vault.unlock('не тот')));
		const raw = fs.readdirSync(vdir).map((f) => fs.readFileSync(path.join(vdir, f), 'utf8')).join('');
		t.check('на диске пароли зашифрованы', !raw.includes('новый') && !raw.includes('site.test'));
		vault = stub.fresh('vault.js');
		vault.init(vdir);
		vault.unlock('мастер-пароль-1');
		t.check('после перезапуска открывается своим паролем', vault.forOrigin('https://site.test')[0].password === 'новый');

		// ---------- Обновления ----------
		const upd = stub.fresh('updater.js');
		t.check('сравнение версий', upd.isNewer('9.3.10', '9.3.9') && !upd.isNewer('9.3.0', '9.3.0') && !upd.isNewer('9.2.9', '9.3.0') && upd.isNewer('10.0.0', '9.99.99'));

		// Потоки stable и beta: stable — серия на одну ниже последней, но не ниже 9.4; сама 9.4 — первая stable
		t.check('9.4 — первая stable: сама себе stable', JSON.stringify(upd.stableFor([9, 4], [[9, 4]])) === '[9,4]' && JSON.stringify(upd.stableFor([8, 2], [])) === '[8,2]');
		t.check('пока последняя серия 9.4, stable — релиз v9.4.0, потом — скользящий s9.4', upd.stableTag([9, 4], [9, 4]) === 'v9.4.0' && upd.stableTag([9, 4], [9, 5]) === 's9.4' && upd.stableTag([9, 5], [9, 6]) === 's9.5');
		t.check('stable — серия на одну ниже последней', JSON.stringify(upd.stableFor([9, 6], [[9, 4], [9, 5], [9, 6]])) === '[9,5]' && JSON.stringify(upd.stableFor([10, 0], [[9, 4], [9, 9], [10, 0]])) === '[9,9]');
		t.check('если подходящей серии нет, stable не выбирается', upd.stableFor([9, 5], [[9, 5]]) === null && upd.stableFor([9, 5], [[9, 3], [9, 5]]) === null);

		// Режим «Только HTTPS»: http заменяется на https, локальные адреса и разрешённые вручную не трогаем, при сбое — предупреждение
		{
			const ab = stub.fresh('adblock.js');
			t.check('только HTTPS: http заменяется на https', ab.httpsRedirect({ url: 'http://example.com/a?b=1' }) === 'https://example.com/a?b=1');
			t.check('только HTTPS: локальный адрес не трогается', ab.httpsRedirect({ url: 'http://localhost:3000/' }) === null && ab.httpsRedirect({ url: 'http://192.168.1.5/' }) === null);
			t.check('только HTTPS: https не трогается', ab.httpsRedirect({ url: 'https://example.com/' }) === null);
			const fb = ab.httpsFallback('https://example.com/a?b=1');
			t.check('только HTTPS: при сбое https показывается предупреждение с адресом http', !!fb && fb.startsWith('problet://insecure/') && decodeURIComponent(fb.split('?u=')[1]) === 'http://example.com/a?b=1', fb);
			t.check('только HTTPS: для сайта, который не подменяли, предупреждения нет', ab.httpsFallback('https://other.example/') === null);
			ab.allowInsecure('example.com');
			t.check('только HTTPS: разрешённый вручную сайт больше не подменяется', ab.httpsRedirect({ url: 'http://example.com/' }) === null && ab.httpsFallback('https://example.com/') === null);
		}
		{
			const st = stub.fresh('store.js');
			st.setSession({ tabs: [{ url: 'https://a.test/' }, { url: 'https://b.test/' }], active: 0, split: { a: 1, b: 0, ratio: 0.2 } });
			const sp = st.getSession().split;
			t.check('сессия: тайлинг сохраняется (номера вкладок и доля)', sp && sp.a === 1 && sp.b === 0 && sp.ratio === 0.2, sp);
			st.setSession({ tabs: [{ url: 'https://a.test/' }], active: 0, split: { a: 0, b: 5, ratio: 0.5 } });
			t.check('сессия: тайлинг с несуществующей вкладкой отбрасывается', st.getSession().split === null);
			const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pl-home-'));
			const wl = require('../../desktop').writeLauncher('/tmp/x.AppImage', path.join(__dirname, '..', '..', 'icon.png'), home, path.join(home, 'ud'));
			const dt = fs.readFileSync(wl.file, 'utf8');
			t.check('ярлык: StartupWMClass совпадает с классом окна (problet)', /^StartupWMClass=problet$/m.test(dt), dt);
			st.setSettings({ btnOptions: { winctl: {} } });
			const w0 = st.getSettings().btnOptions.winctl;
			t.check('кнопки окна: настройки по умолчанию', w0.style === 'system' && w0.order === 'system' && w0.size === 100, w0);
			let e1 = 0;
			for (const bad of [{ size: '20' }, { size: '' }, { style: 'нет' }, { order: 'min,min,close' }]) {
				try {
					st.setSettings({ btnOptions: { winctl: bad } });
				} catch (e) {
					e1++;
				}
			}
			t.check('кнопки окна: неверные размер, вид и порядок отклоняются', e1 === 4 && st.getSettings().btnOptions.winctl.size === 100);
			st.setSettings({ btnOptions: { winctl: { size: '120', style: 'problet', order: 'close,max,min' } } });
			const w1 = st.getSettings().btnOptions.winctl;
			t.check('кнопки окна: размер, вид и порядок сохраняются', w1.size === 120 && w1.style === 'problet' && w1.order === 'close,max,min', w1);
		}

		// Обновление Linux-сборки из .tar.gz: сколько папок отбросить, распаковка в отдельную папку, подмена переименованием и перезапуск
		t.check('в архиве файл запуска лежит в общей папке: отбросить одну', upd.tarStrip('Problet-9.7.0/\nProblet-9.7.0/problet\nProblet-9.7.0/locales/en.pak\n', 'problet') === 1);
		t.check('в архиве файл запуска в корне: ничего не отбрасывать', upd.tarStrip('./problet\n./locales/\n', 'problet') === 0);
		t.check('в архиве нет файла запуска', upd.tarStrip('a/b.txt\n', 'problet') === -1);
		await (async () => {
			const cp = require('child_process');
			const src = path.join(t.dir, 'tar-src');
			const dst = path.join(t.dir, 'tar-dst');
			fs.mkdirSync(path.join(src, 'Problet-9.7.0', 'locales'), { recursive: true });
			fs.mkdirSync(path.join(dst, 'locales'), { recursive: true });
			fs.writeFileSync(path.join(src, 'Problet-9.7.0', 'problet'), '#!/bin/sh\necho "$@" > "$(dirname "$0")/started.txt"\n' + 'x'.repeat(4 * 1024 * 1024), { mode: 0o755 });
			fs.writeFileSync(path.join(src, 'Problet-9.7.0', 'locales', 'ru.pak'), 'новый');
			fs.writeFileSync(path.join(src, 'Problet-9.7.0', 'new.txt'), 'добавлен');
			const oldExe = '#!/bin/sh\necho старый\n';
			fs.writeFileSync(path.join(dst, 'problet'), oldExe, { mode: 0o755 });
			fs.writeFileSync(path.join(dst, 'locales', 'ru.pak'), 'старый');
			fs.writeFileSync(path.join(dst, 'user.txt'), 'остаётся');
			const arc = path.join(t.dir, 'Problet-9.7.0-linux-x64.tar.gz');
			cp.execFileSync('tar', ['-czf', arc, '-C', src, 'Problet-9.7.0']);
			// Оборванный архив: распаковка падает, живые файлы программы не тронуты, недораспакованной папки не остаётся
			const cut = path.join(t.dir, 'cut.tar.gz');
			const whole = fs.readFileSync(arc);
			fs.writeFileSync(cut, whole.subarray(0, Math.floor(whole.length / 2)));
			let cutErr = null;
			try {
				await upd.tarStage(cut, dst, 1, 'problet');
			} catch (e) {
				cutErr = e;
			}
			t.check('оборванный архив не распаковывается поверх программы', !!cutErr && fs.readFileSync(path.join(dst, 'problet'), 'utf8') === oldExe && fs.readFileSync(path.join(dst, 'locales', 'ru.pak'), 'utf8') === 'старый' && !fs.existsSync(path.join(dst, '.problet-update')), String(cutErr));
			// Целый архив: сначала только распаковка рядом, потом подмена
			const stage = await upd.tarStage(arc, dst, 1, 'problet');
			t.check('новая версия распаковывается в отдельную папку, программа пока прежняя', fs.readFileSync(path.join(stage, 'locales', 'ru.pak'), 'utf8') === 'новый' && fs.readFileSync(path.join(dst, 'problet'), 'utf8') === oldExe);
			upd.tarSwap(stage, dst);
			t.check('подмена ставит новые файлы на место прежних и не трогает чужие', fs.readFileSync(path.join(dst, 'locales', 'ru.pak'), 'utf8') === 'новый' && fs.statSync(path.join(dst, 'problet')).size === fs.statSync(path.join(src, 'Problet-9.7.0', 'problet')).size && fs.readFileSync(path.join(dst, 'new.txt'), 'utf8') === 'добавлен' && fs.readFileSync(path.join(dst, 'user.txt'), 'utf8') === 'остаётся' && !fs.existsSync(stage) && fs.readFileSync(path.join(dst, '.problet-old-problet'), 'utf8') === oldExe);
			await upd.tarCleanup(dst);
			t.check('при следующем запуске прежние файлы убираются', !fs.readdirSync(dst).some((n) => n.startsWith('.problet-')), fs.readdirSync(dst));
			const r = cp.spawnSync('/bin/sh', ['-c', upd.TAR_SCRIPT, 'problet-update', '99999999', path.join(dst, 'problet'), '--flag', 'x'], { encoding: 'utf8', timeout: 30000 });
			t.check('скрипт обновления запускает программу заново с прежними аргументами', fs.existsSync(path.join(dst, 'started.txt')) && fs.readFileSync(path.join(dst, 'started.txt'), 'utf8').trim() === '--flag x', [r.status, r.stderr]);
		})();

		// ---------- Папка «Скрытые» ----------
		const hs = stub.fresh('store.js');
		const hdir = path.join(t.dir, 'hidden');
		fs.mkdirSync(hdir, { recursive: true });
		hs.init(hdir);
		const fld = hs.addFolder('Работа');
		const hb = hs.addBookmark({ url: 'https://hid.test/', title: 'Скрываемая', folder: fld.id || fld });
		const fid = hb.folder;
		hs.hideBookmark(hb.id);
		const afterHide = hs.bookmarksState().bookmarks.find((b) => b.id === hb.id);
		t.check('«Скрыть» кладёт закладку в системную папку', afterHide.folder === 'hidden' && hs.bookmarksState().folders.some((f) => f.id === 'hidden' && f.system), afterHide);
		t.check('системную папку нельзя удалить', refuse(() => hs.removeFolder('hidden')) || hs.bookmarksState().folders.some((f) => f.id === 'hidden'));
		hs.unhideBookmark(hb.id);
		t.check('«Показать» возвращает закладку в прежнюю папку', hs.bookmarksState().bookmarks.find((b) => b.id === hb.id).folder === fid, hs.bookmarksState().bookmarks.find((b) => b.id === hb.id));

		// ---------- Подпись браузера ----------
		const id1 = stub.fresh('identity.js');
		const chrome = id1.build('chrome', '9.3.0');
		const plain = id1.build('problet', '9.3.0', true);
		t.check('User-Agent как у Chrome', /Chrome\/\d+/.test(chrome.userAgent) && /Safari\//.test(chrome.userAgent), chrome.userAgent);
		t.check('для сайтов-определителей User-Agent — только «Problet/версия», бренд только Problet', plain.userAgent === 'Problet/9.3.0' && plain.brands.length === 1 && plain.brands[0].brand === 'Problet', plain);
		t.check('маскировка не прячет систему: она остаётся в platform', plain.platform !== '' && chrome.platform !== '', [plain.platform, chrome.platform]);
		let h = id1.applyHeaders({ 'User-Agent': 'x', 'sec-ch-ua': 'x', 'sec-ch-ua-platform': '"Linux"', 'sec-ch-ua-mobile': '?0' }, plain, false);
		t.check('без «Скрывать метаданные» Sec-CH-UA-Platform не трогается', h['sec-ch-ua'] === '"Problet";v="9"' && h['sec-ch-ua-platform'] === '"Linux"', h);
		// «Скрывать метаданные системы»
		for (const kind of ['chrome', 'problet', 'firefox']) {
			const p = id1.build(kind, '9.3.0', false, true);
			t.check('скрыть систему (' + kind + '): вместо настоящей системы у всех Windows 10 x64', !/Linux|X11|Mac/.test(p.userAgent) && p.userAgent.includes('Windows NT 10.0; Win64; x64') && p.platform === 'Windows' && p.hide, p.userAgent);
		}
		const hp = id1.build('chrome', '9.3.0', false, true);
		h = id1.applyHeaders({ 'User-Agent': 'x', 'sec-ch-ua': 'x', 'sec-ch-ua-platform': '"Linux"', 'sec-ch-ua-platform-version': '"6"', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-arch': '"x86"', 'sec-ch-ua-bitness': '"64"', 'sec-ch-ua-model': '""', 'sec-ch-ua-full-version-list': 'x' }, hp, false);
		t.check('скрыть систему: Sec-CH-UA-* — одинаковые у всех значения, бренды на месте', h['sec-ch-ua-platform'] === '"Windows"' && h['sec-ch-ua-platform-version'] === '"10.0.0"' && h['sec-ch-ua-arch'] === '"x86"' && h['sec-ch-ua-bitness'] === '"64"' && h['sec-ch-ua-mobile'] === '?0' && /Chromium/.test(h['sec-ch-ua']) && /Chromium/.test(h['sec-ch-ua-full-version-list']), h);
		// Бренды как у Chromium: шум и порядок зависят от версии движка, а рамки чужих сайтов и воркеры получают настоящие бренды
		const pb = id1.build('problet', '9.3.0');
		t.check('бренд-шум в Sec-CH-UA — как у Chromium, а не выдуманный', pb.brands.length === 3 && pb.brands.some((b) => /^Not.A.Brand$/.test(b.brand) && ['8', '99', '24'].includes(b.version)) && pb.brands.some((b) => b.brand === 'Chromium') && pb.brands.some((b) => b.brand === 'Problet'), pb.brands);
		h = id1.applyHeaders({ 'User-Agent': 'x', 'sec-ch-ua': '"native"', 'sec-ch-ua-full-version-list': '"native-full"' }, pb, false, true);
		t.check('запрос из рамки или воркера: User-Agent подменён, бренды настоящие', h['User-Agent'] === pb.userAgent && h['sec-ch-ua'] === '"native"' && h['sec-ch-ua-full-version-list'] === '"native-full"', h);
		const pp = id1.pagePayload(hp, false);
		t.check('скрыть систему: странице передаётся признак скрытия', pp.hide === true && pp.platform === 'Windows' && pp.userAgent === hp.userAgent, pp);
	},
};
