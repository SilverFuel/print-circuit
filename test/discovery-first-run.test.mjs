import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { discover } from '../lan.mjs';
import { Monitor } from '../monitor.mjs';
import { parseStudio } from '../studio.mjs';

test('first launch with Studio using UDP 2021 discovers a known printer and remembers it after login', t => {
  const dir = mkdtempSync(join(os.tmpdir(), 'print-circuit-discovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const addressFile = join(dir, 'addresses.local.json');
  const serial = '00M000000000001', ip = '192.168.77.40';
  const profile = JSON.stringify({ access_code: { [serial]: 'TEST0001' } });
  const sockets = [], requests = [], sessions = [];
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.mock.method(os, 'networkInterfaces', () => ({
    en0: [{ address: '192.168.77.2', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
  }));
  t.mock.method(dgram, 'createSocket', () => {
    const socket = Object.assign(new EventEmitter(), {
      bind(port, address, ready) {
        this.port = port;
        if (port === 2021) this.emit('error', Object.assign(Error('Busy'), { code: 'EADDRINUSE' }));
        else ready();
      },
      addMembership() {},
      setMulticastInterface() {},
      setMulticastTTL() {},
      setBroadcast() {},
      send(payload, port, host, callback) {
        requests.push({ socket: this, payload: payload.toString(), port, host });
        callback?.(null, payload.length);
      },
      close() { this.closed = true; }
    });
    sockets.push(socket);
    return socket;
  });

  function launch() {
    const monitor = new Monitor({ rows: parseStudio(profile), addressFile, ca: 'test' }, {
      discover,
      subscribe(session) {
        sessions.push(session);
        session.onStatus('connecting', '');
        return () => {};
      }
    });
    t.after(() => monitor.stop());
    monitor.start();
    return monitor;
  }

  const first = launch();
  assert.ok(sockets.some(s => s.port === 2021));
  const query = requests.find(r => r.port === 2021 && r.host === '239.255.255.250');
  assert.ok(query, 'Studio owns 2021 but a temporary port can still send a discovery request');
  assert.equal(query.socket.port, 0);
  assert.match(query.payload, /^M-SEARCH \* HTTP\/1\.1\r\n/);
  assert.ok(!query.payload.includes(serial) && !query.payload.includes('TEST0001'));
  const check = () => first.snapshot().connectionCheck;
  assert.match(check().lines.join(' '), /UDP 2021 busy.*UDP 1990 listening.*Requests sent 2/);
  assert.equal(check().rows[0].state, 'No address yet');
  const conflict = ['HTTP/1.1 200 OK','ST: urn:bambulab-com:device:3dprinter:1',
    'USN: '+serial, 'Location: 192.168.77.111', '', ''].join('\r\n');
  query.socket.emit('message',Buffer.from(conflict),{address:ip});
  assert.match(check().rows[0].detail, /conflicting addresses/);
  assert.match(check().lines.join(' '), /address conflicts 1/);
  assert.ok(!JSON.stringify(check()).includes(serial));

  function reply(usn, address) {
    const data = ['HTTP/1.1 200 OK', 'ST: urn:bambulab-com:device:3dprinter:1',
      'Location: ' + address, 'USN: ' + usn, 'DevName.bambu.com: East bench', '', ''].join('\r\n');
    query.socket.emit('message', Buffer.from(data), { address, port: 2021 });
  }
  reply('00M000000000002', '192.168.77.41');
  assert.equal(sessions.length, 0);
  assert.match(check().lines.join(' '), /Outside Studio list 1/);
  reply(serial, ip);
  assert.deepEqual(sessions.map(s => [s.serial, s.ip]), [[serial, ip]]);
  assert.equal(existsSync(addressFile), false);
  assert.equal(first.snapshot().devices[0].foundIP, undefined);
  sessions[0].onStatus('connected', '');
  assert.match(check().rows[0].detail,/Direct reply/);
  assert.deepEqual(check().counts,{saved:0,rediscovered:1,studio:0,fixed:0,other:0});
  assert.ok(!JSON.stringify(check()).includes(ip));
  const { id, foundIP } = first.snapshot().devices[0];
  assert.equal(foundIP, ip);
  assert.deepEqual(JSON.parse(readFileSync(addressFile, 'utf8')), { [id]: { ip, name: 'East bench' } });
  assert.ok(sockets.every(s => s.closed));
  assert.equal(first.snapshot().warning, '');
  const socketCount = sockets.length;
  t.mock.timers.tick(60000);
  assert.equal(sockets.length, socketCount);
  first.stop();

  const second = launch();
  assert.match(second.snapshot().connectionCheck.rows[0].detail,/Remembered address/);
  assert.equal(second.snapshot().connectionCheck.counts.saved,0);
  sessions[1].onStatus('connected','');
  assert.deepEqual(second.snapshot().connectionCheck.counts,{saved:1,rediscovered:0,studio:0,fixed:0,other:0});
  assert.equal(sockets.length, socketCount, 'restart should try the verified address first');
  assert.deepEqual(sessions.map(s => [s.serial, s.ip]), [[serial, ip], [serial, ip]]);
});
