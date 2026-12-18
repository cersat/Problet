// Tor для вкладок Tor: запуск своего процесса tor (из сборки Problet или установленного в системе) с SOCKS-портом на 127.0.0.1,
// слежение за подключением к сети («Bootstrapped N%») и остановка. Если запустить нечего, подходит уже работающая служба Tor
// на 127.0.0.1:9050 (или 9150 у Tor Browser). Сами вкладки и их сессия — в main.js
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const EXE = process.platform === 'win32' ? 'tor.exe' : 'tor';
const SERVICE_PORTS = [9050, 9150];

// Где искать tor: своя сборка (resources/tor), папка tor-bin/<архитектура> рядом с кодом (запуск из исходников, кладёт tools/fetch-tor.js), затем PATH и обычные места
function candidates(custom) {
	const list = [];
	if (custom) list.push({ file: custom, source: 'custom' });
	if (process.resourcesPath) list.push({ file: path.join(process.resourcesPath, 'tor', EXE), source: 'bundled' });
	list.push({ file: path.join(__dirname, 'tor-bin', process.arch, EXE), source: 'bundled' });
	const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
	if (process.platform !== 'win32') dirs.push('/usr/bin', '/usr/sbin', '/usr/local/bin', '/usr/local/sbin', '/opt/homebrew/bin', '/opt/local/bin');
	for (const d of dirs) list.push({ file: path.join(d, EXE), source: 'system' });
	return list;
}

function findBinary(custom) {
	const seen = new Set();
	for (const c of candidates(custom)) {
		if (seen.has(c.file)) continue;
		seen.add(c.file);
		try {
			const st = fs.statSync(c.file);
			if (!st.isFile()) continue;
			if (process.platform !== 'win32') fs.accessSync(c.file, fs.constants.X_OK);
			return c;
		} catch (e) { /* нет такого файла или он не запускается */ }
	}
	return null;
}

// Отвечает ли на порту SOCKS5 без пароля (так отвечает служба Tor)
function probeSocks(port, host) {
	return new Promise((resolve) => {
		const s = net.connect(port, host || '127.0.0.1');
		const done = (ok) => {
			s.destroy();
			resolve(ok);
		};
		s.setTimeout(1500, () => done(false));
		s.on('error', () => done(false));
		s.on('connect', () => s.write(Buffer.from([5, 1, 0])));
		s.on('data', (d) => done(d.length >= 2 && d[0] === 5 && d[1] === 0));
	});
}

// Строка журнала tor → изменения состояния
function parseLine(line) {
	let m = /Bootstrapped (\d+)%(?: \(([^)]*)\))?:?\s*(.*)$/.exec(line);
	if (m) return { progress: Number(m[1]), tag: m[2] || '', summary: m[3] || '' };
	m = /Opened Socks listener (?:connection \(ready\) )?on (?:127\.0\.0\.1|\[?::1\]?):(\d+)/.exec(line) || /Socks listener listening on port (\d+)/.exec(line);
	if (m) return { port: Number(m[1]) };
	m = /\[(err|warn)\]\s*(.*)$/.exec(line);
	if (m) return { [m[1] === 'err' ? 'error' : 'warn']: m[2] };
	return null;
}

class Tor extends EventEmitter {
	constructor() {
		super();
		this.proc = null;
		this.status = { state: 'off', progress: 0, summary: '', source: '', file: '', port: 0, error: '' };
		this.starting = null;
	}

	set(patch) {
		this.status = { ...this.status, ...patch };
		this.emit('change', this.status);
	}

	get ready() {
		return this.status.state === 'ready' && this.status.port > 0;
	}

	// opts: { dataDir, customPath }. Возвращает промис, который выполнится, когда tor подключится к сети (или не сможет)
	start(opts) {
		if (this.ready) return Promise.resolve(this.status);
		if (this.starting) return this.starting;
		this.starting = this.run(opts || {}).finally(() => {
			this.starting = null;
		});
		return this.starting;
	}

	async run(opts) {
		this.set({ state: 'starting', progress: 0, summary: '', error: '', port: 0 });
		const bin = findBinary(opts.customPath);
		if (!bin) {
			for (const port of SERVICE_PORTS) {
				if (await probeSocks(port)) {
					this.set({ state: 'ready', progress: 100, source: 'service', file: '127.0.0.1:' + port, port });
					return this.status;
				}
			}
			this.set({ state: 'error', source: '', file: '', error: 'notfound' });
			return this.status;
		}
		const dataDir = opts.dataDir;
		fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
		try {
			fs.chmodSync(dataDir, 0o700); // tor отказывается работать с папкой, доступной другим
		} catch (e) { /* Windows */ }
		const torrc = path.join(dataDir, 'torrc');
		if (!fs.existsSync(torrc)) fs.writeFileSync(torrc, '# Настройки задаёт Problet при запуске\n');
		const args = ['-f', torrc, '--defaults-torrc', torrc, '--ignore-missing-torrc',
			'DataDirectory', dataDir, 'SocksPort', '127.0.0.1:auto', 'ClientOnly', '1', 'AvoidDiskWrites', '1',
			'Log', 'notice stdout', '__OwningControllerProcess', String(process.pid)];
		const dir = path.dirname(bin.file);
		for (const [opt, file] of [['GeoIPFile', 'geoip'], ['GeoIPv6File', 'geoip6']]) {
			if (fs.existsSync(path.join(dir, file))) args.push(opt, path.join(dir, file));
		}
		const env = { ...process.env };
		if (bin.source === 'bundled' && process.platform === 'linux') env.LD_LIBRARY_PATH = dir + (env.LD_LIBRARY_PATH ? ':' + env.LD_LIBRARY_PATH : '');
		this.set({ source: bin.source, file: bin.file });
		return new Promise((resolve) => {
			let proc;
			try {
				proc = spawn(bin.file, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
			} catch (e) {
				this.set({ state: 'error', error: String(e.message || e) });
				resolve(this.status);
				return;
			}
			this.proc = proc;
			let lastErr = '';
			let rest = '';
			let finished = false;
			const finish = () => {
				if (!finished) {
					finished = true;
					resolve(this.status);
				}
			};
			const onLine = (line) => {
				const r = parseLine(line);
				if (!r) return;
				if (r.error) lastErr = r.error;
				if (r.port) this.set({ port: r.port });
				if (r.progress !== undefined) {
					this.set({ progress: r.progress, summary: r.summary });
					if (r.progress >= 100 && this.status.port) {
						this.set({ state: 'ready' });
						finish();
					}
				}
			};
			const feed = (d) => {
				rest += d.toString('utf8');
				const lines = rest.split(/\r?\n/);
				rest = lines.pop();
				lines.forEach(onLine);
			};
			proc.stdout.on('data', feed);
			proc.stderr.on('data', feed);
			proc.on('error', (e) => {
				lastErr = String(e.message || e);
			});
			proc.on('exit', (code) => {
				if (this.proc === proc) this.proc = null;
				if (this.status.state !== 'off') this.set({ state: 'error', port: 0, error: lastErr || 'exit ' + code });
				finish();
			});
		});
	}

	stop() {
		const p = this.proc;
		this.proc = null;
		this.set({ state: 'off', progress: 0, summary: '', port: 0, error: '' });
		if (p) {
			try {
				p.kill();
			} catch (e) { /* уже завершился */ }
		}
	}
}

module.exports = { Tor, findBinary, probeSocks, parseLine, SERVICE_PORTS };
