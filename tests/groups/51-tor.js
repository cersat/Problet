// Вкладки Tor на поддельном tor (настоящая сеть Tor в проверках недоступна): поиск и запуск tor, разбор журнала,
// адрес .onion из обычной вкладки открывает вкладку Tor, страница состояния ждёт подключения и сама открывает адрес,
// всё идёт через SOCKS (имена сайтов тоже, локальные адреса не в обход), Gemini через Tor, WebRTC без UDP,
// без истории, остановка tor с последней вкладкой
const fs = require('fs');
const path = require('path');
const { connect, waitFor } = require('../lib/browser');
const { root } = require('../lib/env');
const { geminiServer, fakeTor } = require('../lib/smallweb');

const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return false;
	}
};

module.exports = {
	title: 'Вкладки Tor: .onion, SOCKS без утечек, страница состояния',
	gui: true,
	async run(t) {
		const torMod = require(path.join(root, 'tor.js'));
		t.check('журнал tor: прогресс подключения', JSON.stringify(torMod.parseLine('Dec 15 [notice] Bootstrapped 45% (requesting_descriptors): Asking for relay descriptors')) === JSON.stringify({ progress: 45, tag: 'requesting_descriptors', summary: 'Asking for relay descriptors' }));
		t.check('журнал tor: порт SOCKS', (torMod.parseLine('[notice] Opened Socks listener connection (ready) on 127.0.0.1:41234') || {}).port === 41234);
		const fake = fakeTor(path.join(t.dir, 'faketor'), { delay: 3000 });
		const found = torMod.findBinary(fake);
		t.check('свой путь к tor из настроек важнее встроенного и системного', found && found.file === fake && found.source === 'custom', found);

		const base = t.server.base;
		const port = new URL(base).port;
		const onion = 'http://problettestabcdefgh.onion:' + port;
		const cap = await geminiServer({});
		const b = await t.browser({ settings: { torPath: fake } });
		const torDir = path.join(b.dir, 'tor');
		const reqLog = () => {
			try { return fs.readFileSync(path.join(torDir, 'fake-requests.log'), 'utf8'); } catch (e) { return ''; }
		};
		const tabs = () => b.tb.ev(`[...document.querySelectorAll('#tabs .tab')].map((e) => ({ id: Number(e.dataset.id), tor: e.classList.contains('tor'), active: e.classList.contains('active'), title: e.title }))`);

		await b.go(onion + '/a?tor=1', 1200);
		let list = await tabs();
		t.check('адрес .onion из обычной вкладки открывает новую вкладку Tor', list.length === 2 && list.filter((x) => x.tor).length === 1 && list.find((x) => x.tor).active, list);
		const statusPage = await b.find((x) => x.type === 'page' && x.url.startsWith('problet://tor/'), 5000).catch(() => null);
		t.check('пока Tor подключается, во вкладке страница состояния с адресом', !!statusPage && statusPage.url.includes(encodeURIComponent(onion + '/a?tor=1')), statusPage && statusPage.url);
		if (statusPage) {
			const sp = await connect(statusPage);
			const txt = await waitFor(() => sp.ev(`document.getElementById('state').textContent.startsWith('Подключаюсь') && document.body.innerText`), 4000);
			t.check('страница состояния: прогресс и источник «Путь из настроек»', typeof txt === 'string' && txt.includes('Путь из настроек') && txt.includes('Когда Tor подключится, откроется'), txt);
			sp.close();
		}
		const pageA = await b.find((x) => x.type === 'page' && x.url === onion + '/a?tor=1', 15000).catch(() => null);
		t.check('после подключения адрес .onion открывается сам', !!pageA);
		if (pageA) {
			const pa = await connect(pageA);
			const p = await waitFor(() => pa.ev(`document.getElementById('p') && document.getElementById('p').textContent`), 5000);
			t.check('страница .onion пришла через SOCKS', p === 'страница A', p);
			// WebRTC: без UDP мимо прокси кандидатов нет вовсе
			const cands = await pa.ev(`(async () => {
				const pc = new RTCPeerConnection({ iceServers: [] });
				const out = [];
				pc.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) out.push(e.candidate.candidate); };
				pc.createDataChannel('x');
				await pc.setLocalDescription(await pc.createOffer());
				await new Promise((r) => setTimeout(r, 1500));
				pc.close();
				return out;
			})()`);
			t.check('WebRTC во вкладке Tor не выдаёт адресов', Array.isArray(cands) && cands.length === 0, cands);
			pa.close();
		}
		t.check('имя .onion ушло в SOCKS именем, а не адресом (DNS не на компьютере)', reqLog().includes('name problettestabcdefgh.onion:' + port), reqLog());

		// Локальный адрес во вкладке Tor тоже идёт через Tor, не в обход
		await b.go(base + '/b?tor=2', 2000);
		t.check('локальный адрес во вкладке Tor тоже через прокси', /(name|ip) 127\.0\.0\.1:/.test(reqLog()), reqLog());
		// Gemini через Tor
		await b.go('gemini://problettestabcdefgh.onion:' + cap.port + '/', 2500);
		const gp = await b.find((x) => x.type === 'page' && x.url.startsWith('gemini://problettestabcdefgh.onion'), 6000).catch(() => null);
		const gt = gp ? await (await connect(gp)).ev('document.title') : '';
		t.check('Gemini во вкладке Tor идёт через SOCKS', gt === 'Капсула' && reqLog().includes('name problettestabcdefgh.onion:' + cap.port), { gt, log: reqLog() });

		// Ссылка из вкладки Tor открывается тоже во вкладке Tor
		list = await tabs();
		const torTab = list.find((x) => x.tor);
		await b.tb.ev(`problet.newTab()`);
		await t.sleep(800);
		list = await tabs();
		t.check('обычная новая вкладка рядом — не Tor', list.length === 3 && list.filter((x) => x.tor).length === 1, list);

		// Настройки: раздел Tor показывает состояние
		await b.go('problet://settings/', 2000);
		const state = await b.fe(`d.getElementById('tor-state').textContent + ' / ' + d.getElementById('tor-source').textContent`);
		t.check('настройки: Tor подключён, источник и порт', /^Tor подключён/.test(state) && state.includes('путь из настроек') && /порт SOCKS \d+/.test(state), state);

		// Закрыли последнюю вкладку Tor — tor остановлен
		const pid = Number(fs.readFileSync(path.join(torDir, 'fake.pid'), 'utf8'));
		t.check('поддельный tor запущен', alive(pid));
		await b.tb.ev(`problet.closeTab(${torTab.id})`);
		await waitFor(() => !alive(pid), 5000);
		t.check('с последней вкладкой Tor процесс tor останавливается', !alive(pid));

		await b.quit();
		const data = fs.readFileSync(path.join(b.dir, 'data.json'), 'utf8');
		t.check('адреса из вкладки Tor не попали ни в историю, ни в сессию', !data.includes('tor=1') && !data.includes('tor=2') && !data.includes('problettestabcdefgh'));
		t.check('ошибок в консоли страниц нет', b.errors.length === 0, b.errors);
		cap.close();
	},
};
