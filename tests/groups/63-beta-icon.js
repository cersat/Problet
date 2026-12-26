// Иконка бета-версии: у окна и в ярлыках Linux она с надписью beta, а когда сборка становится stable — обычная
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { has } = require('../lib/env');
const desktop = require('../../desktop');

const root = path.join(__dirname, '..', '..');
const version = require('../../package.json').version;
const series = version.split('.').slice(0, 2).map(Number);
const png = (name) => fs.readFileSync(path.join(root, name));

module.exports = {
	title: 'Иконка бета-версии: окно и ярлыки',
	gui: true,
	async run(t) {
		if (process.platform !== 'linux') t.skip('ярлыки проверяются только на Linux');
		const home = path.join(t.dir, 'home');
		const apps = path.join(home, '.local', 'share', 'applications');
		const icons = path.join(home, '.local', 'share', 'icons');
		const iconOf = (name) => /^Icon=(.*)$/m.exec(fs.readFileSync(path.join(apps, name), 'utf8'))[1];

		// Смена иконки в готовых ярлыках: свои меняются, чужой путь остаётся
		desktop.writeLauncher('/tmp/x.AppImage', path.join(root, 'icon.png'), home, path.join(home, 'ud'));
		t.check('ярлык stable: обычная иконка', iconOf('problet.desktop') === path.join(icons, 'problet.png') && !fs.existsSync(path.join(icons, 'problet-beta.png')));
		fs.writeFileSync(path.join(apps, 'problet-files.desktop'), '[Desktop Entry]\nName=Problet: проводник\nIcon=/opt/my.png\n');
		desktop.setLauncherIcon(path.join(root, 'icon-beta.png'), home);
		t.check('ярлык стал бетой: иконка с надписью и под другим именем', iconOf('problet.desktop') === path.join(icons, 'problet-beta.png') && fs.readFileSync(path.join(icons, 'problet-beta.png')).equals(png('icon-beta.png')), iconOf('problet.desktop'));
		t.check('своя иконка пользователя в ярлыке не меняется', iconOf('problet-files.desktop') === '/opt/my.png');
		fs.writeFileSync(path.join(apps, 'problet-files.desktop'), '[Desktop Entry]\nName=Problet: проводник\nIcon=' + path.join(icons, 'problet.png') + '\n');

		// Живой браузер: бета это или stable, видно по кешу проверки обновлений
		const start = async (stable) => {
			const dir = path.join(t.dir, 'profile');
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, 'update-cache.json'), JSON.stringify({ appVersion: version, changelog: '', stableSeries: stable, stableVersion: '', betaVersion: version }));
			// Проверка обновлений через 4 секунды сама уточнит серию, поэтому адрес релиза — заглушка: серия остаётся из кеша
			return t.browser({ keep: true, env: { ...t.env, HOME: home, APPIMAGE: '/tmp/x.AppImage', PROBLET_UPDATE_URL: t.server.base + '/нет' } });
		};
		// Оранжевая надпись в иконке окна: её цвет в обычной иконке не встречается
		const orange = (b) => {
			const out = spawnSync('xprop', ['-len', '8000000', '-id', b.winId(), '-notype', '32c', '_NET_WM_ICON'], { env: b.env, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
			let n = 0;
			for (const m of out.matchAll(/\d{6,}/g)) {
				const v = Number(m[0]);
				if (((v >> 16) & 255) > 240 && ((v >> 8) & 255) > 130 && ((v >> 8) & 255) < 180 && (v & 255) < 40) n++;
			}
			return n;
		};
		const b1 = await start([series[0] - 1, 9]);
		t.check('бета: оба ярлыка с бета-иконкой', iconOf('problet.desktop') === path.join(icons, 'problet-beta.png') && iconOf('problet-files.desktop') === path.join(icons, 'problet-beta.png'), [iconOf('problet.desktop'), iconOf('problet-files.desktop')]);
		if (has('xprop')) t.check('бета: иконка окна с оранжевой надписью', orange(b1) > 100, orange(b1));
		await b1.quit();
		const b2 = await start(series);
		t.check('stable: ярлыки вернулись к обычной иконке, файл беты убран', iconOf('problet.desktop') === path.join(icons, 'problet.png') && iconOf('problet-files.desktop') === path.join(icons, 'problet.png') && !fs.existsSync(path.join(icons, 'problet-beta.png')), [iconOf('problet.desktop'), iconOf('problet-files.desktop')]);
		if (has('xprop')) t.check('stable: иконка окна обычная', orange(b2) === 0, orange(b2));
	},
};
