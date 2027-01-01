import {productionService,productionOps} from './production-service.mjs';
import {printService,printOps} from './print-service.mjs';
import {workerQueue} from './model-queue.mjs';
import {sliceService,sliceEndpoints} from './slice-service.mjs';
import {LibraryError,fields,requireValue} from './model-errors.mjs';
import {randomUUID} from 'node:crypto';

const busy = 'The library is busy. Wait for the current import and try again.';
const endpoints = new Set(['status','check','recover','list','detail','import','edit','organize','restore','index','preview','thumbnail','download']);

// The mobile listener has its own positive list. A new desktop operation
// never becomes remotely available by virtue of being added above.
const mobileOps=new Set(['status','changes','list','detail','import','edit','organize','restore','preview','thumbnail','download',
  'slice-config','slice-save','slice-remove','slice-queue','slice-jobs','slice-job','slice-cancel','slice-preview',
  'slice-layers','slice-project','slice-gcode','print-review','print-approve',
  'production-board','production-feedback','production-quote','production-reserve','production-change']);
const largeOps=new Set(['production-preview','production-enable','production-update']);
const reviewHeaders=['host','origin','x-printroom','x-printroom-instance','content-type'];
const writes=new Set(['check','recover','import','edit','organize','restore','index']);

async function readFile(req,valid) {
  const length = Number(req.headers['content-length']);
  requireValue(Number.isSafeInteger(length) && length > 0 && length <= 64*1024*1024 &&
    !req.headers['transfer-encoding'] && !req.headers['content-encoding'], 'Choose a nonempty file up to 64 MiB.',413);
  const bytes = new Uint8Array(length);
  let written = 0;
  // A revoked upload needs a real 403 response. Destroying the request's
  // socket when we leave the iterator would mask that status in Node.
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    requireValue(valid(),'The owner session changed.',403);
    requireValue(written + chunk.length <= length);
    bytes.set(chunk,written);
    written += chunk.length;
  }
  requireValue(written === length);
  return bytes;
}
export function modelService(directory,options={}) {
  const jobs = workerQueue(new URL('./model-worker.mjs',import.meta.url),directory);
  // These are invalidation tokens only. The database is authoritative and
  // existing per-record revision checks still guard all concurrent edits.
  const changes={library:randomUUID(),profiles:randomUUID(),jobs:randomUUID()};
  const slices = sliceService(directory,{...options,onChange:()=>{changes.jobs=randomUUID();}});
  const desktop=Object.freeze({active:()=>true});
  const notify=()=>{changes.jobs=randomUUID();};
  let productionToken=randomUUID();
  const production=productionService(directory,slices,options,()=>{productionToken=randomUUID();notify();});
  const printing=printService(directory,slices,options,notify,production.linked,production.canRelease);
  function changed(op) {
    if (writes.has(op)) changes.library=randomUUID();
    if (op==='slice-save' || op==='slice-remove') changes.profiles=randomUUID();
    if (op==='slice-queue' || op==='slice-cancel') changes.jobs=randomUUID();
  }
  let uploading=false,mutations=0;
  async function handle(req,res,{host,valid,send,json,mobileOrigin,reviewer}) {
    const op = req.url === '/api/models' ? 'status' : req.url.slice('/api/models/'.length);
    const isFile = op === 'import', read=op==='status' || op==='changes';
    const allowed=mobileOrigin?mobileOps.has(op):op==='changes' || endpoints.has(op) || sliceEndpoints.has(op) || printOps.has(op) || productionOps.has(op);
    if ((op === 'status' && req.url !== '/api/models') || !allowed || !valid() || req.socket.remoteAddress !== '127.0.0.1' ||
        req.headers['x-printroom'] !== '1' ||
        (!mobileOrigin && Object.keys(req.headers).some(h=>/^(?:x-screen$|forwarded$|x-forwarded-|tailscale-)/.test(h))) ||
        (read ? req.method !== 'GET' : req.method !== 'POST' || req.headers.origin !== (mobileOrigin||'http://'+host) ||
          req.headers['content-type'] !== (isFile ? 'application/octet-stream' : 'application/json')))
      return send(res,403,{});
    if (op==='changes') { printing.prune(); return send(res,200,changes); }
    const reviewAllowed=()=>!Object.hasOwn(req.headers,'content-encoding') && options.instance && options.printSnapshot &&
      req.socket.localAddress==='127.0.0.1' && reviewHeaders.every(key=>req.headersDistinct?.[key]?.length===1) &&
      (mobileOrigin?!!reviewer:req.headers.host===host && !Object.hasOwn(req.headers,'x-printroom-csrf'));
    if ((printOps.has(op) || productionOps.has(op)) && !reviewAllowed()) return send(res,403,{});
    if (isFile && uploading) return send(res,429,{error:busy});
    if (isFile) uploading = true;
    const mutating=writes.has(op) || op==='slice-queue';
    if (mutating) mutations++;
    const library=changes.library;
    try {
      let data,bytes;
      if (isFile) {
        const meta = req.headers['x-printroom-file'];
        requireValue(typeof meta === 'string' && meta.length <= 8192);
        data = JSON.parse(decodeURIComponent(meta));
        bytes = await readFile(req,valid);
      } else if (op !== 'status') {
        data = await json(req,largeOps.has(op)?10*1024*1024+1024:undefined);
        if (op === 'check' || op === 'recover') fields(data,[]);
      }
      if (!valid()) return send(res,403,{});
      // Only an owner who could open Production can request its card hints.
      // Keep the invalidation token and handoff ledger entirely host-side.
      if ((op==='list' || op==='detail') && data?.activity!==undefined) {
        if (!reviewAllowed()) return send(res,403,{});
        const {activity,...request}=data;
        requireValue(activity===true);
        // Filter against all pending handoffs before pagination. Only job
        // IDs go to the worker. Never forward grants, receipts or slots.
        let held;
        try {held=production.present()?new Set(printing.holds().keys()):new Set();}
        catch {held=null;}
        const result=await jobs.run('library-'+op,{request,token:changes.jobs,held},null,valid);
        if (!valid()) return send(res,403,{});
        return send(res,200,result);
      }
      if (productionOps.has(op)) {
        const result=await production.run(op,data,{
          host:!mobileOrigin,valid,stable:()=>!mutations && library===changes.library,
          libraryStatus:()=>jobs.run('status',{},null,valid)
        },printing);
        if (!valid()) return send(res,403,{});
        return send(res,200,result);
      }
      const result=printOps.has(op)?await printing.run(op,data,{
        host:!mobileOrigin,owner:mobileOrigin?reviewer:desktop,valid,
        stable:()=>!mutations && library===changes.library,
        holdResponse(done) {
          if (res.destroyed || res.writableFinished) return done();
          res.once('finish',done);
          res.once('close',done);
        }
      }):sliceEndpoints.has(op)?await slices.run(op,data,valid):await jobs.run(op,data,bytes,valid);
      if (op==='slice-queue') printing.reslice(data.model,data.version);
      if (op==='slice-job' || op==='slice-jobs') printing.decorate(op==='slice-job'?[result]:result.jobs);
      changed(op);
      if (!valid()) return send(res,mobileOrigin?403:409,{});
      if (!result.binary) return send(res,200,result);
      if (result.filename) {
        const encoded = encodeURIComponent(result.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
        res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encoded);
      }
      return send(res,200,result.binary,op === 'thumbnail' ? 'image/png' : 'application/octet-stream');
    } catch (error) {
      // A worker may time out just after committing the transaction.
      if (!(error instanceof LibraryError) || error.status>=500) changed(op);
      if (!valid()) return send(res,403,{});
      if (error instanceof LibraryError) return send(res,error.status,{error:error.message,needsRecovery:error.needsRecovery});
      return send(res,400,{error:'Check the file and library fields, then try again.'});
    } finally {
      if (mutating) mutations--;
      if (isFile) uploading = false;
    }
  }
  return {handle,production:()=>production.present()?productionToken:undefined,busy:()=>slices.busy() || printing.busy(),close() {
    jobs.close();
    // Keep the queue lock through an in-flight document open or download.
    return printing.close().then(()=>slices.close());
  }};
}
