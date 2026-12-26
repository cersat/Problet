// Страница паролей: строка с кодом 2FA ничего не перекрывает (широкое и узкое окно, оба языка), пароли одного домена собраны в группу
const KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const LONG = 'very-long-subdomain-name.internal.some-really-long-company-domain.example.com';

// Части строки, которые налезают друг на друга или вылезают за край страницы
const OVERLAPS = `(() => {
	const bad = [];
	const width = d.documentElement.clientWidth;
	const textBox = (e) => { const r = d.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); }; // где на самом деле лежит текст, даже если он вылез из своего блока
	for (const row of d.querySelectorAll('.entry')) {
		if (!row.offsetParent) continue;
		const parts = [...row.querySelectorAll('.info > *, .pass, .otp, .actions button, input, .editing > button')].map((e) => ({ what: e.className || e.tagName, box: e.getBoundingClientRect(), text: textBox(e) }));
		for (const [n, a] of parts.entries()) {
			const right = Math.max(a.box.right, a.text.right);
			if (right > width || a.text.bottom > a.box.bottom + 3) bad.push(row.textContent.slice(0, 30) + ': ' + a.what + ' за краем');
			for (const b of parts.slice(n + 1)) {
				const cross = (p, q) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
				if (cross(a.box, b.box) || cross(a.text, b.box) || cross(a.box, b.text)) bad.push(row.textContent.slice(0, 30) + ': ' + a.what + ' и ' + b.what);
			}
		}
	}
	return { bad, wide: d.scrollingElement.scrollWidth > width };
})()`;

module.exports = {
	title: 'Страница паролей: раскладка строки с кодом 2FA, группы по домену',
	gui: true,
	async run(t) {
		for (const lang of ['ru', 'en']) {
			const b = await t.browser({ lang, profile: 'p-' + lang });
			const T = (ru, en) => (lang === 'en' ? en : ru);
			await b.go('problet://passwords/', 1200);
			await b.fe(`w.problet.pwCreate('master12345')`);
			for (const [origin, username, password, totp] of [
				['https://accounts.google.com', 'kot.example@gmail.com', 'Sekret-1', KEY],
				['https://accounts.google.com', 'second.account.with.long.name@gmail.com', 'Очень-длинный-пароль-'.repeat(4), KEY],
				['https://mail.google.com', 'почта', 'p', ''],
				['https://github.com', 'cersat', 'p2', KEY],
				['https://' + LONG, 'long.login.name.and.surname@' + LONG, 'x'.repeat(120), KEY],
				['https://plain.example', 'user', 'p4', ''],
				['http://localhost:3000', 'admin', 'a', ''],
				['http://localhost:8080', 'admin', 'b', ''],
				['https://www.site.test', 'два', 'b', ''],
				['https://site.test', '', 'a', ''],
			]) await b.fe(`w.problet.pwAdd(${JSON.stringify({ origin, username, password, totp })})`);

			const heads = () => b.fe(`[...d.querySelectorAll('.group-head')].map((h) => [h.querySelector('b').textContent, h.querySelector('span').textContent, h.getAttribute('aria-expanded'), !h.nextElementSibling.classList.contains('hidden')])`);
			const toggle = (site) => b.fe(`[...d.querySelectorAll('.group-head')].find((h) => h.querySelector('b').textContent === ${JSON.stringify(site)}).click()`);
			const search = async (q) => {
				await b.fe(`(() => { const s = d.getElementById('search'); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new w.Event('input')); })()`);
				await t.sleep(200);
			};
			const press = async (scope, name) => {
				await b.fe(`[...d.querySelectorAll(${JSON.stringify(scope + ' .actions button')})].filter((x) => x.textContent === ${JSON.stringify(name)}).forEach((x) => x.click())`);
				await t.sleep(400);
			};

			// ---------- Раскладка ----------
			const win = b.x('search', '--all', '--pid', String(b.proc.pid), '--name', 'Problet').split('\n').filter(Boolean).pop();
			for (const width of [1280, 800, 500]) {
				b.x('windowsize', '--sync', win, String(width), '780');
				await t.waitFor(async () => Math.abs((await b.tb.ev('innerWidth')) - width) < 5, 5000);
				await b.go('problet://passwords/', 800);
				for (const h of await heads()) if (!h[3]) await toggle(h[0]);
				const real = await b.tb.ev('innerWidth');
				const name = lang + ', окно ' + width + ': ';
				let r = await b.fe(OVERLAPS);
				t.check(name + 'в строках ничего не перекрывается', Math.abs(real - width) < 5 && !r.bad.length && !r.wide && (await b.fe(`d.querySelectorAll('.entry .otp').length`)) === 4, { real, ...r });
				const at = () => b.fe(`[...d.querySelectorAll('.entry .actions')].map((a) => Math.round(a.lastChild.getBoundingClientRect().right))`);
				const before = await at();
				await press('', T('Показать', 'Show'));
				r = await b.fe(OVERLAPS);
				const texts = await b.fe(`[...d.querySelectorAll('.entry .pass')].map((x) => [x.textContent.length, x.scrollWidth <= x.clientWidth + 1])`);
				t.check(name + 'показанные пароли видны целиком и ничего не закрывают', !r.bad.length && !r.wide && texts.some((x) => x[0] === 120) && texts.every((x) => x[1]), { ...r, texts });
				if (width === 1280) t.check(name + 'кнопки при показе пароля не прыгают', (await at()).join() === before.join(), before);
				await press('', T('Скрыть', 'Hide'));
				await b.fe(`[...d.querySelectorAll('.entry .actions button')].filter((x) => x.textContent === ${JSON.stringify(T('Изменить', 'Edit'))}).forEach((x) => x.click())`);
				await t.sleep(500);
				r = await b.fe(OVERLAPS);
				t.check(name + 'правка помещается', !r.bad.length && !r.wide && (await b.fe(`d.querySelectorAll('.editing').length`)) === 10, r);
			}

			// ---------- Группы ----------
			await b.go('problet://settings/', 800);
			await b.go('problet://passwords/', 1000);
			let h = await heads();
			t.check(lang + ': в группе только пароли одного домена, www и порты вместе, поддомены отдельно', JSON.stringify(h.map((x) => x.slice(0, 2))) === JSON.stringify([['accounts.google.com', T('Паролей: 2', 'Passwords: 2')], ['localhost', T('Паролей: 2', 'Passwords: 2')], ['site.test', T('Паролей: 2', 'Passwords: 2')]]) && (await b.fe(`d.querySelectorAll('#list > .entry').length`)) === 4, h);
			t.check(lang + ': сначала группы свёрнуты', h.every((x) => x[2] === 'false' && !x[3]), h);
			await toggle('localhost');
			await toggle('accounts.google.com');
			h = await heads();
			t.check(lang + ': щелчок раскрывает', h.map((x) => x[2]).join() === 'true,true,false' && h[0][3] && !h[2][3], h);
			const infos = await b.fe(`[...d.querySelectorAll('.group .info')].map((x) => [...x.children].map((c) => c.textContent))`);
			t.check(lang + ': в группе виден логин, а адрес — только если адреса разные', JSON.stringify(infos.slice(0, 4)) === JSON.stringify([['kot.example@gmail.com'], ['second.account.with.long.name@gmail.com'], ['admin', 'http://localhost:3000'], ['admin', 'http://localhost:8080']]) && infos.some((x) => x[0] === T('без логина', 'no username') && x[1] === 'https://site.test'), infos);
			t.check(lang + ': код 2FA в группе посчитан', /^\d{3} \d{3}$/.test(await b.fe(`d.querySelector('.group .otp').textContent`)));

			// Поиск: найденное видно сразу, свёрнутое вручную не раскрывается само, после поиска всё как было
			await search('site.test');
			h = await heads();
			t.check(lang + ': при поиске группа раскрыта', h.length === 1 && h[0][0] === 'site.test' && h[0][3], h);
			await toggle('site.test');
			t.check(lang + ': и её можно свернуть', !(await heads())[0][3]);
			await search('second.account');
			t.check(lang + ': одна найденная запись из группы стоит обычной строкой с доменом и кодом', (await heads()).length === 0 && (await b.fe(`d.querySelector('#list .entry .info b').textContent`)) === 'accounts.google.com' && /^\d{3} \d{3}$/.test(await b.fe(`d.querySelector('#list .otp').textContent`)));
			await search('');
			h = await heads();
			t.check(lang + ': после поиска раскрыто то же, что и до него', h.map((x) => x[2]).join() === 'true,true,false', h);

			// Правка и удаление внутри группы
			await b.fe(`[...d.querySelectorAll('.group .actions button')].find((x) => x.textContent === ${JSON.stringify(T('Изменить', 'Edit'))}).click()`);
			await t.sleep(400);
			await b.fe(`(() => { const e = d.querySelector('.group .editing'); e.querySelectorAll('input')[1].value = 'новый'; e.querySelector('button.primary').click(); })()`);
			await t.sleep(600);
			h = await heads();
			t.check(lang + ': после правки группа остаётся раскрытой', h[0][0] === 'accounts.google.com' && h[0][3] && !(await b.fe(`!!d.querySelector('.editing')`)), h);
			await b.fe(`[...d.querySelectorAll('.group .actions button')].find((x) => x.textContent === ${JSON.stringify(T('Показать', 'Show'))}).click()`);
			await t.sleep(400);
			t.check(lang + ': показан новый пароль', (await b.fe(`d.querySelector('.group .line .pass').textContent`)) === 'новый');
			await b.fe(`(() => { w.confirm = () => true; [...d.querySelectorAll('.group .actions button')].find((x) => x.textContent === ${JSON.stringify(T('Удалить', 'Delete'))}).click(); })()`);
			await t.sleep(600);
			t.check(lang + ': остался один пароль — группы больше нет', (await heads()).map((x) => x[0]).join() === 'localhost,site.test' && (await b.fe(`[...d.querySelectorAll('#list > .entry .info b')].some((x) => x.textContent === 'accounts.google.com')`)));

			// Второй пароль для домена через форму: группа появляется раскрытой, новая запись видна
			await b.fe(`(() => { d.getElementById('add-site').value = 'plain.example'; d.getElementById('add-user').value = 'второй'; d.getElementById('add-pass').value = 'p5'; d.getElementById('add').requestSubmit(); })()`);
			await t.sleep(600);
			h = (await heads()).find((x) => x[0] === 'plain.example');
			t.check(lang + ': добавленный второй пароль виден в раскрытой группе', h && h[3], h);
			t.check(lang + ': без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
			await b.close();
		}
	},
};
