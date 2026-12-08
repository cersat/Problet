// Веб-установщики: Linux (скрипт, он же внутри AppImage) заменяет себя настоящим браузером и запускает его, выбирает поток по имени файла;
// Windows (портативный exe на C#, собирается mcs и запускается под mono) скачивает zip, распаковывает рядом, кладёт portable.txt и запускает
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const envLib = require('../lib/env');

const run = (cmd, args, opts) => new Promise((resolve) => {
	const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
	let out = '';
	p.stdout.on('data', (d) => { out += d; });
	p.stderr.on('data', (d) => { out += d; });
	p.on('close', (code) => resolve({ code, out }));
});

module.exports = {
	title: 'Веб-установщики Linux и Windows',
	gui: true,
	async run(t) {
		const root = envLib.root;
		const hits = [];
		const fakeBrowser = '#!/bin/sh\necho "started" > "$(dirname "$0")/ran.txt"\n';
		// Поддельный zip с портативной сборкой: Problet.exe и файл рядом (zip собирает python, он есть везде, где есть тесты)
		const zip = path.join(t.dir, 'fake.zip');
		spawnSync('python3', ['-c', 'import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],"w")\nz.writestr("Problet.exe","#!/bin/sh\\necho started > \\"$(dirname \\"$0\\")/ran.txt\\"\\n")\nz.writestr("resources/app.txt","x")\nz.close()', zip]);
		const srv = http.createServer((q, r) => {
			hits.push(q.url);
			if (/^\/download\/(stable|beta)$/.test(q.url)) return r.end(JSON.stringify({ version: '1.0.0', files: [{ name: 'Problet-1.0.0-linux-x86_64-web.AppImage' }, { name: 'Problet-1.0.0-linux-x86_64.AppImage' }, { name: 'Problet-1.0.0-linux-arm64.AppImage' }, { name: 'Problet-1.0.0-win-x64.zip' }] }, null, '\t'));
			if (q.url.endsWith('/Problet-1.0.0-linux-x86_64.AppImage') || q.url.endsWith('/Problet-1.0.0-linux-arm64.AppImage')) return r.end(fakeBrowser);
			if (q.url.endsWith('/Problet-1.0.0-win-x64.zip')) {
				const b = fs.readFileSync(zip);
				r.writeHead(200, { 'Content-Length': b.length });
				return r.end(b);
			}
			r.statusCode = 404;
			return r.end('no');
		});
		await new Promise((res) => srv.listen(0, '127.0.0.1', res));
		const site = 'http://127.0.0.1:' + srv.address().port;
		try {
			if (process.platform === 'linux') {
				const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
				for (const [name, channel] of [['Problet-web-linux.sh', 'stable'], ['Problet-1.0.0-linux-' + arch + '-web-beta.AppImage', 'beta']]) {
					const dir = path.join(t.dir, 'lin-' + channel);
					fs.mkdirSync(dir, { recursive: true });
					fs.copyFileSync(path.join(root, 'installers', 'Problet-web-linux.sh'), path.join(dir, name));
					fs.chmodSync(path.join(dir, name), 0o755);
					hits.length = 0;
					// APPIMAGE задан как у настоящего AppImage: файл установщика определяется по нему, а $0 может указывать куда угодно
					const env = { ...process.env, PROBLET_SITE: site, ...(name.endsWith('.AppImage') ? { APPIMAGE: path.join(dir, name) } : {}) };
					const r = await run('bash', [path.join(dir, name)], { env, cwd: dir });
					await t.sleep(500);
					const target = path.join(dir, 'Problet.AppImage');
					t.check('Linux, поток ' + channel + ': скачан браузер и запущен', r.code === 0 && fs.existsSync(target) && fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8').trim() === 'started', r);
					t.check('Linux, поток ' + channel + ': файл исполняемый, установщик исчез, запрос ушёл в нужный поток', (fs.statSync(target).mode & 0o100) !== 0 && !fs.existsSync(path.join(dir, name)) && hits[0] === '/download/' + channel && hits[1] === '/download/' + channel + '/Problet-1.0.0-linux-' + arch + '.AppImage', hits);
				}
			}
			if (!envLib.has('mcs') || !envLib.has('mono')) {
				console.log('  (веб-установщик Windows не проверен: нет mcs или mono)');
				return;
			}
			const exe = path.join(t.dir, 'Problet-web-portable.exe');
			const build = spawnSync('mcs', ['-langversion:5', '-target:winexe', '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.IO.Compression.dll', '-r:System.IO.Compression.FileSystem.dll', '-out:' + exe, path.join(root, 'installers', 'windows', 'WebPortable.cs')], { encoding: 'utf8' });
			t.check('веб-установщик Windows собирается по правилам C# 5 (csc из .NET Framework 4 понимает только их)', build.status === 0 && fs.existsSync(exe) && fs.statSync(exe).size < 100000, build.stdout + build.stderr);
			const display = await envLib.ensureDisplay();
			const dir = path.join(t.dir, 'win');
			fs.mkdirSync(dir, { recursive: true });
			const mine = path.join(dir, 'Problet-web-portable.exe');
			fs.copyFileSync(exe, mine);
			hits.length = 0;
			const env = { ...process.env, DISPLAY: display, PROBLET_SITE: site };
			// Первый запуск скачивает и распаковывает; запуск самого браузера на Linux не удаётся (в zip нет права на исполнение), поэтому ждём файлы
			const first = spawn('mono', [mine], { env, cwd: dir, stdio: 'ignore' });
			await envLib.sleep(1000);
			const ok = await new Promise((res) => {
				const t0 = Date.now();
				const timer = setInterval(() => {
					if (fs.existsSync(path.join(dir, 'Problet', 'portable.txt')) || Date.now() - t0 > 30000) {
						clearInterval(timer);
						res(fs.existsSync(path.join(dir, 'Problet', 'portable.txt')));
					}
				}, 300);
			});
			first.kill();
			t.check('Windows: zip скачан, распакован в папку Problet рядом, рядом с браузером лежит portable.txt', ok && fs.existsSync(path.join(dir, 'Problet', 'Problet.exe')) && fs.existsSync(path.join(dir, 'Problet', 'resources', 'app.txt')) && !fs.existsSync(path.join(dir, 'Problet.part')), fs.readdirSync(dir));
			t.check('Windows: сайт спрошен про поток stable и скачан именно zip', hits[0] === '/download/stable' && hits[1] === '/download/stable/Problet-1.0.0-win-x64.zip', hits);
			// Папка уже есть: сеть не нужна, браузер просто запускается
			fs.chmodSync(path.join(dir, 'Problet', 'Problet.exe'), 0o755);
			hits.length = 0;
			const again = spawn('mono', [mine], { env, cwd: dir, stdio: 'ignore' });
			await envLib.sleep(3000);
			again.kill();
			t.check('Windows: при готовой папке Problet браузер запускается без скачивания', fs.existsSync(path.join(dir, 'Problet', 'ran.txt')) && hits.length === 0, hits);
		} finally {
			srv.close();
			spawnSync('pkill', ['-f', 'Problet-web-portable.exe']);
		}
	},
};
