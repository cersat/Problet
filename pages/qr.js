// Окошко QR-кода: код адреса открытой вкладки. Код рисует сам браузер (qrcode.js), адрес никуда не уходит
const $ = (id) => document.getElementById(id);

problet.qrGet().then((r) => {
	$('url').textContent = r.url || '';
	$('url').title = r.url || '';
	if (r.error) {
		$('err').textContent = r.error;
		$('err').hidden = false;
		document.querySelector('.hint').hidden = true;
		return;
	}
	$('img').src = 'data:image/svg+xml;base64,' + btoa(r.svg);
	$('code').hidden = false;
}).catch(() => problet.panelClose());

addEventListener('keydown', (e) => {
	if (e.key === 'Escape') problet.panelClose();
});
