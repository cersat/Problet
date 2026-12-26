// Привязка сайтов к контейнерам: { 'mail.example.com': id контейнера }. Адрес действует и на поддомены, из нескольких побеждает самый точный
const LIMIT = 500;

// «https://www.Mail.Example.com/inbox» → «mail.example.com»; '' — не адрес сайта
function cleanHost(raw) {
	const s = String(raw || '').trim();
	if (!s || /\s/.test(s)) return '';
	try {
		const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'http://' + s);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
		const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
		return host.length <= 253 && !host.includes('*') ? host : '';
	} catch (e) {
		return '';
	}
}

// ids — существующие контейнеры: привязка к удалённому пропадает. strict — кривой адрес не отбрасывается, а называется в ошибке
function clean(raw, ids, strict) {
	const out = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [site, id] of Object.entries(raw)) {
		if (!ids.includes(id)) continue;
		const host = cleanHost(site);
		if (!host && strict) throw new Error('Некорректный адрес сайта: ' + String(site).slice(0, 100));
		if (!host) continue;
		if (Object.keys(out).length >= LIMIT) {
			if (strict) throw new Error('Слишком много привязанных сайтов');
			break;
		}
		out[host] = id;
	}
	return out;
}

// Какая запись действует для адреса: { site, id } или null. У IP-адресов поддоменов нет
function match(map, url) {
	if (!/^https?:/i.test(url || '')) return null;
	let host = cleanHost(url);
	if (Object.hasOwn(map, host)) return { site: host, id: map[host] };
	if (/^[\d.]+$/.test(host) || host.startsWith('[')) return null;
	for (let dot = host.indexOf('.'); dot > 0; dot = host.indexOf('.')) {
		host = host.slice(dot + 1);
		if (Object.hasOwn(map, host)) return { site: host, id: map[host] };
	}
	return null;
}

module.exports = { cleanHost, clean, match };
