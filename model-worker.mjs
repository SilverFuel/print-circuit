import {parentPort,workerData} from 'node:worker_threads';
import {modelStatus} from './models.mjs';
import {catalogOperation} from './catalog.mjs';
import {libraryActivity} from './model-activity.mjs';
import {LibraryError} from './model-errors.mjs';

const activity=libraryActivity(workerData);
// No Studio profile, printer object, network client or user-selected path.
parentPort.on('message',({op,data,bytes})=>{
  try {
    const result = ['status','check','recover'].includes(op) ? modelStatus(workerData,op!=='status',op==='check') :
      op==='library-list' || op==='library-detail' ?
        catalogOperation(workerData,op.slice(8),data.request,null,activity(data.token,data.held)) :
        catalogOperation(workerData,op,data,bytes);
    parentPort.postMessage({result},result.binary ? [result.binary.buffer] : []);
  } catch (error) {
    // SQLite cannot roll back a hot journal on a read-only connection.
    // Offer recovery only for this specific result, never general corruption.
    if (op==='status' && error.errcode===776) {
      parentPort.postMessage({status:503,needsRecovery:true,error:'An interrupted library write needs recovery.'});
      return;
    }
    const safe = error instanceof LibraryError;
    parentPort.postMessage({error:safe ? error.message :
      'Model storage is unavailable. Check folder permissions and free space.',status:safe ? error.status : 503});
  }
});
