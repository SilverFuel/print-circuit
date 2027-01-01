// This worker owns parsing, profile resolution and SQLite work. Studio
// runs separately so the dashboard and library stay interactive.
import {parentPort,workerData} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {catalogOperation} from './catalog.mjs';
import {verifyPrintArchive} from './print-archive.mjs';
import {fields,LibraryError,requireValue} from './model-errors.mjs';
import {modelStatus} from './models.mjs';
import {sliceStore} from './slice-store.mjs';
import {stockProfiles} from './slice-profiles.mjs';
import {prepareSlice,sliceSource} from './slice-input.mjs';
import {verifySlice} from './slice-verify.mjs';
import {sliceGcode} from './slice-output.mjs';

const {directory,installation}=workerData;
const store=sliceStore(directory);
let catalog;
function presets(fresh=false) {
  if (fresh) catalog=null;
  return catalog??=stockProfiles(installation);
}
function perform(op,data) {
  if (op==='@interrupt') return store.interrupt();
  if (op==='@claim') return store.claim();
  if (op==='@running') return store.get(data.id).status==='running';
  if (op==='@fail') return store.fail(data.id,data.message);
  // An already-owned session can always stop its own active work, even
  // while a model database is temporarily unavailable for reading.
  if (op==='slice-cancel') { fields(data,['id']); return store.cancel(data.id); }
  requireValue(modelStatus(directory).ready,'Set up your model library before using slicing.',409);
  if (op==='@ready') return true;
  if (op==='@inspect-plate') {
    const {id,includeBytes}=data;
    const job=store.get(id,data.latestOnly);
    requireValue(job.status==='completed','Open a completed slice to review a plate.',409);
    sliceSource(directory,job);
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    const {model,version}=job;
    const source=catalogOperation(directory,'download',{id:model,version});
    const check='The original or preview no longer matches the plate. Verify the library and slice again.';
    requireValue(hash(source.binary)===job.sourceHash,check,409);
    const archive=store.result(id,'archive');
    const facts=verifyPrintArchive(job,archive,presets(true).resolve(job.settings));
    requireValue(hash(store.result(id,'geometry'))===facts.geometryHash &&
      hash(JSON.stringify(store.result(id,'layers')))===facts.layersHash,check,409);
    const item=catalogOperation(directory,'detail',{id:model});
    requireValue(!item.archived,'Restore the model before reviewing a handoff.',409);
    return {job,facts,revision:item.revision,...(includeBytes?{binary:archive}:{})};
  }
  if (op==='@prepare' || op==='@finish') {
    const job=store.get(data.id);
    requireValue(job.status==='running','This job is no longer active.',409);
    if (op==='@prepare') return prepareSlice(directory,data.folder,job,presets(true));
    return store.complete(job.id,verifySlice(data.folder,job.settings,data.prepared,data.warnings));
  }
  if (op==='slice-config') {
    fields(data,['machine']);
    const profiles=store.profiles();
    let stock;
    try { stock=presets(!('machine' in data)); }
    catch (e) {
      if (!(e instanceof LibraryError)) throw e;
      return {available:false,message:e.message,profiles};
    }
    return {...stock.select(data.machine),profiles};
  }
  if (op==='slice-save') {
    fields(data,['id','revision','name','settings']);
    presets(true).resolve(data.settings);
    return store.save(data);
  }
  if (op==='slice-remove') return store.remove(data);
  if (op==='slice-queue') {
    fields(data,['model','version','revision','sourceHash','settings']);
    const {engine}=presets(true).resolve(data.settings);
    const {format,...source}=sliceSource(directory,data,true);
    return store.enqueue({...source,engine});
  }
  if (op==='slice-jobs') return store.jobs(data);
  fields(data,['id']);
  const {id}=data;
  if (op==='slice-job') return store.detail(id);
  if (op==='slice-preview') return {binary:store.result(id,'geometry')};
  if (op==='slice-layers') return {layers:store.result(id,'layers')};
  requireValue(op==='slice-project' || op==='slice-gcode');
  const archive=store.result(id,'archive');
  const stem='Print-Circuit-v'+store.get(id).version+'-'+id.slice(0,8);
  return op==='slice-project'?{binary:archive,filename:stem+'.gcode.3mf'}:
    {binary:sliceGcode(archive),filename:stem+'.gcode'};
}

parentPort.on('message',({op,data})=>{
  try {
    const result=perform(op,data);
    parentPort.postMessage({result},result?.binary?[result.binary.buffer]:[]);
  } catch (e) {
    const safe=e instanceof LibraryError;
    parentPort.postMessage({error:safe?e.message:'Slicing is unavailable. Check private storage and available space.',
      status:safe?e.status:503});
  }
});
