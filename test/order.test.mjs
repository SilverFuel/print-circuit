import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('../public/order.js',import.meta.url),'utf8');
const devices = (...ids) => ids.map(id=>({id}));
const ids = list => Array.from(list,d=>d.id);
const printers = devices('a','b','c','d');

function create(storage = new Map()) {
  const localStorage = {
    getItem:key=>storage.get(key),
    setItem:(key,value)=>storage.set(key,value),
    removeItem:key=>storage.delete(key)
  };
  const win = new EventTarget();
  const document = {elementFromPoint:()=>null};
  runInNewContext(script, {
    window:win, document, localStorage, AbortController,
    requestAnimationFrame:()=>1, cancelAnimationFrame:()=>{}
  });
  return {order:win.PrintroomOrder, document};
}

test('moving uses final one-based slots and survives new objects, renames and reloads',()=>{
  const storage = new Map();
  const {order} = create(storage);
  assert.notEqual(order.sort(printers),printers);
  order.move('a',3);
  assert.deepEqual(ids(order.sort(printers)),['b','c','a','d']);
  order.move('d',1);
  const next = create(storage).order;
  const changed = printers.map(d=>({...d,name:'changed',state:'paused'}));
  assert.deepEqual(ids(next.sort(changed)),['d','b','c','a']);
  assert.deepEqual(ids(printers),['a','b','c','d']);
  assert(!JSON.stringify([...storage]).includes('changed'));
});

test('hidden placements survive moves, new printers append, samples and reset stay separate',()=>{
  const {order} = create();
  order.sort(printers);
  order.move('d',1);
  assert.deepEqual(ids(order.sort(devices('a','c','d'))),['d','a','c']);
  order.move('c',1);
  assert.deepEqual(ids(order.sort(devices('new','a','b','c','d'))),['c','d','b','a','new']);
  const samples = devices('example0','example1');
  order.sort(samples);
  order.move('example0',2);
  assert.deepEqual(ids(order.sort(samples)),['example1','example0']);
  order.reset();
  assert.deepEqual(ids(order.sort(samples)),['example0','example1']);
  assert.deepEqual(ids(order.sort(printers)),['c','d','b','a']);
  order.reset();
  assert.deepEqual(ids(order.sort(printers)),ids(printers));
});

test('bad slots and unavailable storage cannot scramble the room',()=>{
  const storage = new Map([['pr-room-order','invalid json']]);
  const {order} = create(storage);
  assert.deepEqual(ids(order.sort(printers)),ids(printers));
  for(const slot of [0,1,-1,2.5,6,NaN,'3']) order.move('a',slot);
  order.move('missing',2);
  assert.deepEqual(ids(order.sort(printers)),ids(printers));
  storage.set=()=>{throw Error('storage disabled')};
  order.move('a',2);
  assert.deepEqual(ids(order.sort(printers)),['b','a','c','d']);
});

function edit() {
  const {order,document} = create();
  const fleet = new EventTarget();
  const changes = [];
  let captured=false;
  const cards = new Map(printers.map(({id})=>[id,{
    dataset:{id},parentElement:fleet,classList:new Set(),
    matches:()=>true,closest(selector){return selector==='.card[data-id]'?this:null},
    setPointerCapture(){captured=true},hasPointerCapture(){return captured},
    releasePointerCapture(){captured=false},focus(){this.focused=true},scrollIntoView(){},
    querySelector:()=>null
  }]));
  for(const card of cards.values()) card.classList.remove=card.classList.delete;
  fleet.contains=element=>fleet.children.includes(element);
  function render(){
    fleet.children=order.sort(printers).map(d=>cards.get(d.id));
    fleet.children.forEach((card,i)=>card.offsetTop=100*Math.floor(i/2));
  }
  render();
  order.begin(fleet,(id,slot)=>{changes.push([id,slot]);render()});
  function event(type,id,fields={}) {
    const e=new Event(type,{cancelable:true});
    Object.defineProperty(e,'target',{value:cards.get(id)});
    Object.assign(e,{isPrimary:true,button:0,pointerId:1,clientX:0,clientY:0},fields);
    fleet.dispatchEvent(e);
    return e;
  }
  return {order, event, changes, cards, document};
}

test('keyboard movement uses rendered rows, restores focus and ends cleanly',()=>{
  const {order,event,changes,cards}=edit();
  for(const key of ['ArrowDown','ArrowRight','Home','End'])event('keydown','a',{key});
  assert.deepEqual(changes,[['a',3],['a',4],['a',1],['a',4]]);
  assert(cards.get('a').focused);
  order.end();
  event('keydown','a',{key:'Home'});
  assert.equal(changes.length,4);
});

test('pointer drag supports touch and mouse, ignores taps and cancels safely',()=>{
  const {order,event,changes,cards,document}=edit();
  document.elementFromPoint=()=>cards.get('c');
  event('pointerdown','a');
  event('pointermove','a',{clientX:2});
  event('pointerup','a');
  assert.deepEqual(changes,[]);
  event('pointerdown','a');
  event('pointermove','a',{clientX:100});
  assert(cards.get('a').classList.has('dragging'));
  assert(cards.get('c').classList.has('dropTarget'));
  event('pointercancel','a');
  assert.deepEqual(changes,[]);
  for(const pointerType of ['touch','mouse']){
    event('pointerdown','a',{pointerType});
    event('pointermove','a',{pointerType,clientY:100});
    event('pointerup','a',{pointerType,clientY:100});
    assert(event('click','a',{detail:1}).defaultPrevented);
    assert.equal(cards.get('a').classList.size,0);
    assert.equal(cards.get('c').classList.size,0);
  }
  assert.deepEqual(changes,[['a',3],['a',2]]);
  order.end();
});

test('cancelling over a card suppresses the release click but preserves the next tap',()=>{
  for (const abort of ['keydown','pointercancel','lostpointercapture']) {
    const {order,event,changes,cards,document}=edit();
    document.elementFromPoint=()=>cards.get('a');
    event('pointerdown','a');
    event('pointermove','a',{clientX:20});
    event(abort,'a',{key:'Escape'});
    event('pointerup','a');
    assert(event('click','a',{detail:1}).defaultPrevented,abort);
    assert.equal(cards.get('a').classList.size,0);
    assert.deepEqual(changes,[]);
    event('pointerdown','a');
    event('pointerup','a');
    assert(!event('click','a',{detail:1}).defaultPrevented);
    order.end();
  }
});
