import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {workerQueue} from './model-queue.mjs';
import {LibraryError,requireValue} from './model-errors.mjs';
import {runStudio} from './slice-engine.mjs';

export const sliceEndpoints=new Set(['slice-config','slice-save','slice-remove','slice-queue','slice-jobs',
  'slice-job','slice-cancel','slice-preview','slice-layers','slice-project','slice-gcode']);

export function sliceService(directory,{installation=null,run=runStudio,onActivity=()=>{},onChange=()=>{}}={}) {
  const worker=workerQueue(new URL('./slice-worker.mjs',import.meta.url),{directory,installation});
  let opening,release,pump,active,closing,requested=false,submitting=0,recovery=false;
  const busy=()=>!!pump || submitting>0;

  // Recovery is lazy. Never create storage on a dashboard read, never
  // silently replay a job on restart, and never take over a live queue.
  async function acquire(writing) {
    await worker.run('@ready');
    const {sliceSession}=await import('./slice-store.mjs');
    const unlock=release || sliceSession(directory,writing);
    if (!unlock) return;
    try {
      if (await worker.run('@interrupt')) onChange();
      release=unlock;
      recovery=false;
    } catch (e) { if (!release) unlock(); throw e; }
  }
  async function ensure(writing) {
    // A concurrent read can finish without a lock on a new library.
    // Writers must recheck ownership even if they shared that read.
    while ((!release || recovery) && !closing) {
      opening??=acquire(writing).finally(()=>{opening=null;});
      await opening;
      if (!writing) break;
    }
    requireValue(!closing && (!writing || release),'Slicing is stopping.',409);
  }
  async function processJob({id}) {
    const controller=new AbortController(), {signal}=controller;
    const current=active={id,controller,stage:'Preparing geometry'};
    onChange();
    const progress=stage=>{ current.stage=stage; onChange(); };
    let folder;
    try {
      folder=await mkdtemp(join(tmpdir(),'Print Circuit slice '));
      signal.throwIfAborted();
      const prepared=await worker.run('@prepare',{id,folder});
      // A cancellation may have arrived during synchronous mesh conversion.
      // Let that transaction finish before starting the external process.
      if (signal.aborted || !await worker.run('@running',{id})) return;
      signal.throwIfAborted();
      const warnings=await run({installation,folder,prepared,signal,progress});
      signal.throwIfAborted();
      progress('Verifying result');
      await worker.run('@finish',{id,folder,prepared,warnings});
    } catch (e) {
      if (!signal.aborted) {
        const message=e instanceof LibraryError?e.message:'Studio did not finish. Check disk space and the local installation.';
        await worker.run('@fail',{id,message}).catch(error=>{ if (error.status!==409) throw error; });
      }
    } finally {
      active=null;
      onChange();
      // Only this unique directory, never an input, configured home or
      // path returned by Studio. Wait for the child to close before removal.
      if (folder) await rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:150});
    }
  }
  async function drain() {
    while (!closing) {
      requested=false;
      const job=await worker.run('@claim');
      if (closing) break;
      if (job) await processJob(job);
      else if (!requested) break;
    }
  }
  function wake() {
    if (closing || recovery) return;
    requested=true;
    if (pump) return;
    pump=drain().catch(async()=>{
      // A worker or disk fault can leave the transaction outcome ambiguous.
      // Do not retry it. Disarm all nonterminal jobs before further work.
      // A document can still be opening or downloading. Keep the lock so
      // another process cannot release it while this owner is still active.
      await worker.run('@interrupt').catch(()=>{ recovery=true; });
      onChange();
    }).finally(()=>{
      pump=null;
      if (requested && release) wake();
      onActivity();
    });
    onActivity();
  }
  function showStage(job) {
    if (job.status==='running' && job.id===active?.id) job.stage=active.stage;
  }
  async function request(op,data,valid) {
    requireValue(sliceEndpoints.has(op) && !closing && valid(),'Reopen the owner dashboard.',403);
    const queue=op==='slice-queue';
    if (queue) { submitting++; onActivity(); }
    try {
      await ensure(queue || op==='slice-save' || op==='slice-remove' || op==='slice-cancel');
      const result=await worker.run(op,data,null,()=>!closing && valid());
      if (op==='slice-cancel' && active?.id===result.id) active.controller.abort();
      if (queue) wake();
      if (op==='slice-jobs') result.jobs.forEach(showStage);
      if (op==='slice-job') showStage(result);
      return result;
    } finally {
      if (queue) { submitting--; onActivity(); }
    }
  }
  // Private worker operation. No request may specify a storage location,
  // a program to open or the archive to be handed off.
  async function ownQueue(valid) {
    requireValue(!closing && valid(),'Reopen the owner dashboard.',403);
    await ensure(false);
    requireValue(release,'Open a completed slice first.',409);
    requireValue(!closing && valid(),'Reopen the owner dashboard.',403);
  }
  async function inspectPlate(id,includeBytes,valid,latestOnly=false) {
    await ownQueue(valid);
    return worker.run('@inspect-plate',{id,includeBytes,latestOnly},null,()=>!closing && valid());
  }
  async function shutdown() {
    active?.controller.abort();
    await opening?.catch(()=>{});
    await pump;
    if (release) await worker.run('@interrupt').catch(()=>{});
    worker.close();
    release?.();
    release=null;
  }
  return {run:request,inspectPlate,ownQueue,busy,close() { return closing??=shutdown(); }};
}
