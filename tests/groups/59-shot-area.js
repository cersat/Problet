// Скриншот области: выделение мышью поверх снимка страницы, картинка в буфере обмена нужного размера и с нужным местом, отмена
module.exports = {
	title: 'Скриншот области в буфер обмена',
	gui: true,
	async run(t) {
		const base = t.server.base;
		for (const scale of [1, 2]) {
			const b = await t.browser({ profile: 'x' + scale, args: ['--force-device-scale-factor=' + scale], settings: { customButtons: [{ id: 'cb:shotarea1', name: 'Кусок', type: 'action', value: 'shotArea' }] } });
			const at = 'масштаб экрана ×' + scale + ': ';
			const open = async () => {
				await b.activate();
				await b.tb.ev(`problet.customButton('cb:shotarea1')`);
				const pg = await b.page((u) => u.endsWith('/shot.html'), 6000);
				await t.waitFor(() => pg.ev(`document.visibilityState === 'visible' && document.getElementById('page').naturalWidth > 0`), 5000);
				await t.sleep(300);
				return pg;
			};
			const mouse = (pg, type, x, y, button = 'left') => pg.send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : button === 'right' ? 2 : 1, clickCount: 1 });
			const drag = async (pg, x1, y1, x2, y2) => {
				await mouse(pg, 'mousePressed', x1, y1);
				await mouse(pg, 'mouseMoved', (x1 + x2) / 2, (y1 + y2) / 2);
				await mouse(pg, 'mouseMoved', x2, y2);
			};
			const isOpen = async () => (await b.targets()).some((x) => x.url.endsWith('/shot.html'));
			// Картинка из буфера обмена: размер и цвета в нескольких точках (доли ширины и высоты)
			const clip = (points) => b.fe(`(async () => {
				const items = await w.navigator.clipboard.read();
				const it = items.find((x) => x.types.includes('image/png'));
				if (!it) return null;
				const bmp = await w.createImageBitmap(await it.getType('image/png'));
				const c = new w.OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
				c.drawImage(bmp, 0, 0);
				return { w: bmp.width, h: bmp.height, px: ${JSON.stringify(points)}.map(([x, y]) => [...c.getImageData(Math.floor(x * bmp.width), Math.floor(y * bmp.height), 1, 1).data].slice(0, 3).join()) };
			})()`);
			const readClip = async (points) => {
				await b.newTab('problet://history/', 800);
				await b.activate();
				return t.waitFor(() => clip(points), 5000);
			};

			await b.newTab(base + '/colors', 1500);
			let pg = await open();
			await drag(pg, 160, 180, 40, 20); // снизу вверх и справа налево тоже можно
			const label = await pg.ev(`document.getElementById('size').textContent`);
			t.check(at + 'подпись размера в точках экрана', label === 120 * scale + ' × ' + 160 * scale, label);
			await mouse(pg, 'mouseReleased', 40, 20);
			t.check(at + 'после выделения сообщение «Скопировано в буфер»', (await t.waitFor(() => pg.ev(`document.getElementById('tip').hidden ? '' : document.getElementById('tip').textContent`), 3000, 50)) === 'Скопировано в буфер');
			await t.waitFor(async () => !(await isOpen()), 4000);
			t.check(at + 'слой закрылся сам', !(await isOpen()));
			const got = await readClip([[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]);
			t.check(at + 'в буфере картинка нужного размера с нужным куском', got && got.w === 120 * scale && got.h === 160 * scale && got.px.join('|') === '255,0,0|0,255,0|0,0,255|0,0,0', got);

			// Внутренняя страница браузера снимается так же
			await b.go('problet://calc/', 1200);
			pg = await open();
			await drag(pg, 10, 10, 110, 60);
			await mouse(pg, 'mouseReleased', 110, 60);
			await t.waitFor(async () => !(await isOpen()), 4000);
			const inner = await readClip([[0.5, 0.5]]);
			t.check(at + 'внутренняя страница тоже снимается', inner && inner.w === 100 * scale && inner.h === 50 * scale, inner);

			if (scale > 1) continue;
			// Отмена: Esc, правая кнопка, переход на другую вкладку. Буфер обмена при этом не меняется
			await b.go(base + '/colors', 1200);
			pg = await open();
			await mouse(pg, 'mousePressed', 50, 50);
			await mouse(pg, 'mouseReleased', 50, 50);
			await t.sleep(300);
			t.check('простой щелчок ничего не копирует, можно выделять дальше', await isOpen() && (await pg.ev(`document.getElementById('box').hidden`)));
			await pg.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
			await t.waitFor(async () => !(await isOpen()), 3000);
			t.check('Esc отменяет', !(await isOpen()));
			pg = await open();
			await mouse(pg, 'mousePressed', 50, 50, 'right');
			await t.waitFor(async () => !(await isOpen()), 3000);
			t.check('правая кнопка отменяет', !(await isOpen()));
			await open();
			await b.tb.ev(`problet.newTab()`);
			await t.waitFor(async () => !(await isOpen()), 3000);
			t.check('переход на другую вкладку отменяет', !(await isOpen()));
			const same = await readClip([[0.5, 0.5]]);
			t.check('отмена не трогает буфер обмена', same && same.w === 100 && same.h === 50, same);
			t.check('без ошибок в консоли', b.errors.length === 0, b.errors.slice(0, 5));
		}
	},
};
