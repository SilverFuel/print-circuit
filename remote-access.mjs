// The trusted desktop is the only place that can review a route, start it
// or authorize a new device. The review ticket never crosses that boundary.
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {mobileGateway} from './mobile-gateway.mjs';
import {restoreLife} from './owner-restore.mjs';
import {AccessError,accessPlan,sameOwner,tailscale,verifiedRoute} from './tailscale.mjs';

const changed='Private access changed. Check the host and try again.';
const unverified='Could not verify a private HTTPS route. Check Serve permissions and the selected port.';
const disconnected='The private route stopped or the Tailscale identity changed. Check Tailscale to reconnect.';
const notRestored='Private access stayed off. Check Tailscale, the account and the port, then review access again.';
const storageError='Couldn’t verify saved access on this computer. Private access stayed off.';
const requireAccess=(ok,message=changed)=>{if (!ok) throw new AccessError(message);};
const exact=(data,fields)=>data && typeof data==='object' && !Array.isArray(data) &&
  Object.keys(data).length===fields.length && fields.every(k=>Object.hasOwn(data,k));
const actions=new Set(['status','inspect','start','code','revoke','stop','discard']);
const controlHeaders=['host','origin','x-printroom','x-printroom-instance','content-type'];

export function remoteAccess({transport=tailscale,onActivity,listen,restoreStore,verifyEvery=30000,...services}) {
  let active,review,error='',closed=false,checking=false,sequence=0,teardown,guard,loaded=false,blocked=false;
  const busy=()=>!!active || !!teardown || !!guard;
  const current=task=>!closed && active===task;
  const live=task=>current(task) && task.ready && Date.now()>=task.verified &&
    Date.now()-task.verified<verifyEvery+15000;
  const restorable=task=>task.approved>0 && Date.now()>=task.approved && Date.now()-task.approved<restoreLife;
  function status() {
    if (teardown) return {state:'stopping'};
    if (guard) return {state:'guarded',port:guard.plan.port};
    if (!active) return blocked?{state:'off',blocked:true,error:storageError}:{state:'off',error};
    const {plan,gateway,ready}=active;
    const fields={origin:plan.origin,login:plan.login,port:plan.port};
    return ready && live(active)?{state:'on',...fields,...gateway.info(),...(restorable(active)?{restore:true}:{})}:
      {state:'checking',...fields};
  }
  async function withdraw(task) {
    // Access is already revoked. Keep this port occupied by a denying
    // listener until the foreground proxy is gone, including on CLI failure.
    let clean=!!task.route;
    if (task.route) {
      try {await task.route.close();} catch {error=disconnected;clean=false;}
      task.route=null;
    }
    if (task.opened) {
      let remains=true;
      try {remains=await transport.stillForwarding(task.backend);} catch {error=disconnected;}
      if (remains) clean=false;
      if (remains && !closed) {
        guard=task;
        task.timer=setTimeout(()=>{if (guard===task) void stop(error);},10000);
        task.timer.unref?.();
        return;
      }
    }
    task.gateway?.close();
    return clean;
  }
  function stop(reason='') {
    review=null;
    sequence++;
    if (teardown) return teardown;
    error=reason;
    const task=active||guard;
    guard=active=null;
    if (!task) return Promise.resolve();
    clearTimeout(task.timer);
    task.gateway?.deny();
    teardown=Promise.resolve().then(()=>withdraw(task)).finally(()=>{teardown=null;onActivity();});
    onActivity();
    return teardown;
  }

  function schedule(task) {
    task.timer=setTimeout(async()=>{
      if (!current(task)) return;
      try {
        const state=await transport.inspect();
        if (!current(task)) return;
        requireAccess(verifiedRoute(state,task.plan,task.backend));
        task.verified=Date.now();
        schedule(task);
      } catch {
        if (current(task)) await stop(disconnected);
      }
    },verifyEvery);
    task.timer.unref?.();
  }

  async function inspect(data,valid) {
    requireAccess(!blocked,storageError);
    requireAccess(!checking && !busy());
    checking=true;
    const ticket=++sequence;
    review=null;
    try {
      const state=await transport.inspect();
      requireAccess(ticket===sequence && !closed && valid());
      const plan=accessPlan(state,data.port);
      const key=randomBytes(24).toString('base64url');
      review={plan,key,until:Date.now()+5*60000};
      error='';
      return {state:'review',ticket:key,login:plan.login,origin:plan.origin,port:plan.port,
        choices:plan.choices,otherPorts:state.used.size,...(restoreStore?{restoreAvailable:true}:{})};
    } finally {checking=false;}
  }

  async function start(data,valid) {
    requireAccess(!busy() && !checking && review && data.ticket===review.key && data.restricted===true &&
      Date.now()<review.until,'Check the host and confirm the tailnet restriction before starting.');
    const {plan}=review;
    review=null;
    if (data.restore===true) {
      requireAccess(restoreStore && loaded && !blocked,storageError);
      try {restoreStore.prepare();} catch {throw new AccessError(storageError);}
    }
    return open(plan,valid,data.restore===true?Date.now():null);
  }

  async function open(plan,valid,approved,grants) {
    const task=active={plan,approved,ready:false};
    const allowed=()=>current(task) && valid() && (!approved || restorable(task));
    onActivity();
    try {
      const initial=await transport.inspect();
      requireAccess(allowed() && sameOwner(initial,plan) && !initial.used.has(plan.port));
      // A saved port cannot fall back to another free port. Derive the
      // origin from today's verified device identity, never a saved URL.
      task.plan=plan=accessPlan(initial,plan.port);
      task.gateway=mobileGateway({...services,plan,grants,alive:()=>live(task)});
      task.backend=await listen(task.gateway.server,0,'127.0.0.1');
      if (!current(task)) task.gateway.close();
      requireAccess(allowed());
      const fresh=await transport.inspect();
      requireAccess(allowed() && sameOwner(fresh,plan) && !fresh.used.has(plan.port));
      task.opened=true;
      task.route=transport.open(plan,task.backend,()=>{if (current(task)) void stop(disconnected);});
      const until=Date.now()+15000;
      // Neither a successful spawn nor the CLI's output proves the route.
      // Confirm the exact live foreground proxy and the tailnet identity.
      do {
        await delay(250);
        requireAccess(allowed());
        const state=await transport.inspect();
        requireAccess(allowed() && sameOwner(state,plan));
        if (state.used.has(plan.port)) {
          requireAccess(verifiedRoute(state,plan,task.backend),unverified);
          task.verified=Date.now();
          task.ready=true;
          schedule(task);
          return status();
        }
      } while (Date.now()<until);
      throw new AccessError(unverified);
    } catch (e) {
      if (current(task)) await stop(grants?notRestored:unverified);
      throw e;
    }
  }

  // Called once after the desktop port is bound. No saved opt-in means
  // no Tailscale inspection or route, including in ordinary test fixtures.
  function resume() {
    if (!restoreStore || loaded || closed || busy() || checking) return;
    loaded=true;
    let record;
    try {record=restoreStore.take();}
    catch {blocked=true;error=storageError;return;}
    if (!record) return;
    if (!restorable(record)) {error='Saved access expired. Review private access again.';return;}
    const {hostname,login,node,port,approved,grants}=record;
    return open({hostname,login,node,port},()=>!closed,approved,grants).catch(()=>{});
  }

  async function close(graceful=true) {
    if (closed) return teardown;
    const task=active;
    const snapshot=graceful && task && live(task) && restorable(task)?task.gateway.grants():null;
    closed=true;
    const clean=await stop();
    if (snapshot && clean && restorable(task)) {
      try {restoreStore.save(task.plan,task.approved,snapshot);}
      catch {error=storageError;} // No fallback to an older registration.
    }
  }

  async function control(req,res,{host,valid}) {
    const {json,send}=services;
    const action=req.url.slice('/api/remote/'.length);
    if (closed || !actions.has(action) || !valid() || req.method!=='POST' ||
        req.socket.localAddress!=='127.0.0.1' || req.socket.remoteAddress!=='127.0.0.1' ||
        controlHeaders.some(key=>req.headersDistinct?.[key]?.length!==1) || req.headers.host!==host ||
        req.headers.origin!=='http://'+host || req.headers['x-printroom']!=='1' ||
        req.headers['content-type']!=='application/json' || req.headers['content-encoding'] ||
        Object.keys(req.headers).some(k=>/^(?:x-screen$|x-printroom-csrf$|forwarded$|x-forwarded-|tailscale-)/.test(k)))
      return send(res,403,{});
    try {
      const data=await json(req);
      if (closed || !valid()) return send(res,403,{});
      if (!(action==='discard'?exact(data,['confirmed']) && data.confirmed===true:
          action==='start'?exact(data,['ticket','restricted']) ||
          exact(data,['ticket','restricted','restore']) && data.restore===true:
          exact(data,[]) || action==='inspect' && exact(data,['port']) && Number.isInteger(data.port)))
        return send(res,400,{error:'Check the private access options.'});
      let result;
      if (action==='inspect') result=await inspect(data,valid);
      if (action==='start') result=await start(data,valid);
      if (action==='stop') await stop();
      if (action==='discard') {
        requireAccess(blocked && !busy() && !checking && !review);
        try {restoreStore.discard();}
        catch {throw new AccessError('Can’t safely clear saved access. Check the access.local folder on this Mac.');}
        blocked=false;
        error='';
      }
      if (action==='revoke') {
        requireAccess(active && live(active));
        active.gateway.revoke();
      }
      if (action==='code') {
        requireAccess(active && live(active));
        const code=active.gateway.code();
        if (!code) return send(res,429,{error:'Too many codes. Wait five minutes and try again.'});
        result={...status(),...code};
      }
      if (!valid()) return send(res,403,{});
      return send(res,200,result??status());
    } catch (e) {
      if (closed || !valid()) return send(res,403,{});
      return send(res,409,{error:e instanceof AccessError?e.message:unverified,access:status()});
    }
  }
  return {control,busy,resume,close};
}
