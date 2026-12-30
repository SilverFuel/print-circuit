import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';

const window={};
runInNewContext(readFileSync(new URL('../public/production.js',import.meta.url),'utf8'),{window});
const {nextOpening}=window.CircuitProduction;
const m=60000;
const block=(id,from,to,status='reserved',printer='one')=>
  ({id,start:from*m,end:to*m,printer:{id:printer},status});

test('schedule suggestions preserve gaps and include setup and turnaround on both sides',()=>{
  const rows=[block('evening',160,180),block('early',110,120),block('noon',130,140.5),
    block('released',95,220,'cancelled'),block('other',85,400,'reserved','two')];
  const before=structuredClone(rows);
  const when=(minutes,cool=2,omit)=>nextOpening(rows,'one',minutes*m,300,3,cool,omit).start/m;
  assert.equal(when(100),100);
  assert.equal(when(101),120);
  assert.equal(when(101,3),141);
  assert.equal(when(110,2,'early'),110);
  assert.equal(when(111,11),141);
  assert.equal(when(111,12),180);
  assert.equal(when(180.1),181);
  assert.equal(nextOpening(rows,'',105*m,3600,4,5).start,105*m);
  assert.deepEqual(rows,before);
});

test('a late recorded start shifts availability without losing cooling time',()=>{
  const running={...block('running',100,121,'printing'),started:120*m+5000,plate:{seconds:600},cool:5};
  const {start,end}=nextOpening([running],'one',121*m,600,4,5);
  assert.equal(start,136*m);
  assert.equal(end,155*m);
});
