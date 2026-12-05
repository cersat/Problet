// Терминал Problet (страница problet://terminal): запуск оболочки и обмен данными со страницей.
// Linux и macOS: оболочка получает настоящий псевдотерминал через python3 (модуль pty), поэтому работают цвета, полноэкранные программы и изменение размера.
// Без python3, а также в Windows оболочка запускается обычными каналами: без псевдотерминала доступен только построчный ввод.
const { spawn, spawnSync } = require('child_process');
const { StringDecoder } = require('string_decoder');
const os = require('os');
const fs = require('fs');
const path = require('path');

const MAX_SESSIONS = 20;

// Посредник: создаёт псевдотерминал, запускает в нём оболочку и пересылает байты. Размер приходит строками «R колонки строки» по четвёртому каналу
const PTY_HOST = `
import os, pty, sys, select, struct, fcntl, termios
shell, cols, rows = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
pid, fd = pty.fork()
if pid == 0:
    os.environ['TERM'] = 'xterm-256color'
    os.environ['COLORTERM'] = 'truecolor'
    os.execvp(shell, [shell, '-i'])
def size(c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
size(cols, rows)
ctl = b''
code = 0
while True:
    try:
        ready = select.select([0, fd, 3], [], [])[0]
    except InterruptedError:
        continue
    if fd in ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b''
        if not data:
            break
        os.write(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            break
        os.write(fd, data)
    if 3 in ready:
        data = os.read(3, 4096)
        if not data:
            break
        ctl += data
        while b'\\n' in ctl:
            line, ctl = ctl.split(b'\\n', 1)
            p = line.split()
            if len(p) == 3 and p[0] == b'R':
                size(int(p[1]), int(p[2]))
try:
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
except Exception:
    pass
sys.exit(code if code >= 0 else 128 - code)
`;

let python;
function findPython() {
	if (python !== undefined) return python;
	python = '';
	if (process.platform === 'win32') return python;
	for (const bin of ['python3']) {
		const r = spawnSync(bin, ['-c', 'import pty, termios, os; os.waitstatus_to_exitcode'], { timeout: 5000 });
		if (r.status === 0) python = bin;
	}
	return python;
}

function shellOf() {
	if (process.platform === 'win32') return process.env.COMSPEC || 'cmd.exe';
	const sh = process.env.SHELL;
	return sh && fs.existsSync(sh) ? sh : fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
}

module.exports = function (m) {
	const sessions = new Map(); // id -> { proc, ctl, sender, pty }
	let nextId = 1;

	const guard = (e) => {
		m.guard(e);
		if (!/^problet:\/\/terminal([/?#]|$)/.test(m.senderPageUrl(e))) throw new Error('Доступ запрещён');
	};
	const handle = (channel, fn) => require('electron').ipcMain.handle(channel, (e, ...args) => {
		guard(e);
		return fn(e, ...args);
	});

	const drop = (id) => {
		const s = sessions.get(id);
		if (!s) return;
		sessions.delete(id);
		try {
			s.proc.kill('SIGHUP');
		} catch (e) { /* уже завершился */ }
	};

	const emit = (s, channel, ...args) => {
		try {
			if (s.sender.isDestroyed()) {
				const id = [...sessions].find(([, x]) => x === s);
				if (id) drop(id[0]); // вкладку закрыли, не завершив оболочку
				return;
			}
			s.sender.send(channel, ...args);
		} catch (e) { /* страницы уже нет */ }
	};

	handle('term:start', (e, opts) => {
		if (sessions.size >= MAX_SESSIONS) throw new Error('Слишком много открытых терминалов');
		const o = opts && typeof opts === 'object' ? opts : {};
		const cols = Math.min(500, Math.max(10, Math.round(Number(o.cols)) || 80));
		const rows = Math.min(200, Math.max(2, Math.round(Number(o.rows)) || 24));
		let cwd = typeof o.cwd === 'string' && path.isAbsolute(o.cwd) ? o.cwd : os.homedir();
		try {
			if (!fs.statSync(cwd).isDirectory()) cwd = os.homedir();
		} catch (err) {
			cwd = os.homedir();
		}
		const sender = m.senderTab(e) ? m.senderTab(e).view.webContents : e.sender;
		const py = findPython();
		const shell = shellOf();
		const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
		const id = nextId++;
		let proc;
		if (py) proc = spawn(py, ['-c', PTY_HOST, shell, String(cols), String(rows)], { cwd, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
		else proc = spawn(shell, process.platform === 'win32' ? [] : ['-i'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
		const s = { proc, sender, pty: !!py };
		sessions.set(id, s);
		const dec = new StringDecoder('utf8');
		const out = (buf) => {
			const text = dec.write(buf);
			if (text) emit(s, 'term:data', id, text);
		};
		proc.stdout.on('data', out);
		if (proc.stderr) proc.stderr.on('data', out);
		proc.on('error', (err) => {
			sessions.delete(id);
			emit(s, 'term:data', id, '\r\n' + String(err.message || err) + '\r\n');
			emit(s, 'term:exit', id, -1);
		});
		proc.on('close', (code) => {
			if (!sessions.has(id)) return; // закрыли сами
			sessions.delete(id);
			emit(s, 'term:exit', id, code == null ? -1 : code);
		});
		return { id, pty: !!py, shell: path.basename(shell), cwd };
	});

	handle('term:write', (_e, id, text) => {
		const s = sessions.get(id);
		if (!s || typeof text !== 'string' || text.length > 1 << 20) return;
		try {
			s.proc.stdin.write(text);
		} catch (err) { /* оболочка закрылась */ }
	});

	handle('term:resize', (_e, id, cols, rows) => {
		const s = sessions.get(id);
		const c = Math.round(Number(cols));
		const r = Math.round(Number(rows));
		if (!s || !s.pty || !(c >= 10 && c <= 500 && r >= 2 && r <= 200)) return;
		try {
			s.proc.stdio[3].write('R ' + c + ' ' + r + '\n');
		} catch (err) { /* оболочка закрылась */ }
	});

	handle('term:kill', (_e, id) => drop(id));

	require('electron').app.on('before-quit', () => {
		for (const id of [...sessions.keys()]) drop(id);
	});
	return { drop, sessions };
};
