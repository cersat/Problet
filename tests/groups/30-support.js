// Раздел «Поддержка»: обращение уходит на сервер Problet, там его превращают в issue. Сервер тестовый (tests/lib/syncserver.js)
const sync = require('../lib/syncserver');
const support = require('../../support');

module.exports = {
	title: 'Поддержка: ошибка или идея отправляется на сервер',
	gui: true,
	async run(t) {
		// Проверка и сборка обращения
		const bad = (raw) => { try { support.build(raw, null); return ''; } catch (e) { return e.message; } };
		t.check('без вида обращения отказ', /ошибку или идею/.test(bad({ title: 'Заголовок', what: 'Подробное описание' })), bad({}));
		t.check('короткий заголовок отклоняется', /Заголовок/.test(bad({ kind: 'bug', title: 'аб', what: 'Подробное описание' })));
		t.check('короткое описание отклоняется', /Опиши/.test(bad({ kind: 'idea', title: 'Хороший заголовок', idea: 'мало' })));
		const ok = support.build({ kind: 'bug', title: '  Не  открывается  ', what: 'x'.repeat(5000), steps: 'шаги', idea: 'чужое поле', attach: true }, { version: '9.6.0', channel: 'stable', os: 'linux', system: 'Linux' });
		t.check('поля обрезаются, чужие поля не уходят', ok.what.length === 4000 && ok.title === 'Не открывается' && ok.idea === undefined && ok.steps === 'шаги', ok);
		t.check('сведения о системе прикладываются', ok.info && ok.info.channel === 'stable' && ok.info.version === '9.6.0', ok.info);
		t.check('аддон: нужна https-ссылка', /Ссылка на аддон/.test(bad({ kind: 'addon', title: 'Мой аддон', link: 'ftp://x', about: 'Описание аддона' })) && !bad({ kind: 'addon', title: 'Мой аддон', link: 'https://github.com/a/b', about: 'Описание аддона' }));
		t.check('без галочки сведения не уходят', support.build({ kind: 'idea', title: 'Хороший заголовок', idea: 'Описание идеи', attach: false }, null).info === undefined);

		const srv = await sync.start();
		const env = { ...t.env, PROBLET_SYNC_URL: srv.url };
		const a = await t.browser({ profile: 'a', env });
		await a.go('problet://settings/', 1000);
		try {
			const r = await a.fe(`w.problet.supportSend({ kind: 'idea', title: 'Тёмная тема для сайтов', idea: 'Принудительно затемнять светлые сайты', why: 'Глаза устают', attach: true })`);
			t.check('сервер получил идею и вернул ссылку', srv.issues.length === 1 && srv.issues[0].kind === 'idea' && r.number === 1 && /^https:\/\/github\.com\//.test(r.url), { r, got: srv.issues });
			t.check('к идее приложены версия и система', srv.issues[0].info && !!srv.issues[0].info.version && !!srv.issues[0].info.system, srv.issues[0].info);

			// Свой аддон: только из аккаунта, сервер создаёт pull request
			const addon = `w.problet.supportSend({ kind: 'addon', title: 'Аддон про погоду', link: 'https://github.com/anna/weather-addon', about: 'Показывает погоду на боковой панели' }).then((r) => r, (e) => String(e.message || e))`;
			t.check('без аккаунта аддон не предложить', /войди в аккаунт/.test(await a.fe(addon)) && srv.addons.length === 0);
			await a.fe(`w.problet.syncRegister('Anna_1', 'password-1', 'password-1')`);
			const pr = await a.fe(addon);
			t.check('из аккаунта аддон уходит на сервер, назад ссылка на pull request', srv.addons.length === 1 && srv.addons[0].link === 'https://github.com/anna/weather-addon' && srv.addons[0].info === undefined && /\/pull\/41$/.test(pr.url), { pr, got: srv.addons });
			t.check('обычный аккаунт не отмечен администратором', (await a.fe(`w.problet.syncStatus()`)).admin === false);
			await a.fe(`w.problet.setSettings({ syncBookmarks: true })`);
			srv.admins.add('anna_1');
			await a.fe(`w.problet.syncNow()`);
			t.check('сервер пометил аккаунт админским: браузер это видит', (await a.fe(`w.problet.syncStatus()`)).admin === true);
			await t.sleep(5500);
			t.check('на странице у админа есть пометка', await a.fe(`!w.document.getElementById('sync-admin').classList.contains('hidden')`) === true);
			await a.fe(`w.problet.syncLogout()`);
			t.check('после выхода пометка исчезает', (await a.fe(`w.problet.syncStatus()`)).admin === false);

			// Форма на странице
			await a.fe(`(async () => {
				const d = w.document;
				d.getElementById('sp-kind').value = 'bug';
				d.getElementById('sp-kind').dispatchEvent(new Event('change'));
				d.getElementById('sp-title').value = 'Закладки пропадают';
				d.getElementById('sp-what').value = 'После перезапуска панель закладок пустая';
				d.getElementById('support-form').requestSubmit();
			})()`);
			await t.sleep(1200);
			const msg = await a.fe(`w.document.getElementById('sp-msg').textContent`);
			t.check('форма отправила ошибку и показала номер', srv.issues.length === 2 && srv.issues[1].kind === 'bug' && /№2/.test(msg), { msg, got: srv.issues.length });
			const vis = await a.fe(`[...w.document.querySelectorAll('[data-sp]')].map(e => e.dataset.sp + ':' + !e.classList.contains('hidden')).join()`);
			t.check('показаны только поля выбранного вида', vis === 'bug:true,idea:false,addon:false', vis);
			const left = await a.fe(`w.document.getElementById('sp-title').value`);
			t.check('после отправки форма очищена', left === '', left);
		} finally {
			srv.close();
		}
	},
};
