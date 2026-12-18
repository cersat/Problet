// Пасхалки в таблице символов: 1 апреля все эмодзи плачущие с подписью «Тебе не нужны другие эмодзи», 31 декабря
// и 1 января — подарки с подписью «С новым годом». Сайты и остальной браузер не трогаются. Выключатель в «Теме»
// только в эти дни. День подменяется через PROBLET_TEST_DATE
const http = require('http');
const { waitFor, connect } = require('../lib/browser');

const E = { grin: '\u{1F600}', cry: '\u{1F62D}', gift: '\u{1F381}', joker: '\u{1F0CF}', king: '\u265A' };
const CRY = 'Тебе не нужны другие эмодзи';

function site() {
	const html = '<!doctype html><html><head><meta charset="utf-8"><title>Смайл ' + E.grin + '</title></head><body><p id="t">Привет ' + E.grin + '</p><input id="in"></body></html>';
	const srv = http.createServer((req, res) => {
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		res.end(html);
	});
	return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ base: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}

// Кнопки таблицы в выбранном режиме и разделе: что показано, подсказка, пометка пасхалки. d — document таблицы
const GRID = `[...d.querySelectorAll('#grid button')].map((x) => ({ t: x.textContent, title: x.title, egg: x.dataset.egg || '' }))`;
const pick = (mode, cat) => `(async () => {
	d.querySelector('#modes button[data-mode="${mode}"]').click();
	${cat ? `[...d.querySelectorAll('#cats button')].find((x) => x.textContent === ${JSON.stringify(cat)}).click();` : ''}
	await new Promise((r) => setTimeout(r, 100));
	return ${GRID};
})()`;
const bad = (list, emoji, title) => list.find((x) => x.t !== emoji || x.title !== title);

module.exports = {
	title: 'Пасхалки в таблице символов: 1 апреля и Новый год',
	gui: true,
	async run(t) {
		const s = await site();
		try {
			// ---------- 1 апреля ----------
			let b = await t.browser({ profile: 'april', env: { ...t.env, PROBLET_TEST_DATE: '2027-04-01T12:00:00' } });
			await b.go(s.base + '/eggs', 2000);
			const p = await b.page((u) => u.startsWith(s.base));
			await waitFor(() => p.ev(`document.readyState === 'complete'`), 8000);
			await t.sleep(400);
			const page = await p.ev(`({ t: document.getElementById('t').textContent, title: document.title })`);
			t.check('на сайтах эмодзи не меняются', page.t === 'Привет ' + E.grin && page.title === 'Смайл ' + E.grin, page);
			const tab = await b.tb.ev(`document.querySelector('#tabs .tab.active').textContent + '|' + document.querySelector('#tabs .tab.active').title`);
			t.check('и в названии вкладки тоже', tab.includes(E.grin) && !tab.includes(E.cry), tab);

			// Окошко таблицы над сайтом: показаны плачущие, вставляется то, что показано
			await p.ev(`document.getElementById('in').focus(); 1`);
			await b.tb.ev(`document.getElementById('chars').click()`);
			await t.sleep(1500);
			let popup = null;
			for (const tg of (await b.targets()).filter((x) => x.url.includes('chars') && x.url.includes('popup=1'))) {
				const c = await connect(tg);
				if ((await c.ev('document.visibilityState').catch(() => 'hidden')) === 'visible') {
					popup = c;
					break;
				}
				c.close();
			}
			t.check('окошко таблицы символов открывается', !!popup);
			if (popup) {
				const shown = await popup.ev(`(async () => { const d = document; return ${pick('emoji')}; })()`);
				t.check('1 апреля в окошке таблицы все эмодзи плачущие с подписью', shown.length > 50 && !bad(shown, E.cry, CRY), bad(shown, E.cry, CRY) || shown.length);
				await popup.ev(`document.querySelector('#grid button').click(); 1`);
				await t.sleep(800);
				const val = await p.ev(`document.getElementById('in').value`);
				t.check('выбор эмодзи вставляет в поле сайта плачущий', val === E.cry, val);
				popup.close();
			}

			// Таблица во вкладке: все разделы эмодзи, а символы остаются
			await b.newTab('problet://chars/', 1200);
			await t.sleep(300);
			const cats = await b.fe(`(async () => { d.querySelector('#modes button[data-mode="emoji"]').click(); await new Promise((r) => setTimeout(r, 100)); return [...d.querySelectorAll('#cats button')].map((x) => x.textContent); })()`);
			let all = [];
			for (const c of cats) all = all.concat(await b.fe(pick('emoji', c)));
			t.check('во всех ' + cats.length + ' разделах эмодзи (' + all.length + ' шт.) все плачущие с подписью', cats.length >= 9 && all.length > 500 && !bad(all, E.cry, CRY) && all.every((x) => x.egg === 'april'), bad(all, E.cry, CRY));
			const games = await b.fe(pick('symbols', 'Игры'));
			t.check('в символах эмодзи-карта плачущая, а шахматы и кости — нет', games.filter((x) => x.egg).length === 1 && games.some((x) => x.t === E.king && !x.egg) && !games.some((x) => x.t === E.joker), games.filter((x) => x.egg));
			const signs = await b.fe(pick('symbols', 'Знаки'));
			t.check('обычные символы не меняются', signs.length > 30 && signs.every((x) => !x.egg && x.t !== E.cry), signs.filter((x) => x.egg));

			// Выключатель в «Теме»
			await b.go('problet://settings/', 1000);
			let st = await b.fe(`w.problet.getSettings()`);
			t.check('пасхалки включены по умолчанию, день — 1 апреля', st.settings.easterEggs === true && st.eggDay === 'april' && st.egg.kind === 'april', { egg: st.settings.easterEggs, day: st.eggDay, msg: st.egg });
			const row = await b.fe(`(() => { const r = d.getElementById('eggs-row'); const box = r && r.querySelector('[data-setting="easterEggs"]'); const sec = r && r.closest('section'); const h = sec && sec.querySelector('h2'); return { row: !!r, checked: !!box && box.checked, section: h ? h.textContent : '' }; })()`);
			t.check('в эти дни выключатель пасхалок есть в разделе «Тема»', row.row && row.checked && row.section === 'Тема', row);
			await b.fe(`d.querySelector('[data-setting="easterEggs"]').click()`);
			await t.sleep(900);
			st = await b.fe(`w.problet.getSettings()`);
			t.check('щелчок по выключателю выключает пасхалки', st.settings.easterEggs === false && st.egg.kind === '', { s: st.settings.easterEggs, e: st.egg });
			await b.go('problet://chars/', 1200);
			await t.sleep(300);
			let smile = await b.fe(pick('emoji', 'Смайлы'));
			t.check('выключено — в таблице настоящие эмодзи', smile[0].t === E.grin && !smile.some((x) => x.egg), smile.slice(0, 2));
			await b.fe(`w.problet.setSettings({ easterEggs: true })`);
			await t.sleep(900);
			smile = await b.fe(GRID);
			t.check('включено снова — открытая таблица сразу плачущая', smile.length > 50 && !bad(smile, E.cry, CRY), smile.slice(0, 2));
			await b.fe(`w.problet.setSettings({ easterEggs: 'да' }).catch(() => 0)`);
			await t.sleep(300);
			st = await b.fe(`w.problet.getSettings()`);
			t.check('не логическое значение не сохраняется', st.settings.easterEggs === true, st.settings.easterEggs);
			t.check('без ошибок на внутренних страницах', b.errors.length === 0, b.errors);
			await b.close();

			// ---------- 1 января перед полуночью: пасхалка заканчивается сама ----------
			b = await t.browser({ profile: 'newyear', env: { ...t.env, PROBLET_TEST_DATE: '2027-01-01T23:59:40' } });
			await b.go('problet://chars/', 1200);
			await t.sleep(300);
			const ny = await b.fe(pick('emoji', 'Еда'));
			t.check('1 января все эмодзи — подарки с подписью «С новым годом»', ny.length > 50 && !bad(ny, E.gift, 'С новым годом') && ny.every((x) => x.egg === 'newyear'), bad(ny, E.gift, 'С новым годом'));
			const ended = await waitFor(async () => (await b.fe(GRID)).every((x) => !x.egg), 40000, 500).then(() => true, () => false);
			const after = await b.fe(GRID);
			t.check('после полуночи 2 января открытая таблица сама показывает настоящие эмодзи', ended && after[0].t === '\u{1F34F}', after.slice(0, 2));
			await b.go('problet://settings/', 1000);
			t.check('и выключателя в «Теме» больше нет', !(await b.fe(`!!d.getElementById('eggs-row')`)));
			await b.close();

			// ---------- 31 декабря на английском ----------
			b = await t.browser({ profile: 'dec31', lang: 'en', env: { ...t.env, PROBLET_TEST_DATE: '2026-12-31T15:00:00' } });
			await b.go('problet://chars/', 1200);
			await t.sleep(300);
			const en = await b.fe(pick('emoji'));
			t.check('31 декабря подарки, подпись по-английски Happy New Year', en.length > 50 && !bad(en, E.gift, 'Happy New Year'), bad(en, E.gift, 'Happy New Year'));
			await b.go('problet://settings/', 1000);
			const label = await b.fe(`(() => { const r = d.getElementById('eggs-row'); return r ? r.querySelector('.what').textContent : ''; })()`);
			t.check('выключатель по-английски Easter eggs', label.startsWith('Easter eggs') && label.includes('character map'), label);
			await b.close();

			// ---------- Обычный день ----------
			b = await t.browser({ profile: 'june', env: { ...t.env, PROBLET_TEST_DATE: '2027-06-15T12:00:00' } });
			await b.go('problet://chars/', 1200);
			await t.sleep(300);
			const june = await b.fe(pick('emoji', 'Смайлы'));
			t.check('в обычный день в таблице настоящие эмодзи', june[0].t === E.grin && !june.some((x) => x.egg || x.t === E.gift), june.slice(0, 2));
			await b.go('problet://settings/', 1000);
			st = await b.fe(`w.problet.getSettings()`);
			const none = await b.fe(`!d.getElementById('eggs-row') && !d.querySelector('[data-setting="easterEggs"]')`);
			t.check('в обычный день выключателя пасхалок в «Теме» нет', none && st.eggDay === '' && st.egg.kind === '', st.eggDay);
			await b.close();
		} finally {
			s.close();
		}
	},
};
