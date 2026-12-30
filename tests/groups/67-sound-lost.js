// Звук, который не открылся с первого раза: сервер звука был недоступен, Chromium ушёл в пустой вывод. Problet сам открывает настоящий,
// страница при этом не перезагружается, а вкладка, которую заглушил человек, остаётся заглушённой
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { waitFor } = require('../lib/browser');
const env = require('../lib/env');

module.exports = {
	title: 'Звук возвращается после сбоя сервера звука',
	gui: true,
	async run(t) {
		if (!env.has('pulseaudio') || !env.has('pactl')) t.skip('нет pulseaudio');
		const sock = path.join(t.dir, 'pulse.sock');
		const vars = { ...t.env, HOME: t.dir, PULSE_SERVER: 'unix:' + sock };
		let server = null;
		const up = async () => {
			server = spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '-L', 'module-null-sink', '-L', 'module-native-protocol-unix auth-anonymous=1 socket=' + sock], { env: vars, stdio: 'ignore' });
			await waitFor(() => spawnSync('pactl', ['info'], { env: vars }).status === 0, 5000);
		};
		const streams = () => spawnSync('pactl', ['list', 'short', 'sink-inputs'], { env: vars, encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;
		// Секунда звука по кругу через <audio>: так играют YouTube и Twitch
		const beep = `(async () => {
			const n = 48000;
			const v = new DataView(new ArrayBuffer(44 + n * 2));
			[0x52494646, 0, 0x57415645, 0x666d7420].forEach((x, i) => v.setUint32(i * 4, x));
			v.setUint32(4, 36 + n * 2, true);
			v.setUint32(16, 16, true);
			[1, 1].forEach((x, i) => v.setUint16(20 + i * 2, x, true));
			v.setUint32(24, n, true);
			v.setUint32(28, n * 2, true);
			[2, 16].forEach((x, i) => v.setUint16(32 + i * 2, x, true));
			v.setUint32(36, 0x64617461);
			v.setUint32(40, n * 2, true);
			for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, 8000 * Math.sin(i / 20), true);
			window.alive = new Audio(URL.createObjectURL(new Blob([v], { type: 'audio/wav' })));
			alive.loop = true;
			await alive.play();
		})()`;
		const open = async (b, q) => {
			await b.newTab(t.server.base + '/a?' + q, 1200);
			const p = await b.page((u) => u.includes('/a?' + q));
			await p.ev(beep);
			return p;
		};
		try {
			await up();
			const b = await t.browser({ env: vars });
			// Звуковой процесс поднялся при живом сервере, потом всё закрыто и сервер пропал
			const first = await open(b, 'first');
			t.check('звук доходит до системы', await waitFor(() => streams() === 1, 6000), streams());
			await first.ev('location.reload()');
			await t.sleep(11000);
			server.kill();
			await t.sleep(500);
			const lost = await open(b, 'lost');
			await up();
			await t.sleep(1000);
			t.check('сбой воспроизведён: сервер вернулся, а звука в системе нет', streams() === 0, streams());
			const quiet = await open(b, 'quiet');
			await waitFor(() => b.tb.ev(`!!document.querySelector('#tabs .tab.active .audio')`), 5000);
			await b.tb.ev(`document.querySelector('#tabs .tab.active .audio').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
			t.check('звук вернулся сам', await waitFor(() => streams() > 0, 25000), streams());
			t.check('страница не перезагружалась', await lost.ev('!!window.alive && !alive.paused'));
			await t.sleep(1000);
			const icon = await b.tb.ev(`[...document.querySelectorAll('#tabs .tab .audio')].map((x) => x.classList.contains('muted'))`);
			t.check('заглушённая человеком вкладка осталась заглушённой, остальные нет', icon.filter(Boolean).length === 1 && icon.length === 2, icon);
			for (const p of [first, lost, quiet]) p.close();
		} finally {
			if (server) server.kill();
		}
	},
};
