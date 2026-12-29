import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {Monitor} from '../monitor.mjs';
import {parseStudio} from '../studio.mjs';

// Synthetic inventory and in-memory sessions. Only the local HTTP handler
// runs over loopback. Neither Studio nor a real printer is consulted.
const serial='26A000000000001',code='TEST0001';
const rows=parseStudio(JSON.stringify({access_code:{[serial]:code,'26A000000000002':code,'26A000000000003':code}}));
const studio={rows,ca:'synthetic issuer',warning:''};
const pref=(row,hidden=false)=>({id:row.id,alias:'Private label',location:'Private shelf',manual:'',hidden});
const check=(r,name)=>r.checks.find(c=>c.label===name);
function fake(t,profile=studio){
  const sessions=[];
  let discover,searches=0;
  const m=new Monitor(profile,{
    discover(found,warn,_,event){
      searches++;
      discover=(row,ip)=>found({serial:row.serial,ip,name:'Private name'},'direct');
      event('port',2021,'busy');
      event('port',1990,'listening');
      warn('Private warning '+serial,2021);
      return ()=>{discover=null;};
    },
    subscribe(options){
      sessions.push(options);
      options.onStatus('connecting','');
      return ()=>{options.closed=true;};
    }
  });
  t.after(()=>m.stop());
  return {m,sessions,found:(index,ip)=>discover(rows[index],ip),searches:()=>searches};
}

async function owner(t,m,read){
  const app=createApp(m,60000,true,read);
  const port=await app.listen();
  t.after(()=>app.close());
  return (name='diagnostics',data={},headers={})=>fetch('http://127.0.0.1:'+port+'/api/'+name,
    data===null?{}:{method:'POST',headers:{'content-type':'application/json','x-printroom':'1',...headers},body:JSON.stringify(data)});
}

test('only an explicit same-origin owner check can reload Studio, with monitoring kept off',async t=>{
  let reads=0;
  const {m,sessions,searches}=fake(t,{rows:[],ca:'',warning:'No Studio'});
  const ask=await owner(t,m,()=>{reads++;return studio;});
  const initial=await (await ask('state',null)).json();
  await ask('initialize',{instance:initial.instance,devices:[]});
  assert.equal((await ask('diagnostics',null)).status,403);
  for(const header of [{'x-printroom':'0'},{'content-type':'text/plain'},{origin:'https://example.invalid'}])
    assert.equal((await ask('diagnostics',{},header)).status,403);
  assert.equal((await ask('diagnostics',{devices:[]})).status,400);
  assert.equal(reads,0);
  const result=await (await ask()).json();
  assert.equal(result.ok,true);
  assert.equal(check(result,'Bambu Studio').status,'fixed');
  assert.equal(result.enabled,false);
  assert.equal(reads,1);
  const view=await (await ask('state',null)).json();
  assert.ok(view.needsPreferences && !view.enabled);
  assert.notEqual(view.instance,initial.instance);
  assert.equal((await ask('initialize',{instance:initial.instance,devices:[]})).status,409);
  await ask('initialize',{instance:view.instance,devices:[pref(rows[2],true)]});
  const again=await (await ask()).json();
  assert.equal(again.total,2);
  assert.equal(again.enabled,false);
  assert.equal(searches(),0);
  assert.equal(sessions.length,0);
});

test('certificate recovery preserves saved choices and a failed profile read never leaks errors',async t=>{
  const {m,searches}=fake(t,{...studio,warning:'Missing certificate',ca:''});
  const prefs=[pref(rows[0]),pref(rows[1],true)];
  prefs[0].manual='192.168.1.22';
  m.configure(prefs);
  let recover=false;
  const ask=await owner(t,m,()=>{if(!recover)throw Error('Private path');return studio;});
  const error=await (await ask()).json();
  assert.equal(check(error,'Bambu Studio').status,'warning');
  assert.ok(!JSON.stringify(error).includes('Private'));
  recover=true;
  const fixed=await (await ask()).json();
  assert.equal(check(fixed,'Printer certificates').status,'fixed');
  assert.equal(m.devices[0].manual,prefs[0].manual);
  assert.equal(m.devices[1].hidden,true);
  assert.equal(m.devices[0].alias,prefs[0].alias);
  const {instance}=await (await ask('state',null)).json();
  await ask('initialize',{instance,devices:[]});
  assert.equal(m.enabled,false);
  assert.equal(searches(),0);
});

test('only missing and transient connections retry, once, without exposing identifying information',t=>{
  const {m,sessions,found}=fake(t);
  m.configure([pref(rows[0]),pref(rows[2],true)]);
  m.start();
  found(0,'192.168.1.5');
  sessions[0].onStatus('connected','');
  const initial=m.diagnostics(studio);
  assert.equal(initial.connected,1);
  assert.equal(initial.total,2);
  assert.match(check(initial,'Discovery').detail,/2021 busy.+1990 listening/);
  const fresh={...studio,rows:rows.map((r,i)=>({...r,studioIP:'192.168.1.'+(30+i)}))};
  const next=m.diagnostics(fresh,false,1000);
  assert.equal(sessions.length,2);
  assert.equal(sessions[1].ip,fresh.rows[1].studioIP);
  assert.equal(sessions[0].closed,undefined);
  assert.ok(next.actions.some(s=>s.includes('Retried 1')));
  sessions[1].onStatus('disconnected','Could not reach the printer. Private error');
  m.diagnostics(fresh,false,1500);
  assert.equal(sessions.length,2);
  m.diagnostics(fresh,false,32000);
  assert.equal(sessions.length,3);
  sessions[2].onStatus('connected','');
  const done=m.diagnostics(fresh);
  assert.equal(done.connected,2);
  assert.equal(sessions[0].closed,undefined);
  assert.equal(sessions[2].closed,undefined);
  const output=JSON.stringify([initial,next,done]);
  for(const value of [code,serial,'Private','192.168.',studio.ca,...rows.map(r=>r.id)])assert.ok(!output.includes(value));
});

test('checks never force a retry after login, identity or subscription failures',t=>{
  const {m,sessions,found}=fake(t);
  m.start();
  const reasons=['Printer refused access','Could not verify the printer certificate','Printer refused the status subscription'];
  for(const [i,reason] of reasons.entries()){
    found(i,'192.168.2.'+(20+i));
    sessions[i].onStatus('disconnected',reason);
  }
  const fresh={...studio,rows:rows.map((r,i)=>({...r,studioIP:'192.168.2.'+(90+i)}))};
  const timers=m.devices.map(d=>d.retry);
  for(let i=0;i<3;i++)assert.equal(m.diagnostics(fresh).actions.length,0);
  for(const [i,d] of m.devices.entries())assert.equal(d.retry,timers[i]);
  assert.equal(sessions.length,3);
});

test('a pending address save can recover without reconnecting the printer',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pc-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {m,sessions,found}=fake(t,{...studio,addressFile:dir});
  m.start();
  found(0,'192.168.2.50');
  sessions[0].onStatus('connected','');
  assert.ok(m.addresses.warning);
  m.addresses.file=join(dir,'addresses.local.json');
  const report=m.diagnostics(studio);
  assert.equal(check(report,'Saved addresses').status,'fixed');
  assert.equal(JSON.parse(readFileSync(m.addresses.file,'utf8'))[rows[0].id].ip,'192.168.2.50');
  assert.equal(m.diagnostics(studio).actions.length,0);
  assert.equal(sessions.length,1);
  assert.equal(sessions[0].closed,undefined);
});
