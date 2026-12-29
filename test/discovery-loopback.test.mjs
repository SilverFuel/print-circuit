import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import os from 'node:os';
import { EventEmitter, once } from 'node:events';
import { discover } from '../lan.mjs';

test('a busy discovery port recovers without interrupting the other listener', { timeout: 10000 }, async t => {
  const host = '127.0.0.1';
  const createSocket = dgram.createSocket;
  const blocker = createSocket('udp4');
  blocker.bind(0, host);
  await once(blocker, 'listening');
  const port = blocker.address().port;
  const attempts = [], errors = [], changes = new EventEmitter();
  let sends = 0;

  // Exercise native binding with the app's real socket options. Keep everything
  // on loopback and never join a multicast group or transmit a packet.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(os, 'networkInterfaces', () => ({}));
  t.mock.method(dgram, 'createSocket', options => {
    const socket = createSocket(options);
    const bind = socket.bind.bind(socket);
    socket.bind = (number, _address, ready) => {
      attempts.push({ number, socket });
      return bind(number === 2021 ? port : 0, host, ready);
    };
    socket.on('error', error => errors.push(error.code));
    socket.addMembership = () => {};
    socket.send = () => { sends++; };
    return socket;
  });
  const warning = once(changes, 'update');
  const stop = discover(assert.fail, (message, number) => changes.emit('update', message, number));
  t.after(() => {
    stop();
    try { blocker.close(); } catch { /* Already released. */ }
  });
  const healthy = attempts.find(a => a.number === 1990).socket;
  const [[message, number]] = await Promise.all([warning, once(healthy, 'listening')]);
  const address = healthy.address();
  // Windows can report EACCES for a port held exclusively by another socket.
  assert.ok(['EADDRINUSE', 'EACCES'].includes(errors[0]));
  assert.equal(number, 2021);
  assert.match(message, errors[0] === 'EACCES' ? /busy|access denied/i : /busy/i);

  await new Promise(resolve => blocker.close(resolve));
  const recovery = once(changes, 'update');
  t.mock.timers.tick(5000);
  assert.deepEqual(await recovery, ['', 2021]);
  assert.deepEqual(attempts.map(a => a.number), [2021, 1990, 2021]);
  assert.equal(attempts[2].socket.address().port, port);
  assert.deepEqual(healthy.address(), address);
  assert.equal(sends, 0);
});

test('a printer can reply to the temporary source port with both listeners busy', { timeout: 10000 }, async t => {
  const host = '127.0.0.1', device = '192.168.70.17';
  const create = dgram.createSocket;
  const printer = create('udp4');
  printer.bind(0, host);
  await once(printer, 'listening');
  t.after(() => printer.close());
  const busy = printer.address().port;
  t.mock.method(os, 'networkInterfaces', () => ({
    wifi: [{ address: '192.168.70.2', netmask: '255.255.255.0' }]
  }));
  // Redirect every bind and send to loopback. The OS picks the reply port
  // and delivers the real datagrams. Only the private LAN addresses are simulated.
  t.mock.method(dgram, 'createSocket', options => {
    const socket = create(options);
    const bind = socket.bind.bind(socket), send = socket.send.bind(socket);
    socket.bind = (port, _address, ready) => bind(port ? busy : 0, host, ready);
    socket.addMembership = () => {};
    socket.setMulticastInterface = () => {};
    socket.send = (data, _port, _group, cb) => send(data, busy, host, cb);
    socket.on('message', (_data, peer) => {
      assert.equal(peer.address, host);
      peer.address = device;
    });
    return socket;
  });
  const changes = new EventEmitter();
  const found = once(changes, 'found'), incoming = once(printer, 'message');
  const stop = discover(info => changes.emit('found', info), () => {}, () => true);
  t.after(stop);
  const [data, peer] = await incoming;
  assert.match(data.toString(), /^M-SEARCH /);
  assert.equal(peer.address, host);
  assert.notEqual(peer.port, busy);
  printer.send(['HTTP/1.1 200 OK', 'ST:urn:bambulab-com:device:3dprinter:1',
    'USN:TESTDEVICE00001', 'Location:' + device, '', ''].join('\r\n'), peer.port, host);
  const [info] = await found;
  assert.equal(info.ip, device);
  assert.equal(info.serial, 'TESTDEVICE00001');
});
