// MCP (Model Context Protocol): Problet как сервер инструментов для нейросетей. Здесь только протокол и защита, сами инструменты — в mcp-tools.js.
// Один адрес http://127.0.0.1:<порт>/mcp, каждый запрос — отдельный POST с ключом доступа. Сессий нет.
//
// Понимаем обе эпохи протокола:
//   2026-07-28 — без рукопожатия: версия и сведения о клиенте едут в _meta каждого запроса и повторяются в заголовках, есть server/discover
//   2025-11-25, 2025-06-18, 2025-03-26 — рукопожатие initialize, дальше обычные запросы
//
// Кто может постучаться: слушаем только 127.0.0.1; без ключа — 401; запрос с чужим Origin (его ставит любая страница сайта) — 403;
// чужое имя в Host (так делают при подмене DNS) — 403. Заголовков CORS нет, прочитать ответ сайт не сможет
const http = require('http');
const crypto = require('crypto');

const MODERN = ['2026-07-28'];
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SUPPORTED = [...MODERN, ...LEGACY];
const MAX_BODY = 4 * 1024 * 1024;
const META = 'io.modelcontextprotocol/';
const ERR = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603, header: -32020, version: -32022 };

class RpcError extends Error {
	constructor(code, message, status = 200, data) {
		super(message);
		this.code = code;
		this.status = status;
		this.data = data;
	}
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => {
	const x = crypto.createHash('sha256').update(String(a)).digest();
	const y = crypto.createHash('sha256').update(String(b)).digest();
	return crypto.timingSafeEqual(x, y);
};

// Имя инструмента в заголовке может быть закодировано: =?base64?…?=
function headerValue(v) {
	const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(String(v));
	return m ? Buffer.from(m[1], 'base64').toString('utf8') : String(v);
}

// Проверка аргументов по схеме инструмента. Схемы у нас простые: плоский объект со строками, числами, флагами и перечислениями
function argsError(schema, args) {
	if (!isObject(args)) return 'arguments must be an object';
	const props = schema.properties || {};
	for (const name of schema.required || []) if (args[name] === undefined) return 'missing argument: ' + name;
	for (const [name, v] of Object.entries(args)) {
		const p = Object.hasOwn(props, name) ? props[name] : null;
		if (!p) return 'unknown argument: ' + name;
		const ok = p.type === 'integer' ? Number.isInteger(v) : p.type === 'number' ? Number.isFinite(v) : typeof v === p.type;
		if (!ok) return name + ' must be ' + (p.type === 'integer' ? 'an integer' : 'a ' + p.type);
		if (p.enum && !p.enum.includes(v)) return name + ' must be one of: ' + p.enum.join(', ');
		if (p.minimum !== undefined && v < p.minimum) return name + ' must be at least ' + p.minimum;
		if (p.maximum !== undefined && v > p.maximum) return name + ' must be at most ' + p.maximum;
	}
	return '';
}

// opts: { tools: [{ name, description, inputSchema, annotations, run(args, { signal }) }], info: { name, title, version }, instructions, key() → ключ доступа, log(...) }
function create(opts) {
	const tools = new Map(opts.tools.map((t) => [t.name, t]));
	let server = null;
	let port = 0;

	const toolList = () => opts.tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));

	async function callTool(params, signal) {
		const tool = tools.get(params.name);
		if (!tool) throw new RpcError(ERR.params, 'Unknown tool: ' + String(params.name).slice(0, 100));
		const args = params.arguments === undefined ? {} : params.arguments;
		const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });
		const wrong = argsError(tool.inputSchema, args);
		if (wrong) return fail(wrong);
		try {
			const r = await tool.run(args, { signal });
			return { content: typeof r === 'string' ? [{ type: 'text', text: r }] : r };
		} catch (e) {
			if (e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError) opts.log('mcp', params.name, e);
			return fail(String((e && e.message) || e));
		}
	}

	// ---------- Запросы ----------

	async function legacy(msg, signal) {
		const params = isObject(msg.params) ? msg.params : {};
		if (msg.method === 'initialize') {
			const want = params.protocolVersion;
			return { protocolVersion: LEGACY.includes(want) ? want : LEGACY[0], capabilities: { tools: {} }, serverInfo: opts.info, instructions: opts.instructions };
		}
		if (msg.method === 'ping') return {};
		if (msg.method === 'tools/list') return { tools: toolList() };
		if (msg.method === 'tools/call') return callTool(params, signal);
		throw new RpcError(ERR.method, 'Method not found: ' + msg.method);
	}

	async function modern(msg, signal) {
		const done = (result) => ({ resultType: 'complete', ...result, _meta: { [META + 'serverInfo']: opts.info } });
		// Список инструментов зависит только от версии браузера, но клиент видит и смену версии, поэтому надолго его не запоминаем
		const cache = { ttlMs: 60000, cacheScope: 'private' };
		if (msg.method === 'server/discover') return done({ supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: opts.instructions, ...cache });
		if (msg.method === 'tools/list') return done({ tools: toolList(), ...cache });
		if (msg.method === 'tools/call') return done(await callTool(msg.params, signal));
		throw new RpcError(ERR.method, 'Method not found: ' + msg.method, 404);
	}

	// Новая эпоха: версия в _meta и в заголовке должна совпадать, метод и имя инструмента тоже
	function checkModern(msg, headers) {
		const meta = isObject(msg.params) && isObject(msg.params._meta) ? msg.params._meta : {};
		const version = meta[META + 'protocolVersion'];
		const head = headers['mcp-protocol-version'];
		if (head === undefined) throw new RpcError(ERR.header, 'Missing header: MCP-Protocol-Version', 400);
		if (version === undefined) throw new RpcError(ERR.params, 'Missing _meta field: ' + META + 'protocolVersion', 400);
		if (head !== version) throw new RpcError(ERR.header, 'Header mismatch: MCP-Protocol-Version does not match _meta', 400);
		if (!MODERN.includes(version)) throw new RpcError(ERR.version, 'Unsupported protocol version', 400, { supported: SUPPORTED, requested: String(version) });
		if (headers['mcp-method'] !== msg.method) throw new RpcError(ERR.header, 'Header mismatch: Mcp-Method does not match the request method', 400);
		if (!isObject(meta[META + 'clientCapabilities'])) throw new RpcError(ERR.params, 'Missing _meta field: ' + META + 'clientCapabilities', 400);
		if (msg.method === 'tools/call' && (headers['mcp-name'] === undefined || headerValue(headers['mcp-name']) !== msg.params.name)) throw new RpcError(ERR.header, 'Header mismatch: Mcp-Name does not match the tool name', 400);
	}

	function isModern(msg, headers) {
		const meta = isObject(msg.params) && isObject(msg.params._meta) ? msg.params._meta : {};
		if (meta[META + 'protocolVersion'] !== undefined) return true;
		const head = headers['mcp-protocol-version'];
		return head !== undefined && !LEGACY.includes(head) && msg.method !== 'initialize';
	}

	// Одно сообщение: ответ { status, body } или { status: 202 } для уведомления
	async function handleOne(msg, headers, signal) {
		if (!isObject(msg) || msg.jsonrpc !== '2.0') return { status: 400, body: errorBody(null, new RpcError(ERR.request, 'Invalid JSON-RPC message')) };
		if (msg.id === undefined || msg.id === null) return { status: typeof msg.method === 'string' ? 202 : 400 };
		if (typeof msg.id !== 'string' && typeof msg.id !== 'number') return { status: 400, body: errorBody(null, new RpcError(ERR.request, 'Invalid request id')) };
		if (typeof msg.method !== 'string') return { status: 202 }; // ответ клиента: сервер ничего не спрашивает, ждать его некому
		try {
			let result;
			if (isModern(msg, headers)) {
				checkModern(msg, headers);
				result = await modern(msg, signal);
			} else result = await legacy(msg, signal);
			return { status: 200, body: { jsonrpc: '2.0', id: msg.id, result } };
		} catch (e) {
			if (!(e instanceof RpcError)) opts.log('mcp', msg.method, e);
			const err = e instanceof RpcError ? e : new RpcError(ERR.internal, 'Internal error', 500);
			return { status: err.status, body: errorBody(msg.id, err) };
		}
	}

	const errorBody = (id, e) => ({ jsonrpc: '2.0', id, error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } });

	function readBody(req) {
		return new Promise((resolve, reject) => {
			const chunks = [];
			let size = 0;
			req.on('data', (c) => {
				size += c.length;
				if (size <= MAX_BODY) chunks.push(c);
				else reject(new RpcError(ERR.request, 'Request is too large', 413));
			});
			req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
			req.on('error', reject);
		});
	}

	async function onRequest(req, res) {
		const send = (status, body, headers = {}) => {
			if (res.writableEnded || res.destroyed) return;
			res.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
			res.end(body === undefined ? undefined : JSON.stringify(body));
		};
		const refuse = (status, text, headers) => send(status, { jsonrpc: '2.0', error: { code: -32000, message: text } }, headers);
		if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host).toLowerCase())) return refuse(403, 'Wrong Host header');
		// Своих страниц по этому адресу нет, так что сайт с таким Origin появиться не может, а некоторые программы его ставят
		if (req.headers.origin !== undefined && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) return refuse(403, 'Requests from web pages are not allowed');
		if (req.url.split('?')[0] !== '/mcp') return refuse(404, 'Not found');
		const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
		if (!m || !opts.key() || !same(m[1], opts.key())) return refuse(401, 'Access key required: Authorization: Bearer <key from Problet settings>', { 'WWW-Authenticate': 'Bearer' });
		if (req.method !== 'POST') return refuse(405, 'Only POST', { Allow: 'POST' });
		if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return refuse(415, 'Content-Type must be application/json');
		// Клиент закрыл соединение, не дождавшись ответа, — это отмена запроса
		const ctl = new AbortController();
		res.on('close', () => ctl.abort());
		let msg;
		try {
			msg = JSON.parse(await readBody(req));
		} catch (e) {
			const err = e instanceof RpcError ? e : new RpcError(ERR.parse, 'Request body is not JSON', 400);
			return send(err.status, errorBody(null, err), { Connection: 'close' });
		}
		if (Array.isArray(msg)) {
			// Пачки сообщений были только в 2025-03-26
			if (!msg.length || msg.length > 50 || msg.some((x) => isModern(isObject(x) ? x : {}, req.headers))) return send(400, errorBody(null, new RpcError(ERR.request, 'Batches are not supported')));
			const out = [];
			for (const x of msg) {
				const r = await handleOne(x, req.headers, ctl.signal);
				if (r.body) out.push(r.body);
			}
			return out.length ? send(200, out) : send(202);
		}
		const r = await handleOne(msg, req.headers, ctl.signal);
		send(r.status, r.body);
	}

	function stop() {
		if (!server) return;
		const s = server;
		server = null;
		s.close();
		s.closeAllConnections();
	}

	function start(wanted) {
		stop();
		return new Promise((resolve, reject) => {
			const s = http.createServer((req, res) => {
				onRequest(req, res).catch((e) => {
					opts.log('mcp', e);
					res.destroy();
				});
			});
			server = s;
			s.once('error', (e) => {
				if (server === s) server = null;
				reject(e);
			});
			s.listen(wanted, '127.0.0.1', () => {
				port = s.address().port;
				s.on('error', (e) => opts.log('mcp', e));
				resolve(port);
			});
		});
	}

	return { start, stop, dropClients: () => server && server.closeAllConnections() };
}

module.exports = { create, argsError, SUPPORTED };
