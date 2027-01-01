// In-memory, read-only card hints. A match needs the exact immutable file,
// even when a newer version has the same title or restores the same bytes.
// Decisions always go back through the production and slice services.
import {productionStore} from './production-store.mjs';
import {sliceStore} from './slice-store.mjs';

const key=(model,version,hash)=>JSON.stringify([model,version,hash]);
const priority={printing:2,reserved:1,failed:0,partial:0,passed:0,cancelled:0};

export function libraryActivity(directory) {
  const production=productionStore(directory),slices=sliceStore(directory);
  let cache;
  function read(token) {
    // Searching one word at a time must not reread the whole shop ledger.
    // The owner service invalidates this token on job and Workshop changes.
    if (cache && cache.token===token && performance.now()<cache.until) return cache;
    const state={production:'off',slicing:'available'};
    const runs=new Map(),latest=new Map();
    try {
      if (production.present()) {
        const snapshot=production.read();
        state.production='on';
        for (const {id,status,plate,outcome,created,finished,started} of snapshot.runs) {
          const k=key(plate.model,plate.version,plate.sourceHash);
          const at=finished??started??created,prior=runs.get(k);
          if (!Object.hasOwn(priority,status)) throw Error();
          if (prior && (priority[prior.status]>priority[status] ||
              priority[prior.status]===priority[status] && prior.at>=at)) continue;
          // No printer identities, slot assignments, roll IDs, notes,
          // costs, approvals or Workshop records in the catalog.
          runs.set(k,{id,status,at,printer:plate.printerModel,material:plate.material,copies:plate.copies,
            ...(outcome?{good:outcome.good,minutes:outcome.minutes,grams:outcome.grams}:{}),
            ...(status==='passed'&&outcome?.good===plate.copies&&outcome.rejected===0?
              {job:plate.job,sha256:plate.sha256}:{})});
        }
      }
    } catch {
      runs.clear();
      state.production='unavailable';
    }
    try {
      for (const {model,version,sourceHash,...row} of slices.latest())
        latest.set(key(model,version,sourceHash),row);
    } catch {
      latest.clear();
      state.slicing='unavailable';
    }
    const available=state.production!=='unavailable' && state.slicing!=='unavailable';
    cache={token,until:performance.now()+(available?15000:0),runs,latest,state};
    return cache;
  }
  return (token,held)=>{
    const {state,runs,latest}=read(token);
    // Check holds on each owner read, independently of the cached summaries.
    // A missing handoff ledger or a newer slice fails closed.
    function lookup(model,version,hash,usable) {
      const k=key(model,version,hash),run=runs.get(k),result=latest.get(k);
      if (!run && !result) return {};
      const {sha256,...summary}=result||{};
      const slice=result?summary:undefined;
      if (!run?.job) return {run,slice};
      const blocked=!held || held.has(run.job);
      const repeatable=usable && !blocked && slice?.status==='completed' && slice.id===run.job && sha256===run.sha256;
      return {run:{...run,held:blocked,repeatable},slice};
    }
    return {lookup,state:held?state:{...state,production:'unavailable'}};
  };
}
