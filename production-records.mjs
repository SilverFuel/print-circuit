// The only Workshop data eligible for owner production. Observations, settings
// and all other v1 sections stay in the originating browser.
import {createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {requireValue} from './model-errors.mjs';

const sections=['rolls','planner','passports','calibrations','projects','costPresets'];
const currencies=['USD','CAD','EUR','GBP','AUD','NZD','JPY','INR'];
const printerId=value=>typeof value==='string' && /^[a-f0-9]{18}$/.test(value);
const alias=value=>typeof value==='string' && /^[a-f0-9]{24}$/.test(value);
const timestamp=value=>Number.isSafeInteger(value) && value>0 && value<=8640000000000000;
const rate=value=>Number.isFinite(value) && value>=0 && value<=1000000;
const weight=value=>value===null || Number.isFinite(value) && value>=0 && value<=Number.MAX_SAFE_INTEGER;
const grams=value=>rate(value) && value>=0.01 && Math.round(value*100)/100===value;
const plate=value=>value===null || Number.isSafeInteger(value) && value>0;
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/i.test(value);
const identifier=value=>typeof value==='string' && /^[\w-]{1,128}$/.test(value) &&
  !/^(?:__proto__|constructor|prototype|example(?:-.*|\d*))$/i.test(value);
const validDate=value=>typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;

// Match the v1 portable backup budget. Check plain JSON before serialization so
// sparse arrays, hidden fields and non-finite values cannot change on replay.
export const maxSectionBytes=10*1024*1024;
export function boundedJSON(value) {
  const invalid='Use only supported production record fields.';
  const large='This production record set exceeds 10 MiB.';
  const forbidden=/^(?:__proto__|prototype|constructor|manual|ip|foundIP|studioIP|(?:ip_?)?address|serial(?:_?number)?|(?:user_?)?access_?code|tag_?uid|password|token|credentials)$/i;
  let budget=maxSectionBytes;
  function visit(v,depth) {
    requireValue(depth<=12,invalid);
    requireValue(--budget>=0,large,413);
    if (typeof v==='string') {
      requireValue(v.length<=4096 && v.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(v),invalid);
      budget-=v.length;
    } else if (v!==null && typeof v==='object') {
      const array=Array.isArray(v);
      if (array) requireValue(v.length<=100000 && Object.getPrototypeOf(v)===Array.prototype,invalid);
      else requireValue([Object.prototype,null].includes(Object.getPrototypeOf(v)),invalid);
      const keys=Object.keys(v);
      requireValue(Reflect.ownKeys(v).length===keys.length+Number(array) &&
        (array?keys.length===v.length:keys.length<=128),invalid);
      for (const [i,key] of keys.entries()) {
        requireValue(array?key===String(i):key.length<=128 && key.isWellFormed() &&
          !/[\p{Cc}\p{Cf}]/u.test(key) && !forbidden.test(key),invalid);
        const field=Object.getOwnPropertyDescriptor(v,key);
        requireValue(Object.hasOwn(field,'value'),invalid);
        if (!array) budget-=key.length+3;
        visit(field.value,depth+1);
      }
    } else requireValue(v===null || typeof v==='boolean' || Number.isFinite(v),invalid);
  }
  visit(value,0);
  const json=JSON.stringify(value);
  requireValue(Buffer.byteLength(json)<=maxSectionBytes,large,413);
  return json;
}

function shape(row,required,optional=[]) {
  return !!row && typeof row==='object' && !Array.isArray(row) &&
    required.every(k=>Object.hasOwn(row,k)) && Object.keys(row).every(k=>required.includes(k)||optional.includes(k));
}
function text(value,max=160) {
  if (typeof value!=='string' || value.length>max) return false;
  // Never migrate fields that contain recognizable connection details.
  if (/\b(?:access[ _-]?code|password|credentials?|serial(?:[ _-]?number)?|token|tag[ _-]?uid)["']?\s*[:=]\s*\S/i.test(value)) return false;
  const addresses=value.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b|[\da-f]*:[\da-f:]+/gi);
  return !addresses?.some(address=>isIP(address));
}
export {text as recordText};
const named=(value,max)=>text(value,max) && !!value.trim();
const unique=(rows,key='id')=>new Set(rows.map(r=>r[key])).size===rows.length;

// Accept current unit IDs and v1's legacy array indexes only. Normalize for
// duplicate checks without rewriting either assignment in the imported copy.
function physicalSlot(value) {
  if (typeof value!=='string') return null;
  const m=/^\["([a-f0-9]{18})",(?:"ams:(0|[1-9]\d{0,2})"|(0|[1-9]\d{0,2})),([1-9])\]$/.exec(value);
  if (!m || Number(m[2]??m[3])>135) return null;
  return [m[1],m[2]??m[3],m[4]].join('/');
}

function stockFor(rolls) {
  const stock=new Map(), slots=new Set(), tags=new Set();
  for (const r of rolls) {
    requireValue(shape(r,['id','brand','material','color','capacity','grams','tare','price','location','low','used','slot','tag'],
      ['paidIn','sticker','weighedAt']) && identifier(r.id) && !stock.has(r.id) &&
      text(r.brand,60) && named(r.material,60) && text(r.location,60) &&
      typeof r.color==='string' && /^#[\da-f]{6}$/i.test(r.color) &&
      ['grams','capacity','tare','low','price'].every(k=>rate(r[k])) && r.capacity>0 && r.grams<=r.capacity &&
      r.used!==null && weight(r.used) && (r.paidIn===undefined || r.paidIn==='' || currencies.includes(r.paidIn)) &&
      (r.weighedAt===undefined || timestamp(r.weighedAt)) &&
      (r.tag==='' || alias(r.tag) && r.slot==='') && (r.sticker===undefined || alias(r.sticker)),
    'Check each roll, its currency and its local tag assignments.');
    if (r.slot!=='') {
      const key=physicalSlot(r.slot);
      requireValue(key && !slots.has(key),'Check for an invalid or duplicate AMS slot.');
      slots.add(key);
    }
    for (const tag of [r.tag,r.sticker]) if (tag) {
      requireValue(!tags.has(tag),'A roll tag is assigned more than once.');
      tags.add(tag);
    }
    stock.set(r.id,r.grams);
  }
  return stock;
}

function setup(r,fields) {
  return shape(r,['id','at','printer','printerName','rollId','rollName','nozzle',...fields]) &&
    named(r.id) && /^[\w:-]+$/.test(r.id) && timestamp(r.at) && (r.printer==='' || printerId(r.printer)) &&
    text(r.printerName) && (r.rollId==='' || identifier(r.rollId)) && text(r.rollName,320) && text(r.nozzle);
}
function passport(r) {
  if (!setup(r,['name','profile','digest','plate','estimated','actual','result','reason','fix','resolved'])) return false;
  if (r.id.startsWith('observed:')) {
    const observed=/^observed:([a-f0-9]{18}):(\d+)$/.exec(r.id);
    if (!observed || observed[1]!==r.printer || !timestamp(Number(observed[2]))) return false;
  }
  return named(r.name) && text(r.profile) && (r.digest==='' || digest(r.digest)) && plate(r.plate) &&
    weight(r.estimated) && weight(r.actual) && ['passed','failed','cancelled','unknown'].includes(r.result) &&
    text(r.reason,500) && text(r.fix,500) && typeof r.resolved==='boolean' && (!r.resolved || r.result==='failed' && !!r.fix.trim());
}
function calibration(r) {
  if (!setup(r,['kind','value','passed','notes']) || !r.printer || !r.rollId) return false;
  const mm=/^(\d*\.?\d+)\s*(?:mm)?$/i.exec(r.nozzle.trim());
  return mm && Number(mm[1])>0 && Number(mm[1])<=10 &&
    ['flow','pressure','temperature','speed','retraction'].includes(r.kind) &&
    typeof r.passed==='boolean' && Number.isFinite(r.value) &&
    (r.value>0 || r.value===0 && ['pressure','retraction'].includes(r.kind)) && text(r.notes,500);
}

function validateOrders(orders,stock,passports) {
  const held=new Map();
  const outcomes=new Map(passports.map(p=>[p.id,p]));
  const closed={done:'passed',failed:'failed',cancelled:'cancelled'};
  for (const o of orders) {
    requireValue(shape(o,['name','minutes','grams','from','due','items'],['rollId','multi','digest','plate','nozzle','profile']) &&
      named(o.name) && Number.isInteger(o.minutes) && o.minutes>0 && o.minutes<=43200 &&
      (o.grams===null || grams(o.grams) && o.grams<=100000) &&
      validDate(o.from) && (o.due==='' || validDate(o.due) && o.due>=o.from) &&
      (o.rollId===undefined || o.rollId==='' || identifier(o.rollId) && !o.multi && o.grams>0) &&
      (o.multi===undefined || typeof o.multi==='boolean') &&
      (o.digest===undefined || o.digest==='' || digest(o.digest) && o.digest===o.digest.toLowerCase()) &&
      (o.plate===undefined || plate(o.plate)) && ['nozzle','profile'].every(k=>o[k]===undefined || text(o[k])) &&
      Array.isArray(o.items) && o.items.length>0 && o.items.length<=200,'Check the dates, quantities and roll for each order.');
    for (const item of o.items) {
      requireValue(shape(item,['state','printer','retries'],['outcomeId']) &&
        ['queued','running','pickup','done','failed','cancelled'].includes(item.state) &&
        (item.printer==='' || printerId(item.printer)) && Number.isSafeInteger(item.retries) && item.retries>=0,
      'Check the state and printer alias of each planned copy.');
      const result=closed[item.state];
      if (item.outcomeId!==undefined) {
        const outcome=outcomes.get(item.outcomeId);
        requireValue(result && outcome?.result===result && outcome.printer===item.printer,
          'An order has a missing, repeated or mismatched passport.');
        outcomes.delete(item.outcomeId);
      }
      if (!result && o.rollId) {
        requireValue(stock.has(o.rollId),'An open order refers to a missing roll.');
        const balance=stock.get(o.rollId);
        const used=(held.get(o.rollId)||0)+Math.round(o.grams*100);
        requireValue(used/100<=balance,'Open orders reserve more filament than is on a roll.');
        held.set(o.rollId,used);
      }
    }
  }
}

const rates=['watts','energy','machine','labor'];
function project(p) {
  return shape(p,['id','name','currency',...rates,'minutes','items']) && identifier(p.id) && named(p.name,60) &&
    currencies.includes(p.currency) && rates.every(k=>rate(p[k])) && rate(p.minutes) &&
    Array.isArray(p.items) && p.items.length>0 && p.items.length<=100 &&
    p.items.every(i=>shape(i,['name','rollId','qty','grams','minutes','hardware']) && named(i.name,60) &&
      identifier(i.rollId) && Number.isInteger(i.qty) && i.qty>=1 && i.qty<=10000 &&
      grams(i.grams) && rate(i.minutes) && rate(i.hardware));
}
function preset(p) {
  const amounts=['kg',...rates,'failure','pack','profit'];
  return shape(p,['name','currency',...amounts]) && named(p.name,60) && currencies.includes(p.currency) && amounts.every(k=>rate(p[k]));
}

export function validateRecords(records) {
  boundedJSON(records);
  requireValue(shape(records,sections) && sections.every(k=>Array.isArray(records[k])),
    'Choose all six linked Workshop sections from the owner browser.');
  const {rolls,planner,passports,calibrations,projects,costPresets}=records;
  // History can outlive stock. Recipes explicitly support archived rolls and
  // need a replacement before quoting. Only open copies reserve material.
  const stock=stockFor(rolls);
  requireValue(passports.every(passport) && unique(passports),'Check the print passports and their identifiers.');
  requireValue(calibrations.every(calibration) && unique(calibrations),'Check calibrations and their setup.');
  requireValue(projects.every(project) && unique(projects),'Check each project, its currency and its recipe.');
  requireValue(costPresets.every(preset) && unique(costPresets,'name'),'Check the rate presets, names and currencies.');
  validateOrders(planner,stock,passports);
  return records;
}

export function fingerprint(records) {
  // Keep every array in owner order. Object key order is not an edit.
  const canonical=JSON.stringify(validateRecords(records),(_,v)=>
    v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  return createHash('sha256').update(canonical).digest('hex');
}
