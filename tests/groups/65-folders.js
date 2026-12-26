// Общие папки: папка компьютера открыта другим людям через сервер. Главное здесь — что гость не выходит за её пределы и ничего не меняет без разрешения.
// Сервер тестовый (tests/lib/folderserver.js), просьбы гостей тест шлёт хозяину напрямую
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { waitFor } = require('../lib/browser');
const shareSrv = require('../lib/shareserver');

const root = path.join(__dirname, '..', '..');
const posix = process.platform !== 'win32';

module.exports = {
	title: 'Общие папки: только чтение по умолчанию, за пределы папки не выйти',
	gui: true,
	async run(t) {
		const box = require(path.join(root, 'folderbox.js'));
		const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'problet-folders-')));
		const dir = path.join(tmp, 'Общая папка');
		const secret = path.join(tmp, 'Общая папка рядом'); // начинается так же: проверка по началу строки её бы пропустила
		fs.mkdirSync(path.join(dir, 'внутри'), { recursive: true });
		fs.mkdirSync(secret);
		fs.writeFileSync(path.join(secret, 's.txt'), 'СЕКРЕТ');
		fs.writeFileSync(path.join(dir, 'привет.txt'), 'привет');
		fs.writeFileSync(path.join(dir, 'внутри', 'b.bin'), crypto.randomBytes(300000));
		if (posix) {
			fs.symlinkSync(secret, path.join(dir, 'наружу'));
			fs.symlinkSync(path.join(secret, 's.txt'), path.join(dir, 'файл-наружу'));
			fs.symlinkSync('привет.txt', path.join(dir, 'своя-ссылка'));
		}
		const fails = async (p) => {
			try {
				return { ok: await p };
			} catch (e) {
				return { error: e.message, code: e.code };
			}
		};

		// ---------- Сама папка, без браузера ----------
		const trashed = [];
		const b = box.create(dir, async (p) => { trashed.push(p); fs.rmSync(p, { recursive: true }); });
		const names = (await b.list('')).entries.map((e) => e.name).sort();
		t.check('список папки: ссылки наружу не показаны, своя показана', JSON.stringify(names) === JSON.stringify(posix ? ['внутри', 'привет.txt', 'своя-ссылка'] : ['внутри', 'привет.txt']), names);
		const r = await b.read('внутри/b.bin', 100, 5000);
		t.check('кусок файла и его полный размер', r.size === 300000 && r.buf.equals(fs.readFileSync(path.join(dir, 'внутри', 'b.bin')).subarray(100, 5100)));
		const bad = [];
		for (const p of ['..', '../Общая папка рядом', '../Общая папка рядом/s.txt', 'внутри/../..', '.', './привет.txt', '/', '/etc/passwd', 'внутри//b.bin', 'привет.txt\0', secret, 'наружу', 'наружу/s.txt', 'файл-наружу', ...(posix ? [] : ['..\\Общая папка рядом', 'C:\\Windows', 'привет.txt::$DATA'])]) {
			for (const [what, job] of [['список', () => b.list(p)], ['чтение', () => b.read(p, 0, 100)], ['папка', () => b.mkdir(p, 'z')], ['переименовать', () => b.rename(p, 'z')], ['удалить', () => b.remove(p)], ['загрузка', () => b.write(p, 'z.txt', 'u' + Math.random(), 0, 1, Buffer.from('x'))]]) {
				const x = await fails(job());
				if (!x.error || x.error.includes(tmp)) bad.push([what, p, x]);
			}
		}
		for (const n of ['..', '.', '', 'a/b', 'a\\b', '../z', 'a:b', 'a\nb', 'CON']) for (const job of [() => b.mkdir('', n), () => b.rename('привет.txt', n), () => b.write('', n, 'n' + Math.random(), 0, 1, Buffer.from('x'))]) if (!(await fails(job())).error) bad.push(['имя', n]);
		t.check('за пределы папки не выйти ни чтением, ни записью, и пути хозяина в ошибках нет', bad.length === 0, bad.slice(0, 5));
		t.check('соседняя папка не тронута', JSON.stringify(fs.readdirSync(secret)) === '["s.txt"]' && !trashed.length, { list: fs.readdirSync(secret), trashed });
		t.check('саму общую папку не удалить', !!(await fails(b.remove(''))).error && fs.existsSync(dir));
		const data = crypto.randomBytes(5000);
		await b.write('', 'привет.txt', 'up1', 0, data.length, data.subarray(0, 3000));
		const during = (await b.list('')).entries.map((e) => e.name);
		const done = await b.write('', 'привет.txt', 'up1', 3000, data.length, data.subarray(3000));
		t.check('загрузка под занятым именем ложится рядом и ничего не затирает', done.name === 'привет (2).txt' && fs.readFileSync(path.join(dir, 'привет.txt'), 'utf8') === 'привет' && fs.readFileSync(path.join(dir, done.name)).equals(data), done);
		t.check('недописанный файл в списке не виден', !during.some((n) => /\.part$|\(2\)/.test(n)), during);
		await b.write('', 'брошен.txt', 'up2', 0, 10, Buffer.from('12345'));
		t.check('кусок не по порядку отклоняется', !!(await fails(b.write('', 'брошен.txt', 'up2', 7, 10, Buffer.from('890')))).error);
		await b.remove('привет (2).txt');
		t.check('удаление идёт через корзину', trashed.length === 1 && trashed[0] === path.join(dir, 'привет (2).txt'), trashed);
		b.close();
		await t.sleep(300);
		t.check('после закрытия всё запрещено и недописанных файлов не осталось', (await fails(b.list(''))).code === 403 && !fs.readdirSync(dir).some((n) => /\.part$/.test(n)), fs.readdirSync(dir));
		const root1 = (d, s) => { try { return box.checkRoot(d, s); } catch (e) { return e.message; } };
		t.check('папкой с данными Problet, папкой над ней и внутри неё не поделиться', [tmp, secret, path.join(secret)].every((d) => /пароли/.test(root1(d, [secret]))) && root1(dir, [secret]) === dir, root1(dir, [secret]));

		// ---------- Браузер и сервер ----------
		const srv = await shareSrv.start();
		try {
			const env = { ...t.env, PROBLET_SYNC_URL: srv.url };
			const [h, g] = await Promise.all([t.browser({ profile: 'folder-host', env }), t.browser({ profile: 'folder-guest', env })]);
			const PAGE = 'problet://sharedfolders/';
			await h.go(PAGE, 1000);
			t.check('без аккаунта страница предлагает войти', await h.fe(`!d.getElementById('out').hidden && d.getElementById('in').hidden`));
			for (const [x, nick] of [[h, 'Anna_1'], [g, 'Boris_1']]) {
				await x.go('problet://settings/', 800);
				await x.fe(`w.problet.syncRegister(${JSON.stringify(nick)}, 'password-1', 'password-1')`);
			}
			const denied = await h.fe(`w.problet.foldersShare(${JSON.stringify(dir)}, { link: true }).then(() => 'открыл', (e) => String(e))`);
			t.check('открыть папку может только страница «Общие папки»', /Доступ запрещён/.test(denied) && !srv.folders.folders.size, denied);

			await h.go('problet://files/?p=' + encodeURIComponent(tmp), 1200);
			await h.fe(`[...d.querySelectorAll('#list .row')].find((x) => /^Общая папка(?! рядом)/.test(x.textContent.trim())).dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }))`);
			await t.sleep(200);
			await h.fe(`[...d.querySelectorAll('#menu button')].find((x) => x.textContent.includes('Поделиться папкой')).click()`);
			await t.sleep(1500); // просто ждём: если заглянуть в рамку, пока она грузится, API страниц в неё не попадёт
			t.check('«Поделиться папкой» в проводнике: папка подставлена, но сама не открылась', await h.fe(`d.getElementById('dir').textContent`) === dir && !srv.folders.folders.size);
			const err = () => h.fe(`d.getElementById('add-err').textContent`);
			const submit = async (link, users, write) => {
				await h.fe(`(() => { const i = d.querySelectorAll('#add .sf-access input'); i[0].checked = ${link}; i[1].value = ${JSON.stringify(users)}; i[2].checked = ${write}; d.getElementById('add').requestSubmit(); })()`);
				await t.sleep(700);
			};
			t.check('по умолчанию гости ничего менять не могут', await h.fe(`!d.querySelectorAll('#add .sf-access input')[2].checked`));
			await submit(false, '', false);
			t.check('никому не открыть нельзя', /Выбери, кому открыть/.test(await err()), await err());
			srv.folders.setEnabled(false);
			await submit(true, '', false);
			t.check('прежний сервер: понятно сказано, что его нужно обновить', /нужно обновить/.test(await err()), await err());
			srv.folders.setEnabled(true);
			await submit(true, 'Boris_1', false);
			const open = await waitFor(() => h.fe(`(() => { const c = d.querySelector('#folders .sf-card'); return c && /Открыта/.test(c.textContent) ? { link: c.querySelector('.sf-link input').value, guests: c.querySelector('.sf-guests').textContent, html: c.querySelector('.sf-guests b') !== null } : null; })()`), 6000).catch(() => null);
			const f = [...srv.folders.folders.values()][0];
			t.check('папка открыта: ссылка, гости, на сервере только название', !!f && !!open && open.link === srv.url + 'f/' + f.id + '#' + f.linkKey && f.title === 'Общая папка' && !f.write, { open, err: await err() });
			t.check('имя гостя — просто текст', !!open && !open.html && /Гость <b>1<\/b>/.test(open.guests), open);
			if (!f) return;

			const ask = (what, body) => srv.folders.ask(f, what, body);
			const list = await ask({ op: 'list', path: '' });
			t.check('гость видит список', list.json.entries.some((e) => e.name === 'привет.txt') && !JSON.stringify(list.json).includes('наружу'), list.json);
			const file = await ask({ op: 'read', path: 'привет.txt', offset: 0, length: 100 });
			t.check('гость читает файл', !!file.buf && file.buf.toString() === 'привет', file.json);
			const out = await ask({ op: 'read', path: '../Общая папка рядом/s.txt', offset: 0, length: 100 });
			t.check('соседний файл не отдаётся', !!out.json && !!out.json.error, out);
			const WRITES = [[{ op: 'mkdir', path: '', name: 'новая' }], [{ op: 'rename', path: 'привет.txt', name: 'другой.txt' }], [{ op: 'delete', path: 'привет.txt' }], [{ op: 'write', path: '', name: 'n.txt', up: '1-a', offset: 0, total: 3 }, Buffer.from('abc')]];
			const before = JSON.stringify(fs.readdirSync(dir));
			const refused = [];
			for (const w of WRITES) refused.push((await ask(...w)).json);
			t.check('без разрешения браузер хозяина сам отказывает менять файлы, даже если сервер попросил', refused.every((x) => x.code === 403 && /только для чтения/.test(x.error)) && JSON.stringify(fs.readdirSync(dir)) === before, refused);

			const flip = async () => {
				await h.fe(`d.querySelectorAll('#folders .sf-access input')[2].click()`);
				await t.sleep(700);
			};
			await flip();
			t.check('разрешение дошло до сервера', f.write === true);
			const up = await ask(WRITES[3][0], WRITES[3][1]);
			t.check('с разрешением загрузка работает', up.json.name === 'n.txt' && fs.readFileSync(path.join(dir, 'n.txt'), 'utf8') === 'abc', up.json);
			const wrong = await ask({ op: 'mkdir', path: '..', name: 'z' });
			t.check('с разрешением за пределы папки всё равно не выйти', !!wrong.json.error && !fs.existsSync(path.join(tmp, 'z')), wrong.json);
			await flip();
			const again = await ask({ op: 'mkdir', path: '', name: 'новая' });
			t.check('разрешение забрали: снова только чтение', again.json.code === 403 && !fs.existsSync(path.join(dir, 'новая')), again.json);

			// Приглашённый
			await g.go(PAGE, 1000);
			const inv = await waitFor(() => g.fe(`d.getElementById('invbox').hidden ? '' : d.getElementById('invites').textContent`), 6000).catch(() => '');
			t.check('приглашённый видит папку у себя', /Anna_1: Общая папка/.test(inv) && /Только чтение/.test(inv), inv);
			await g.fe(`d.querySelector('#invites button').click()`);
			const opened = await waitFor(() => g.find((x) => x.url.startsWith(srv.url + 'f/' + f.id), 5000), 6000).catch(() => null);
			t.check('«Открыть» открывает страницу папки', !!opened);

			// Закрыть доступ
			await h.fe(`d.querySelector('#folders button.danger').click()`);
			await t.sleep(700);
			t.check('доступ закрыт сразу: на сервере и на странице папки больше нет', !srv.folders.folders.size && await h.fe(`d.getElementById('mine').hidden`));

			await h.go(PAGE + '?add=' + encodeURIComponent(h.dir), 800);
			await submit(true, '', true);
			t.check('папку данных Problet открыть нельзя', /пароли/.test(await err()) && !srv.folders.folders.size, await err());

			// Браузер закрылся — папка тоже
			await h.go(PAGE + '?add=' + encodeURIComponent(dir), 800);
			await submit(true, '', false);
			const one = srv.folders.folders.size;
			await h.tb.ev(`window.close()`).catch(() => null);
			await waitFor(() => !srv.folders.folders.size || [...srv.folders.folders.values()][0].hostRes.destroyed, 6000).catch(() => null);
			t.check('браузер закрылся — папка больше не открыта', one === 1 && (!srv.folders.folders.size || [...srv.folders.folders.values()][0].hostRes.destroyed), one);
			await g.close();
		} finally {
			srv.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	},
};
