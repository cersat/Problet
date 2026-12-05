const $ = (id) => document.getElementById(id);
const fields = [...document.querySelectorAll('textarea[data-key]')];

function showStatus(st) {
	const box = $('lists-status');
	box.textContent = '';
	for (const l of st.lists) {
		const row = document.createElement('div');
		const name = document.createElement('span');
		name.textContent = l.url;
		name.translate = false;
		const state = document.createElement('small');
		if (l.error) state.textContent = 'Не скачался: ' + l.error;
		else if (!l.updated) state.textContent = 'Ещё не скачан';
		else state.textContent = 'Доменов: ' + l.domains + ', правил скрытия: ' + l.hide + ', пропущено строк: ' + l.skipped + ', обновлён ' + new Date(l.updated).toLocaleString();
		row.append(name, document.createElement('br'), state);
		box.append(row);
	}
}

const status = () => problet.adlistsStatus().then(showStatus).catch(() => {});

problet.getSettings().then((r) => {
	for (const f of fields) f.value = r.settings[f.dataset.key] || '';
	return status();
}).catch((e) => { $('note').textContent = String(e.message || e); });

async function save() {
	try {
		const patch = {};
		for (const f of fields) patch[f.dataset.key] = f.value;
		const r = await problet.setSettings(patch);
		for (const f of fields) f.value = r[f.dataset.key];
		const n = r.customBlock.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
		$('note').textContent = 'Сохранено, строк в своём списке: ' + n;
		setTimeout(status, 1500);
	} catch (e) {
		$('note').textContent = String(e.message || e);
	}
}

$('save').addEventListener('click', save);
$('update').addEventListener('click', async () => {
	$('update').disabled = true;
	$('note').textContent = 'Скачиваю…';
	try {
		await save();
		showStatus(await problet.adlistsUpdate());
		$('note').textContent = 'Готово';
	} catch (e) {
		$('note').textContent = String(e.message || e);
	} finally {
		$('update').disabled = false;
	}
});
for (const f of fields) {
	f.addEventListener('keydown', (e) => {
		if ((e.ctrlKey || e.metaKey) && e.key === 's') {
			e.preventDefault();
			save();
		}
	});
}
