// Коды 2FA (TOTP): счёт по тестовым векторам RFC 6238, хранение в хранилище паролей, CSV, слияние при синхронизации, подстановка на сайте
const fs = require('fs');
const path = require('path');
const stub = require('../lib/stub');
const { connect } = require('../lib/browser');

const base32 = (text) => {
	const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
	const bits = [...Buffer.from(text, 'ascii')].map((b) => b.toString(2).padStart(8, '0')).join('');
	return bits.match(/.{1,5}/g).map((x) => A[parseInt(x.padEnd(5, '0'), 2)]).join('');
};
const refuse = (fn) => {
	try {
		fn();
		return '';
	} catch (e) {
		return e.message;
	}
};

module.exports = {
	title: 'Коды 2FA: RFC 6238, хранилище, CSV, синхронизация, подстановка',
	gui: true,
	async run(t) {
		const totp = require('../../totp');

		// ---------- RFC 6238, приложение B ----------
		const SEED = '12345678901234567890';
		const seeds = { SHA1: SEED, SHA256: (SEED + SEED).slice(0, 32), SHA512: SEED.repeat(4).slice(0, 64) };
		const TABLE = [
			[59, '94287082', '46119246', '90693936'],
			[1111111109, '07081804', '68084774', '25091201'],
			[1111111111, '14050471', '67062674', '99943326'],
			[1234567890, '89005924', '91819424', '93441116'],
			[2000000000, '69279037', '90698825', '38618901'],
			[20000000000, '65353130', '77737706', '47863826'],
		];
		for (const [i, alg] of ['SHA1', 'SHA256', 'SHA512'].entries()) {
			const link = 'otpauth://totp/RFC?secret=' + base32(seeds[alg]) + '&algorithm=' + alg + '&digits=8&period=30';
			const got = TABLE.map((row) => totp.codeAt(link, row[0] * 1000).code);
			t.check('RFC 6238, ' + alg + ': все шесть кодов совпали', got.every((c, n) => c === TABLE[n][i + 1]), got);
		}
		const key = base32(SEED);
		t.check('обычный ключ: 6 последних цифр того же кода, до конца полуминуты', JSON.stringify(totp.codeAt(key, 59000)) === JSON.stringify({ code: '287082', until: 60000, period: 30000 }), totp.codeAt(key, 59000));
		t.check('ключ с пробелами, дефисами и строчными буквами — тот же', totp.normalize(' gezd gnbv-GY3T QOJQ gezd gnbv gy3t qojq== ') === key);
		t.check('ссылка с обычными параметрами хранится просто ключом', totp.normalize('otpauth://totp/ACME:me@x.y?secret=' + key + '&issuer=ACME&digits=6') === key);
		t.check('коды по счётчику, чужие буквы и кривые параметры не принимаются', /только коды по времени/.test(refuse(() => totp.normalize('otpauth://hotp/x?secret=' + key + '&counter=1'))) && /не подходит/.test(refuse(() => totp.normalize('ключ 0189'))) && /ошибкой/.test(refuse(() => totp.normalize('otpauth://totp/x?secret=' + key + '&digits=99'))));

		// ---------- Хранилище ----------
		const tmp = stub.install(path.join(t.dir, 'stub'));
		fs.mkdirSync(tmp, { recursive: true });
		const vaultAt = (name) => {
			const v = stub.fresh('vault.js');
			fs.mkdirSync(path.join(t.dir, name), { recursive: true });
			v.init(path.join(t.dir, name));
			return v;
		};
		const A = vaultAt('a');
		A.create('мастер-пароль');
		const id = A.add({ origin: 'https://s.test', username: 'кот', password: 'p1', totp: key }).id;
		const raw = fs.readFileSync(path.join(t.dir, 'a', 'vault.json'), 'utf8');
		t.check('секрет лежит только в зашифрованном хранилище', !raw.includes(key) && A.list()[0].totp === true && !JSON.stringify(A.list()).includes(key));
		t.check('неверный ключ не меняет запись', !!refuse(() => A.update(id, { password: 'p2', totp: '???' })) && A.reveal(id) === 'p1' && A.revealTotp(id) === key);
		A.add({ origin: 'https://s.test', username: 'кот', password: 'p2' });
		t.check('новый пароль после входа код не стирает', A.reveal(id) === 'p2' && A.revealTotp(id) === key);
		A.lock();
		A.unlock('мастер-пароль');
		t.check('код переживает запирание', A.revealTotp(id) === key && /^\d{6}$/.test(A.totpCodes()[0].code) && A.forOrigin('https://s.test')[0].code === A.totpCodes()[0].code);

		// ---------- Слияние при синхронизации ----------
		const B = vaultAt('b');
		B.create('другой-мастер');
		B.merge(A.snapshot());
		t.check('код приходит на второе устройство вместе с паролем', B.snapshot()[0].totp === key, B.snapshot());
		// Старая версия (до 10.0.7) полей кода не знает и пишет записи без них
		const old = A.snapshot().map(({ totp: _t, totpAt: _a, ...e }) => ({ ...e, password: 'p3', updated: Date.now() + 5000 }));
		A.merge(old);
		t.check('запись от старой версии меняет пароль, но код не стирает', A.reveal(id) === 'p3' && A.revealTotp(id) === key);
		await t.sleep(5);
		const before = A.snapshot()[0].updated;
		A.update(id, { username: 'кот', password: 'p3', totp: '' });
		t.check('правка одного кода не делает пароль «свежее»', A.snapshot()[0].updated === before);
		B.merge(A.snapshot());
		t.check('код убрали на одном устройстве — убирается и на другом', !B.snapshot()[0].totp && B.list()[0].totp === false, B.snapshot());
		A.merge([{ ...A.snapshot()[0], totp: key, totpAt: 5 }]);
		t.check('более старый код из аккаунта удалённый не возвращает', A.revealTotp(id) === '');
		B.merge([{ ...B.snapshot()[0], totp: '!!!', totpAt: Date.now() + 9e5 }]);
		t.check('испорченный секрет из аккаунта отбрасывается', B.list()[0].totp === false);

		// ---------- CSV ----------
		const csv = stub.fresh('passcsv.js');
		const plain = csv.toCsv([{ origin: 'https://a.test', username: 'u', password: 'p' }]);
		t.check('без кодов файл как у Chrome, без лишнего столбца', plain.split('\r\n')[0] === 'name,url,username,password,note', plain);
		const odd = totp.normalize('otpauth://totp/x?secret=' + key + '&digits=8&algorithm=SHA256');
		const text = csv.toCsv([{ origin: 'https://a.test', username: 'u,1', password: 'p', totp: key }, { origin: 'https://b.test', username: '', password: 'p', totp: odd }, { origin: 'https://c.test', username: 'z', password: 'p' }]);
		const back = csv.parse(text);
		t.check('ключи 2FA переживают выгрузку и загрузку', /,OTPAuth\r\n/.test(text) && totp.normalize(back[0].totp) === key && totp.normalize(back[1].totp) === odd && back[2].totp === '', text);
		t.check('читается и выгрузка Bitwarden (login_totp)', csv.parse('login_uri,login_username,login_password,login_totp\nhttps://a.test,u,p,' + key)[0].totp === key);

		// ---------- В браузере ----------
		const base = t.server.base;
		const b = await t.browser();
		await b.go('problet://passwords/', 1200);
		await b.fe(`w.problet.pwCreate('master12345')`);
		await b.go('problet://passwords/', 1000);
		await b.fe(`(() => { d.getElementById('add-site').value = ${JSON.stringify(base)}; d.getElementById('add-user').value = 'кот'; d.getElementById('add-pass').value = 'секрет'; d.getElementById('add-totp').value = 'не ключ 01'; d.getElementById('add').requestSubmit(); })()`);
		await t.sleep(600);
		t.check('страница паролей: неверный ключ — понятная ошибка, запись не создана', /Ключ 2FA не подходит/.test(await b.fe(`d.getElementById('status').textContent`)) && (await b.fe(`w.problet.pwList()`)).length === 0);
		await b.fe(`(() => { d.getElementById('add-totp').value = ${JSON.stringify(key)}; d.getElementById('add').requestSubmit(); })()`);
		await t.sleep(800);
		const now = () => [totp.codeAt(key, Date.now() - 1500).code, totp.codeAt(key).code]; // код мог смениться между чтением и проверкой
		const shown = await b.fe(`(() => { const o = d.querySelector('.otp'); return o ? { text: o.textContent, left: o.lastChild.style.getPropertyValue('--left') } : null; })()`);
		t.check('у записи виден текущий код и сколько ему осталось', shown && now().includes(shown.text.replace(' ', '')) && Number(shown.left) >= 0 && Number(shown.left) <= 1, shown);

		const click = async (pg, sel) => {
			const r = await pg.ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
			for (const type of ['mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
			await t.sleep(1100);
		};
		const panel = async () => {
			for (const tg of (await b.targets()).filter((x) => x.url.includes('pwfill'))) {
				const c = await connect(tg);
				if ((await c.ev('document.visibilityState').catch(() => 'hidden')) === 'visible') return c;
				c.close();
			}
			return null;
		};
		await b.newTab(base + '/otp', 1500);
		let pg = await b.page((u) => u === base + '/otp');
		await click(pg, '#code');
		let p = await panel();
		const ask = p && await p.ev(`({ title: document.getElementById('title').textContent, items: [...document.querySelectorAll('#items button')].map((x) => x.textContent) })`);
		t.check('щелчок в поле кода предлагает код 2FA этой записи', ask && ask.title === 'Подставить код 2FA?' && ask.items.join() === 'кот', ask);
		if (p) await p.ev(`document.querySelector('#items button').click()`).catch(() => {});
		await t.sleep(700);
		let v = await pg.ev(`document.getElementById('code').value`);
		t.check('код подставлен и верный', now().includes(v), v);

		await b.go(base + '/otp6', 1500);
		pg = await b.page((u) => u === base + '/otp6');
		await click(pg, '#c0');
		p = await panel();
		if (p) await p.ev(`document.querySelector('#items button').click()`).catch(() => {});
		await t.sleep(700);
		v = await pg.ev(`[...document.querySelectorAll('.c')].map((x) => x.value).join('')`);
		t.check('шесть клеточек: по цифре в каждую', now().includes(v), v);

		await b.go(base + '/pay', 1500);
		pg = await b.page((u) => u === base + '/pay');
		for (const sel of ['#cvc', '#promo', '#lap']) await click(pg, sel);
		p = await panel();
		t.check('код карты, промокод и поле laptop — не код 2FA', !p);

		// Закрытое хранилище: сначала мастер-пароль
		await b.newTab('problet://passwords/', 800);
		await b.fe(`w.problet.pwLock()`);
		await b.newTab(base + '/otp?2', 1500);
		pg = await b.page((u) => u === base + '/otp?2');
		await click(pg, '#code');
		p = await panel();
		t.check('закрытое хранилище просит мастер-пароль', p && /код 2FA/.test(await p.ev(`document.getElementById('lock').hidden ? '' : document.getElementById('lock-note').textContent`)));
		if (p) {
			await p.ev(`document.getElementById('master').value = 'master12345'; document.getElementById('lock').requestSubmit()`);
			await t.sleep(1000);
			await p.ev(`document.querySelector('#items button').click()`).catch(() => {});
			await t.sleep(700);
		}
		v = await pg.ev(`document.getElementById('code').value`);
		t.check('после мастер-пароля код подставлен', now().includes(v), v);

		// Правка: пустой ключ убирает код
		await b.newTab('problet://passwords/', 1000);
		const pid = (await b.fe(`w.problet.pwList()`))[0].id;
		await b.fe(`[...d.querySelectorAll('.actions button')].find((x) => x.textContent === 'Изменить').click()`);
		await t.sleep(500);
		t.check('в правке виден сам ключ', (await b.fe(`d.querySelectorAll('.editing input')[2].value`)) === key);
		await b.fe(`(() => { d.querySelectorAll('.editing input')[2].value = ''; d.querySelector('.editing button.primary').click(); })()`);
		await t.sleep(700);
		const left = await b.fe(`w.problet.pwList()`);
		t.check('пустой ключ убирает код, пароль остаётся', left[0].id === pid && left[0].totp === false && !(await b.fe(`!!d.querySelector('.otp')`)) && (await b.fe(`w.problet.pwReveal(${JSON.stringify(pid)})`)) === 'секрет', left);
		t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
	},
};
