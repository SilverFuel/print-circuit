// An owner can authorize one interactive handoff. No op submits a print.
// All long-running validation precedes the final, synchronous admission
// check. Neither the client nor the file can supply a printer command.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {fields,LibraryError,requireValue} from './model-errors.mjs';
import {printChoices,printChecks} from './print-checks.mjs';
import {printLedger,conflicts} from './print-ledger.mjs';
import {studioHandoff,stagePlate} from './print-handoff.mjs';

export const printOps=new Set(['print-review','print-approve','print-export','print-open','print-release']);
const stale='The plate, printer, slot or approval changed. Refresh the review and check again.';
const missing='This handoff has expired or already been used. Refresh and check the existing result.';
const blocked='A handoff for this plate or printer is already pending. Refresh to see it.';
const denied='Reopen the owner session.';
const guard=(value,message=stale)=>requireValue(value,message,409);
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const reviewLife=120000,approvalLife=300000;

function receipt(r,printers) {
  if (!r) return null;
  const {id,job,printer,slot,model,label,material,color,created,state}=r;
  const name=printers.find(p=>p.id===printer)?.name || 'Printer unavailable';
  return {id,job,printer,slot,name,model,label,material,color,created,state,expires:r.expires??null,...(r.run?{run:r.run}:{})};
}
function identity({job,facts},printer) {
  return {job:job.id,printer,archive:job.sha256,content:facts.contentHash,setup:facts.settingsHash};
}

export function printService(directory,slices,{installation,instance,printSnapshot,
    onActivity,studio=studioHandoff(installation),now=Date.now},onChange,linked=()=>({}),canRelease=()=>true) {
  const ledger=printLedger(directory);
  const reviews=new Map(),approvals=new Map(),delivering=new Set();
  let closed=false,active=0,revision=0,stopping,finish;
  function drained() { if (!active && !delivering.size) finish?.(); }
  function changed() {
    reviews.clear();
    revision++;
    onChange();
  }
  const validGrant=grant=>!closed && grant.instance===instance() && grant.owner.active() &&
    now()>=grant.created && now()<grant.expires && performance.now()<grant.deadline;
  function prune() {
    for (const [key,r] of reviews) if (!validGrant(r)) reviews.delete(key);
    for (const [key,r] of approvals) if (!validGrant(r)) {
      approvals.delete(key);
      changed();
    }
  }
  function prior(query) {
    const pending=[...approvals.values()];
    return approvals.get(query.job) || ledger.find(query) || pending.find(r=>conflicts(r,query));
  }
  function assess(plate,printer,slot,expected) {
    const snapshot=printSnapshot();
    const printers=printChoices(snapshot);
    const target=printers.find(p=>p.id===printer),roll=target?.slots.find(s=>s.id===slot);
    const {checks,fingerprint}=printChecks(snapshot,plate.job,plate.facts,printer,slot);
    const binding=target && roll?linked(plate.job,printer,slot,snapshot,expected):{};
    if (binding.block) checks.push({label:'Production',status:'block',detail:binding.block});
    if (binding.run) checks.push({label:'Production',status:'confirm',detail:binding.detail});
    const confirmations=checks.filter(c=>c.status==='confirm').map(c=>c.label);
    const eligible=!!target && !!roll && !roll.empty && checks.length>0 && confirmations.length>0 &&
      checks.every(c=>c.status==='pass' || c.status==='confirm');
    const decision=digest([fingerprint,plate.job,plate.revision,plate.facts,target?.name,printer,slot,confirmations,binding.key]);
    return {printers,target,roll,checks,eligible,decision,confirmations,run:binding.run};
  }

  async function review(data,ctx) {
    fields(data,['id','printer','slot','run']);
    const {id,printer,slot,run}=data;
    requireValue(run===undefined || uuid(run));
    const matches=hold=>guard(!run || !hold || hold.run===run,
      'A different run has an outstanding handoff. Check the original booking in Production or open Slices on the host.');
    requireValue((printer===undefined || typeof printer==='string' && /^[a-f0-9]{24}$/.test(printer)) &&
      (slot===undefined || printer && typeof slot==='string' && /^[0-3]-[1-4]$/.test(slot)));
    const host=ctx.host,studioAvailable=host && studio.available();
    const base={host,studio:studioAvailable,ticket:null,expires:null,canDeliver:false};
    let plate;
    try { plate=await slices.inspectPlate(id,false,ctx.valid); }
    catch (e) {
      // Keep reconciliation available after archiving a model or upgrading
      // Studio. Those changes must never turn an old record into permission.
      if (!(e instanceof LibraryError) || ![409,422,503].includes(e.status) || !ctx.valid()) throw e;
      prune();
      const hold=prior({job:id});
      matches(hold);
      const printers=printChoices(printSnapshot());
      return {...base,archiveHash:null,now:now(),printers,receipt:receipt(hold,printers),checks:[{label:'Plate',status:'block',detail:e.message}]};
    }
    requireValue(ctx.valid(),denied,403);
    prune();
    guard(ctx.stable());
    const query=identity(plate,printer);
    const hold=prior(query);
    matches(hold);
    const checked=assess(plate,hold?.printer??printer,hold?.slot??slot,run||hold?.run);
    const {printers,checks,eligible,decision,confirmations}=checked;
    const result={...base,archiveHash:plate.job.sha256,now:now(),printers,checks,receipt:receipt(hold,printers)};
    if (hold) {
      if (hold.job===id && hold.state==='approved') {
        result.canDeliver=host && eligible && hold.decision===decision;
        if (eligible && hold.decision!==decision)
          checks.push({label:'Approval',status:'block',detail:'The setup changed. Revoke the approval and review again.'});
      }
    } else if (eligible) {
      const created=now(),token=randomBytes(32).toString('hex');
      if (reviews.size>=64) reviews.delete(reviews.keys().next().value);
      reviews.set(token,{...query,run:checked.run,modelId:plate.job.model,version:plate.job.version,slot,decision,confirmations,owner:ctx.owner,instance:instance(),created,
        expires:created+reviewLife,deadline:performance.now()+reviewLife});
      result.ticket=token;
      result.expires=created+reviewLife;
    }
    return result;
  }

  async function approve(data,ctx) {
    fields(data,['id','ticket','confirmations','approved']);
    const {id,ticket,approved,confirmations}=data;
    requireValue(approved===true && typeof ticket==='string' && /^[a-f0-9]{64}$/.test(ticket) &&
      Array.isArray(confirmations) && confirmations.every(x=>typeof x==='string'));
    const grant=reviews.get(ticket);
    guard(grant && grant.owner===ctx.owner && grant.job===id && validGrant(grant),missing);
    reviews.delete(ticket); // consume before awaiting the archive, even on failure
    requireValue(JSON.stringify(confirmations)===JSON.stringify(grant.confirmations),
      'Confirm each physical check before approving the plate.');
    const version=revision;
    const plate=await slices.inspectPlate(id,false,ctx.valid);
    requireValue(ctx.valid(),denied,403);
    prune();
    guard(version===revision && validGrant(grant));
    guard(!prior(grant),blocked);
    const {printer,slot}=grant;
    const checked=assess(plate,printer,slot,grant.run);
    guard(ctx.valid() && ctx.stable() && validGrant(grant) && checked.eligible && checked.decision===grant.decision);
    const {roll,target,printers}=checked;
    const created=now();
    const record={...grant,id:randomUUID(),created,expires:created+approvalLife,deadline:performance.now()+approvalLife,
      state:'approved',model:target.model,label:roll.label,material:roll.material,color:roll.color??null};
    approvals.set(id,record);
    changed();
    return {now:now(),receipt:receipt(record,printers),canDeliver:ctx.host};
  }

  async function deliver(data,ctx,opening) {
    fields(data,['id','receipt']);
    const grant=approvals.get(data.id);
    const check=()=>{
      requireValue(ctx.valid(),denied,403);
      guard(grant && grant.id===data.receipt && approvals.get(data.id)===grant && validGrant(grant),missing);
    };
    check();
    const app=opening?await studio.verify():null;
    check();
    const plate=await slices.inspectPlate(data.id,true,ctx.valid);
    check();
    const confirm=()=>{
      requireValue(ctx.valid(),denied,403);
      const checked=assess(plate,grant.printer,grant.slot,grant.run);
      guard(ctx.stable() && validGrant(grant) && checked.eligible && checked.decision===grant.decision);
      return checked.printers;
    };
    const printers=confirm();
    const record={...grant,state:opening?'uncertain':'claimed',expires:null};
    const id=record.id;
    // No await between the final admission, the disk commit and consumption.
    // A failed commit never grants an implicit retry.
    approvals.delete(data.id);
    changed();
    const path=ledger.claim(record);
    delivering.add(id);
    try {
      if (!opening) {
        confirm();
        ctx.holdResponse(()=>{ delivering.delete(id); drained(); });
        return {binary:plate.binary,filename:'Print-Circuit-approved-'+id.slice(0,8)+'.gcode.3mf'};
      }
      await stagePlate(path,plate.binary,record.archive);
      confirm();
      await studio.open(app,path);
      const opened=ledger.opened(id);
      changed();
      return {receipt:receipt(opened,printers)};
    } catch {
      delivering.delete(id);
      throw new LibraryError('Handoff unconfirmed. Check Studio, downloads and the printer queue. Refresh before any other action.',409);
    } finally { if (opening) delivering.delete(id); }
  }

  async function release(data,ctx) {
    fields(data,['id','receipt','state','verified']);
    const {id,receipt:key,state,verified}=data;
    requireValue(uuid(key) && verified===true && ['approved','claimed','opened','uncertain'].includes(state));
    guard(!delivering.has(key),'Wait for the current handoff to finish before checking the queue.');
    if (state==='approved') {
      guard(approvals.get(id)?.id===key,missing);
      approvals.delete(id);
    } else await ledger.release(id,key,state,record=>{
      if (closed || !ctx.valid() || delivering.has(key)) return false;
      // This runs inside the final synchronous release, after file checks.
      // A start recorded during those checks must still protect the receipt.
      guard(canRelease(record),'Check this booking and save the inspection in Production before releasing the handoff.');
      return true;
    });
    changed();
    return {released:true};
  }

  async function run(op,data,ctx) {
    requireValue(!closed && printOps.has(op) && ctx.owner?.active() && ctx.valid(),denied,403);
    requireValue(data && uuid(data.id));
    requireValue(active<6,'Wait for the current plate checks to finish.',429);
    active++;
    onActivity?.();
    try {
      prune();
      if (op==='print-review') return await review(data,ctx);
      if (op==='print-approve') return await approve(data,ctx);
      requireValue(ctx.host,denied,403);
      if (op==='print-release') {
        await slices.ownQueue(ctx.valid);
        requireValue(ctx.valid() && !closed,denied,403);
        return await release(data,ctx);
      }
      return await deliver(data,ctx,op==='print-open');
    } finally { active--; drained(); onActivity?.(); }
  }
  function decorate(rows) {
    prune();
    if (!rows.some(r=>r.status==='completed')) return;
    try {
      const status=new Map(ledger.list().map(r=>[r.job,r]));
      for (const row of rows) {
        const record=status.get(row.id) || approvals.get(row.id);
        if (record) { row.handoff=record.state; row.handoffId=record.id; }
      }
    } catch { /* A failed guard blocks review, never the old slice browser. */ }
  }
  // New slices retire unused decisions, never the durable record of a
  // handoff. That record needs explicit reconciliation on the host.
  function reslice(model,version) {
    for (const [job,grant] of approvals)
      if (grant.modelId===model && grant.version===version) approvals.delete(job);
    changed();
  }
  function holds() {
    prune();
    const current=new Map(approvals);
    for (const row of ledger.list()) current.set(row.job,row);
    return current;
  }
  function hold(job) {
    const record=holds().get(job);
    return record && delivering.has(record.id)?{...record,state:'uncertain'}:record;
  }
  return {run,decorate,prune,hold,holds,reslice,busy:()=>active>0,close() {
    closed=true;
    approvals.clear();
    reviews.clear();
    stopping??=new Promise(resolve=>{ finish=resolve; drained(); });
    return stopping;
  }};
}
