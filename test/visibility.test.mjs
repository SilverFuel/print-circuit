import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Monitor} from '../monitor.mjs';
import {parseStudio} from '../studio.mjs';
import {createApp} from '../server.mjs';

const printers = Array.from({length:11}, (_,i) => ['26A'+String(i+1).padStart(12,'0'), 'TEST0001']);
const rows = parseStudio(JSON.stringify({access_code:Object.fromEntries([...printers, ['039000000000001','TEST0002']])}));
const a1 = rows.find(row => row.model === 'A1');
const pref = hidden => ({id:a1.id, alias:'Private bench', location:'Back room', manual:'', hidden});

function setup(t, inventory) {
  const dir = mkdtempSync(join(tmpdir(),'print-circuit-visibility-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const addressFile = join(dir,'addresses.local.json'), visibilityFile = join(dir,'visibility.local.json');
  const sessions = [];
  function open() {
    const mon = new Monitor({rows:inventory, ca:'test', warning:'', addressFile, visibilityFile},{
      discover() { assert.fail('All visible printers already have an address'); },
      subscribe({serial,onStatus}) {
        sessions.push(serial);
        onStatus('connected','');
        return () => {};
      }
    });
    t.after(() => mon.stop());
    return mon;
  }
  return {open, sessions, addressFile, visibilityFile};
}

test('a hidden A1 stays out of discovery and totals after reopening with empty or stale browser settings', t => {
  const {open,sessions,addressFile} = setup(t, rows);
  const visible = rows.filter(row => row !== a1);
  writeFileSync(addressFile, JSON.stringify(Object.fromEntries(
    visible.map(({id},i) => [id,{ip:'192.168.42.'+(i+2)}]))));
  open().configure([pref(true)]);
  for (const saved of [[], [pref(false)]]) {
    const mon = open();
    mon.configure(saved,{restore:true});
    mon.start();
    assert.deepEqual(sessions.splice(0), visible.map(row => row.serial));
    assert.equal(mon.snapshot(false).devices.length,11);
    assert.equal(mon.snapshot().connectionCheck.title,'11 of 11 connected');
    assert.deepEqual(mon.snapshot().connectionCheck.counts,{saved:11,rediscovered:0,studio:0,fixed:0,other:0});
    assert.equal(mon.snapshot().warning,'');
    mon.stop();
  }
});

test('legacy browser exclusions import once and an explicit unhide wins over stale preferences', t => {
  const ip = '192.168.42.99';
  const {open,sessions,visibilityFile} = setup(t,[{...a1,studioIP:ip}]);
  open().configure([{...pref(true),manual:ip}],{restore:true});
  const raw = readFileSync(visibilityFile,'utf8');
  assert.ok(raw.includes(a1.id));
  for (const value of [a1.serial,a1.code,ip,'Private bench','Back room']) assert.ok(!raw.includes(value));
  const mon = open();
  mon.start();
  assert.equal(sessions.length,0);
  mon.configure([pref(false)]);
  assert.deepEqual(sessions,[a1.serial]);
  mon.stop();
  const next = open();
  next.configure([pref(true)],{restore:true});
  next.start();
  assert.deepEqual(sessions,[a1.serial,a1.serial]);
});

test('host restores a hidden printer before discovery and only an explicit save can show it again',async t=>{
  const {open,sessions}=setup(t,[{...a1,studioIP:'192.168.42.40'}]);
  async function launch(prefs){
    const app=createApp(open(),60000,true);
    t.after(()=>app.close());
    const port=await app.listen();
    const api=async(path,body)=>{
      const response=await fetch('http://127.0.0.1:'+port+'/api/'+path,body&&{
        method:'POST',headers:{'Content-Type':'application/json','X-Printroom':'1'},body:JSON.stringify(body)
      });
      assert.equal(response.status,200);
      return response.json();
    };
    const {instance}=await api('state');
    await api('initialize',{instance,devices:prefs});
    return api;
  }
  const first=await launch([pref(true)]);
  assert.equal((await first('state')).devices[0].hidden,true);
  await first('stop',{});
  const second=await launch([pref(false)]);
  assert.equal((await second('state')).devices[0].hidden,true);
  assert.deepEqual(sessions,[]);
  await second('settings',{devices:[pref(false)]});
  assert.deepEqual(sessions,[a1.serial]);
  await second('stop',{});
  const third=await launch([]);
  assert.equal((await third('state')).devices[0].hidden,false);
  assert.deepEqual(sessions,[a1.serial,a1.serial]);
});

test('unreadable choices block monitoring until the owner reviews the list',t=>{
  const {open,visibilityFile,sessions}=setup(t,[{...a1,studioIP:'192.168.42.40'}]);
  writeFileSync(visibilityFile,'{broken');
  const mon=open();
  mon.configure([pref(false)],{restore:true});
  mon.start();
  assert.equal(mon.enabled,false);
  assert.match(mon.snapshot().warning,/Review the list/);
  assert.equal(mon.snapshot(false).warning,'');
  assert.equal(readFileSync(visibilityFile,'utf8'),'{broken');
  assert.throws(()=>mon.configure([]),/visibility/);
  mon.configure([pref(true)]);
  mon.start();
  assert.equal(mon.enabled,true);
  assert.equal(mon.snapshot().warning,'');
  assert.equal(open().devices[0].hidden,true);
  assert.deepEqual(sessions,[]);
});

test('a failed save never silently changes the visible set',t=>{
  const {open,visibilityFile}=setup(t,[a1]);
  const mon=open();
  mkdirSync(visibilityFile);
  assert.throws(()=>mon.configure([pref(true)]),/save printer visibility/);
  assert.equal(mon.devices[0].hidden,false);
});

test('an interrupted browser import still honors exclusions and warns only the owner',t=>{
  const {open,visibilityFile,sessions}=setup(t,[{...a1,studioIP:'192.168.42.40'}]);
  const mon=open();
  mkdirSync(visibilityFile);
  mon.configure([pref(true)],{restore:true});
  mon.start();
  assert.deepEqual(sessions,[]);
  assert.match(mon.snapshot().warning,/could not save/);
  assert.equal(mon.snapshot(false).warning,'');
  assert.deepEqual(mon.snapshot(false).devices,[]);
});
