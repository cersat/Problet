// Скриншот области: поверх страницы лежит её снимок, мышью выделяется кусок. Вырезается он здесь, по точкам снимка:
// так размер верный при любом масштабе экрана и интерфейса
const img = document.getElementById('page');
const box = document.getElementById('box');
const sizeEl = document.getElementById('size');
const tip = document.getElementById('tip');
const MIN = 4; // меньше — это щелчок, а не выделение

let from = null;
let rect = null;
let done = false;

const point = (e) => ({ x: Math.min(Math.max(0, e.clientX), innerWidth), y: Math.min(Math.max(0, e.clientY), innerHeight) });

// Выделение в точках снимка
function pixels() {
	const kx = img.naturalWidth / img.clientWidth;
	const ky = img.naturalHeight / img.clientHeight;
	const x = Math.round(rect.x * kx);
	const y = Math.round(rect.y * ky);
	return { x, y, w: Math.round((rect.x + rect.w) * kx) - x, h: Math.round((rect.y + rect.h) * ky) - y };
}

function draw() {
	const on = !!rect;
	document.body.classList.toggle('selecting', on);
	box.hidden = sizeEl.hidden = !on;
	tip.hidden = on;
	if (!on) return;
	Object.assign(box.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
	const p = pixels();
	sizeEl.textContent = p.w + ' × ' + p.h;
	const below = rect.y + rect.h + 6;
	sizeEl.style.left = Math.min(rect.x, innerWidth - sizeEl.offsetWidth - 4) + 'px';
	sizeEl.style.top = (below + sizeEl.offsetHeight < innerHeight ? below : Math.max(4, rect.y + rect.h - sizeEl.offsetHeight - 6)) + 'px';
}

addEventListener('pointerdown', (e) => {
	if (done) return;
	if (e.button !== 0) return problet.cancel();
	from = point(e);
	document.documentElement.setPointerCapture(e.pointerId); // мышь может уйти за край страницы, не отпуская кнопку
});

addEventListener('pointermove', (e) => {
	if (!from || done) return;
	const p = point(e);
	const r = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
	rect = r.w >= MIN && r.h >= MIN ? r : null;
	draw();
});

addEventListener('pointerup', async () => {
	if (!from || done) return;
	from = null;
	if (!rect) return;
	done = true;
	const p = pixels();
	const canvas = new OffscreenCanvas(p.w, p.h);
	canvas.getContext('2d').drawImage(img, p.x, p.y, p.w, p.h, 0, 0, p.w, p.h);
	const blob = await canvas.convertToBlob({ type: 'image/png' });
	problet.done(await blob.arrayBuffer());
});
problet.onCopied(() => {
	tip.textContent = 'Скопировано в буфер';
	tip.hidden = false;
});

addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
	if (e.key === 'Escape') problet.cancel();
});
// Переключились в другое окно или нажали на панель браузера: выделение отменяется
addEventListener('blur', () => {
	if (!done) problet.cancel();
});

img.addEventListener('load', () => problet.ready()); // не decode(): в ещё не показанном слое он не заканчивается
problet.onImage((png) => {
	img.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
});
