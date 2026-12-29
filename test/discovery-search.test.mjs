import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { discover } from '../lan.mjs';

const wifi = '192.168.42.5', printer = '192.168.42.203';
const lan = address => ({ address, netmask: '255.255.255.0', internal: false });
const serial = 'TESTDEVICE00001';
const reply = ['HTTP/1.1 200 OK', 'ST: urn:bambulab-com:device:3dprinter:1',
  'USN: ' + serial, 'Location: ' + printer, 'DevName.bambu.com: East', ''].join('\r\n');

function simulate(t, network, options = {}) {
  const listeners = [], searches = [], found = [], warnings = [], sent = [], events = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(os, 'networkInterfaces', () => network);
  t.mock.method(dgram, 'createSocket', () => Object.assign(new EventEmitter(), {
    bind(port, address, ready) {
      this.address = address;
      (port ? listeners : searches).push(this);
      if (port && options.busy) this.emit('error', { code: 'EADDRINUSE' });
      else ready();
    },
    addMembership() {},
    setMulticastInterface(address) { this.iface = address; },
    setMulticastTTL(value) { this.ttl = value; },
    setBroadcast(value) { this.broadcast = value; },
    send(payload, port, host, cb) {
      sent.push({ address: this.address, port, host, payload: payload.toString() });
      cb(options.error);
    },
    close() { this.closed = true; }
  }));
  const stop = discover(info => found.push(info), (msg, key) => warnings.push([msg, key]),
    () => options.needed !== false, (...event) => events.push(event));
  t.after(stop);
  return { listeners, searches, found, warnings, sent, stop, events };
}

test('a Bambu-only request uses temporary ports and accepts only valid local replies', t => {
  const { listeners, searches, sent, found, stop } = simulate(t, {
    wifi: [lan(wifi), lan(wifi), lan('fe80::1')], ethernet: [lan('10.1.2.3')],
    other: [{ ...lan('172.16.0.1'), internal: true }, lan('8.8.8.8'),
      { ...lan('10.0.0.1'), netmask: '255.255.255.255' }]
  }, { busy: true });
  assert.ok(listeners.every(s => s.closed));
  assert.deepEqual(searches.map(s => s.address), [wifi, '10.1.2.3']);
  assert.ok(searches.every(s => s.ttl === 1 && s.iface === s.address && s.broadcast));
  assert.deepEqual(sent.map(s => s.host), ['239.255.255.250', '255.255.255.255',
    '239.255.255.250', '255.255.255.255']);
  for (const packet of sent) {
    assert.equal(packet.port, 2021);
    assert.equal(packet.payload, 'M-SEARCH * HTTP/1.1\r\nHOST:239.255.255.250:2021\r\n' +
      'MAN:"ssdp:discover"\r\nMX:1\r\nST:urn:bambulab-com:device:3dprinter:1\r\n\r\n');
  }

  const receive = (text, address = printer) => searches[0].emit('message', Buffer.from(text), { address });
  for (const address of [wifi, '10.1.2.4', '192.168.42.0', '192.168.42.255', '8.8.8.8', '::1']) {
    receive(reply.replace(printer, address), address);
  }
  for (const text of [reply.replace('ST:', 'NT:'), reply.replace('200 OK', '404 Not Found'),
    reply.replace('bambulab', 'other'), reply.replace(printer, '192.168.42.45'),
    reply.replace(serial, 'invalid/path'), reply + 'uSn: SECOND', reply + 'NTS: ssdp:byebye',
    reply + 'x'.repeat(8192)]) receive(text);
  assert.deepEqual(found, []);
  receive(reply);
  assert.deepEqual(found, [{ serial, ip: printer, name: 'East', model: '' }]);
  stop();
  receive(reply);
  assert.equal(found.length, 1);
  assert.ok(searches.every(s => s.closed));
});

test('search retries after permission, adapts to Wi-Fi changes, slows down and stops', t => {
  const network = { wifi: [lan(wifi)] }, options = { error: { code: 'EPERM' } };
  const { searches, warnings, found, stop } = simulate(t, network, options);
  const tick = ms => t.mock.timers.tick(ms);
  tick(3000);
  assert.match(warnings[0][0], /denied|blocked/i);
  assert.ok(searches[0].closed);
  searches[0].emit('message', Buffer.from(reply), { address: printer });
  assert.deepEqual(found, []);
  options.error = undefined;
  network.wifi = [lan('10.1.2.3')];
  tick(2000);
  assert.equal(searches[1].address, '10.1.2.3');
  tick(3000);
  assert.deepEqual(warnings.at(-1), ['', 'search']);
  tick(6999);
  assert.equal(searches.length, 2);
  options.needed = false;
  tick(1);
  assert.equal(searches.length, 2);
  options.needed = true;
  tick(5000);
  assert.equal(searches.length, 3);
  stop();
  tick(300000);
  assert.ok(searches[2].closed);
  assert.equal(searches.length, 3);
});

test('the second search stays on each private subnet and checks both Bambu ports', t => {
  const { sent, searches, found, events } = simulate(t, {
    wifi: [lan(wifi)], wired: [{address:'10.50.11.20',netmask:'255.255.252.0'}],
    bad: [{address:'192.168.1.1',netmask:'255.0.0.0'},
      {address:'10.0.0.2',netmask:'255.0.255.0'}, lan('127.0.0.1')]
  }, {busy:true});
  assert.equal(sent.length, 4);
  t.mock.timers.tick(3000);
  t.mock.timers.tick(2000);
  assert.deepEqual(sent.slice(4).map(s=>[s.host,s.port]), [
    ['192.168.42.255',2021], ['192.168.42.255',1990],
    ['10.50.11.255',2021], ['10.50.11.255',1990]
  ]);
  for(const {payload,port} of sent.slice(4)) {
    assert.equal(payload, 'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:'+port+
      '\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:bambulab-com:device:3dprinter:1\r\n\r\n');
  }
  assert.equal(events.filter(([kind])=>kind==='sent').length,8);
  assert.equal(events.filter(([kind])=>kind==='round').length,2);
  assert.ok(events.some(([kind,port,state])=>kind==='port' && port===2021 && state==='busy'));
  searches[2].emit('message',Buffer.from(reply),{address:printer,port:1990});
  assert.deepEqual(found,[{serial,ip:printer,name:'East',model:''}]);
});
