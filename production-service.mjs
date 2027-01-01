// Production records attest to an owner's decisions. They never start a
// printer, consume a print approval or infer an outcome from telemetry.
import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {productionStore} from './production-store.mjs';
import labels from './public/labels.js';
import {fingerprint,validateRecords} from './production-records.mjs';
import {held,holds as heldUnits,validateHolds,reserve,transition,matchesMaterial,checkStart} from './production-engine.mjs';
import {fields,requireValue,LibraryError} from './model-errors.mjs';
import {printChoices,printKey} from './print-checks.mjs';

const sections=['planner','rolls','passports','calibrations','projects','costPresets'];
export const productionOps=new Set(['production-workshop','production-preview','production-enable',
  'production-update','production-board','production-feedback','production-quote','production-reserve','production-change']);
const uuid=v=>typeof v==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const isOpen=r=>r.status==='reserved'||r.status==='printing';
const sum=b=>createHash('sha256').update(b).digest('hex');
const conflict='Production changed in another view. Refresh and check the latest records.';
const missing='Set up shared production in Workshop on the host computer.';
const denied='Reopen the owner session.';
const guard=(value,message=conflict)=>requireValue(value,message,409);
const counts=records=>Object.fromEntries(sections.map(k=>[k,records[k].length]));
const hostKey=d=>/^[a-f0-9]{18}$/.test(d.id)?d.id:sum('printer/'+d.id).slice(0,18);
const priceRoll=({id,material,brand,color,grams,capacity,price,paidIn,low})=>
  ({id,code:labels.code(id),material,brand,color,grams,capacity,price,paidIn:paidIn||'',low});
// Use the existing printed Workshop lookup code, never a raw RFID or slot.
function ownerRun({receiptId,printerKey,roll,...row}) {
  return {...row,roll:{...roll,code:labels.code(roll.id)}};
}
function plateOf({job,facts}) {
  const s=job.settings;
  return {job:job.id,model:job.model,version:job.version,title:job.title,sourceHash:job.sourceHash,
    sha256:job.sha256,printerModel:facts.model,nozzle:facts.nozzle,plate:s.plate,filament:s.filament,
    material:facts.material,process:s.process,copies:s.copies,grams:job.info.grams,seconds:job.info.seconds,
    warnings:job.warnings};
}
function printersFor(snapshot) {
  const choices=printChoices(snapshot);
  return choices.map(({id,name,model,connection,state,age})=>({id,name,model,connection,state,age}));
}
function printerFor(snapshot,id,model) {
  if (id==='') return {id:'',name:'Unassigned',model};
  const all=printersFor(snapshot);
  const matches=all.filter(d=>d.id===id);
  guard(matches.length===1 && matches[0].model===model,'Choose a visible printer matching this slice.');
  const {name}=matches[0];
  guard(all.filter(p=>p.name.toLowerCase()===name.toLowerCase()).length===1,
    'Give each printer a unique name in Settings before assigning a run.');
  return {id,name,model};
}
const device=(snapshot,id)=>snapshot.enabled && snapshot.devices.find(d=>!d.hidden && printKey(d)===id);

// This small projection is used by existing Workshop views. It contains
// only the outstanding reservations, never an archive, approval or token.
function workshop(state) {
  if (!state) return {enabled:false};
  const {revision,records,runs}=state;
  const reservations=runs.filter(isOpen).map(r=>({id:r.id,title:r.plate.title,version:r.plate.version,
    state:r.status,rollId:r.roll.id,grams:r.held,printer:r.printerKey||'',printerName:r.printer.name,
    start:r.started??r.start,end:r.started?r.started+r.plate.seconds*1000+r.cool*60000:r.end}));
  const entries=runs.filter(r=>r.outcome).map(r=>({id:r.id,passport:r.outcome.passportId,
    good:r.outcome.good,rejected:r.outcome.rejected,status:r.status}));
  return {enabled:true,revision,records,reservations,entries};
}

function projections(state,snapshot,printing,plate) {
  const printers=printersFor(snapshot);
  const {revision,records}=state;
  const totals=heldUnits(state);
  const rolls=records.rolls.map(r=>({...priceRoll(r),reserved:(totals.get(r.id)||0)/100,
    ...(plate?{compatible:matchesMaterial(r,plate)}:{})}));
  const holds=state.runs.length || plate?printing.holds():new Map();
  const runs=state.runs.map(run=>{
    const row=ownerRun(run);
    const visible=printers.find(p=>p.id===row.printer.id);
    if (row.printer.id && !visible) row.printer={...row.printer,name:'Printer unavailable'};
    if (isOpen(row)) row.observed=visible?.connection==='live'?visible.state:'unknown';
    const receipt=holds.get(row.plate.job);
    if (receipt?.run===row.id) row.handoff=receipt.state;
    return row;
  });
  return {enabled:true,revision,runs,rolls,printers,presets:records.costPresets,prior:plate?holds.get(plate.job)?.state:null};
}

function protectHistory(before,next) {
  const comparable=({fix,resolved,...rest})=>sum(JSON.stringify(rest,Object.keys(rest).sort()));
  const source=new Map(before.records.passports.map(r=>[r.id,r]));
  const target=new Map(next.passports.map(r=>[r.id,r]));
  for (const r of before.runs) {
    const id=r.outcome?.passportId;
    if (!id) continue;
    guard(target.has(id) && source.has(id) && comparable(target.get(id))===comparable(source.get(id)),
      'Keep the original production outcome. Only its confirmed fix can be updated in History.');
  }
}

export function productionService(directory,slices,{printSnapshot,now=Date.now},onChange) {
  const db=productionStore(directory);
  let preview;
  const current=revision=>{
    const state=db.read();
    guard(state,missing);
    if (revision!==undefined) guard(state.revision===revision);
    return state;
  };
  function linked(job,printer,slot,snapshot,expected) {
    const state=db.read();
    const wrong={block:'This reservation changed. Open the intended run in Production and check its printer.'};
    if (!state) return expected?wrong:{};
    const active=state.runs.filter(r=>isOpen(r) && r.plate.job===job.id);
    if (state.runs.some(r=>r.printer.id===printer && r.status==='printing'))
      return {block:'Inspect the run already in progress on this printer before another handoff.'};
    if (!active.length) return expected?wrong:{};
    const matches=active.filter(r=>r.printer.id===printer && r.status==='reserved' && (!expected||r.id===expected));
    if (matches.length>1) return {block:'Several runs use this plate. Open the exact booking in Production to review it.'};
    const [run]=matches;
    if (!run) return {block:'Assign this run to the selected printer in Production first, or check the run already in progress.'};
    if (run.plate.sha256!==job.sha256)
      return {block:'Check the current production run and plate before another handoff.'};
    const roll=state.records.rolls.find(r=>r.id===run.roll.id);
    const machine=device(snapshot,printer);
    const tray=machine?.slots?.find(s=>s.unit+'-'+s.number===slot);
    const key=tray&&JSON.stringify([machine.id,'ams:'+tray.unit,tray.number]);
    const old=tray&&JSON.stringify([machine.id,tray.unit,tray.number]);
    const assigned=tray?state.records.rolls.filter(r=>r.tag?r.tag===tray.tag:r.slot===key||r.slot===old):[];
    if (roll?.slot&&!roll.slot.includes('"ams:'))
      return {block:'This roll uses an older slot assignment. Unassign it in Filament, save, then assign the current AMS slot.'};
    if (!roll || !machine || !tray || roll.grams<held(state,roll.id) ||
      assigned.some(r=>r.id!==roll.id) || (roll.tag?roll.tag!==tray.tag:roll.slot && roll.slot!==key))
      return {block:'Check the reserved roll and other assignments to this slot in Filament. Select the matching loaded slot.'};
    try {
      checkStart(state,run,{printer:printerFor(snapshot,printer,run.plate.printerModel),printerKey:hostKey(machine)},now());
    } catch(error) {
      if (error instanceof LibraryError) return {block:error.message};
      throw error;
    }
    return {run:run.id,detail:'Verify '+[roll.brand,roll.material,roll.color,labels.code(roll.id)].filter(Boolean).join(' · ')+
      ' is loaded with at least '+run.held+' g for run '+run.id.slice(0,8)+'.',key:sum(JSON.stringify([run.id,run.start,roll.id,roll.color,roll.material,roll.tag,roll.slot]))};
  }
  function checked(ctx) {
    requireValue(ctx.valid(),denied,403);
    guard(ctx.stable(),'The library changed. Refresh before continuing.');
  }
  async function inspect(id,hash,ctx,libraryRevision) {
    requireValue(uuid(id) && typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash));
    const verified=await slices.inspectPlate(id,false,ctx.valid,libraryRevision!==undefined);
    checked(ctx);
    if (libraryRevision!==undefined) guard(verified.revision===libraryRevision,
      'The model changed. Return to Models and check the version before repeating.');
    guard(verified.job.sha256===hash,'This is a different slice. Reopen the result and review its settings.');
    return plateOf(verified);
  }
  function save(revision,ctx,operation) {
    requireValue(Number.isSafeInteger(revision) && revision>0);
    checked(ctx);
    const next=db.update(revision,state=>{
      operation(state);
      validateHolds(state);
      checked(ctx);
      return {records:state.records,runs:state.runs};
    });
    onChange();
    return next;
  }
  async function run(op,data,ctx,printing) {
    requireValue(ctx.valid() && productionOps.has(op),denied,403);
    if (op==='production-feedback') {
      fields(data,[]);
      return {printers:printersFor(printSnapshot()),now:now()};
    }
    if (op==='production-board') {
      fields(data,['job','sha256']);
      const state=db.read();
      if (!state) return {enabled:false};
      const plate=data.job!==undefined||data.sha256!==undefined?await inspect(data.job,data.sha256,ctx):null;
      return {...projections(plate?current():state,printSnapshot(),printing,plate),plate,now:now()};
    }
    if (op==='production-quote' || op==='production-reserve') {
      fields(data,['revision','job','sha256','printer','plan','confirmed','replaces','libraryRevision']);
      const write=op==='production-reserve';
      requireValue(typeof data.printer==='string' && (write?data.confirmed===true:data.confirmed===undefined) &&
        Number.isSafeInteger(data.revision) && data.revision>0);
      const fromLibrary=data.libraryRevision!==undefined;
      if (fromLibrary) requireValue(Number.isSafeInteger(data.libraryRevision) && data.libraryRevision>0 &&
        uuid(data.plan?.repeatOf) && data.replaces===undefined);
      const plate=await inspect(data.job,data.sha256,ctx,data.libraryRevision);
      const snapshot=printSnapshot(),printer=printerFor(snapshot,data.printer,plate.printerModel);
      guard(!printing.hold(plate.job),'Check the previous handoff on this slice before booking a new run.');
      const prepare=state=>{
        if (fromLibrary) {
          const prior=state.runs.find(r=>r.id===data.plan.repeatOf);
          guard(prior?.status==='passed' && !state.runs.some(r=>isOpen(r) &&
            r.plate.model===plate.model && r.plate.version===plate.version),
            'Check the latest job for this version in Models before repeating.');
        }
        // Replacing a reservation is one transaction. If the new slot,
        // stock or slice fails, the old booking survives unchanged.
        let original;
        if (data.replaces!==undefined) {
          requireValue(uuid(data.replaces));
          original=state.runs.find(r=>r.id===data.replaces);
          guard(original?.status==='reserved' && original.plate.job!==plate.job &&
            original.plate.model===plate.model && original.plate.version===plate.version &&
            original.plate.sourceHash===plate.sourceHash && original.repeatOf===data.plan?.repeatOf,
            'Choose a new slice of the same model version for this reservation.');
          guard(!printing.hold(original.plate.job),'Reconcile the previous Studio handoff before replacing the plate.');
          original=transition(state,{id:original.id,action:'cancel'},{},now());
        }
        const run=reserve(state,data.plan,plate,printer,now());
        if (original) {
          original.supersededBy=run.id;
          run.replaces=original.id;
        }
        if (printer.id) run.printerKey=hostKey(device(snapshot,printer.id));
        return run;
      };
      if (!write) {
        return {quote:ownerRun(prepare(current(data.revision)))};
      }
      let id;
      const saved=save(data.revision,ctx,state=>{id=prepare(state).id;});
      return {id,revision:saved.revision};
    }
    if (op==='production-change') {
      fields(data,['revision','event','printer']);
      const event=data.event;
      requireValue(uuid(event?.id));
      const run=current(data.revision).runs.find(r=>r.id===event.id);
      guard(run);
      const starting=event.action==='start',moving=event.action==='move';
      if (starting || moving) await inspect(run.plate.job,run.plate.sha256,ctx);
      const snapshot=printSnapshot();
      requireValue(moving?typeof data.printer==='string':data.printer===undefined);
      const target=moving||starting?printerFor(snapshot,moving?data.printer:run.printer.id,run.plate.printerModel):run.printer;
      const key=(moving||starting)?(target.id?hostKey(device(snapshot,target.id)):''):run.printerKey;
      const receipt=event.action==='finish'?null:printing.hold(run.plate.job);
      if (starting) {
        const live=printersFor(snapshot).find(d=>d.id===target.id);
        guard(live?.connection==='live' && !['unknown','failed','paused'].includes(live.state),
          'Wait for a current report from the assigned printer. A disconnect cannot confirm a start.');
        if (run.plate.printerModel==='P1S') guard(receipt?.run===run.id,
          'Review this run, hand off the plate and confirm it in Studio first.');
      } else if (moving||event.action==='cancel') guard(!receipt || receipt.run!==run.id,
        'Revoke or reconcile this handoff on the host before changing the reservation.');
      const saved=save(data.revision,ctx,state=>{
        const changed=transition(state,event,{printer:target,printerKey:key,receipt},now());
        if (moving) changed.printerKey=key;
      });
      return {id:event.id,revision:saved.revision};
    }
    requireValue(ctx.host,denied,403);
    if (op==='production-workshop') {
      fields(data,[]);
      return workshop(db.read());
    }
    if (op==='production-update') {
      fields(data,['revision','changes']);
      fields(data.changes,sections);
      requireValue(Object.keys(data.changes).length>0);
      const next=save(data.revision,ctx,state=>{
        const records={...state.records,...data.changes};
        validateRecords(records);
        protectHistory(state,records);
        const active=new Set(state.runs.filter(r=>r.status==='printing').map(r=>r.printerKey));
        if (data.changes.rolls||data.changes.planner) {
          const holds=printing.holds();
          const before=new Map(state.records.rolls.map(r=>[r.id,r]));
          const after=new Map(records.rolls.map(r=>[r.id,r]));
          for (const run of state.runs.filter(isOpen)) {
            if (run.status!=='printing' && holds.get(run.plate.job)?.run!==run.id) continue;
            const a=before.get(run.roll.id),b=after.get(run.roll.id);
            guard(a && b && a.tag===b.tag && a.slot===b.slot && a.sticker===b.sticker,
              'Keep the roll assignment while this plate has an approval, handoff or print in progress.');
            active.add(run.printerKey);
          }
        }
        guard(!records.planner.some(o=>o.items.some(i=>active.has(i.printer) && ['running','pickup'].includes(i.state))),
          'Inspect the production run already using this printer before starting another order.');
        state.records=records;
      });
      return workshop(next);
    }
    if (op==='production-preview' || op==='production-enable') {
      fields(data,['scope','records','ticket','confirmed']);
      requireValue(data.scope==='owner','Only live owner Workshop records can be shared.');
      validateRecords(data.records);
      validateHolds({records:data.records,runs:[]});
      const source=fingerprint(data.records);
      if (op==='production-preview') {
        requireValue(data.ticket===undefined && data.confirmed===undefined);
        const existing=db.read();
        preview=null;
        if (existing) return {active:true,local:counts(data.records),host:counts(existing.records),
          matches:existing.source===source,
          different:sections.filter(key=>!isDeepStrictEqual(data.records[key],existing.records[key]))};
        preview={source,ticket:randomBytes(32).toString('hex'),until:performance.now()+300000};
        return {active:false,local:counts(data.records),source,ticket:preview.ticket};
      }
      const proof=preview;
      preview=null;
      guard(data.confirmed===true && proof && proof.source===source && data.ticket===proof.ticket &&
        performance.now()<proof.until,'Review the current browser records again before sharing.');
      const status=await ctx.libraryStatus();
      guard(status.ready,'Create or recover the model library first.');
      checked(ctx);
      const state=db.create(data.records,source);
      onChange();
      return workshop(state);
    }
    throw new LibraryError('Choose a production action.');
  }
  function canRelease(record) {
    if (!record.run) return true;
    const run=db.read()?.runs.find(r=>r.id===record.run && r.plate.job===record.job);
    return !!run && run.status!=='printing';
  }
  return {run,linked,canRelease,present:db.present};
}
