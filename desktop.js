const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// AppImage монтирует себя через FUSE 2. Если библиотеки нет (в новых Ubuntu и Mint её по умолчанию нет), образ не запустится: «Cannot mount AppImage»
function hasFuse() {
	if (!fs.existsSync('/dev/fuse')) return false;
	for (const bin of ['ldconfig', '/sbin/ldconfig', '/usr/sbin/ldconfig']) {
		try {
			return /libfuse\.so\.2/.test(execFileSync(bin, ['-p'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }));
		} catch (e) { /* пробуем следующий путь */ }
	}
	return false;
}

// Где работающий Problet принимает ссылки из системы: файл с его номером процесса и папка, в которую кладут адреса
function inboxPaths(userData) {
	return { pidFile: path.join(userData, 'running.pid'), inbox: path.join(userData, 'inbox') };
}

const sq = (t) => "'" + String(t).replace(/'/g, "'\\''") + "'";

// Ярлык запускает этот скрипт, а не AppImage: если Problet уже запущен, адрес просто передаётся ему (образ при этом не трогается),
// если нет — запускается образ, при необходимости без FUSE
function launcherScript(appImage, userData) {
	const { pidFile, inbox } = inboxPaths(userData);
	return [
		'#!/bin/sh',
		'# Создан Problet: передаёт ссылку запущенному браузеру или запускает его',
		'pid=$(cat ' + sq(pidFile) + ' 2>/dev/null)',
		'if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && tr \'\\0\' \' \' < "/proc/$pid/cmdline" 2>/dev/null | grep -qi problet; then',
		'	f=' + sq(inbox) + '/$(date +%s%N)-$$',
		'	printf \'%s\\n\' "$1" > "$f.tmp" && mv "$f.tmp" "$f" && exit 0',
		'fi',
		(hasFuse() ? '' : 'APPIMAGE_EXTRACT_AND_RUN=1 ; export APPIMAGE_EXTRACT_AND_RUN\n') + 'exec ' + sq(appImage) + ' "$@"',
		'',
	].join('\n');
}

// Скрипт open.sh, через который запускают Problet ярлыки (и браузера, и веб-приложений); переписывается, только если изменился
function writeOpenScript(appImage, userData, home) {
	const bin = path.join(home, '.local', 'share', 'problet');
	fs.mkdirSync(bin, { recursive: true });
	const script = path.join(bin, 'open.sh');
	const text = launcherScript(appImage, userData);
	let same = false;
	try { same = fs.readFileSync(script, 'utf8') === text; } catch (e) { /* ещё не создан */ }
	if (!same) fs.writeFileSync(script, text);
	fs.chmodSync(script, 0o755);
	return script;
}

// Кладёт иконку для ярлыков в папку пользователя и возвращает её путь. У беты своё имя файла: рабочий стол запоминает картинку по имени
// и не заметил бы подмены. problet.png есть всегда: на него по имени ссылаются ярлыки веб-приложений без своего значка
function putIcon(iconSource, home) {
	const icons = path.join(home, '.local', 'share', 'icons');
	const normal = path.join(icons, 'problet.png');
	const beta = path.join(icons, 'problet-beta.png');
	const isBeta = path.basename(iconSource) === 'icon-beta.png';
	fs.mkdirSync(icons, { recursive: true });
	fs.copyFileSync(path.join(__dirname, 'icon.png'), normal);
	if (isBeta) fs.copyFileSync(iconSource, beta);
	else fs.rmSync(beta, { force: true });
	return isBeta ? beta : normal;
}

// Меняет иконку в уже записанных ярлыках браузера и проводника: сборка стала бетой или stable. Чужую иконку не трогает
function setLauncherIcon(iconSource, home) {
	const ours = path.join(home, '.local', 'share', 'icons', 'problet');
	const line = new RegExp('^Icon=' + ours.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(-beta)?\\.png$', 'm');
	const files = ['problet.desktop', 'problet-files.desktop'].map((f) => path.join(home, '.local', 'share', 'applications', f)).filter((f) => fs.existsSync(f) && line.test(fs.readFileSync(f, 'utf8')));
	if (!files.length) return;
	const icon = putIcon(iconSource, home);
	for (const f of files) {
		const text = fs.readFileSync(f, 'utf8');
		const next = text.replace(line, () => 'Icon=' + icon);
		if (next !== text) fs.writeFileSync(f, next);
	}
}

// Ярлык для AppImage: в меню приложений он сам не появляется, а без ярлыка система не может назначить браузер по умолчанию
function writeLauncher(appImage, iconSource, home, userData) {
	const apps = path.join(home, '.local', 'share', 'applications');
	const bin = path.join(home, '.local', 'share', 'problet');
	fs.mkdirSync(apps, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	const icon = putIcon(iconSource, home);
	const script = writeOpenScript(appImage, userData, home);
	const exec = '"' + script.replace(/(["`$\\])/g, '\\$1') + '"';
	const file = path.join(apps, 'problet.desktop');
	fs.writeFileSync(file, [
		'[Desktop Entry]', 'Type=Application', 'Name=Problet', 'GenericName=Веб-браузер', 'Comment=Браузер Problet',
		'Exec=' + exec + ' %U', 'Icon=' + icon, 'Terminal=false', 'Categories=Network;WebBrowser;',
		'MimeType=text/html;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;' + PMD_MIME + ';', 'StartupWMClass=problet', '',
	].join('\n'));
	fs.chmodSync(file, 0o755);
	registerPmd(home);
	return { apps, file };
}

// Файлы .pmd (свой лист блокнота) всегда открываются в Problet: свой тип файла и Problet как программа по умолчанию для него
const PMD_MIME = 'application/x-problet-pmd';
const PMD_XML = '<?xml version="1.0" encoding="UTF-8"?>\n<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">\n\t<mime-type type="' + PMD_MIME + '">\n\t\t<comment>Problet notepad document</comment>\n\t\t<comment xml:lang="ru">Документ блокнота Problet</comment>\n\t\t<glob pattern="*.pmd"/>\n\t</mime-type>\n</mime-info>\n';
function registerPmd(home) {
	try {
		const root = path.join(home, '.local', 'share', 'mime');
		const xml = path.join(root, 'packages', 'problet-pmd.xml');
		let same = false;
		try { same = fs.readFileSync(xml, 'utf8') === PMD_XML; } catch (e) { /* ещё не записан */ }
		if (!same) {
			fs.mkdirSync(path.dirname(xml), { recursive: true });
			fs.writeFileSync(xml, PMD_XML);
			execFileSync('update-mime-database', [root], { stdio: 'ignore', timeout: 8000 });
		}
		const cur = execFileSync('xdg-mime', ['query', 'default', PMD_MIME], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
		if (cur !== 'problet.desktop') execFileSync('xdg-mime', ['default', 'problet.desktop', PMD_MIME], { stdio: 'ignore', timeout: 5000 });
	} catch (e) { /* без этих программ ярлык всё равно работает, просто .pmd система откроет сама */ }
}

// Работающий Problet: записывает свой номер процесса и забирает адреса, которые кладёт в папку ярлык
function startInbox(userData, onUrl, onCli) {
	const { pidFile, inbox } = inboxPaths(userData);
	fs.mkdirSync(inbox, { recursive: true });
	for (const f of fs.readdirSync(inbox)) fs.rmSync(path.join(inbox, f), { force: true });
	fs.writeFileSync(pidFile, String(process.pid));
	const drain = () => {
		let files;
		try { files = fs.readdirSync(inbox).filter((f) => !f.endsWith('.tmp')).sort(); } catch (e) { return; }
		for (const f of files) {
			const p = path.join(inbox, f);
			let text;
			try { text = fs.readFileSync(p, 'utf8'); fs.rmSync(p, { force: true }); } catch (e) { continue; }
			// Ключи от команды problet: --problet-cli, папка, где её запустили, и аргументы, разделённые нулевыми байтами
			if (text.startsWith('--problet-cli\0')) {
				const parts = text.split('\0').slice(1, -1);
				if (onCli && parts.length) onCli(parts.slice(1), parts[0]);
				continue;
			}
			onUrl(text.trim());
		}
	};
	try { fs.watch(inbox, drain); } catch (e) { /* без наблюдения ссылки не придут, но браузер работает */ }
	process.on('exit', () => {
		try { if (fs.readFileSync(pidFile, 'utf8') === String(process.pid)) fs.rmSync(pidFile, { force: true }); } catch (e) { /* уже убран */ }
	});
	drain();
}

// Ключи --focus, --terminal-folder и --terminal скрипт отдаёт уже открытому браузеру сам, через папку inbox (её разбирает startInbox):
// так они срабатывают сразу, без запуска второй копии программы (а AppImage без FUSE распаковывался бы каждый раз заново)
function fastPath(userData) {
	const { pidFile, inbox } = inboxPaths(userData);
	return [
		'case " $* " in *" --user-data-dir"*|*" --headless "*) ;; *)',
		'	for a in "$@"; do',
		'		case "$a" in --focus|--terminal|--terminal=*|--terminal-folder|--terminal-folder=*)',
		'			pid=$(cat ' + sq(pidFile) + ' 2>/dev/null)',
		'			if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && tr \'\\0\' \' \' < "/proc/$pid/cmdline" 2>/dev/null | grep -qi problet; then',
		'				f=' + sq(inbox) + '/$(date +%s%N)-$$',
		'				{ printf \'%s\\0\' --problet-cli "$PWD"; printf \'%s\\0\' "$@"; } > "$f.tmp" && mv "$f.tmp" "$f" && exit 0',
		'			fi',
		'			break;;',
		'		esac',
		'	done;;',
		'esac',
	].join('\n');
}

// Команда problet в терминале: запускает этот же Problet и передаёт ей все аргументы без изменений, как прямой вызов программы,
// и ждёт, пока браузер закроется. problet --detach — запустить в фоне и сразу вернуться, ничего не печатая (это делает boot.js).
// Linux: скрипт ~/.local/bin/problet; Windows: problet.cmd в папке, которая добавляется в PATH пользователя
function installCommand(exePath, home, platform = process.platform, env = process.env, userData = '') {
	if (platform === 'linux') {
		const dir = path.join(home, '.local', 'bin');
		const file = path.join(dir, 'problet');
		const text = [
			'#!/bin/sh',
			'# Создан Problet: запускает браузер со всеми переданными аргументами',
			...(userData ? [fastPath(userData)] : []),
			(hasFuse() || !env.APPIMAGE ? '' : 'APPIMAGE_EXTRACT_AND_RUN=1 ; export APPIMAGE_EXTRACT_AND_RUN\n') + 'exec ' + sq(exePath) + ' "$@"',
			'',
		].join('\n');
		let same = false;
		try { same = fs.readFileSync(file, 'utf8') === text; } catch (e) { /* ещё не создан */ }
		if (!same) {
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(file, text);
		}
		fs.chmodSync(file, 0o755);
		return { file, dir };
	}
	if (platform === 'win32') {
		const dir = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Problet', 'bin');
		const file = path.join(dir, 'problet.cmd');
		// start /wait: команда ждёт, пока браузер закроется (с --detach Problet сам уходит в фон и выходит сразу)
		const text = '@echo off\r\nstart "" /wait "' + exePath + '" %*\r\n';
		let same = false;
		try { same = fs.readFileSync(file, 'utf8') === text; } catch (e) { /* ещё не создан */ }
		if (!same) {
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(file, text);
		}
		// PATH пользователя: дописываем папку один раз, остальное в нём не трогаем
		const script = "$d='" + dir.replace(/'/g, "''") + "';$p=[Environment]::GetEnvironmentVariable('Path','User');if(-not $p){$p=''};if(($p -split ';') -notcontains $d){[Environment]::SetEnvironmentVariable('Path',($p.TrimEnd(';')+';'+$d).TrimStart(';'),'User')}";
		try { execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000, stdio: 'ignore', windowsHide: true }); } catch (e) { /* команда останется доступна по полному пути */ }
		return { file, dir };
	}
	return null;
}

module.exports = { putIcon, setLauncherIcon, writeLauncher, writeOpenScript, startInbox, hasFuse, installCommand };
