// MCP: нейросети подключаются к браузеру. Выключено, пока не включишь; без ключа и из страниц сайтов не пускает; можно только то, что разрешено
const fs = require('fs');
const http = require('http');
const path = require('path');
const { waitFor } = require('../lib/browser');

const PORT = 19500 + Math.floor(Math.random() * 400);
const META = 'io.modelcontextprotocol/';

module.exports = {
	title: 'MCP: ключ, разрешения, что нейросетям не видно',
	gui: true,
	async run(t) {
		const base = t.server.base;
		const b = await t.browser({ profile: 'mcp' });
		const url = 'http://127.0.0.1:' + PORT + '/mcp';
		const keyFile = path.join(b.dir, 'mcp-key');
		const set = async (s) => {
			await b.fe(`w.problet.setSettings(${JSON.stringify(s)})`);
			await t.sleep(400);
		};
		// fetch не даёт поменять Host и Origin, поэтому http.request
		const raw = (body, headers = {}, method = 'POST') => new Promise((resolve) => {
			const req = http.request(url, { method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => {
				let text = '';
				res.on('data', (d) => { text += d; });
				res.on('end', () => {
					let json = null;
					try {
						json = JSON.parse(text);
					} catch (e) { /* не JSON */ }
					resolve({ status: res.statusCode, json, text, headers: res.headers });
				});
			});
			req.on('error', (e) => resolve({ status: 0, error: e.code }));
			req.end(typeof body === 'string' ? body : JSON.stringify(body));
		});
		let key = '';
		let n = 0;
		const auth = () => ({ authorization: 'Bearer ' + key });
		const rpc = (method, params, headers = {}) => raw({ jsonrpc: '2.0', id: ++n, method, params }, { ...auth(), 'mcp-protocol-version': '2025-11-25', ...headers });
		const tool = async (name, args = {}) => {
			const r = await rpc('tools/call', { name, arguments: args });
			const res = r.json && r.json.result;
			return { bad: !res || res.isError === true, text: res ? res.content.map((c) => c.text || '[' + c.type + ']').join('\n') : r.text || '', image: !!res && res.content.some((c) => c.type === 'image') };
		};
		const tabs = async () => {
			const { text } = await tool('browser_tabs');
			return text.startsWith('[') ? JSON.parse(text) : []; // вкладок нет — ответ словами
		};

		// ---------- Включение и вход ----------
		await b.go('problet://settings/', 800);
		await set({ mcpPort: String(PORT) });
		t.check('по умолчанию выключено: порт закрыт', (await raw({})).status === 0 && await b.fe(`d.querySelector('[data-setting="mcpEnabled"]').checked`) === false);
		await set({ mcpEnabled: true });
		await waitFor(async () => (await raw({})).status > 0, 5000).catch(() => null);
		key = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : '';
		t.check('ключ создан, читать его может только хозяин файла', key.length === 43 && (process.platform === 'win32' || (fs.statSync(keyFile).mode & 0o77) === 0));
		t.check('в файлах настроек ключа нет', !fs.readdirSync(b.dir).some((n) => /\.json$/.test(n) && fs.readFileSync(path.join(b.dir, n), 'utf8').includes(key)));
		const init = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
		const codes = {
			'без ключа': (await raw({ jsonrpc: '2.0', id: 1, method: 'initialize', params: init })).status,
			'с чужим ключом': (await rpc('initialize', init, { authorization: 'Bearer ' + 'x'.repeat(43) })).status,
			'со страницы сайта': (await rpc('initialize', init, { origin: 'https://example.com' })).status,
			'через чужое имя (DNS rebinding)': (await rpc('initialize', init, { host: 'evil.example:' + PORT })).status,
		};
		t.check('без ключа, с чужим ключом, из сайта и через чужое имя не пускает', Object.values(codes).every((c) => c === 401 || c === 403), codes);
		const hello = await rpc('initialize', init);
		t.check('подключение прежней версией протокола', hello.status === 200 && hello.json.result.protocolVersion === '2025-11-25' && hello.json.result.serverInfo.name === 'problet', hello);
		const modern = await raw({ jsonrpc: '2.0', id: 5, method: 'server/discover', params: { _meta: { [META + 'protocolVersion']: '2026-07-28', [META + 'clientInfo']: { name: 't', version: '1' }, [META + 'clientCapabilities']: {} } } }, { ...auth(), 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' });
		t.check('и новой, без сессий', modern.status === 200 && modern.json.result.resultType === 'complete', modern);
		const list = await rpc('tools/list', {});
		t.check('инструменты описаны', list.json.result.tools.length > 15 && list.json.result.tools.every((x) => x.description && x.inputSchema.type === 'object'));
		t.check('мусор в запросе: ошибка, а не падение', (await raw('{', auth())).status === 400 && (await rpc('нет-такого', {})).json.error.code === -32601);

		// ---------- Что видно ----------
		const opened = await tool('browser_open', { url: base + '/login' });
		t.check('открыть сайт', !opened.bad, opened);
		const mine = (await tabs()).find((x) => x.url === base + '/login');
		t.check('вкладка сайта в списке', !!mine);
		const all = JSON.stringify(await tabs());
		t.check('страниц Problet в списке нет', !/problet:/.test(all), all);
		for (const u of ['file:///etc/passwd', 'problet://passwords/', 'javascript:alert(1)', 'data:text/html,x', 'chrome://version']) {
			const r = await tool('browser_open', { url: u });
			if (!r.bad) t.check('адрес не открывается: ' + u, false, r);
		}
		t.check('файлы и страницы Problet не открываются', !/problet:|file:|data:|chrome:/.test(JSON.stringify(await tabs())));
		const site = await b.page((u) => u === base + '/login');
		await site.ev(`(() => { document.getElementById('l').value = 'anna'; document.getElementById('pw').value = 'ТАЙНА-123'; })()`);
		const snap = await tool('browser_snapshot', { tab: mine.id });
		t.check('пароль на странице не показан, остальное видно', /anna/.test(snap.text) && !/ТАЙНА/.test(snap.text) && /Войти/.test(snap.text), snap.text);
		const read = await tool('browser_read', { tab: mine.id });
		t.check('и в тексте страницы его нет', !read.bad && !/ТАЙНА/.test(read.text), read);
		const pic = await tool('browser_screenshot', { tab: mine.id });
		t.check('снимок страницы', pic.image, pic.text);

		// ---------- Разрешения ----------
		const ref = (text, re) => (re.exec(text) || [])[1];
		const btn = ref(snap.text, /"Войти" \[(e\d+)\]/);
		const refused = {};
		for (const [name, args] of [['browser_click', { tab: mine.id, ref: btn }], ['browser_type', { tab: mine.id, ref: btn, text: 'x' }], ['browser_press', { tab: mine.id, key: 'Enter' }], ['browser_evaluate', { tab: mine.id, expression: '1+1' }], ['history_search', {}], ['bookmarks_search', { query: 'a' }], ['bookmark_add', { url: base + '/a', title: 'a' }]]) {
			const r = await tool(name, args);
			if (!r.bad || !/has not allowed/.test(r.text)) refused[name] = r;
		}
		t.check('нажимать, печатать, выполнять скрипты, смотреть историю и закладки без разрешения нельзя', !Object.keys(refused).length, refused);
		const settingsNow = async (s) => {
			// настройки меняет страница настроек: во вкладке сайта problet недоступен
			await b.go('problet://settings/', 700);
			await set(s);
		};
		await settingsNow({ mcpAct: true, mcpData: true, mcpScript: true });
		await tool('browser_open', { url: base + '/share' });
		const page = (await tabs()).find((x) => x.url === base + '/share');
		const s2 = await tool('browser_snapshot', { tab: page.id });
		const click = await tool('browser_click', { tab: page.id, ref: ref(s2.text, /"жми" \[(e\d+)\]/) });
		const type = await tool('browser_type', { tab: page.id, ref: ref(s2.text, /textbox.*\[(e\d+)\]/), text: 'Привет' });
		const js = await tool('browser_evaluate', { tab: page.id, expression: `document.getElementById('btn').dataset.n + ':' + document.getElementById('in').value` });
		t.check('с разрешением нажимает, печатает и выполняет скрипт', !click.bad && !type.bad && /1:Привет/.test(js.text), { click, type, js });
		t.check('история отдаётся с разрешением, без страниц Problet', await tool('history_search', {}).then((r) => !r.bad && r.text.includes('/share') && !/problet:/.test(r.text)));
		await settingsNow({ mcpRead: false, mcpTabs: false, mcpAct: false, mcpScript: false, mcpData: false });
		t.check('разрешения забрали: сразу нельзя ничего', (await tool('browser_tabs')).bad && (await tool('browser_open', { url: base + '/a' })).bad);
		await set({ mcpRead: true, mcpTabs: true });
		const recent = await b.fe(`d.getElementById('mcp-recent').textContent`);
		t.check('последние обращения видны в настройках: инструмент и сайт, без содержимого', /browser_click/.test(recent) && !/Привет|ТАЙНА/.test(recent), recent);

		// Инкогнито: нейросеть такую вкладку не видит
		await b.activate();
		b.x('key', '--clearmodifiers', 'ctrl+shift+n');
		await waitFor(() => b.tb.ev(`!!document.querySelector('#tabs .tab.active.incognito')`), 5000).catch(() => null);
		await b.go(base + '/b', 900);
		t.check('вкладка инкогнито открыта, но нейросети её не видно', await b.tb.ev(`!!document.querySelector('#tabs .tab.active.incognito')`) && (await b.st()).addr === base + '/b' && !JSON.stringify(await tabs()).includes('/b"') && (await tool('browser_read')).bad);
		await b.newTab('problet://settings/', 900);

		// ---------- Ключ, порт, выключение ----------
		await b.fe(`w.problet.mcpNewKey()`);
		const old = await rpc('tools/list', {});
		key = fs.readFileSync(keyFile, 'utf8');
		t.check('ключ сменён: старый сразу не действует, новый работает', old.status === 401 && (await rpc('tools/list', {})).status === 200, old.status);
		t.check('порт не число или занятый системой не принимается', /Порт MCP/.test(await b.fe(`w.problet.setSettings({ mcpPort: '80' }).then(() => '', (e) => String(e))`)));
		const busy = http.createServer((_q, s) => s.end('чужой'));
		await new Promise((ok) => busy.listen(PORT + 401, '127.0.0.1', ok));
		await set({ mcpPort: String(PORT + 401) });
		const why = await waitFor(() => b.fe(`/занят/.test(d.getElementById('mcp-status').textContent) && d.getElementById('mcp-status').textContent`), 5000).catch(() => '');
		busy.close();
		t.check('занятый порт: в настройках сказано почему', /занят/.test(why), why);
		await set({ mcpPort: String(PORT) });
		await waitFor(async () => (await rpc('tools/list', {})).status === 200, 5000).catch(() => null);
		t.check('порт вернули: снова работает', (await rpc('tools/list', {})).status === 200);
		await set({ mcpEnabled: false });
		t.check('выключили: порт закрыт сразу', (await rpc('tools/list', {})).status === 0);
		await b.close();
	},
};
