import {Worker} from 'node:worker_threads';
import {LibraryError,requireValue} from './model-errors.mjs';

const busy = 'The library is busy. Wait for the current import and try again.';
const interrupted = 'The library operation stopped. Refresh the library before trying again.';
// A single idle-expiring worker serializes commits and bounds peak memory.
// A timeout never triggers a retry. The last transaction may have committed.
export function workerQueue(url,workerData) {
  let worker, current, timer, closed = false;
  const waiting = [];
  function reset() {
    clearTimeout(timer);
    const previous = worker;
    worker = null;
    previous?.terminate();
    if (current) current.reject(new LibraryError(interrupted,503));
    current = null;
    for (const job of waiting.splice(0)) job.reject(new LibraryError(interrupted,503));
  }
  function start() {
    if (current) return;
    clearTimeout(timer);
    if (!waiting.length) {
      timer = setTimeout(reset,30000);
      timer.unref();
      return;
    }
    const job = waiting.shift();
    if (!job.valid()) {
      job.reject(new LibraryError(interrupted,409));
      return start();
    }
    current = job;
    try {
      if (!worker) {
        const active = worker = new Worker(url, {
          workerData,env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:384}
        });
        active.on('message',({result,error,status,needsRecovery})=>{
          if (active !== worker) return;
          if (error) current.reject(Object.assign(new LibraryError(error,status),{needsRecovery}));
          else current.resolve(result);
          current = null;
          start();
        });
        active.on('error',()=>{ if (active === worker) reset(); });
        active.on('exit',()=>{ if (active === worker) reset(); });
      }
      timer = setTimeout(reset,30000);
      const {op,data,bytes} = job;
      worker.postMessage({op,data,bytes},bytes ? [bytes.buffer] : []);
    } catch { reset(); }
  }
  return {
    close() { closed = true; reset(); },
    run(op,data,bytes,valid=()=>true) {
      requireValue(!closed && waiting.length < (op.startsWith('@')?36:32),busy,429);
      return new Promise((resolve,reject)=>{
        waiting.push({op,data,bytes,valid,resolve,reject});
        start();
      });
    }
  };
}
