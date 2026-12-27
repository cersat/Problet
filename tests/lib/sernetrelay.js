// Ретранслятор SerNet для проверок: клиентская сторона протокола (WebSocket и кадры Get, Data, End, Error, Push).
// files(путь) → Buffer | { code } | { cut: Buffer } | { endless: true } | null (нет файла); имена, кроме names, получают отказ до WebSocket
const crypto = require('crypto');
const http = require('http');

const ws = (op, data, fin = true) => {
	const n = data.length;
	const head = n < 126 ? Buffer.from([0, n]) : n < 65536 ? Buffer.from([0, 126, n >> 8, n & 255]) : Buffer.from([0, 127, 0, 0, 0, 0, 0, n >> 16, (n >> 8) & 255, n & 255]);
	head[0] = (fin ? 0x80 : 0) | op;
	return Buffer.concat([head, data]);
};
const frame = (type, id, data = Buffer.alloc(0)) => {
	const head = Buffer.alloc(5);
	head[0] = type;
	head.writeUInt32BE(id, 1);
	return Buffer.concat([head, data]);
};

function start(names, files) {
	const log = { gets: [], names: [], open: 0, most: 0, total: 0, endless: 0, pongs: 0, busy: 0 };
	const socks = new Set();
	const srv = http.createServer();
	srv.on('upgrade', (req, s) => {
		s.on('error', () => {});
		const name = new URL(req.url, 'http://x').searchParams.get('name');
		log.names.push(name);
		if (!names.includes(name)) return s.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n21: нет такого имени\n');
		log.total++;
		log.most = Math.max(log.most, ++log.open);
		socks.add(s);
		s.on('close', () => {
			log.open--;
			socks.delete(s);
		});
		const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
		const send = (f) => s.write(ws(2, f));
		const answer = async (id, file) => {
			log.gets.push(name + file);
			await new Promise((r) => setTimeout(r, 30));
			const r = files(file, name, log);
			if (!r) return send(frame(6, id, Buffer.from([0x22])));
			if (r.code) return send(frame(6, id, Buffer.from([r.code])));
			if (r.endless) {
				const chunk = frame(4, id, Buffer.alloc(65536, 97));
				while (!s.destroyed) {
					log.endless++;
					if (!send(chunk)) await new Promise((go) => { s.once('drain', go); s.once('close', go); });
				}
				return;
			}
			send(frame(9, 0, Buffer.from('сообщение сервера')));
			const data = r.cut || r;
			for (let i = 0; i < data.length; i += 65536) {
				// Каждый кусок — двумя частями с ping между ними: по WebSocket так можно
				const f = frame(4, id, data.subarray(i, i + 65536));
				s.write(ws(2, f.subarray(0, 3), false));
				s.write(ws(9, Buffer.from('пинг')));
				s.write(ws(0, f.subarray(3)));
			}
			if (r.cut) return s.end();
			send(frame(5, id));
		};
		let buf = Buffer.alloc(0);
		s.on('data', (d) => {
			buf = Buffer.concat([buf, d]);
			for (;;) {
				if (buf.length < 6) return;
				if (!(buf[1] & 0x80)) return s.destroy(); // клиент обязан маскировать
				const long = (buf[1] & 127) === 126;
				const at = long ? 4 : 2;
				const len = long ? buf.readUInt16BE(2) : buf[1] & 127;
				if (buf.length < at + 4 + len) return;
				const mask = buf.subarray(at, at + 4);
				const data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i & 3]);
				const op = buf[0] & 15;
				buf = buf.subarray(at + 4 + len);
				if (op === 10 && data.toString() === 'пинг') log.pongs++;
				if (op === 2 && data[0] === 3) answer(data.readUInt32BE(1), data.subarray(5).toString());
			}
		});
	});
	return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, url: 'http://127.0.0.1:' + srv.address().port, log, drop: () => socks.forEach((s) => s.destroy()), close: () => { socks.forEach((s) => s.destroy()); srv.close(); } })));
}

module.exports = { start };
