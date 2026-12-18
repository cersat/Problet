// Поддельный tor для проверок: читает DataDirectory из параметров, пишет pid и все запрошенные через SOCKS5 адреса
// в эту папку, печатает строки журнала как tor. Любое имя (в том числе .onion) ведёт на 127.0.0.1 с тем же портом
const fs = require('fs');
const net = require('net');
const path = require('path');

const args = process.argv.slice(2);
const dataDir = args[args.indexOf('DataDirectory') + 1];
const delay = Number('__DELAY__') || 0;
fs.writeFileSync(path.join(dataDir, 'fake.pid'), String(process.pid));
const log = (line) => fs.appendFileSync(path.join(dataDir, 'fake-requests.log'), line + '\n');
const say = (text) => process.stdout.write('Dec 15 12:00:00.000 [notice] ' + text + '\n');

const srv = net.createServer((c) => {
	c.on('error', () => {});
	let stage = 0;
	let buf = Buffer.alloc(0);
	c.on('data', function onData(d) {
		buf = Buffer.concat([buf, d]);
		if (stage === 0) {
			if (buf.length < 2 || buf.length < 2 + buf[1]) return;
			buf = buf.subarray(2 + buf[1]);
			c.write(Buffer.from([5, 0]));
			stage = 1;
		}
		if (stage === 1) {
			if (buf.length < 5) return;
			let host;
			let end;
			if (buf[3] === 3) {
				end = 5 + buf[4];
				if (buf.length < end + 2) return;
				host = buf.subarray(5, end).toString();
			} else if (buf[3] === 1) {
				end = 8;
				if (buf.length < end + 2) return;
				host = [...buf.subarray(4, 8)].join('.');
			} else {
				c.destroy();
				return;
			}
			const port = buf.readUInt16BE(end);
			log((buf[3] === 3 ? 'name ' : 'ip ') + host + ':' + port);
			const rest = buf.subarray(end + 2);
			stage = 2;
			c.removeListener('data', onData);
			const up = net.connect(port, '127.0.0.1', () => {
				c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
				if (rest.length) up.write(rest);
				c.pipe(up);
				up.pipe(c);
			});
			up.on('error', () => {
				c.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]));
			});
		}
	});
});
srv.listen(0, '127.0.0.1', () => {
	say('Tor 0.4.8.0 (fake) running on Linux');
	say('Opened Socks listener connection (ready) on 127.0.0.1:' + srv.address().port);
	say('Bootstrapped 0% (starting): Starting');
	say('Bootstrapped 14% (handshake): Handshaking with a relay');
	setTimeout(() => say('Bootstrapped 100% (done): Done'), delay);
});
