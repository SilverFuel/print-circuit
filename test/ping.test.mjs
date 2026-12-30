import {test} from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import os from 'node:os';
import {pingPrinter} from '../ping.mjs';

const ip = '192.168.77.4';
const success = '5 packets transmitted, 5 received, 0% packet loss, time 4028ms';
const noReplies = '5 packets transmitted, 0 received, 100% packet loss, time 4097ms';
const windows = 'Packets: Sent = 5, Received = 5, Lost = 0 (0% loss),';
const echo = 'Reply from ' + ip + ': bytes=32 time<1ms TTL=64';
const unreachable = 'Reply from 192.168.77.1: Destination host unreachable.';

// Every test substitutes the OS boundary. No ping process or network is used.
function mockPing(t, platform, run) {
  t.mock.method(os, 'platform', () => platform);
  return t.mock.method(childProcess, 'execFile', (file, args, options, done) => run(done, options));
}

test('rejects non-private, malformed and option-like targets before starting ping', async t => {
  const command = mockPing(t, 'linux', assert.fail);
  for (const address of [null, {}, '8.8.8.8', '127.0.0.1', '172.32.0.1', '::1', 'printer.local',
    '-c', ip + ' -t', ip + '\n', '10.0.0.999', '192.168.077.40']) {
    assert.equal(await pingPrinter(address), null);
  }
  assert.equal(await pingPrinter(ip, {signal:AbortSignal.abort()}), null);
  assert.equal(command.mock.callCount(), 0);
});

test('Windows counts only replies from the target even when ping.exe reports no loss', async t => {
  const output = [echo, unreachable, echo, echo.replace(ip, '192.168.77.40'), unreachable, windows].join('\r\n');
  const command = mockPing(t, 'win32', done => done(null, output, ''));
  assert.deepEqual(await pingPrinter(ip), {sent:5, received:2});
  const [file, args, options] = command.mock.calls[0].arguments;
  assert.match(file, /^[A-Z]:\\.*\\System32\\ping\.exe$/i);
  assert.deepEqual(args, ['-4', '-n', '5', '-w', '1000', ip]);
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.ok(options.timeout > 5000 && options.timeout <= 10000);
});

test('localized Windows labels and wrapped loss percentages work without English output', async t => {
  const output = ['Respuesta desde ' + ip + ': bytes=32 tiempo=2ms TTL=128', 'Tiempo de espera agotado.\r\n'.repeat(4),
    '    Paquetes: enviados = 5, recibidos = 1, perdidos = 4', '    (80% perdidos),'].join('\r\n');
  mockPing(t, 'win32', done => done(null, output, ''));
  assert.deepEqual(await pingPrinter(ip), {sent:5, received:1});
});

test('Windows distinguishes no echoes, timeouts, incomplete summaries and local transmit errors', async t => {
  const timeout = 'Packets: Sent = 5, Received = 0, Lost = 5 (100% loss),';
  const results = [
    [null, (unreachable + '\n').repeat(5) + windows],
    [{code:1}, ('Request timed out.\n').repeat(5) + timeout],
    [{code:1}, 'PING: transmit failed. General failure.\n' + timeout],
    [null, echo],
    [null, windows],
    [null, echo + '\n' + timeout],
    [null, windows.replace('Sent = 5', 'Sent = 3')],
    [null, windows.replace('Lost = 0', 'Lost = 1')]
  ];
  mockPing(t, 'win32', done => done(...results.shift(), ''));
  assert.deepEqual(await pingPrinter(ip), {sent:5, received:0});
  assert.deepEqual(await pingPrinter(ip), {sent:5, received:0});
  for (let i = results.length; i > 0; i--) assert.equal(await pingPrinter(ip), null);
});

for (const [platform, file, wait, status] of [['linux', '/bin/ping', '1', 1], ['darwin', '/sbin/ping', '1000', 2]]) {
  test(platform + ' uses numeric, bounded probes and recognizes complete and partial loss', async t => {
    const output = platform === 'darwin' ? '5 packets transmitted, 3 packets received, 40.0% packet loss' :
      '5 packets transmitted, 3 received, +1 errors, 40% packet loss, time 4088ms';
    const loss = platform === 'darwin' ? '5 packets transmitted, 0 packets received, 100.0% packet loss' : noReplies;
    const results = [[null, output], [{code:status}, loss]];
    const command = mockPing(t, platform, done => done(...results.shift(), ''));
    assert.deepEqual(await pingPrinter(ip), {sent:5, received:3});
    assert.deepEqual(await pingPrinter(ip), {sent:5, received:0});
    const [path, args, options] = command.mock.calls[0].arguments;
    assert.equal(path, file);
    assert.deepEqual(args, ['-n', '-q', '-c', '5', '-W', wait, ip]);
    assert.equal(options.env.LC_ALL, 'C');
    assert.equal(options.shell, false);
    assert.ok(options.timeout > 5000 && options.timeout <= 10000);
  });
}

test('tool errors, invalid counts and canceled processes never report loss', async t => {
  const results = [
    [null, success, ''],
    [null, success, 'ping: sendto: Network is down'],
    [{code:'ENOENT'}, '', ''],
    [{code:2}, noReplies, ''],
    [{code:1, killed:true}, noReplies, ''],
    [{signal:'SIGKILL'}, success, ''],
    [null, success.replace('5 received', '6 received'), ''],
    [null, success.replace('5 packets', '4 packets'), ''],
    [null, success.replace('0%', '20%'), ''],
    [null, 'unknown format', '']
  ];
  mockPing(t, 'linux', done => done(...results.shift()));
  assert.deepEqual(await pingPrinter(ip), {sent:5, received:5});
  for (let i = results.length; i > 0; i--) assert.equal(await pingPrinter(ip), null);
});

test('an abort racing a successful process discards its output', async t => {
  const controller = new AbortController();
  const command = mockPing(t, 'linux', done => done(null, success, ''));
  const sample = pingPrinter(ip, {signal:controller.signal});
  controller.abort();
  assert.equal(await sample, null);
  assert.equal(command.mock.calls[0].arguments[2].signal, controller.signal);
});

test('unsupported platforms never start a process', async t => {
  const command = mockPing(t, 'freebsd', assert.fail);
  assert.equal(await pingPrinter(ip), null);
  assert.equal(command.mock.callCount(), 0);
});
