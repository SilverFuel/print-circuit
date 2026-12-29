import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Monitor } from '../monitor.mjs';
import { parseStudio } from '../studio.mjs';

function launch(t, prefixes, busy = false) {
  const access_code = Object.fromEntries(prefixes.map((prefix, i) =>
    [prefix + String(i).padStart(12, '0'), 'TEST' + String(i).padStart(4, '0')]));
  const rows = parseStudio(JSON.stringify({ access_code }));
  const sessions = new Map();
  let found;
  const mon = new Monitor({ rows, warning: '', ca: 'test' }, {
    discover(announce, warn) {
      found = announce;
      if (busy) warn('UDP 2021 is busy. RawError /Users/PrivateUser/Studio', 2021);
      return () => { found = null; };
    },
    subscribe({ serial, onStatus }) {
      sessions.set(serial, onStatus);
      onStatus('connecting', '');
      return () => sessions.delete(serial);
    }
  });
  t.after(() => mon.stop());
  mon.configure(rows.map(({ id, model }) => ({
    id, alias: 'Private alias', location: 'Private room', manual: '', hidden: model === 'A1'
  })));
  mon.start();
  function report(row, source, reason = '') {
    const ip = '192.168.77.' + (rows.indexOf(row) + 20);
    found({ serial: row.serial, ip, name: 'Private bench' }, source);
    sessions.get(row.serial)(reason ? 'disconnected' : 'connected', reason);
  }
  return { mon, rows, report, sessions };
}

function checkPrivacy(check, rows) {
  const text = JSON.stringify(check);
  assert.doesNotMatch(text, /Private(User| alias| room| bench)|RawError|\/Users\/|192\.168\.77\./i);
  for (const { id, serial, code } of rows) {
    for (const value of [id, serial, code]) assert.ok(!text.includes(value));
  }
}

test('owner sees six connections and five missing addresses with Studio open and one printer hidden', t => {
  const { mon, rows, report } = launch(t, [
    '32X', '31B', '093', '331', '00M', '26A', '26A', '26A', '26A', '01S', '01S', '039'
  ], true);
  const visible = rows.filter(row => row.model !== 'A1');
  const online = visible.filter(row => ['A2L', 'P1P'].includes(row.model));
  for (const row of online) report(row, row.model === 'A2L' ? 'direct' : '1990');

  // No printer has sent telemetry. A verified connection still counts.
  const check = mon.snapshot(true).connectionCheck;
  assert.equal(check.title, '6 of 11 connected');
  assert.deepEqual(check.counts, {saved:0, rediscovered:6, studio:0, fixed:0, other:0});
  assert.equal(typeof check.advice, 'string');
  assert.ok(Array.isArray(check.lines) && check.lines.every(line => typeof line === 'string'));
  assert.equal(check.rows.length, visible.length);
  for (const row of visible) {
    const entry = check.rows.find(item => item.label === row.label);
    assert.ok(entry, row.label);
    assert.equal(entry.connected, online.includes(row));
    assert.equal(entry.state, entry.connected ? 'Connected' : 'No address yet');
    assert.equal(typeof entry.detail, 'string');
  }
  checkPrivacy(check, rows);
  assert.ok(!('connectionCheck' in mon.snapshot(false)));
  mon.stop();
  assert.ok(!('connectionCheck' in mon.snapshot(true)));
});

test('connection check distinguishes refused access from a failed identity check and keeps raw errors out', t => {
  const { mon, rows, report } = launch(t, ['31B', '093', '00M']);
  report(rows[0], 'direct', 'Printer refused access. Check the access code.');
  report(rows[1], '2021', 'Could not verify the printer certificate.');
  report(rows[2], '1990', 'RawError /Users/PrivateUser/Studio 192.168.77.22');
  const check = mon.snapshot(true).connectionCheck;
  assert.equal(check.rows.find(row => row.label === 'H2C').state, 'Access refused');
  assert.equal(check.rows.find(row => row.label === 'H2S').state, 'Identity check failed');
  assert.equal(check.rows.length, 3);
  assert.ok(check.rows.every(row => row.connected === false));
  assert.deepEqual(check.counts, {saved:0, rediscovered:0, studio:0, fixed:0, other:0});
  checkPrivacy(check, rows);
});

test('address totals follow connected printers, ignoring repeat replies, failures and edits that keep the same connection', t => {
  const {mon,rows,report,sessions} = launch(t, ['31B','093','00M','26A','26A','26A','039']);
  const counts = () => mon.snapshot().connectionCheck.counts;
  const prefs = (index,manual='',hidden=false) => ({id:rows[index].id,manual,hidden,alias:''});
  report(rows[0],'direct');
  report(rows[0],'1990');
  report(rows[1],'2021');
  report(rows[2],'1990');
  report(rows[3],'studio');
  mon.configure([prefs(4,'192.168.77.24')]);
  assert.deepEqual(counts(), {saved:0, rediscovered:3, studio:1, fixed:0, other:0});
  sessions.get(rows[4].serial)('connected','');
  assert.deepEqual(counts(), {saved:0, rediscovered:3, studio:1, fixed:1, other:0});
  mon.configure([prefs(0,'192.168.77.20')]);
  assert.equal(counts().rediscovered,3);
  assert.match(mon.snapshot().connectionCheck.rows.find(r=>r.label===rows[0].label).detail,/^Direct reply/);
  sessions.get(rows[2].serial)('disconnected','Printer connection timed out.');
  mon.configure([prefs(1,'',true)]);
  assert.deepEqual(counts(), {saved:0, rediscovered:1, studio:1, fixed:1, other:0});
  checkPrivacy(mon.snapshot().connectionCheck,rows);
});
