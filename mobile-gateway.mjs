import http from 'node:http';
import {readFileSync} from 'node:fs';
import {createOwnerAuth} from './owner-auth.mjs';
import {createDeviceTrust} from './owner-devices.mjs';

const assets=new Set(['mobile.js','mobile.css','mobile.webmanifest','mobile-sw.js','owner-device.js','printer-status.js',
  'mobile-192.png','mobile-512.png','mobile-maskable.png','mark.svg','model-sync.js','models.js','models.css',
  'model-surface.js','model-viewer.js','slice-viewer.js','slice-viewer.css','slicing.js','slicing.css','print-review.js','print-review.css',
  'production.css','production.js','production-insights.css','production-insights.js']);
const mime={html:'text/html; charset=utf-8',webmanifest:'application/manifest+json',
  css:'text/css',js:'text/javascript',png:'image/png',svg:'image/svg+xml'};
const verbs=new Set(['/api/enroll','/api/active','/api/logout','/api/challenge','/api/unlock','/api/remember','/api/forget']);
const connections=new Set(['saved','waiting','searching','connecting','stale','unseen','disconnected','live']);
const states=new Set(['printing','idle','preparing','paused','failed','finished']);
const safeNumber=n=>Number.isFinite(n)?n:null;
const label=text=>typeof text==='string'?text.slice(0,64).replace(/[\p{Cc}\p{Cf}]/gu,''):'';

// Explicit projection, independent of the desktop settings and the paired
// display payload. No telemetry blobs, job names, IDs or network diagnostics.
export function fleetView({enabled,devices}) {
  return {enabled:!!enabled,devices:enabled?devices.filter(d=>!d.hidden).map(d=>{
    const live=d.connection==='live';
    const reading=n=>live?safeNumber(n):null;
    return {model:label(d.model),name:label(d.name),age:safeNumber(d.age),
      connection:connections.has(d.connection)?d.connection:'disconnected',
      state:live && states.has(d.state)?d.state:'unknown',percent:reading(d.percent),minutes:reading(d.minutes),
      layer:reading(d.layer),layers:reading(d.layers),nozzle:reading(d.nozzle?.current),bed:reading(d.bed?.current)};
  }):[]};
}

function protect(res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; "+
    "worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
}

// Separate listener with exactly one Tailscale Serve origin. Nothing falls
// through to the host API, admin tools, Studio artwork or paired-screen code.
export function mobileGateway({plan,alive,instance,snapshot,models,send,json,grants}) {
  const auth=createOwnerAuth(plan,alive);
  const trust=createDeviceTrust({origin:plan.origin,auth,grants});
  async function request(req,res) {
    protect(res);
    const reply=(status,body={})=>send(res,status,body);
    try {
      if (!alive()) return reply(403);
      if (!auth.accepts(req)) {
        if (!auth.externalDocument(req)) return reply(403);
        // This is still a denial. No app, session, dynamic values or automatic
        // navigation. The user can request / again with normal origin checks.
        res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; "+
          "base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
        return send(res,403,readFileSync(new URL('./public/private-link.html',import.meta.url)),mime.html);
      }
      const path=req.url;
      if (req.method==='GET' && !path.startsWith('/api/')) {
        if (path!=='/' && !assets.has(path.slice(1))) return reply(404);
        const name=path==='/'?'mobile.html':path.slice(1);
        const data=readFileSync(new URL('./public/'+name,import.meta.url));
        return send(res,200,data,mime[name.split('.').pop()]);
      }
      if (req.headers['x-printroom']!=='1') return reply(403);
      const session=value=>reply(200,{...value,instance:instance()});
      if (req.method==='POST' && verbs.has(path)) {
        if (req.headers['content-type']!=='application/json' || req.headers['content-encoding']) return reply(403);
        const data=await json(req);
        if (!alive() || res.destroyed) return reply(403);
        if (!data || typeof data!=='object' || Array.isArray(data)) return reply(400);
        if (path==='/api/enroll') {
          if (Object.keys(data).some(k=>k!=='code' && k!=='publicKey')) return reply(400);
          const signed=auth.enroll(req,res,data.code,data.publicKey);
          return signed?session(signed):reply(401);
        }
        if (path==='/api/active' || path==='/api/logout') {
          if (Object.keys(data).length) return reply(400);
          if (path==='/api/logout') return trust.logout(req,res)?reply(200,{ok:true}):reply(401);
          const current=auth.session(req,true);
          return current?session(current):reply(401);
        }
        const {status,body}=trust.handle(req,res,data);
        return path==='/api/unlock' && status===200?session(body):reply(status,body);
      }
      const current=auth.session(req);
      if (!current) return reply(401);
      if (req.method==='GET' && path==='/api/session') return session(current);
      if (req.method==='GET' && path==='/api/fleet') return reply(200,fleetView(snapshot()));
      if (path==='/api/models' || path.startsWith('/api/models/')) {
        const valid=()=>alive() && !res.destroyed && req.headers['x-printroom-instance']===instance() &&
          !!auth.session(req);
        const ownerView=path==='/api/models/list' || path==='/api/models/detail';
        const reviewer=(ownerView || path.startsWith('/api/models/print-') || path.startsWith('/api/models/production-'))?auth.reviewer(req):null;
        return await models.handle(req,res,{mobileOrigin:plan.origin,reviewer,valid,send,json});
      }
      return reply(403);
    } catch {
      if (!res.destroyed && !res.headersSent) reply(400);
      else res.destroy();
    }
  }
  const server=http.createServer({maxHeaderSize:16384,headersTimeout:15000,requestTimeout:300000},request);
  // Cap total header bytes, not field count. Auth must see all duplicate fields.
  server.maxHeadersCount=0;
  server.maxConnections=36;
  server.setTimeout(120000);
  return {server,code:auth.issue,revoke:trust.revoke,grants:trust.grants,
    info:()=>({...auth.info(),remembered:trust.count()}),
    deny() {
      trust.revoke();
      server.closeAllConnections();
    },
    close() {
      trust.revoke();
      server.close();
      server.closeAllConnections();
    }};
}
