// IPC: пространства (переключение, создание, свойства, удаление)
const store = require('./store');

// m — доступ к общему состоянию main.js (см. объект m в main.js)
module.exports = function (m) {
	m.handle('spaces:state', () => m.spacesState());
	m.handle('spaces:switch', (id) => m.switchSpace(String(id)));
	m.handle('spaces:add', (name) => {
		if (m.spaces.length >= store.SPACES_LIMIT) throw new Error('Слишком много пространств');
		const clean = m.cleanSpaceName(name) || 'Пространство ' + (m.spaces.length + 1);
		const space = { id: 's' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), name: clean };
		m.spaces.push(space);
		m.switchSpace(space.id);
		m.spacesChanged();
		return space.id;
	});
	m.handle('spaces:set-flag', (id, flag, on) => {
		const space = m.spaces.find((x) => x.id === String(id));
		if (!space || m.spaces.length <= 1 || (flag !== 'incognito' && flag !== 'local')) return;
		if (on) space[flag] = true;
		else delete space[flag];
		m.spacesChanged();
	});
	m.handle('spaces:rename', (id, name) => {
		const space = m.spaces.find((x) => x.id === String(id));
		const clean = m.cleanSpaceName(name);
		if (!space || !clean) return;
		space.name = clean;
		m.spacesChanged();
	});
	m.handle('spaces:remove', (id) => {
		id = String(id);
		if (m.spaces.length <= 1 || !m.spaces.some((x) => x.id === id)) return; // последнее пространство удалить нельзя
		const wasCurrent = m.currentSpace === id;
		const rest = m.spaces.filter((x) => x.id !== id);
		const heir = (rest.find((x) => x.id === store.DEFAULT_SPACE) || rest[0]).id;
		for (const t of m.tabs) if (t.space === id) t.space = heir; // вкладки удалённого пространства уходят в основное, а если его нет — в первое из оставшихся
		m.spaces = rest;
		delete m.spaceActive[id];
		if (wasCurrent && m.settings().spacesMerged) m.currentSpace = heir;
		else if (wasCurrent) {
			m.currentSpace = null;
			const list = m.tabs.filter((t) => t.space === heir);
			if (list.length) m.activateTab(list[list.length - 1].id);
			else m.currentSpace = heir;
		}
		m.spacesChanged();
	});
	m.handle('spaces:open-applet', () => m.openSpacesApplet());
	m.handle('panel:close', () => m.closePanel());

	return {  };
};
