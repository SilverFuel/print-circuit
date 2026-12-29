import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import os from 'node:os';
import tls from 'node:tls';
import { discover, subscribe } from '../lan.mjs';

const serial = 'TESTDEVICE00001';
const ip = '192.168.77.40';
const config = { ip, serial, ca: 'placeholder CA', code: 'NOTAREAL' };
const topic = `device/${serial}/report`;
const login = Buffer.from([0x20, 2, 0, 0]);
const ack = Buffer.from([0x90, 3, 0, 1, 0]);

test('passive discovery trusts only the private datagram source and valid announcements', t => {
  t.mock.method(os, 'networkInterfaces', () => ({}));
  const listeners = [], found = [], errors = [], sends = [];
  t.mock.method(dgram, 'createSocket', () => {
    const socket = Object.assign(new EventEmitter(), {
      bind(port, host, ready) { this.port = port; ready(); },
      addMembership(group, address) { this.group = group; this.address = address; },
      send(...args) { sends.push(args); },
      close() { this.closed = true; }
    });
    listeners.push(socket);
    return socket;
  });
  const stop = discover(value => found.push(value), error => errors.push(error));
  assert.deepEqual(listeners.map(s => s.port), [2021, 1990]);
  assert.ok(listeners.every(s => s.group === '239.255.255.250'));
  assert.ok(listeners.every(s => s.address === undefined));
  const packet = ['NOTIFY * HTTP/1.1', 'LOCATION: 10.0.0.99',
    'NT: urn:bambulab-com:device:3dprinter:1', 'USN: ' + serial,
    'DevName.bambu.com: <Bench>\u202e  2', 'devmodel.bambu.com: C12', ''].join('\r\n');
  const announce = (text, address = ip) => listeners[0].emit('message', Buffer.from(text), { address });
  for (const address of ['8.8.8.8', '127.0.0.1', '172.32.0.2', '::1', '10.0.0.999']) announce(packet, address);
  announce(packet.replace('NOTIFY', 'M-SEARCH'));
  announce(packet.replace(serial, 'INVALID/+/TOPIC'));
  announce(packet.replace('bambulab', 'other'));
  announce(packet + 'USN: SECOND');
  announce(packet + 'NTS: ssdp:byebye');
  announce(packet + 'x'.repeat(8192));
  assert.deepEqual(found, []);
  listeners[1].emit('error', new Error(serial));
  assert.equal(errors.length, 1);
  assert.ok(!errors[0].includes(serial));
  announce(packet);
  stop();
  stop();
  announce(packet);
  assert.deepEqual(found, [{ serial, ip, name: 'Bench 2', model: 'C12' }]);
  assert.ok(listeners.every(s => s.closed));
  assert.deepEqual(sends, []);
});

test('discovery retries group membership, isolates errors and cancels all retries on stop', t => {
  t.mock.method(os, 'networkInterfaces', () => { throw Error('Network is down'); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0, joins = 0;
  const sockets = [], warnings = [];
  t.mock.method(dgram, 'createSocket', () => {
    attempts++;
    if (attempts === 1) throw Object.assign(Error(serial), { code: 'EPERM' });
    const socket = Object.assign(new EventEmitter(), {
      bind(port, host, ready) { this.port = port; ready(); },
      addMembership() { if (++joins === 1) throw Error(serial); },
      close() { this.closed = true; },
      send() { assert.fail('No discovery requests'); }
    });
    sockets.push(socket);
    return socket;
  });
  const stop = discover(assert.fail, (message, port) => warnings.push({ message, port }));
  t.after(stop);
  assert.match(warnings[0].message, /denied|blocked/);
  assert.match(warnings[1].message, /broadcasts/);
  assert.ok(!JSON.stringify(warnings).includes(serial));
  t.mock.timers.tick(5000);
  assert.deepEqual(sockets.map(s => s.port), [1990, 2021]);
  assert.equal(joins, 3);
  assert.deepEqual(warnings.slice(2).map(w => w.message), ['', '']);
  assert.deepEqual(warnings.slice(2).map(w => w.port).sort(), [1990, 2021]);
  sockets[0].emit('error', Error(serial));
  sockets[0].emit('error', Error(serial));
  assert.equal(warnings.length, 5);
  stop();
  t.mock.timers.tick(60000);
  assert.equal(attempts, 3);
  assert.ok(sockets.every(s => s.closed));
});

test('one SSDP listener joins every private IPv4 interface and tolerates an unavailable adapter', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let online = false;
  const ethernet = '192.168.10.2', wifi = '10.1.2.3', tunnel = '172.16.0.2';
  const interfaces = t.mock.method(os, 'networkInterfaces', () => ({
    virtual: [{ address: '172.20.1.2', internal: true }, { address: '::1' }, { address: '8.8.8.8' }],
    wired: [{ address: ethernet }, { address: ethernet }],
    wireless: online ? [{ address: wifi }] : [],
    vpn: online ? [{ address: tunnel }] : []
  }));
  const bindings = [], joins = [], changes = [], sends = [];
  t.mock.method(dgram, 'createSocket', () => Object.assign(new EventEmitter(), {
    bind(port, host, ready) { bindings.push(port); this.port = port; ready(); },
    addMembership(group, address) {
      joins.push([this.port, group, address]);
      if (address === ethernet || address === tunnel) throw Error('Adapter unavailable');
    },
    send(...args) { sends.push(args); },
    close() {}
  }));
  const stop = discover(assert.fail, (message, port) => changes.push([message, port]));
  t.after(stop);
  assert.equal(changes[0][1], 1990);
  assert.match(changes[0][0], /broadcasts/);
  online = true;
  t.mock.timers.tick(5000);
  t.mock.timers.tick(30000);
  assert.equal(interfaces.mock.callCount(), 2);
  assert.deepEqual(bindings, [2021, 1990]);
  const group = '239.255.255.250';
  assert.deepEqual(joins, [
    [2021, group, undefined], [1990, group, ethernet],
    [1990, group, ethernet], [1990, group, wifi], [1990, group, tunnel]
  ]);
  assert.deepEqual(changes.slice(1), [['', 1990]]);
  assert.deepEqual(sends, []);
});

function fakePrinter(t, options = {}) {
  const reports = [], statuses = [], writes = [];
  const socket = Object.assign(new EventEmitter(), {
    write(bytes) { writes.push(bytes); return true; },
    destroy() { this.destroyed = true; this.emit('close'); }
  });
  t.mock.method(tls, 'connect', opts => { socket.opts = opts; return socket; });
  const stop = subscribe({ ...config, ...options, onReport: value => reports.push(value),
    onStatus: (state, reason) => statuses.push([state, reason]) });
  t.after(stop);
  const secure = (cn = serial, authorized = true) => {
    const error = socket.opts.checkServerIdentity(ip, { subject: { CN: cn } });
    socket.authorized = authorized;
    socket.emit('secureConnect');
    return error;
  };
  const data = (...parts) => socket.emit('data', Buffer.concat(parts));
  return { reports, statuses, writes, socket, stop, secure, data, states: () => statuses.map(s => s[0]) };
}

function publication(text, name = topic) {
  const payload = Buffer.from(name + text);
  const len = payload.length + 2;
  const bytes = len < 128 ? [len] : [128 + len % 128, len >> 7];
  return Buffer.concat([Buffer.from([0x31, ...bytes, 0, name.length]), payload]);
}

test('exact TLS identity, login, single QoS 0 subscription and clean shutdown', t => {
  const p = fakePrinter(t);
  const opts = p.socket.opts;
  assert.equal(opts.host, ip);
  assert.equal(opts.port, 8883);
  assert.equal(opts.ca, config.ca);
  assert.equal(opts.rejectUnauthorized, true);
  assert.equal(p.writes.length, 0);
  assert.equal(p.secure(), undefined);
  assert.equal(p.writes[0][0], 0x10);
  assert.equal(p.writes[0][9], 0xc2);
  assert.ok(p.writes[0].includes('bblp'));
  assert.ok(p.writes[0].includes(config.code));
  p.data(login);
  assert.deepEqual(p.writes[1], Buffer.from([0x82, topic.length + 5, 0, 1, 0, topic.length, ...Buffer.from(topic), 0]));
  assert.deepEqual(p.states(), ['connecting']);
  p.data(ack);
  p.stop();
  p.stop();
  p.data(publication('{}'));
  assert.deepEqual(p.reports, []);
  assert.deepEqual(p.states(), ['connecting', 'connected']);
  assert.equal(p.writes.length, 2);
});

test('SAN matching uses X509 exact DNS identity without wildcards', t => {
  let matchOptions;
  t.mock.method(crypto, 'X509Certificate', function () {
    return { checkHost(name, options) { matchOptions = options; return name; } };
  });
  const p = fakePrinter(t);
  assert.equal(p.secure('different'), undefined);
  assert.deepEqual(matchOptions, { subject: 'never', wildcards: false });
  assert.equal(p.writes.length, 1);
});

for (const [name, cn, authorized] of [
  ['untrusted chain', serial, false], ['partial name', serial + 'X', true],
  ['wildcard', '*', true], ['wrong case', serial.toLowerCase(), true]
]) {
  test('no credentials sent for ' + name, t => {
    const p = fakePrinter(t);
    p.secure(cn, authorized);
    p.socket.emit('error', new Error(serial + config.code));
    p.socket.emit('close');
    assert.deepEqual(p.writes, []);
    assert.deepEqual(p.states(), ['connecting', 'disconnected']);
    assert.equal(p.statuses[1][1], 'Could not verify the printer certificate.');
  });
}

test('invalid address, topic or CA never opens a socket', t => {
  const connect = t.mock.method(tls, 'connect', () => assert.fail());
  for (const bad of [{ ip: 'example.com' }, { ip: '172.15.0.1' }, { serial: 'ABCDEF/+' }, { ca: '' }]) {
    const statuses = [];
    subscribe({ ...config, ...bad, onStatus: state => statuses.push(state) })();
    assert.deepEqual(statuses, ['connecting', 'disconnected']);
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('fragmented lengths, early retained report, combined frames, invalid JSON and topic filter', t => {
  const p = fakePrinter(t);
  p.secure();
  const report = { print: { gcode_state: 'RUNNING' }, extra: 'é'.repeat(100) };
  for (const byte of Buffer.concat([login, publication(JSON.stringify(report)), ack])) p.data(Buffer.of(byte));
  p.data(publication('{}', topic + 'x'), publication('['), publication('[]'), publication('null'),
    publication('{"a":1}'), publication('{"b":2}'));
  assert.deepEqual(p.reports, [report, { a: 1 }, { b: 2 }]);
  assert.deepEqual(p.states(), ['connecting', 'connected']);
});

for (const [reason, response] of [
  ['bad access code', [0x20, 2, 0, 5]],
  ['denied subscription', [...login, 0x90, 3, 0, 1, 128]],
  ['incorrect subscription id', [...login, 0x90, 3, 0, 2, 0]],
  ['oversized report', [...login, 0x30, 129, 128, 64]],
  ['invalid length', [0x30, 128, 128, 128, 128]]
]) {
  test(reason + ' closes once without reporting identifiers', t => {
    const p = fakePrinter(t);
    p.secure();
    p.data(Buffer.from(response));
    assert.ok(p.socket.destroyed);
    p.socket.emit('error', new Error(config.code));
    assert.deepEqual(p.states(), ['connecting', 'disconnected']);
    for (const text of [serial, ip, config.code]) assert.ok(!p.statuses[1][1].includes(text));
  });
}

test('handshake expires even when a peer stalls', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = fakePrinter(t);
  t.mock.timers.tick(15_001);
  p.secure();
  assert.deepEqual(p.writes, []);
  assert.deepEqual(p.states(), ['connecting', 'disconnected']);
});

test('pings maintain the subscription and a missing pong ends it without reconnecting', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = fakePrinter(t);
  p.secure();
  p.data(login, ack);
  t.mock.timers.tick(15_000);
  p.data(Buffer.of(0xd0, 0));
  t.mock.timers.tick(15_000);
  assert.deepEqual(p.states(), ['connecting', 'connected']);
  t.mock.timers.tick(60_000);
  assert.deepEqual(p.writes.map(b => b[0]), [0x10, 0x82, 0xc0, 0xc0]);
  assert.deepEqual(p.states(), ['connecting', 'connected', 'disconnected']);
});
test('subscriptions are strictly passive on A2L, P1P and H3C, with no status request API',t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  for (const serial of ['26A000000000000000','01S000000000001','32X000000000000000']) {
    const p=fakePrinter(t,{serial});
    p.secure(serial);p.data(login,ack);
    for(let i=0;i<25;i++) {
      t.mock.timers.tick(15000);
      p.data(Buffer.of(0xd0,0));
    }
    assert.deepEqual(p.writes.map(b=>b[0]),[0x10,0x82,...Array(25).fill(0xc0)]);
    assert.equal(p.stop.requestStatus,undefined);
    p.stop();
  }
});
