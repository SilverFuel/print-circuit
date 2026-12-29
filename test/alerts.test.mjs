import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/alerts.js', import.meta.url), 'utf8');
const device = (state, overrides={}) => ({
  id:'device-a', name:'North shelf', connection:'live', state, ...overrides,
});
const other = state => device(state, {id:'device-b',name:'South shelf'});
const printing = device('printing'), paused = device('paused'), failed = device('failed');

// Simulated tabs have separate script contexts, a shared origin store and an
// in-memory Notification constructor. No browser permission or network access.
function browser() {
  const store = new Map();
  let queue = Promise.resolve();
  const state = {requests:0, notifications:[], permission:'default', now:1000, focus:0};
  const localStorage = {
    getItem:key=>store.get(key) ?? null,
    setItem:(key,value)=>store.set(key,value),
    removeItem:key=>store.delete(key),
  };
  class Notification {
    static get permission(){return state.permission;}
    static async requestPermission(){state.requests++;return state.permission='granted';}
    constructor(title,options){Object.assign(this,{title,...options});state.notifications.push(this);}
    close(){this.closed=true;}
  }
  const locks={request:(_name,fn)=>queue=queue.then(fn)};
  function tab(overrides={}) {
    const window={Notification,localStorage,navigator:{locks},focus:()=>state.focus++,...overrides};
    runInNewContext(source,{window,Date:{now:()=>state.now}});
    return window.PrintroomAlerts;
  }
  const tick=async (api, devices, ms=3000, allowed) => {
    state.now+=ms;
    api.observe(devices,allowed);
    await queue;
  };
  return {state,store,tab,tick};
}

test('only an explicit opt-in may prompt, browser preference persists and revocation is respected', async()=>{
  const {state,tab,tick}=browser(), api=tab();
  assert.equal(api.supported(),true);
  assert.equal(api.enabled(),false);
  await tick(api,[printing]);
  await tick(api,[paused]);
  assert.equal(state.requests,0);
  assert.equal(await api.setEnabled(true),true);
  assert.equal(state.requests,1);
  assert.equal(tab().enabled(),true);
  await tick(api,[paused]);
  assert.equal(state.notifications.length,0);
  state.permission='denied';
  assert.equal(api.enabled(),false);
  assert.equal(await api.setEnabled(true),false);
  assert.equal(state.requests,1);
  await tick(api,[failed]);
  assert.equal(state.notifications.length,0);
  state.permission='granted';
  assert.equal(await api.setEnabled(true),true);
  assert.equal(await api.setEnabled(false),false);
  assert.equal(tab().enabled(),false);
});

test('unsupported desktops or blocked storage fail quietly',async()=>{
  const {tab,state}=browser();
  for (const overrides of [{Notification:undefined},{isSecureContext:false},{localStorage:null}]) {
    const api=tab(overrides);
    assert.equal(await api.setEnabled(true),false);
    api.observe([printing]);
    api.observe([failed]);
    assert.equal(state.notifications.length,0);
  }
});

test('startup, reconnects, partial reports, hidden printers, completion and routine advisories stay quiet',async()=>{
  const {state,tab,tick}=browser(), api=tab();
  await api.setEnabled(true);
  await tick(api,[paused,other('failed')]);
  await tick(api,[paused,other('failed')],600000);
  for (const connection of ['unseen','stale','waiting','connecting','disconnected','saved']) {
    await tick(api,[device('failed',{connection})]);
    await tick(api,[failed],600000);
  }
  await tick(api,[printing]);
  await tick(api,[device('unknown',{fault:'Print error 00000011'})]);
  await tick(api,[paused]);
  await tick(api,[printing]);
  await tick(api,[device('failed',{hidden:true})]);
  await tick(api,[printing]);
  for (const faultDetail of ['Nozzle camera lens is dirty','MQTT Command verification failed.',
                             'Firmware update available','Routine maintenance required']) {
    await tick(api,[device('printing',{fault:'1 printer alert',faultDetail})]);
  }
  await tick(api,[device('finished',{fault:'Print error 00000001'})]);
  await tick(api,[device('idle')]);
  assert.equal(state.notifications.length,0);
});

test('new print-blocking issues show a short human reason, without reminders on later polls', async()=>{
  const {state,tab,tick,store}=browser(),api=tab();
  await api.setEnabled(true);
  const jam=device('printing',{fault:'1 printer alert',
    faultDetail:'HMS 0700-8000-0001-0002 · The filament is stuck. More information here.',
    job:'Private model'});
  await tick(api,[printing]);
  await tick(api,[jam]);
  const [notice]=state.notifications;
  assert.match(notice.title,/North shelf/);
  assert.equal(notice.body,'The filament is stuck.');
  assert.equal(notice.silent,true);
  assert.doesNotMatch([...store.values()].join(' '),/North shelf|Private model|filament/);
  notice.onclick();
  assert.equal(state.focus,1);
  assert.equal(notice.closed,true);
  await tick(api,[jam],650000);
  await tick(api,[paused]);
  assert.equal(state.notifications.length,1);
  await tick(api,[printing]);
  await tick(api,[device('printing',{fault:'Print error 00000011'})]);
  assert.equal(state.notifications.length,2);
  assert.equal(state.notifications[1].body,'Check the error in Bambu Handy.');
});

test('tabs share a cooldown, ordinary repeats are muted, and a failure can escalate a pause', async()=>{
  const {state,tab,tick}=browser(), first=tab(), second=tab();
  await first.setEnabled(true);
  await tick(first,[printing]);
  await tick(second,[printing]);
  await Promise.all([tick(first,[paused]),tick(second,[paused])]);
  assert.equal(state.notifications.length,1);
  assert.match(state.notifications[0].title,/Print paused/);
  await tick(first,[printing],40000);
  await tick(first,[paused]);
  await tick(first,[paused],40000);
  assert.equal(state.notifications.length,1);
  await tick(first,[failed]);
  assert.equal(state.notifications.length,2);
  assert.match(state.notifications[1].title,/Print failed/);
  await tick(second,[failed],65000);
  assert.equal(state.notifications.length,2);
  await tick(first,[printing],301000);
  await tick(first,[paused]);
  assert.equal(state.notifications.length,3);
});

test('group simultaneous incidents and discard issues resolved inside the quiet period',async()=>{
  const {state,tab,tick}=browser(),api=tab({navigator:{}});
  await api.setEnabled(true);
  const third=state=>device(state,{id:'c'});
  await tick(api,[printing,other('printing'),third('printing')]);
  await tick(api,[paused,other('failed'),third('printing')]);
  assert.equal(state.notifications.length,1);
  assert.match(state.notifications[0].title,/2 printers/);
  assert.match(state.notifications[0].body,/South shelf.*failed/);
  assert.match(state.notifications[0].body,/North shelf.*paused/);
  await tick(api,[paused,other('failed'),third('paused')]);
  await tick(api,[paused,other('failed'),third('printing')]);
  await tick(api,[paused,other('failed'),third('printing')],60000);
  assert.equal(state.notifications.length,1);
  await tick(api,[paused,other('failed'),third('failed')]);
  assert.equal(state.notifications.length,2);
});

test('a second unresolved incident is delivered after the quiet period even if the tab is minimized', async()=>{
  const {state,tab,tick}=browser(),api=tab({document:{hidden:true}});
  await api.setEnabled(true);
  await tick(api,[printing,other('printing')]);
  await tick(api,[paused,other('printing')]);
  await tick(api,[paused,other('failed')]);
  assert.equal(state.notifications.length,1);
  await tick(api,[paused,other('failed')],30000);
  assert.equal(state.notifications.length,2);
  assert.match(state.notifications[1].title,/South shelf.*failed/);
});

test('muted transitions stay quiet after re-enabling, but new issues are delivered',async()=>{
  const {state,tab,tick}=browser(),api=tab();
  await api.setEnabled(true);
  await tick(api,[printing,other('printing')]);
  await tick(api,[paused,other('failed')],3000,d=>d.id==='device-b');
  assert.equal(state.notifications.length,1);
  assert.match(state.notifications[0].title,/South shelf.*failed/);
  await tick(api,[paused,other('failed')],600000,()=>true);
  await tick(api,[failed],3000,()=>false);
  await tick(api,[failed],600000,()=>true);
  await tick(api,[device('finished')],3000,()=>true);
  assert.equal(state.notifications.length,1);
  await tick(api,[printing]);
  await tick(api,[paused],3000,()=>true);
  assert.equal(state.notifications.length,2);
  assert.match(state.notifications[1].title,/North shelf.*paused/);
});

test('dismissing a pending issue cancels it before a queued notification callback runs',async()=>{
  const {state,tab,tick}=browser(),api=tab();
  await api.setEnabled(true);
  await tick(api,[printing,other('printing')]);
  await tick(api,[paused,other('printing')]);
  await tick(api,[paused,other('failed')]);
  assert.equal(state.notifications.length,1);
  state.now+=31000;
  api.observe([paused,other('failed')]);
  // Dismiss before the queued lock callback runs.
  api.observe([paused,other('failed')],d=>d.id!=='device-b');
  await tick(api,[paused,other('failed')],600000,()=>true);
  assert.equal(state.notifications.length,1);
});
