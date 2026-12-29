import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/oled.js', import.meta.url), 'utf8');
const minute = 60_000;
const printer = (state = 'idle', other = {}) => ({id:'a', state, connection:'live', ...other});

function clock(t) {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000});
  return n => t.mock.timers.tick(n * minute);
}

// No actual browser, device, notification or network connection.
function tab(store = new Map()) {
  const listeners = new Map(), styles = new Map(), classes = new Set();
  let dialogOpen = false, mutation;
  const events = {
    addEventListener(type,fn) {
      if (!listeners.has(type)) listeners.set(type,new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type,fn) {
      const set=listeners.get(type);
      set?.delete(fn);
      if (!set?.size) listeners.delete(type);
    },
  };
  const window = {...events, localStorage:{
    getItem:key=>store.get(key) ?? null, setItem:(key,value)=>store.set(key,value),
  }};
  const document = {
    ...events, hidden:false, querySelector: s => s === 'dialog[open]' && dialogOpen,
    documentElement:{style:{
      setProperty:(k,v)=>styles.set(k,v), removeProperty:k=>styles.delete(k),
    }},
    body:{classList:{
      add:k=>classes.add(k), remove:(...keys)=>keys.forEach(k=>classes.delete(k)),
      contains:k=>classes.has(k), toggle:(k,on)=>on?classes.add(k):classes.delete(k),
    }},
  };
  class MutationObserver {
    constructor(cb) {this.cb = cb;}
    observe() {mutation = this.cb;}
    disconnect() {mutation = null;}
  }
  runInNewContext(source,{window,document,MutationObserver,Date,setTimeout,clearTimeout,setInterval,clearInterval});
  const api = window.PrintCircuitOLED;
  return {
    api, classes, styles, listeners,
    show:(devices=[printer()],connected=true)=>api.observe(devices,true,connected),
    has:name=>classes.has('oled'+name),
    interact(type,repeat=false) {
      const event=new Event(type,{cancelable:true});
      event.repeat=repeat;
      for (const listener of listeners.get(type)||[]) listener(event);
      return event;
    },
    dialog:on=>{dialogOpen=on;mutation?.();},
    position:()=>['x','y'].map(k=>parseInt(styles.get('--shift-'+k),10)),
  };
}

test('wall shifts one pixel a minute and stays inside a six-pixel span', t=>{
  const tick=clock(t), ui=tab();
  assert.equal(ui.api.enabled(),true);
  assert.equal(ui.api.delay(),15);
  ui.show();
  assert(ui.has('Active'));
  tick(0.5);
  let last=ui.position();
  assert.deepEqual(last,[0,0]);
  const seen = new Set();
  for(let i=0;i<110;i++){
    tick(i?1:0.5);
    const next=ui.position();
    seen.add(next.join(','));
    assert(next.every(v=>Math.abs(v)<=3));
    assert.equal(Math.abs(next[0]-last[0])+Math.abs(next[1]-last[1]),1);
    last=next;
  }
  assert.equal(seen.size,49);
});

test('quiet live printers dim at five minutes and rest at fifteen, even with polling',t=>{
  const tick=clock(t), ui=tab();
  const fleet=[printer(),printer('finished',{id:'b'}),printer('printing',{id:'c',hidden:true})];
  ui.show(fleet);
  for(let i=1;i<=15;i++){
    tick(1);
    ui.show(fleet.reverse().map(d=>({...d,age:i,percent:i,minutes:30-i,bed:{current:i}})));
    assert.equal(ui.has('Dim'),i>=5);
    assert.equal(ui.has('Rest'),i>=15);
    assert.equal(ui.has('Saver'),i>=15);
  }
});

test('only a connected, nonempty, known and alert-free idle fleet can enter deep rest',t=>{
  const tick=clock(t), ui=tab();
  const exceptions=[
    [], [printer('idle',{hidden:true})], [printer('idle',{fault:'Sensor alert'})],
    [printer('finished',{faultDetail:'Check the machine'})],
    ...['printing','preparing','paused','failed','unknown'].map(s=>[printer(s)]),
    ...['waiting','stale','disconnected','unseen','searching','saved'].map(connection=>[printer('idle',{connection})]),
  ];
  for(const fleet of exceptions){
    ui.show(fleet);
    tick(16);
    assert(ui.has('Dim') && ui.has('Saver'));
    assert(!ui.has('Rest'));
  }
  ui.show([printer()],false);
  tick(16);
  assert(!ui.has('Rest'));
});

test('changing jobs, new warnings, connection loss and interactions wake immediately',t=>{
  const tick=clock(t), ui=tab();
  ui.show();
  for(const entry of [
    printer('printing',{job:'a'}), printer('printing',{job:'b'}),
    printer('printing',{job:'b',fault:'Warning'}),printer('printing',{job:'b',fault:'Warning',faultDetail:'Jam'}),
    printer('paused'),printer('idle'),printer('idle',{connection:'stale'}),printer('idle'),
  ]) {
    tick(16);
    assert(ui.has('Saver'));
    ui.show([entry]);
    assert(!ui.has('Dim') && !ui.has('Rest') && !ui.has('Saver'));
  }
  tick(16);
  assert(ui.has('Rest'));
  ui.show([printer()],false);
  assert(!ui.has('Dim')&&!ui.has('Rest')&&!ui.has('Saver'));
  ui.show();
  for(const event of ['pointermove','pointerdown','keydown','touchstart','wheel','focus','visibilitychange']){
    tick(16);
    assert(ui.has('Saver'));
    ui.interact(event);
    assert(!ui.has('Dim')&&!ui.has('Rest')&&!ui.has('Saver'));
  }
  tick(4);ui.interact('pointermove');tick(4);
  assert(!ui.has('Dim'));
  tick(1);assert(ui.has('Dim'));
});

test('all saver delays persist, including off, and open dialogs suppress it',t=>{
  const tick=clock(t), store=new Map(), ui=tab(store);
  ui.show([printer('printing')]);
  for(const n of [5,10,15,30,60]){
    assert.equal(ui.api.setDelay(String(n)),n);
    tick(n-1);assert(!ui.has('Saver'));
    tick(1);assert(ui.has('Saver'));
    assert.equal(tab(store).api.delay(),n);
  }
  for(const n of [-1,3,NaN,Infinity,'bad',null,true,''])assert.equal(ui.api.setDelay(n),60);
  ui.api.setDelay(0);
  tick(75);
  assert(!ui.has('Saver') && ui.has('Dim'));
  assert.equal(tab(store).api.delay(),0);
  ui.api.setDelay(5);
  tick(5);assert(ui.has('Saver'));
  ui.dialog(true);assert(!ui.has('Saver'));
  tick(12);assert(!ui.has('Saver'));
  ui.dialog(false);tick(4);assert(!ui.has('Saver'));
  tick(1);assert(ui.has('Saver'));
});

test('leaving wall or disabling protection clears all effects, timers and listeners',t=>{
  const tick=clock(t), store=new Map(), ui=tab(store);
  ui.api.observe([printer()],false,true);
  assert.equal(ui.styles.size,0);
  ui.show();tick(16);
  assert(ui.has('Rest'));
  ui.api.setEnabled(false);
  assert(!tab(store).api.enabled());
  ui.show();tick(30);
  assert.equal(ui.classes.size+ui.styles.size+ui.listeners.size,0);
  ui.api.setEnabled(true);
  assert.deepEqual(ui.position(),[0,0]);
  assert(ui.has('Active') && !ui.has('Dim'));
  tick(16);
  ui.api.observe([printer()],false,true);tick(20);
  assert.equal(ui.classes.size+ui.styles.size+ui.listeners.size,0);
  const session=tab(null);
  session.show();
  assert(session.api.enabled());
  assert.equal(session.api.setDelay(30),30);
  assert.equal(session.api.setEnabled(false),false);
});

test('preview survives motion and dialog focus, then consumes only the next deliberate input',t=>{
  clock(t);
  const ui=tab();
  for (const type of ['click','keydown']) {
    ui.api.preview();
    for (const input of ['pointermove','focus','visibilitychange','wheel','touchstart','pointerdown']) {
      ui.interact(input);
      assert(ui.classes.has('previewSaver'));
    }
    assert(ui.interact('keydown',true).defaultPrevented);
    assert(ui.classes.has('previewSaver'));
    const event=ui.interact(type);
    assert(event.defaultPrevented && event.cancelBubble);
    assert(!ui.classes.has('previewSaver'));
    assert(!ui.interact(type).defaultPrevented);
    assert.equal(ui.listeners.size,0);
  }
});

test('preview timeout resets independently and leaves stored wall preferences alone',t=>{
  const tick=clock(t), store=new Map(), ui=tab(store);
  ui.api.setEnabled(false);
  ui.api.setDelay(0);
  ui.api.preview();
  tick(0.1);
  ui.api.preview();
  tick(0.1);
  assert(ui.classes.has('previewSaver'));
  tick(0.1);
  assert(!ui.classes.has('previewSaver'));
  assert.equal(ui.listeners.size,0);
  assert.equal(tab(store).api.enabled(),false);
  assert.equal(tab(store).api.delay(),0);
});

test('preview cleanup preserves real saver motion wake and suppresses wake key shortcuts',t=>{
  const tick=clock(t), ui=tab();
  ui.show();
  ui.dialog(true);
  ui.api.preview();
  ui.dialog(false);
  ui.interact('pointermove');
  ui.interact('focus');
  assert(ui.classes.has('previewSaver'));
  ui.api.endPreview();
  assert(!ui.classes.has('previewSaver'));
  assert(ui.has('Active'));
  tick(15);
  assert(ui.has('Saver'));
  ui.interact('pointermove');
  assert(!ui.has('Saver'));
  tick(15);
  const key=ui.interact('keydown');
  assert(key.defaultPrevented && key.cancelBubble);
  assert(!ui.has('Saver'));
  assert(!ui.interact('keydown').defaultPrevented);
  ui.api.setEnabled(false);
  assert.equal(ui.listeners.size,0);
});
