// The desktop service never becomes a proxy target. Read only the current
// node's identity and Serve configuration, never peer lists or credentials.
import {execFile,fork} from 'node:child_process';
import {promisify} from 'node:util';
import {isAbsolute,join} from 'node:path';
import {isOwnerLogin} from './owner-auth.mjs';

const execute=promisify(execFile);
const unavailable='Could not read Tailscale. Open the installed app, connect to your tailnet and check again.';
const unreadable='Could not verify the current Serve routes. Check Tailscale before trying again.';
const own=(object,key)=>Object.hasOwn(object,key);
const record=value=>value && typeof value==='object' && !Array.isArray(value);
const flag=(value,message)=>{if (!value) throw new AccessError(message);};
export class AccessError extends Error {}

export function cliPath(platform=process.platform,env=process.env) {
  if (platform==='darwin') return '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  if (platform==='win32') {
    const base=env.ProgramFiles || 'C:\\Program Files';
    if (isAbsolute(base)) return join(base,'Tailscale','tailscale.exe');
  }
  throw new AccessError('Private access requires the Tailscale app on Mac or Windows.');
}

export function cliEnvironment() {
  const env={};
  for (const key of ['HOME','TMPDIR','TEMP','TMP','SystemRoot','WINDIR','USERPROFILE','ProgramFiles','LOCALAPPDATA','APPDATA'])
    if (process.env[key]) env[key]=process.env[key];
  if (process.platform==='darwin') {
    env.TAILSCALE_BE_CLI='1';
    env.PATH='/usr/bin:/bin';
  }
  return env;
}

async function query(args) {
  const {stdout}=await execute(cliPath(),args,{env:cliEnvironment(),windowsHide:true,timeout:6000,
    killSignal:'SIGKILL',maxBuffer:2*1024*1024,encoding:'utf8'});
  return JSON.parse(stdout);
}

function ports(config,withdrawing=false) {
  const found=new Set();
  function inspect(row,depth=0,service=false) {
    const fields=service?['TCP','Web','Tun']:['TCP','Web','AllowFunnel','Foreground','Services'];
    flag(record(row) && depth<=2 && Object.keys(row).every(key=>fields.includes(key)),unreadable);
    if (service) flag(row.Tun===undefined || typeof row.Tun==='boolean',unreadable);
    for (const key of ['TCP','Web','AllowFunnel','Foreground','Services'])
      flag(row[key]===undefined || record(row[key]),unreadable);
    for (const value of Object.values(row.AllowFunnel||{}))
      flag(value===false || withdrawing && value===true,
        'Funnel is enabled on this host. Use a private Serve host for Print Circuit.');
    for (const name of Object.keys(row.TCP||{})) {
      flag(/^[1-9]\d{0,4}$/.test(name) && Number(name)<=65535,unreadable);
      found.add(Number(name));
    }
    for (const name of [...Object.keys(row.Web||{}),...Object.keys(row.AllowFunnel||{})]) {
      const port=/:([1-9]\d{0,4})$/.exec(name);
      flag(port && Number(port[1])<=65535,unreadable);
      found.add(Number(port[1]));
    }
    for (const entry of Object.values(row.Foreground||{})) inspect(entry,depth+1);
    for (const entry of Object.values(row.Services||{})) inspect(entry,depth+1,true);
  }
  inspect(config);
  return found;
}

const cleanName=name=>typeof name==='string'?name.toLowerCase().replace(/\.$/,''):'';
export async function inspectTailscale(read=query) {
  let status,config;
  try {
    [status,config]=await Promise.all([read(['status','--peers=false','--json']),read(['serve','status','--json'])]);
  } catch (e) {
    throw e instanceof AccessError?e:new AccessError(unavailable);
  }
  const self=status?.Self;
  flag(status?.BackendState==='Running' && self?.Online===true && !self.Expired,unavailable);
  const hostname=cleanName(self.DNSName);
  flag(status.CurrentTailnet?.MagicDNSEnabled && hostname.length<=253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(hostname),
    'Turn on MagicDNS for this tailnet and check the host name.');
  flag(Array.isArray(status.CertDomains) && status.CertDomains.some(name=>cleanName(name)===hostname),
    'Private HTTPS is unavailable for this name. Review the certificate setting with your tailnet administrator.');
  const login=status.User?.[self.UserID]?.LoginName;
  flag(!self.Tags?.length && isOwnerLogin(login) && typeof self.ID==='string' && self.ID.length>0,
    'Use an untagged Tailscale host with an identifiable owner account.');
  // A host with no Serve config can return JSON null.
  if (config===null) config={};
  return {hostname,login,node:self.ID,config,used:ports(config)};
}

// Use a stable, unprivileged HTTPS port outside the public Funnel port list.
// Never take over a path under another web app, even if "/" looks unused.
export const privatePorts=Array.from({length:10},(_,i)=>8444+i);
export function accessPlan(state,port) {
  const choices=privatePorts.filter(n=>!state.used.has(n));
  flag(choices.length,'No free private HTTPS port between 8444 and 8453. Existing routes were left in place.');
  if (port===undefined) port=choices[0];
  flag(choices.includes(port),'That port is unavailable. Check again and select a free HTTPS port.');
  const {hostname,login,node}=state;
  return {hostname,login,node,port,origin:'https://'+hostname+':'+port,choices};
}
export const sameOwner=(state,plan)=>state.hostname===plan.hostname && state.login===plan.login && state.node===plan.node;
export function serveArguments(port,backend) {
  flag(privatePorts.includes(port) && Number.isInteger(backend) && backend>=1024 &&
    backend<=65535 && backend!==49731,unreadable);
  return ['serve','--https='+port,'http://127.0.0.1:'+backend];
}

export function verifiedRoute(state,plan,backend) {
  if (!sameOwner(state,plan)) return false;
  const {config}=state, key=plan.hostname+':'+plan.port;
  const target=serveArguments(plan.port,backend)[2];
  const {Foreground,...other}=config;
  if (ports(other).has(plan.port)) return false;
  const matches=Object.values(Foreground||{}).filter(row=>ports(row).has(plan.port));
  if (matches.length!==1) return false;
  const route=matches[0],tcp=route.TCP?.[plan.port],handlers=route.Web?.[key]?.Handlers;
  if (Object.keys(route.TCP||{}).length!==1 || route.Foreground || route.Services ||
      tcp?.HTTPS!==true || Object.keys(tcp).length!==1 ||
      Object.keys(route.Web||{}).length!==1 || !record(handlers) || Object.keys(handlers).length!==1 ||
      !own(handlers,'/') || !record(handlers['/']) || Object.keys(handlers['/']).length!==1) return false;
  return [target,target+'/'].includes(handlers['/'].Proxy);
}

// Verify teardown even if the owner is signed out, the foreground child
// failed, or the route moved. This query never modifies the Serve config.
export async function stillForwarding(backend,read=query) {
  const config=await read(['serve','status','--json']);
  if (config===null) return false;
  // Even when an unrelated route became public, check if anything still
  // forwards to our denied listener before releasing its port.
  ports(config,true);
  const target='http://127.0.0.1:'+backend;
  function check(config) {
    for (const web of Object.values(config.Web||{}))
      for (const handler of Object.values(web.Handlers||{}))
        if (handler.Proxy===target || handler.Proxy?.startsWith(target+'/')) return true;
    return [...Object.values(config.Foreground||{}),...Object.values(config.Services||{})].some(check);
  }
  return check(config);
}

// A separate supervisor observes parent IPC loss even on an abrupt host exit.
// Foreground Serve owns just its temporary route for the lifetime of the CLI.
export function openRoute(plan,backend,unexpectedExit) {
  serveArguments(plan.port,backend);
  const proc=fork(new URL('./serve-parent.mjs',import.meta.url),[String(plan.port),String(backend)],
    {execArgv:[],env:cliEnvironment(),stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  let stopping=false,notified=false,ack,closing,timer,settle,done=false;
  const ended=new Promise(resolve=>{settle=resolve;});

  function alert(reason) {
    if (notified || stopping) return;
    notified=true;
    unexpectedExit(reason);
  }
  function finish(reason) {
    if (done) return;
    done=true;
    clearTimeout(timer);
    settle(reason);
    alert(reason);
  }
  function disconnect() {
    if (proc.connected) proc.disconnect();
  }
  function send(command) {
    if (proc.connected) proc.send(command,error=>{if (error) disconnect();});
  }
  proc.on('message',message=>{
    if (message==='ready') {
      if (!stopping) send('start');
    } else if (['stopped','cli-exit','cli-start-failed','supervisor-signaled'].includes(message)) {
      // Only the helper holding the ChildProcess can confirm CLI closure.
      ack=message;
      alert(message);
    }
  });
  proc.on('error',disconnect);
  proc.once('disconnect',()=>{if (!ack) alert('supervisor-lost');});
  proc.once('close',()=>finish(ack || 'supervisor-lost'));

  return {close() {
    if (closing) return closing;
    stopping=true;
    if (!done) {
      if (!ack) send('stop');
      timer=setTimeout(()=>{
        // Lost IPC or an unresponsive helper cannot prove that Serve ended.
        // Leave its disconnect handler a chance to clean up and let the
        // owner verify the route. Never signal a guessed or reused PID.
        disconnect();
        proc.unref();
        finish('supervisor-timeout');
      },5000);
    }
    closing=ended.then(reason=>{
      if (reason==='supervisor-lost' || reason==='supervisor-timeout')
        throw Object.assign(new AccessError('Could not confirm Serve shutdown.'),{reason});
    });
    return closing;
  }};
}
export const tailscale={inspect:inspectTailscale,open:openRoute,stillForwarding};
