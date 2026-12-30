// One run is a whole sliced plate. Planning and owner-reported outcomes never
// send instructions to a printer or infer physical success from a handoff.
import {randomUUID} from 'node:crypto';
import {recordText} from './production-records.mjs';
import {fields,requireValue} from './model-errors.mjs';

const minute=60_000;
const currencies=['USD','CAD','EUR','GBP','AUD','NZD','JPY','INR'];
const costs=['watts','energy','machine','labor','minutes','extra'];
const open=run=>run.status==='reserved' || run.status==='printing';
const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const text=(value,max=180)=>typeof value==='string' && !!value.trim() && value.length<=max;
const amount=n=>Number.isFinite(n) && n>=0 && n<=1_000_000;
const integer=(n,max)=>Number.isSafeInteger(n) && n>=0 && n<=max;
const timestamp=n=>Number.isSafeInteger(n) && n>0 && n<=8_640_000_000_000_000;
const conflict=(condition,message)=>requireValue(condition,message,409);

// Workshop stores hundredths of a gram. Keep additions and comparisons in
// integer units, rounding only the slicer's higher-precision demand upwards.
const units=value=>Math.round(value*100);
const measured=n=>amount(n) && units(n)/100===n;
// Some imported v1 balances have finer precision. Keep their remainder when
// posting a measured quantity rather than silently rounding the old balance.
const adjust=(balance,delta)=>Number.isSafeInteger(units(balance)) && units(balance)/100===balance
  ?(units(balance)+units(delta))/100:balance+delta;
const demand=(plate,margin)=>(measured(plate.grams)?units(plate.grams):Math.ceil(plate.grams*100))+units(margin);

function materialName(name) {
  return typeof name==='string'?name.trim().toUpperCase().replace(/\s+/g,' '):'';
}
function variant(name) {
  return materialName(name).replace(/^(?:BAMBU(?: LAB)?|GENERIC|SAMPLE) /,'').replace(/^(PLA|PETG) BASIC$/,'$1');
}
export function matchesMaterial(roll,plate) {
  const base=variant(plate?.material);
  const profile=variant(materialName(plate?.filament).split(' @')[0]);
  // A generic material field alone cannot authorize PLA for a PLA-CF preset.
  return !!base && (profile===base || profile.startsWith(base+' ') || profile.startsWith(base+'-')) &&
    variant(roll?.material)===profile;
}

export function quote(roll,plate,rates,actual=null) {
  fields(rates,['currency',...costs]);
  requireValue(currencies.includes(rates.currency) && costs.every(k=>amount(rates[k])),
    'Choose a supported currency and enter nonnegative rates.');
  const grams=actual===null?plate?.grams:actual?.grams;
  const hours=actual===null?plate?.seconds/3600:actual?.minutes/60;
  requireValue(amount(grams) && amount(hours) &&
    (actual===null?Number.isFinite(plate?.seconds):amount(actual?.minutes)),
    'Check the material and print time.');
  const {currency,watts,extra}=rates;
  const priced=roll?.paidIn===currency && amount(roll.price) && roll.price>0 && amount(roll.capacity) && roll.capacity>0;
  const filament=priced?roll.price*grams/roll.capacity:null;
  const energy=hours*watts*rates.energy/1000;
  const machine=hours*rates.machine;
  const labor=rates.minutes*rates.labor/60;
  const total=filament===null?null:filament+energy+machine+labor+extra;
  return {currency,filament,energy,machine,labor,extra,total};
}

// Bulk read for availability displays. Values in this map are centigrams.
export function holds(state,exceptRunId='') {
  const totals=new Map();
  const add=(id,n)=>totals.set(id,(totals.get(id)||0)+n);
  for (const order of state.records.planner) {
    if (!order.rollId) continue;
    const count=order.items.filter(item=>['queued','running','pickup'].includes(item.state)).length;
    if (!count) continue;
    conflict(measured(order.grams) && order.grams>0,'Check the material reserved by Workshop.');
    add(order.rollId,count*units(order.grams));
  }
  for (const run of state.runs) {
    if (!open(run) || run.id===exceptRunId) continue;
    conflict(run.roll?.id && measured(run.held) && run.held>0 && measured(run.margin) &&
      amount(run.plate?.grams) && run.plate.grams>0 && units(run.held)===demand(run.plate,run.margin),
      'Check the material reserved for this plate.');
    add(run.roll.id,units(run.held));
  }
  return totals;
}
export function held(state,rollId,exceptRunId='') {
  return (holds(state,exceptRunId).get(rollId)||0)/100;
}
export function validateHolds(state) {
  const rolls=new Map(state.records.rolls.map(roll=>[roll.id,roll]));
  conflict(rolls.size===state.records.rolls.length,'Resolve duplicate roll IDs in Workshop.');
  for (const [id,n] of holds(state)) {
    const roll=rolls.get(id);
    conflict(roll,'A reserved roll is missing. Restore it or release the reservation.');
    conflict(amount(roll.grams) && n/100<=roll.grams,'This roll has too little free stock. Check the other reservations.');
  }
  for (const run of state.runs) {
    if (!open(run)) continue;
    const roll=rolls.get(run.roll.id);
    conflict(['brand','color','material','capacity'].every(k=>roll[k]===run.roll[k]) && matchesMaterial(roll,run.plate),
      'Keep the same roll, material, color and capacity until its bookings are closed.');
  }
}

function checkPlate(plate) {
  fields(plate,['job','model','version','title','sourceHash','sha256','printerModel','nozzle','plate',
    'filament','material','process','copies','grams','seconds','warnings']);
  requireValue(uuid(plate.job) && uuid(plate.model) && Number.isSafeInteger(plate.version) && plate.version>0 &&
    hash(plate.sourceHash) && hash(plate.sha256) && ['P1S','H2C'].includes(plate.printerModel) &&
    [.2,.4,.6,.8].includes(plate.nozzle) && ['title','plate','filament','material','process'].every(k=>text(plate[k])) &&
    integer(plate.copies,16) && plate.copies>0 && amount(plate.grams) && plate.grams>0 &&
    integer(plate.seconds,31_536_000) && plate.seconds>0 && Array.isArray(plate.warnings) &&
    plate.warnings.length<=32 && plate.warnings.every(note=>text(note,512)),
    'Choose a completed slice with material, copies and time for one plate.');
  requireValue(recordText(plate.title,180)&&recordText(plate.process,180),
    'Use a model and process name without connection details before booking.');
}

function checkRepeat(state,id,plate) {
  const prior=state.runs.find(run=>run.id===id);
  conflict(uuid(id) && prior && ['passed','failed','partial','cancelled'].includes(prior.status),
    'Choose a closed run to repeat.');
  if (prior.status==='cancelled') {
    const source=prior.repeatOf && state.runs.find(run=>run.id===prior.repeatOf);
    conflict(!prior.supersededBy && source?.status!=='failed' && source?.status!=='partial',
      'Repeat the original outcome or its current replacement instead.');
  }
  const original=prior.plate;
  conflict(original.model===plate.model && original.version===plate.version && original.sourceHash===plate.sourceHash,
    'Repeat the original model version.');
  if (prior.status==='partial') {
    conflict(plate.job!==original.job && plate.sha256!==original.sha256 && plate.copies===prior.outcome.rejected,
      'Slice a new plate with only the rejected pieces.');
  } else if (prior.status==='failed') {
    conflict(plate.copies===original.copies && (plate.job!==original.job || plate.sha256===original.sha256),
      'Use the original plate or a new slice with the same number of pieces.');
  } else {
    conflict(plate.job===original.job && plate.sha256===original.sha256 && plate.copies===original.copies,
      'Choose the original slice to repeat this plate.');
  }
  if (prior.status==='failed' || prior.status==='partial')
    conflict(!state.runs.some(run=>run.repeatOf===id && run.status!=='cancelled'),
      'A replacement already exists. Review that run before repeating.');
}

function target(printer,plate) {
  fields(printer,['id','name','model']);
  requireValue(printer.model===plate.printerModel && typeof printer.name==='string' && printer.name.length<=160 &&
    (printer.id==='' || (typeof printer.id==='string' && /^[a-f0-9]{24}$/.test(printer.id) && !!printer.name.trim())),
    'Choose a printer that matches this slice.');
  requireValue(recordText(printer.name),'Choose a printer name without connection details before booking or starting.');
  return {...printer};
}

function checkWindow(state,run,start,end) {
  if (!run.printer.id) return;
  for (const other of state.runs) {
    if (!open(other) || other.id===run.id || other.printer.id!==run.printer.id) continue;
    const printing=other.status==='printing';
    // Once started, availability follows physical time. Keep the original
    // scheduled interval intact for comparing the plan with the outcome.
    const from=printing?other.started:other.start;
    const to=printing?from+other.plate.seconds*1000+other.cool*minute:other.end;
    conflict(end<=from || start>=to,'This printer is already booked for part of that time.');
  }
}
function schedule(state,run,start,now) {
  requireValue(timestamp(start) && start>=now-5*minute && start<=now+5*366*1440*minute,
    'Choose a start time within the next five years.');
  run.start=Math.max(start,now);
  run.end=run.start+run.plate.seconds*1000+(run.prep+run.cool)*minute;
  requireValue(timestamp(run.end),'Check the plate duration.');
  checkWindow(state,run,run.start,run.end);
}

export function reserve(state,input,plate,printer,now) {
  fields(input,['rollId','start','prep','cool','margin','rates','repeatOf']);
  requireValue(timestamp(now) && text(input.rollId,128) && integer(input.prep,1440) && integer(input.cool,1440) &&
    measured(input.margin),'Check the roll, preparation time, cooldown and extra grams.');
  checkPlate(plate);
  if (input.repeatOf!==undefined) checkRepeat(state,input.repeatOf,plate);
  const stock=state.records.rolls.find(roll=>roll.id===input.rollId);
  conflict(stock && matchesMaterial(stock,plate),'Choose a Workshop roll matching the sliced filament.');
  const {id,brand,material,color,capacity,price,paidIn=''}=stock;
  const roll={id,brand,material,color,capacity,price,paidIn};
  const estimate=quote(roll,plate,input.rates);
  const run={id:randomUUID(),plate:{...plate,warnings:[...plate.warnings]},printer:target(printer,plate),
    roll,prep:input.prep,cool:input.cool,margin:input.margin,held:demand(plate,input.margin)/100,
    rates:{...input.rates},estimate,created:now,status:'reserved'};
  if (input.repeatOf) run.repeatOf=input.repeatOf;
  schedule(state,run,input.start,now);
  const runs=[run,...state.runs];
  validateHolds({...state,runs});
  state.runs=runs;
  return run;
}

export function checkStart(state,run,context,now) {
  const printer=target(context?.printer,run.plate);
  conflict(printer.id && (!run.printer.id || printer.id===run.printer.id),
    'Assign the intended printer before recording a start.');
  conflict(!state.runs.some(other=>other.status==='printing' && other.printer.id===printer.id) &&
    !state.records.planner.some(order=>order.items.some(item=>item.printer===context.printerKey &&
      ['running','pickup'].includes(item.state))),'Finish the current run on this printer first.');
  checkWindow(state,{...run,printer},now,now+run.plate.seconds*1000+run.cool*minute);
  return printer;
}

function start(state,run,context,now) {
  const printer=checkStart(state,run,context,now);
  run.printer=printer;
  const {receipt}=context;
  if (printer.model==='P1S') {
    conflict(!run.plate.warnings.length && uuid(receipt?.id) && ['opened','claimed'].includes(receipt.state) &&
      receipt.job===run.plate.job && receipt.archive===run.plate.sha256 && receipt.printer===printer.id &&
      timestamp(receipt.created) && receipt.created>=run.created && receipt.created<=now &&
      !state.runs.some(other=>other.receiptId===receipt.id),
      'Review and approve a fresh Studio handoff for this reserved plate and printer.');
    run.receiptId=receipt.id;
  } else {
    conflict(receipt==null,'Confirm the H2C print manually after checking it in Studio.');
  }
  run.status='printing';
  run.started=now;
}

function outcome(run,input) {
  const {good,rejected,grams,minutes}=input;
  requireValue(integer(good,run.plate.copies) && integer(rejected,run.plate.copies) &&
    good+rejected===run.plate.copies,'Count every piece on the plate once.');
  requireValue(measured(grams) && amount(minutes),'Enter the actual grams and print minutes, including any failed pieces.');
  const reason=input.reason===undefined?'':input.reason;
  requireValue(typeof reason==='string' && reason.length<=500 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(reason) &&
    (!rejected || !!reason.trim()),'Explain rejected pieces in up to 500 characters.');
  requireValue(recordText(reason,500),'Keep connection details out of the inspection notes.');
  const waste=!good?grams:!rejected?0:input.waste??null;
  requireValue(input.waste==null || (measured(input.waste) && input.waste<=grams && input.waste===waste),
    'Waste must agree with the measured material and rejected pieces.');
  const cost=quote(run.roll,run.plate,run.rates,{grams,minutes});
  return {good,rejected,grams,minutes,waste,reason:reason.trim(),cost,passportId:randomUUID()};
}

const clipped=(s,max)=>s.slice(0,max).replace(/[\ud800-\udbff]$/,'');
function passport(run,printerKey) {
  const {plate,roll,outcome:o}=run;
  // Workshop's legacy outcomes have no partial state. Keep the rejection
  // actionable there and preserve the exact yield in the production record.
  const prefix=run.status==='partial'?o.good+' passed, '+o.rejected+' rejected. ':'';
  return Object.freeze({id:o.passportId,at:run.finished,name:clipped(plate.title,160),
    printer:printerKey,printerName:run.printer.name,rollId:roll.id,
    rollName:[roll.brand,roll.material,roll.color].filter(Boolean).join(' · '),
    nozzle:String(plate.nozzle),profile:clipped(plate.process,160),digest:plate.sha256,plate:1,
    estimated:plate.grams,actual:o.grams,result:o.rejected?'failed':'passed',
    reason:clipped(prefix+o.reason,500),fix:'',resolved:false});
}

function finish(state,run,input,context,now) {
  const result=outcome(run,input);
  const {rolls,passports}=state.records;
  const roll=rolls.find(row=>row.id===run.roll.id);
  conflict(roll && matchesMaterial(roll,run.plate) && amount(roll.grams) &&
    Number.isFinite(roll.used) && roll.used>=0,'Restore the reserved roll before recording this print.');
  conflict(result.grams<=roll.grams,'Check the measured usage and remaining stock.');
  const next={...roll,grams:adjust(roll.grams,-result.grams),used:adjust(roll.used,result.grams)};
  conflict(next.used<=Number.MAX_SAFE_INTEGER && (!result.grams || next.used>roll.used),'Check the roll usage total.');
  run.status=!result.rejected?'passed':result.good?'partial':'failed';
  run.outcome=result;
  run.finished=now;
  return {...state.records,rolls:rolls.map(row=>row===roll?next:row),
    passports:[passport(run,context.printerKey),...passports]};
}

const actions={
  move:['start'],cancel:[],start:['confirmed'],
  finish:['good','rejected','grams','minutes','waste','reason','confirmed']
};

export function transition(state,input,context,now) {
  requireValue(typeof input?.action==='string' && Object.hasOwn(actions,input.action),'Choose a production action.');
  fields(input,['id','action',...actions[input.action]]);
  requireValue(uuid(input.id) && timestamp(now));
  const current=state.runs.find(run=>run.id===input.id);
  requireValue(current,'This production run no longer exists.',404);
  conflict(current.status===(input.action==='finish'?'printing':'reserved'),
    'This run changed. Refresh before recording another action.');
  conflict(now>=current.created && (current.started===undefined || now>=current.started),'Check the host clock and try again.');
  if (input.action==='start' || input.action==='finish') {
    requireValue(input.confirmed===true,'Confirm the physical print before recording this action.');
    conflict(typeof context?.printerKey==='string' && /^[a-f0-9]{18}$/.test(context.printerKey),
      'Check the printer assignment for this run.');
  }

  // Build a candidate first. A failed stock or scheduling check must never
  // release a hold, issue a passport or leave an incomplete state change.
  const run={...current};
  let records=state.records;
  switch (input.action) {
    case 'cancel':
      run.status='cancelled';
      run.finished=now;
      break;
    case 'move':
      run.printer=target(context?.printer,run.plate);
      schedule(state,run,input.start,now);
      break;
    case 'start':
      start(state,run,context,now);
      break;
    case 'finish':
      records=finish(state,run,input,context,now);
      break;
  }
  const runs=state.runs.map(row=>row===current?run:row);
  validateHolds({records,runs});
  state.records=records;
  state.runs=runs;
  return run;
}
