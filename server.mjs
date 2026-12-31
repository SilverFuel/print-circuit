import http from 'node:http';
import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {randomInt,randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readStudio,studioPaths} from './studio.mjs';
import {artworkFile,copyArtwork} from './launcher/artwork.mjs';
import {modelService} from './model-service.mjs';
import {installedStudio} from './slice-profiles.mjs';
import {remoteAccess} from './remote-access.mjs';
import {ownerRestore} from './owner-restore.mjs';
import {Monitor,localIP} from './monitor.mjs';

const mime={js:'text/javascript',css:'text/css',html:'text/html',png:'image/png',svg:'image/svg+xml'};
const token=()=>randomBytes(24).toString('hex');
const ipv4s=()=>[...new Set(Object.values(networkInterfaces()).flat().filter(a=>!a.internal && localIP(a.address)).map(a=>a.address))];

function send(res,status,body,type) {
  res.writeHead(status, {'Content-Type':type || 'application/json; charset=utf-8'});
  res.end(type ? body : JSON.stringify(body));
}

async function json(req,limit=32768) {
  let total=0,buf=[];
  for await(const chunk of req) {
    total+=chunk.length;
    if(total>limit) throw Error();
    buf.push(chunk);
  }
  return JSON.parse(Buffer.concat(buf).toString('utf8'));
}

function staticFile(url,res) {
  const path=url==='/' ? '/index.html' : url;
  if(!/^\/(index\.html|(?:app|access-qr|sample|printer-status|search|alerts|notices|order|oled|help|store|labels|projects|passports|utilities|reel|model-query|model-sync|model-surface|model-viewer|model-sample)\.js|(?:style|board)\.css|(?:motion|remote|workshop|models|slicing|print-review|production|production-insights|slice-viewer|planner|supplies|station|diagnostics|records|care|hotend)\.(?:js|css)|(?:mark|printer)\.svg|images\/[a-zA-Z0-9-]+\.png)$/.test(path)) return send(res,404,{});
  try{
    const file=path.startsWith('/images/') ? artworkFile(path.slice('/images/'.length,-4)) :
      new URL('./public'+path,import.meta.url);
    if (!file) return send(res,404,{});
    const bytes=readFileSync(file);
    send(res,200,bytes,mime[path.split('.').pop()]);
  } catch {send(res,404,{});}
}
function listen(server,port,host) {
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,host,()=>{server.off('error',reject);resolve(server.address().port);});
  });
}

export function createApp(monitor=new Monitor(readStudio()),idleMs=0,autoStart=false,loadStudio=readStudio,
                          modelDirectory=studioPaths().modelDirectory,slicing={},transport,restoreStore) {
  // The launcher waits for the first owner tab to apply hidden printers
  // before discovery. Other tabs must not replay stale preferences later.
  const models=modelService(modelDirectory,{installation:installedStudio(studioPaths().resources),
    printSnapshot:()=>monitor.printSnapshot(),instance:()=>instance,...slicing,onActivity:checkWindows});
  let instance=token();
  let needsPreferences=true;
  let share=null, openingShare=null;
  let windows=0, shutdownTimer, closing=false, shutdown;
  const remote=remoteAccess({transport,restoreStore,listen,onActivity:checkWindows,models,send,json,
    instance:()=>instance,snapshot:()=>monitor.snapshot(false)});
  function checkWindows() {
    clearTimeout(shutdownTimer);
    if(idleMs && !windows && !share && !closing && !models.busy() && !remote.busy())shutdownTimer=setTimeout(close,idleMs);
  }
  function close(graceful=true) {
    if(closing)return shutdown;
    closing=true;
    shutdown=Promise.all([remote.close(graceful),models.close()]).finally(()=>{
      // Keep the local port reserved until the retiring host has finished
      // withdrawing its proxy and writing any single-use restart record.
      server.close();
      server.closeAllConnections();
    });
    clearTimeout(shutdownTimer);
    closeShare();
    monitor.stop();
    server.closeAllConnections();
    return shutdown;
  }
  function closeShare() {
    openingShare=null;
    if(!share)return;
    const old=share;
    share=null;
    clearTimeout(old.expiryTimer);
    old.server.close();
    old.server.closeAllConnections();
    checkWindows();
  }
  function shareInfo() {
    if(!share) return null;
    return {url:share.url,pin:share.expires>Date.now()&&share.attempts>0?share.pin:null,expires:share.expires,paired:share.clients.size};
  }
  async function pair(address) {
    if(!ipv4s().includes(address)||!monitor.enabled||openingShare||closing) throw Error();
    if(!share || address!==share.address){
      closeShare();
      const server=http.createServer(handler(false));
      openingShare=server;
      try {
        const port=await listen(server,0,address);
        if(openingShare!==server){server.close();throw Error();}
        share={server,address,url:'http://'+address+':'+port,clients:new Set()};
      } finally {
        if(openingShare===server)openingShare=null;
      }
    }
    const lifetime=120000;
    clearTimeout(share.expiryTimer);
    Object.assign(share,{pin:String(randomInt(100000,1000000)),expires:Date.now()+lifetime,attempts:6});
    const current=share;
    current.expiryTimer=setTimeout(()=>{
      if(share===current && !current.clients.size)closeShare();
    },lifetime);
    checkWindows();
    return shareInfo();
  }

  function handler(owner) {
    return async (req,res)=>{
      if(closing)return send(res,503,{});
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      const host=req.socket.localAddress+':'+req.socket.localPort;
      if(req.headers.host!==host || (!owner && (!share || !localIP(req.socket.remoteAddress))) ||
         (owner && Object.keys(req.headers).some(k=>/^(?:forwarded$|x-forwarded-|tailscale-)/.test(k))) ||
         (req.headers.origin && req.headers.origin!=='http://'+host) ||
         (req.headers['sec-fetch-site']==='cross-site' && req.url.startsWith('/api/'))) return send(res,403,{});
      try{
        if(req.method==='GET' && !req.url.startsWith('/api/'))return staticFile(req.url.split('?')[0],res);
        const post=req.method==='POST' && req.headers['content-type']==='application/json' && req.headers['x-printroom']==='1';
        if(!owner) {
          if(req.url==='/api/pair' && post) {
            const current=share;
            const {pin}=await json(req);
            if(current!==share || Date.now()>=share.expires || share.attempts--<=0 || pin!==share.pin) return send(res,403,{error:'Code invalid or expired'});
            clearTimeout(share.expiryTimer);
            share.expires=0;
            const key=token();
            share.clients.add(key);
            return send(res,200,{key});
          }
          if (!share.clients.has(req.headers['x-screen']))return send(res,401,{});
        }
        if(req.url.startsWith('/api/remote/')){
          if(!owner)return send(res,403,{});
          const valid=()=>!closing && !res.destroyed && req.headers['x-printroom-instance']===instance;
          return await remote.control(req,res,{host,valid});
        }
        if(req.url==='/api/models' || req.url.startsWith('/api/models/')){
          if(!owner)return send(res,403,{});
          // Recheck the current instance after reading an upload and before
          // returning any private result. Paired screens never reach a worker.
          const valid=()=>!closing && !res.destroyed && req.headers['x-printroom-instance']===instance;
          return await models.handle(req,res,{host,valid,send,json});
        }
        if(owner && idleMs && req.method==='GET' && req.url==='/api/window'){
          // Track real browser connections, including minimized windows.
          windows++;
          checkWindows();
          res.once('close',()=>{windows--;checkWindows();});
          res.writeHead(200,{'Content-Type':'text/event-stream'});
          res.write(': Printroom open\n\n');
          return;
        }
        if(req.method==='GET' && req.url==='/api/state'){
          const state=monitor.snapshot(owner);
          if(owner){
            state.instance=instance;
            state.production=models.production();
            state.needsPreferences=needsPreferences;
            state.browserMode=!!idleMs;
            checkWindows();
            state.sharing=shareInfo();
            state.addresses=ipv4s().sort((a,b)=>score(b)-score(a));
          }
          return send(res,200,state);
        }
        if(!owner || !post) return send(res,403,{});
        const data=await json(req);
        switch(req.url){
          case '/api/diagnostics': {
            // No settings, addresses or filenames can be supplied by the client.
            if(!data || Array.isArray(data) || typeof data!=='object' || Object.keys(data).length)
              return send(res,400,{error:'Run the check without settings.'});
            let fresh;
            try{fresh=loadStudio();}catch{ /* Report a missing profile without leaking paths. */ }
            const recovered=!monitor.enabled && !monitor.devices.length &&
              !!(fresh?.rows?.length && fresh.ca && !fresh.warning);
            if(recovered){
              monitor=new Monitor(fresh,monitor.transport);
              instance=token();
              needsPreferences=true;
            }
            // Restore browser exclusions on the next poll. A diagnostic is
            // never permission to switch on a stopped monitor, even when
            // the initial preferences handshake has not finished yet.
            if(needsPreferences && !monitor.enabled)autoStart=false;
            return send(res,200,monitor.diagnostics(fresh,recovered));
          }
          case '/api/recheck':
            // First-run recovery only. Never interrupt an active fleet. The
            // browser must restore its saved exclusions before listening.
            if(monitor.enabled || monitor.devices.length)return send(res,409,{});
            monitor=new Monitor(loadStudio(),monitor.transport);
            instance=token();
            needsPreferences=true;
            break;
          case '/api/initialize':
            if(data.instance!==instance)return send(res,409,{});
            if(needsPreferences){
              monitor.configure(data.devices,{restore:true});
              needsPreferences=false;
              if(autoStart && idleMs)monitor.start();
            }
            break;
          case '/api/start': if(data.devices)monitor.configure(data.devices);needsPreferences=false;monitor.start();break;
          case '/api/settings':monitor.configure(data.devices);needsPreferences=false;break;
          case '/api/stop':needsPreferences=false;closeShare();monitor.stop();break;
          case '/api/share':return send(res,200,await pair(data.address));
          case '/api/unshare':closeShare();break;
          default:return send(res,404,{});
        }
        send(res,200,{ok:true});
      }catch(error){
        if(error.cause==='visibility')return send(res,503,{error:'Could not save printer visibility on this computer.'});
        send(res,400,{error:'Check your settings and try again.'});
      }
    };
  }
  // Prefer the adapter that actually received the printers' announcements.
  function score(a) {
    const prefix=a.split('.').slice(0,3).join('.')+'.';
    return 10*monitor.devices.filter(d=>(d.manual||d.automatic||'').startsWith(prefix)).length+Number(a.startsWith('192.168.'));
  }
  const server=http.createServer(handler(true));
  // Keep the byte limit and inspect every forwarded or repeated field.
  server.maxHeadersCount=0;
  return {server,get monitor(){return monitor;},listen:async(port=0)=>{
    const bound=await listen(server,port,'127.0.0.1');
    void remote.resume();
    if(autoStart && !idleMs)monitor.start();
    checkWindows();
    return bound;
  },close};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  if(process.argv.includes('--browser')){
    try { copyArtwork(); }
    catch { console.warn('Using the built-in printer picture.'); }
  }
  const parent=process.argv.includes('--parent-pipe');
  const restore=parent && process.platform==='darwin' && process.argv.includes('--private-host') &&
    process.env.PRINT_CIRCUIT_DATA?ownerRestore(process.env.PRINT_CIRCUIT_DATA):undefined;
  const app=createApp(undefined,process.argv.includes('--browser')?60000:0,process.argv.includes('--monitor'),
    undefined,undefined,undefined,undefined,restore);
  const port=49731;
  const address='http://127.0.0.1:'+port;
  try {
    await app.listen(port);
    if(parent){
      // The launcher writes this marker only on an orderly Quit. A
      // broken pipe, crash or force-quit must leave no restart grant.
      let marker='';
      process.stdin.on('data',chunk=>{if(marker.length<=5)marker+=chunk.subarray(0,6).toString();});
      process.stdin.once('end',()=>app.close(marker==='quit\n'));
      process.stdin.resume();
      process.stdin.unref?.();
      process.stdout.write('READY\n');
    }else{
      console.log('Print Circuit  |  '+address+'\nKeep this window open to monitor printers. Close it to stop.');
    }
    process.on('SIGINT',()=>app.close(false));
    process.on('SIGTERM',()=>app.close(false));
  } catch(e) {
    console.error(e.code==='EADDRINUSE'?'Print Circuit port already in use. Check '+address:'Unable to open Print Circuit on this computer.');
    process.exitCode=1;
  }
}
