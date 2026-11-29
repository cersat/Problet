// Подтверждение входа на новом устройстве: переключатель, ожидание, подтверждение и отклонение со старого устройства.
// Сервер аккаунтов тестовый, в памяти (tests/lib/syncserver.js)
const sync = require('../lib/syncserver');

module.exports = {
	title: 'Двухфакторный вход: подтверждение на старом устройстве',
	gui: true,
	async run(t) {
		const srv = await sync.start();
		const env = { ...t.env, PROBLET_SYNC_URL: srv.url, PROBLET_APPROVAL_STEP: '300', PROBLET_APPROVALS_EVERY: '600000' };
		const a = await t.browser({ profile: 'a', env });
		const b = await t.browser({ profile: 'b', env });
		const c = await t.browser({ profile: 'c', env });
		const ap = (code) => a.fe(`w.problet.${code}`);
		const bp = (code) => b.fe(`w.problet.${code}`);
		const cp = (code) => c.fe(`w.problet.${code}`);
		await a.go('problet://settings/', 1000);
		await b.go('problet://settings/', 1000);
		await c.go('problet://settings/', 1000);
		try {
			await ap(`syncRegister('Vera_3', 'password-1', 'password-1')`);
			let st = await ap(`syncStatus()`);
			t.check('по умолчанию подтверждение входа выключено', st.logged && st.twoFactor === false, st);

			// Без включённого переключателя новое устройство входит сразу
			const plain = await bp(`syncLogin('Vera_3', 'password-1')`);
			t.check('без подтверждения вход проходит сразу', plain.logged && !plain.pending, plain);
			await bp(`syncLogout()`);

			st = await ap(`syncTwoFactor(true)`);
			t.check('переключатель включается и приходит в статус', st.twoFactor === true, st);
			t.check('сервер получил переключатель', srv.calls.includes('POST /api/account/twofactor'), srv.calls.slice(-4));

			// Вход с подтверждением
			const wait = await bp(`syncLogin('Vera_3', 'password-1')`);
			t.check('вход ждёт подтверждения, код показан', !wait.logged && wait.pending && /^\d{4}$/.test(wait.pending.code), wait);
			const reqId = [...srv.pending.keys()][0].slice(-12);
			await ap(`syncApprove('${reqId}', true)`);
			let done = null;
			for (let i = 0; i < 30 && !(done && done.logged); i++) {
				await t.sleep(300);
				done = await bp(`syncStatus()`);
			}
			t.check('после подтверждения устройство вошло', done && done.logged && done.nick === 'Vera_3' && !done.pending, done);
			await bp(`syncLogout()`);

			// Отклонение
			await bp(`syncLogin('Vera_3', 'password-1')`);
			const id2 = [...srv.pending.keys()].pop().slice(-12);
			await ap(`syncApprove('${id2}', false)`);
			let denied = null;
			for (let i = 0; i < 30 && !(denied && denied.error); i++) {
				await t.sleep(300);
				denied = await bp(`syncStatus()`);
			}
			t.check('отклонённый вход не пускает и сообщает об этом', denied && !denied.logged && !denied.pending && !!denied.error, denied);

			// Отмена ожидания на новом устройстве
			const w3 = await cp(`syncLogin('Vera_3', 'password-1')`);
			t.check('ещё один вход тоже ждёт', w3.pending && !w3.logged, w3);
			const cancelled = await cp(`syncCancelLogin()`);
			t.check('отмена снимает ожидание', !cancelled.pending && !cancelled.logged, cancelled);

			// Выключение: вход снова без подтверждения
			await ap(`syncTwoFactor(false)`);
			const again = await bp(`syncLogin('Vera_3', 'password-1')`);
			t.check('после выключения вход снова сразу', again.logged, again);
		} finally {
			srv.close();
		}
	},
};
