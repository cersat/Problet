// Страница состояния Tor: подключение, откуда взят tor, порт SOCKS; во вкладке Tor сама открывает адрес, ради которого ждали
const $ = (id) => document.getElementById(id);
const target = new URLSearchParams(location.search).get('u') || '';
const SOURCES = { bundled: 'Встроенный в Problet', system: 'Установлен в системе', custom: 'Путь из настроек', service: 'Уже запущенная служба Tor' };
let last = null;

$('logo').innerHTML = PROBLET_ICONS.icon('tor', { size: 36 });

function cell(label, value) {
	const c = document.createElement('div');
	c.className = 'cell';
	const l = document.createElement('span');
	l.textContent = label;
	const v = document.createElement('b');
	v.textContent = value;
	c.append(l, v);
	return c;
}

function stateText(st) {
	if (st.state === 'ready') return 'Tor подключён';
	if (st.state === 'starting') return 'Подключаюсь к Tor: ' + st.progress + '%';
	if (st.state === 'error' && st.error === 'notfound') return 'Tor не найден';
	if (st.state === 'error') return 'Tor не запустился';
	return 'Tor выключен';
}

function render(st) {
	last = st;
	const s = $('state');
	s.textContent = stateText(st);
	s.className = 'state' + (st.state === 'ready' ? ' ok' : st.state === 'error' ? ' bad' : '');
	$('bar').classList.toggle('hidden', st.state !== 'starting');
	$('fill').style.width = (st.progress || 0) + '%';
	$('target').classList.toggle('hidden', !target || !st.here || st.state === 'ready');
	$('target').textContent = target ? 'Когда Tor подключится, откроется: ' + target : '';
	const help = $('help');
	help.classList.toggle('hidden', st.state !== 'error');
	if (st.state !== 'error') help.textContent = '';
	else if (st.error === 'notfound') help.textContent = 'Problet не нашёл программу tor: в этой сборке её нет, в системе тоже. Установи Tor (в Linux — пакет tor) или укажи путь к файлу tor в настройках, раздел Tor.';
	else help.textContent = 'Ошибка: ' + (st.error || '') + '. Если в сети блокируют Tor, без мостов он не подключится.';
	const grid = $('grid');
	grid.textContent = '';
	if (st.source) grid.append(cell('Откуда tor', SOURCES[st.source] || st.source));
	if (st.file) grid.append(cell('Файл', st.file));
	if (st.port) grid.append(cell('Порт SOCKS', '127.0.0.1:' + st.port));
	if (st.summary && st.state === 'starting') grid.append(cell('Сейчас', st.summary));
	grid.append(cell('Вкладок Tor', String(st.tabs)));
	$('start').classList.toggle('hidden', !st.here || st.state === 'ready' || st.state === 'starting');
	$('start').textContent = st.state === 'error' ? 'Повторить' : 'Подключиться';
	$('restart').classList.toggle('hidden', !st.here || st.state !== 'ready');
	$('open').classList.toggle('hidden', !!st.here);
	$('check').classList.toggle('hidden', !st.here || st.state !== 'ready');
}

async function refresh() {
	render(await problet.torState());
}

$('start').addEventListener('click', async () => render({ ...(await problet.torStart()), here: true }));
$('restart').addEventListener('click', async () => render({ ...(await problet.torRestart()), here: true }));
$('open').addEventListener('click', () => problet.torOpen(target));
problet.onChange((kinds) => {
	if (kinds.includes('tor') || kinds.includes('all')) refresh();
});
refresh();
