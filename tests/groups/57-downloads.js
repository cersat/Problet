// Загрузки: пауза, продолжение после обрыва связи (докачка с места), после выхода и сбоя браузера, повтор отменённых и неудавшихся
const fs = require('fs');
const http = require('http');
const path = require('path');

const SIZE = 6 * 1024 * 1024;
const BODY = Buffer.alloc(SIZE);
for (let i = 0; i < SIZE; i++) BODY[i] = (i * 31 + (i >> 8)) & 255;

// Сервер файлов: отдаёт кусками, понимает Range и умеет «падать»
function fileServer() {
	const socks = new Set();
	const s = { log: [], down: false, status: 0, step: 50 };
	const server = http.createServer((q, r) => {
		s.log.push({ url: q.url, range: q.headers.range || '', cookie: q.headers.cookie || '' });
		if (s.down) return q.socket.destroy();
		if (s.status) {
			r.writeHead(s.status);
			return r.end('нет');
		}
		if (q.url.startsWith('/go/')) {
			r.writeHead(302, { location: q.url.slice(3) });
			return r.end();
		}
		const range = !q.url.includes('norange');
		const h = { 'set-cookie': 'seen=1; path=/', 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="' + path.basename(q.url.split('?')[0]) + '"' };
		if (range) Object.assign(h, { etag: '"v1"', 'accept-ranges': 'bytes' });
		const m = range && /bytes=(\d+)-/.exec(q.headers.range || '');
		let at = m ? Number(m[1]) : 0;
		if (m) h['content-range'] = 'bytes ' + at + '-' + (SIZE - 1) + '/' + SIZE;
		h['content-length'] = SIZE - at;
		r.writeHead(m ? 206 : 200, h);
		const timer = setInterval(() => {
			if (r.destroyed) return clearInterval(timer);
			r.write(BODY.subarray(at, at + 131072));
			at += 131072;
			if (at >= SIZE) {
				clearInterval(timer);
				r.end();
			}
		}, s.step);
	});
	server.on('connection', (c) => {
		socks.add(c);
		c.on('close', () => socks.delete(c));
	});
	s.setDown = (v) => {
		s.down = v;
		if (v) for (const c of socks) c.destroy();
	};
	s.close = () => {
		for (const c of socks) c.destroy();
		server.close();
	};
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
		s.base = 'http://127.0.0.1:' + server.address().port;
		resolve(s);
	}));
}

module.exports = {
	title: 'Загрузки: пауза, докачка после обрыва и перезапуска, повтор',
	gui: true,
	async run(t) {
		const srv = await fileServer();
		const dl = path.join(t.dir, 'dl');
		fs.mkdirSync(dl, { recursive: true });
		const settings = { askDownload: false, downloadDir: dl, incognitoAsk: false, containers: [{ id: 'work1', name: 'Работа', color: 'red' }] };
		const start = (keep) => t.browser({ settings, keep });
		let b = await start(false);
		const same = (name) => {
			try {
				return fs.readFileSync(path.join(dl, name)).equals(BODY);
			} catch (e) {
				return false;
			}
		};
		const list = () => b.fe(`w.problet.downloads()`);
		const one = async (name) => (await list()).find((x) => x.name === name) || {};
		const wait = (name, state, ms = 15000) => t.waitFor(async () => { const d = await one(name); return d.state === state && d; }, ms, 100);
		// Строка загрузки на странице: подпись и кнопки
		const rowOf = (name) => b.fe(`(() => { const el = [...d.querySelectorAll('.item.download')].find((x) => x.querySelector('.title').textContent === ${JSON.stringify(name)}); return el ? { sub: el.querySelector('.url').textContent, buttons: [...el.querySelectorAll('button')].map((x) => x.textContent).filter(Boolean) } : null; })()`);
		const press = async (name, label) => {
			await t.waitFor(async () => ((await rowOf(name)) || { buttons: [] }).buttons.includes(label), 4000);
			await b.fe(`(() => { const el = [...d.querySelectorAll('.item.download')].find((x) => x.querySelector('.title').textContent === ${JSON.stringify(name)}); [...el.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)}).click(); })()`);
		};
		const download = async (p) => {
			await b.newTab(srv.base + p, 500);
			await b.go('problet://downloads/', 300);
		};

		// ---------- Пауза ----------
		await download('/pause.bin');
		let d = await wait('pause.bin', 'progressing');
		let r = await t.waitFor(() => rowOf('pause.bin'), 4000);
		t.check('у идущей загрузки кнопки «Пауза» и «Отмена»', r && r.buttons.join() === 'Пауза,Отмена', r);
		await press('pause.bin', 'Пауза');
		d = await wait('pause.bin', 'paused');
		await t.sleep(400);
		const at1 = (await one('pause.bin')).received;
		await t.sleep(900);
		const at2 = (await one('pause.bin')).received;
		t.check('на паузе байты не прибавляются', d.state === 'paused' && at1 > 0 && at1 < SIZE && at1 === at2, { at1, at2 });
		r = await rowOf('pause.bin');
		t.check('подпись «Приостановлено» и кнопка «Продолжить»', r && /^Приостановлено · [\d.]+ [КМ]Б из 6\.0 МБ$/.test(r.sub) && r.buttons.join() === 'Продолжить,Отмена', r);
		await b.fe(`w.problet.clearDownloads()`);
		t.check('«Очистить список» не убирает приостановленную', (await one('pause.bin')).state === 'paused');
		await press('pause.bin', 'Продолжить');
		await wait('pause.bin', 'done');
		t.check('после продолжения файл целый', same('pause.bin') && srv.log.filter((x) => x.url === '/pause.bin').length === 1, srv.log);

		// ---------- Обрыв связи ----------
		await download('/go/cut.bin');
		await t.waitFor(async () => (await one('cut.bin')).received > 700000, 8000);
		srv.setDown(true);
		d = await wait('cut.bin', 'interrupted');
		t.check('обрыв связи: загрузка ждёт, скачанное не потеряно', d.state === 'interrupted' && d.received > 0, d);
		r = await t.waitFor(async () => { const x = await rowOf('cut.bin'); return x && /^Связь прервалась/.test(x.sub) && x; }, 4000);
		t.check('подпись «Связь прервалась» и кнопка «Продолжить»', r && r.buttons.join() === 'Продолжить,Отмена', r);
		await press('cut.bin', 'Продолжить');
		await t.sleep(1200);
		t.check('пока сервера нет, загрузка остаётся прерванной', (await one('cut.bin')).state === 'interrupted', await one('cut.bin'));
		srv.setDown(false);
		srv.log.length = 0;
		await press('cut.bin', 'Продолжить');
		await wait('cut.bin', 'done');
		t.check('докачан с места обрыва, файл целый', same('cut.bin') && srv.log.length === 1 && /^bytes=[1-9]\d*-$/.test(srv.log[0].range), srv.log);

		// Сервер без докачки: продолжение начинает сначала, файл всё равно целый
		await download('/norange.bin');
		await t.sleep(700);
		srv.setDown(true);
		await wait('norange.bin', 'interrupted');
		srv.setDown(false);
		await press('norange.bin', 'Продолжить');
		await wait('norange.bin', 'done');
		t.check('сервер не умеет докачку: скачано сначала, файл целый', same('norange.bin'));

		// ---------- Отмена и повтор ----------
		await download('/go/again.bin');
		await wait('again.bin', 'progressing');
		await t.sleep(400);
		await press('again.bin', 'Отмена');
		await wait('again.bin', 'cancelled');
		t.check('отмена убирает недокачанный файл', !fs.existsSync(path.join(dl, 'again.bin')), fs.readdirSync(dl));
		r = await t.waitFor(async () => { const x = await rowOf('again.bin'); return x && x.sub === 'Отменено' && x; }, 4000);
		t.check('у отменённой есть «Повторить загрузку»', r && r.buttons.includes('Повторить загрузку'), r);
		srv.log.length = 0;
		await press('again.bin', 'Повторить загрузку');
		await wait('again.bin', 'done');
		const twins = (await list()).filter((x) => x.name.startsWith('again')).length;
		t.check('повтор скачал файл в ту же запись, с исходного адреса (до перенаправления)', same('again.bin') && twins === 1 && srv.log[0].url === '/go/again.bin', { twins, log: srv.log });
		r = await t.waitFor(async () => { const x = await rowOf('again.bin'); return x && /^Готово/.test(x.sub) && x; }, 4000);
		t.check('у готовой загрузки повтора нет', r && !r.buttons.includes('Повторить загрузку'), r);

		// Сервер ответил ошибкой посреди докачки: загрузка не удалась, повтор её докачивает заново
		await download('/fail.bin');
		await t.sleep(700);
		srv.setDown(true);
		await wait('fail.bin', 'interrupted');
		srv.setDown(false);
		srv.status = 404;
		await press('fail.bin', 'Продолжить');
		d = await wait('fail.bin', 'failed');
		t.check('файл с сервера пропал: «Не удалось скачать», повторить можно', d.state === 'failed' && d.retry === true, d);
		srv.status = 0;
		await press('fail.bin', 'Повторить загрузку');
		await wait('fail.bin', 'done');
		t.check('повтор неудавшейся загрузки удался', same('fail.bin'));

		// Файл, созданный самой страницей (blob:), повторить нельзя: его адрес живёт только на ней
		await b.newTab(t.server.base + '/a', 900);
		const pg = await b.page((u) => u === t.server.base + '/a');
		await pg.ev(`(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([new Uint8Array(1000)])); a.download = 'blob.bin'; a.click(); })()`);
		await b.go('problet://downloads/', 500);
		await wait('blob.bin', 'done');
		t.check('blob: скачивается, повтор не предлагается', (await one('blob.bin')).retry === false);

		// ---------- Контейнер: повтор идёт из той же сессии ----------
		await b.fe(`w.problet.containerOpen('work1')`);
		await b.go(srv.base.replace('127.0.0.1', 'localhost') + '/norange-cookie.bin', 700);
		await b.go('problet://downloads/', 400);
		await wait('norange-cookie.bin', 'progressing');
		t.check('записи загрузок не двоятся после открытия контейнера', (await list()).filter((x) => x.name === 'cut.bin').length === 1, (await list()).map((x) => x.name));
		await press('norange-cookie.bin', 'Отмена');
		await wait('norange-cookie.bin', 'cancelled');
		srv.log.length = 0;
		await press('norange-cookie.bin', 'Повторить загрузку');
		await wait('norange-cookie.bin', 'done');
		t.check('повтор идёт из сессии контейнера: с его куками', same('norange-cookie.bin') && srv.log[0].cookie === 'seen=1', srv.log);

		// ---------- Перезапуск ----------
		srv.step = 120; // чтобы загрузка точно не успела закончиться до выхода
		await download('/quit.bin');
		await t.waitFor(async () => (await one('quit.bin')).received > 400000, 8000);
		await download('/quitpaused.bin');
		await t.waitFor(async () => (await one('quitpaused.bin')).received > 200000, 8000);
		await press('quitpaused.bin', 'Пауза');
		await wait('quitpaused.bin', 'paused');
		await b.quit();
		t.check('после выхода недокачанные лежат рядом под именем .part', fs.existsSync(path.join(dl, 'quit.bin.part')) && fs.existsSync(path.join(dl, 'quitpaused.bin.part')) && !fs.existsSync(path.join(dl, 'quit.bin')), fs.readdirSync(dl));
		srv.step = 40;
		srv.log.length = 0;
		b = await start(true);
		await b.go('problet://downloads/', 1000);
		const q1 = await one('quit.bin');
		const q2 = await one('quitpaused.bin');
		t.check('после перезапуска прерванная и приостановленная на месте', q1.state === 'interrupted' && q1.received > 0 && q2.state === 'paused' && q2.received > 0, { q1, q2 });
		t.check('сами собой они не качаются', srv.log.length === 0, srv.log);
		await press('quit.bin', 'Продолжить');
		await wait('quit.bin', 'done');
		await press('quitpaused.bin', 'Продолжить');
		await wait('quitpaused.bin', 'done');
		t.check('обе докачаны с места, файлы целые, .part убраны', same('quit.bin') && same('quitpaused.bin') && srv.log.length === 2 && srv.log.every((x) => /^bytes=[1-9]/.test(x.range)) && !fs.readdirSync(dl).some((f) => f.endsWith('.part')), { log: srv.log, files: fs.readdirSync(dl) });

		// Сбой: браузер убит, недокачанный файл остался на своём месте
		srv.step = 120;
		await download('/crash.bin');
		await t.waitFor(async () => (await one('crash.bin')).received > 400000, 8000);
		await t.sleep(1500); // запись попадает на диск с задержкой
		await b.close();
		srv.step = 40;
		srv.log.length = 0;
		b = await start(true);
		await b.go('problet://downloads/', 1000);
		t.check('после сбоя загрузка прерванная, а не пропавшая', (await one('crash.bin')).state === 'interrupted', await one('crash.bin'));
		await press('crash.bin', 'Продолжить');
		await wait('crash.bin', 'done');
		t.check('и докачивается с места, файл целый', same('crash.bin') && srv.log.length === 1 && /^bytes=[1-9]/.test(srv.log[0].range), srv.log);

		// Отмена прерванной после перезапуска стирает недокачанное
		srv.step = 120;
		await download('/drop.bin');
		await t.waitFor(async () => (await one('drop.bin')).received > 200000, 8000);
		await b.quit();
		b = await start(true);
		await b.go('problet://downloads/', 1000);
		await press('drop.bin', 'Отмена');
		await wait('drop.bin', 'cancelled');
		t.check('отмена после перезапуска стирает недокачанный файл', !fs.readdirSync(dl).some((f) => f.startsWith('drop')), fs.readdirSync(dl));

		await b.quit();
		const saved = JSON.parse(fs.readFileSync(path.join(b.dir, 'data.json'), 'utf8')).downloads;
		t.check('в файле данных записи с адресом для повтора', saved.some((x) => x.name === 'drop.bin' && x.state === 'cancelled' && x.from.endsWith('/drop.bin')), saved.map((x) => [x.name, x.state]));
		t.check('английские подписи есть', ['Пауза', 'Продолжить', 'Повторить загрузку', 'Приостановлено · 1.0 МБ из 2.0 МБ', 'Связь прервалась · 1.0 МБ из 2.0 МБ'].every((s) => !/[а-яё]/i.test(require('../../pages/i18n').translate(s))));
		srv.close();
	},
};
