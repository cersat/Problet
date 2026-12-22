// Ключи запуска problet --focus, --terminal-folder <папка> и --terminal <команда>.
// Разбор нужен и при первом запуске, и когда аргументы передаёт второй запуск или команда problet через папку inbox
const path = require('path');

// Аргумент для командной строки оболочки: problet --terminal ls -la — несколько слов склеиваются в одну команду
function quoteArg(a, platform) {
	if (platform === 'win32') return /[\s"&|<>^]/.test(a) ? '"' + a.replace(/"/g, '""') + '"' : a;
	return /^[\w@%+=:,./-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'";
}

// args — аргументы без пути к программе. folder — null, если папку не назвали; command — '' без команды.
// rest — всё остальное (среди этого адрес, который надо открыть): значения ключей сюда не попадают
function parse(args, platform = process.platform) {
	const out = { focus: false, terminal: false, folder: null, command: '', rest: [] };
	const list = (Array.isArray(args) ? args : []).map(String);
	for (let i = 0; i < list.length; i++) {
		const a = list[i];
		const eq = a.startsWith('--') ? a.indexOf('=') : -1;
		const key = eq > 0 ? a.slice(0, eq) : a;
		const val = eq > 0 ? a.slice(eq + 1) : undefined;
		if (a === '--focus') out.focus = true;
		else if (key === '--terminal-folder') {
			out.terminal = true;
			if (val !== undefined) out.folder = val;
			else if (i + 1 < list.length) out.folder = list[++i];
		} else if (key === '--terminal') {
			out.terminal = true;
			if (val !== undefined) out.command = val;
			else {
				// Всё после --terminal — команда: в кавычках одним аргументом или несколькими словами
				const tail = list.slice(i + 1);
				out.command = tail.length === 1 ? tail[0] : tail.map((x) => quoteArg(x, platform)).join(' ');
				break;
			}
		} else out.rest.push(a);
	}
	out.command = out.command.trim();
	return out;
}

// Папка терминала: относительный путь и «.» считаются от папки, где запустили команду problet
function folderOf(req, cwd, home) {
	const base = typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : home;
	return req.folder ? path.resolve(base, req.folder) : base;
}

module.exports = { parse, folderOf, quoteArg };
