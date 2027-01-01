// Private owner requests. No local persistence, queued writes or automatic
// retries. Both owner views use this client, never the sample or LAN screen.
(() => {
  'use strict';
  const topics=['library','profiles','jobs'];
  const maintenance=['check','recover','index','print-open','print-export','print-release',
    'production-workshop','production-update','production-preview','production-enable'];
  const binary=['download','thumbnail','slice-project','slice-gcode','print-export'];
  const geometry=['preview','slice-preview'];
  function client(options) {
    const {instance,active,csrf,onUnauthorized,onUnavailable}=options;
    const mobile=Object.hasOwn(options,'csrf');
    const closed=()=>Object.assign(Error(mobile?'Reconnect to the owner session.':'Reopen Models on the local dashboard.'),{interrupted:true});
    return async(op,data={},file,signal)=>{
      signal?.throwIfAborted();
      if (!active() || !instance || !/^[a-z-]+$/.test(op) || mobile && maintenance.includes(op)) throw closed();
      const status=op==='status',read=status || op==='changes';
      const headers={'X-Printroom':'1','X-Printroom-Instance':instance};
      if (!read) {
        headers['Content-Type']=file?'application/octet-stream':'application/json';
        if (file) headers['X-Printroom-File']=encodeURIComponent(JSON.stringify(data));
      }
      if (mobile) {
        const token=typeof csrf==='function'?csrf():csrf;
        if (!token) throw closed();
        headers['X-Printroom-CSRF']=token;
      }
      // A model operation can wait behind a large import. Give the small,
      // independent heartbeat a shorter timeout than any of the worker calls.
      const timeout=op==='changes'?8000:mobile?300000:0;
      const controller=timeout?new AbortController():null;
      const abort=()=>controller.abort();
      const timer=controller && setTimeout(abort,timeout);
      if (controller) signal?.addEventListener('abort',abort,{once:true});
      let res,result;
      try {
        res=await fetch(status?'/api/models':'/api/models/'+op,{
          method:read?'GET':'POST',headers,body:read?undefined:file||JSON.stringify(data),
          mode:'same-origin',referrerPolicy:'same-origin',cache:'no-store',redirect:'error',signal:controller?.signal||signal});
        if (!active()) throw closed();
        if (res.status===401 || res.status===403) {
          onUnauthorized?.(res.status);
          throw closed();
        }
        const blob=res.ok && binary.includes(op),array=res.ok && geometry.includes(op);
        const type=blob && op==='thumbnail'?'image/png':blob || array?'application/octet-stream':'application/json';
        if (res.headers.get('content-type')?.split(';')[0]!==type) throw Error();
        result=blob?await res.blob():array?new Float32Array(await res.arrayBuffer()):await res.json();
        if (!result || typeof result!=='object' || op==='changes' && res.ok &&
            !topics.every(key=>typeof result[key]==='string' && result[key])) throw Error();
      } catch (e) {
        signal?.throwIfAborted();
        if (e.interrupted || !active()) throw closed();
        // A rate limit can arrive without a JSON body. It still means the
        // worker is busy and must not lock an otherwise healthy session.
        if (res?.status===429) throw Object.assign(Error('The library is busy. Try again shortly.'),{busy:true});
        onUnavailable?.();
        throw Object.assign(Error('Connection interrupted. Check what was saved before trying again.'),{interrupted:true});
      } finally {
        clearTimeout(timer);
        if (controller) signal?.removeEventListener('abort',abort);
      }
      signal?.throwIfAborted();
      if (!active()) throw closed();
      if (res.ok) return result;
      if (op==='import' && res.status>=500)
        throw Object.assign(Error('Import interrupted. Check what was saved before trying again.'),{interrupted:true});
      if (status && res.status===503 && result.needsRecovery===true)
        throw Object.assign(Error('Interrupted library write.'),{needsRecovery:true});
      if (res.status===429) throw Object.assign(Error(/^(slice|print|production)-/.test(op) && typeof result.error==='string' ?
        result.error : 'The library is busy. Try again shortly.'),{busy:true});
      const detail=([400,404,409,413,422].includes(res.status)||/^(slice|print|production)-/.test(op)&&res.status===503)&&typeof result.error==='string';
      throw Object.assign(Error(detail?result.error:'Could not access the library. Check storage and reopen Models.'),{status:res.status});
    };
  }

  // A view can defer applying a change during a foreground operation. Only
  // acknowledge the new tokens once the read has completed for that view.
  function watch(call,signal,update,availability) {
    let last,timer,running=false,again=false,disconnected=false,recheck=false;
    function offline() {
      disconnected=true;
      recheck=true;
      availability(false);
    }
    async function check() {
      clearTimeout(timer);
      if (signal.aborted || document.hidden) return;
      if (running) {again=true;return;}
      running=true;
      try {
        const tokens=await call('changes',{},null,signal);
        if (signal.aborted || document.hidden) return;
        const first=!last && !disconnected,force=recheck;
        recheck=false;
        const changed=new Set(topics.filter(k=>force || tokens[k]!==last?.[k]));
        if (disconnected) availability(true);
        disconnected=false;
        if (changed.size && await update(changed,first,last?.library!==tokens.library)===false) {
          recheck ||= force;
          return;
        }
        last=tokens;
      } catch (error) {
        if (!signal.aborted && error.name!=='AbortError') offline();
      } finally {
        running=false;
        if (!signal.aborted && !document.hidden) timer=setTimeout(check,again?0:4000);
        again=false;
      }
    }
    document.addEventListener('visibilitychange',check,{signal});
    window.addEventListener('pageshow',check,{signal});
    window.addEventListener('online',check,{signal});
    window.addEventListener('offline',offline,{signal});
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    check();
    return ()=>{recheck=true;return check();};
  }

  // Restore a replaced action by its record ID, even if the list reordered.
  // Inputs, canvases and their event handlers stay mounted throughout.
  function preserve(root,dialog,update) {
    const top=dialog.scrollTop,focus=document.activeElement;
    const button=root.contains(focus) && focus.matches('button')?focus:null;
    update();
    if (button && !button.isConnected) {
      const keys=['ml','record','version','key','section','sl','slId'];
      const target=[...root.querySelectorAll('button:enabled')].find(el=>
        keys.every(k=>el.dataset[k]===button.dataset[k]));
      (target || root.querySelector('[data-sl=refresh],[data-ml=back],input[type=search],[data-sl=back]'))?.focus({preventScroll:true});
    }
    dialog.scrollTop=top;
  }
  const api=Object.freeze({client,watch,preserve});
  if (typeof module==='object' && module.exports) module.exports=api;
  else window.CircuitModelSync=api;
})();
