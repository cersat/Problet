// Терминал Problet (страница problet://terminal): запуск оболочки в настоящем псевдотерминале и обмен данными со страницей.
// Псевдотерминал даёт node-pty: ConPTY в Windows, openpty в Linux и macOS. Режим ввода (строка или символ), цвета, полноэкранные программы
// и размер окна работают так же, как в обычном терминале: режим выбирает сама программа.
const os = require('os');
const fs = require('fs');
const path = require('path');

const MAX_SESSIONS = 20;

let ptyLib;
function loadPty() {
	if (!ptyLib) ptyLib = require('@lydell/node-pty');
	return ptyLib;
}

function shellOf() {
	if (process.platform === 'win32') return process.env.COMSPEC || 'cmd.exe';
	const sh = process.env.SHELL;
	return sh && fs.existsSync(sh) ? sh : fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
}

module.exports = function (m) {
	const sessions = new Map(); // id -> { proc, sender }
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
			s.proc.kill();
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
		const asked = typeof o.cwd === 'string' && path.isAbsolute(o.cwd) ? o.cwd : '';
		let cwd = asked || os.homedir();
		try {
			if (!fs.statSync(cwd).isDirectory()) cwd = os.homedir();
		} catch (err) {
			cwd = os.homedir();
		}
		const missing = asked && cwd !== asked ? asked : ''; // такой папки нет: терминал открыт в домашней
		// Команда от problet --terminal: забирается один раз по номеру из адреса. Если папки нет, команда не запускается — не в той папке она может навредить
		const command = typeof o.run === 'string' && o.run ? m.takeTermCommand(o.run) : '';
		const sender = m.senderTab(e) ? m.senderTab(e).view.webContents : e.sender;
		const shell = shellOf();
		const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
		const id = nextId++;
		let proc;
		try {
			proc = loadPty().spawn(shell, process.platform === 'win32' ? [] : ['-i'], { name: 'xterm-256color', cols, rows, cwd, env });
		} catch (err) {
			throw new Error('Не удалось запустить терминал: ' + String(err.message || err));
		}
		const s = { proc, sender };
		sessions.set(id, s);
		proc.onData((text) => emit(s, 'term:data', id, text));
		if (command && !missing) {
			// Команда печатается в оболочку, когда та выведет приглашение и затихнет: иначе набранное раньше времени показывается дважды
			let quiet = null;
			let sent = false;
			const fire = () => {
				if (sent) return;
				sent = true;
				clearTimeout(quiet);
				clearTimeout(limit);
				sub.dispose();
				try {
					proc.write(command + '\r');
				} catch (err) { /* оболочка закрылась */ }
			};
			const limit = setTimeout(fire, 3000);
			const sub = proc.onData(() => {
				clearTimeout(quiet);
				quiet = setTimeout(fire, 150);
			});
		}
		proc.onExit(({ exitCode }) => {
			if (!sessions.has(id)) return; // закрыли сами
			sessions.delete(id);
			emit(s, 'term:exit', id, exitCode == null ? -1 : exitCode);
		});
		return { id, shell: path.basename(shell), cwd, missing, skipped: !!(command && missing) };
	});

	handle('term:write', (_e, id, text) => {
		const s = sessions.get(id);
		if (!s || typeof text !== 'string' || text.length > 1 << 20) return;
		try {
			s.proc.write(text);
		} catch (err) { /* оболочка закрылась */ }
	});

	handle('term:resize', (_e, id, cols, rows) => {
		const s = sessions.get(id);
		const c = Math.round(Number(cols));
		const r = Math.round(Number(rows));
		if (!s || !(c >= 10 && c <= 500 && r >= 2 && r <= 200)) return;
		try {
			s.proc.resize(c, r);
		} catch (err) { /* оболочка закрылась */ }
	});

	handle('term:kill', (_e, id) => drop(id));

	require('electron').app.on('before-quit', () => {
		for (const id of [...sessions.keys()]) drop(id);
	});
	return { drop, sessions };
};
