import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';

const minute=60_000,codeLife=5*minute,idleLife=30*minute,sessionLife=12*60*minute;
const cookieName='__Host-PrintCircuitOwner';
const cookieFlags='; Path=/; Secure; HttpOnly; SameSite=Strict';
const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const secret=()=>randomBytes(32).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest();
const token=/^[A-Za-z0-9_-]{43}$/;

// Accept one plain ASCII login as supplied by Serve. Display names, lists,
// encoded words and the identities of tagged nodes are not owner logins.
export function isOwnerLogin(login) {
  return typeof login==='string' && login.length<=254 &&
    /^[a-zA-Z0-9_+.'-]+(?:@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/.test(login);
}

function ownerCookie(header='') {
  let value='';
  for (const part of header.split(';')) {
    const entry=part.trim(),split=entry.indexOf('=');
    const name=split===-1?entry:entry.slice(0,split).trim();
    if (name.toLowerCase()!==cookieName.toLowerCase()) continue;
    if (value || !entry.startsWith(cookieName+'=')) return null;
    value=entry.slice(split+1);
    if (!token.test(value)) return null;
  }
  return value;
}

// With a TCP backend Serve preserves Host and supplies the login itself.
// https://tailscale.com/docs/features/tailscale-serve#identity-headers
// Its forwarding headers may corroborate that request, never replace it.
// A local process can forge these headers, hence the separate app session.
function trustedRequest(req,host,origin,login) {
  if (req.socket.remoteAddress!=='127.0.0.1' || req.socket.localAddress!=='127.0.0.1' ||
      !['GET','POST'].includes(req.method) || !/^\/(?!\/)[a-zA-Z0-9/_.-]*$/.test(req.url)) return false;

  // Node normally drops duplicate Host and joins Cookie and other headers.
  // Check the individual fields before using the convenient joined view.
  const h=req.headers;
  if (!req.headersDistinct) return false;
  for (const [name,values] of Object.entries(req.headersDistinct)) {
    if (name.includes('_') || /^(?:authorization|proxy-authorization|forwarded|x-screen|tailscale-funnel-request)$/.test(name))
      return false;
    if (/^tailscale-/.test(name) && !/^tailscale-(?:user-(?:login|name|profile-pic)|headers-info)$/.test(name)) return false;
    if (/^x-forwarded-/.test(name) && !/^x-forwarded-(?:for|host|proto)$/.test(name)) return false;
    if (/^(?:host$|origin$|referer$|cookie$|content-type$|sec-fetch-site$|x-printroom|x-forwarded-|tailscale-)/.test(name) &&
        (values.length!==1 || h[name]!==values[0])) return false;
  }
  return h.host===host && h['tailscale-user-login']===login &&
    (h['x-forwarded-host']===undefined || h['x-forwarded-host']===host) &&
    (h['x-forwarded-proto']===undefined || h['x-forwarded-proto']==='https') &&
    (h['x-forwarded-for']===undefined || isIP(h['x-forwarded-for'])!==0) &&
    (h.origin===origin || (req.method==='GET' && h.origin===undefined)) &&
    ownerCookie(h.cookie)!==null;
}

function acceptsRequest(req,host,origin,login) {
  const h=req.headers;
  return trustedRequest(req,host,origin,login) &&
    (h.referer===undefined || h.referer.startsWith(origin+'/')) &&
    (h['sec-fetch-site']===undefined || h['sec-fetch-site']==='same-origin' ||
      (req.method==='GET' && h['sec-fetch-site']==='none'));
}

// A denied external link can show static instructions in its 403 response.
// Never use this predicate to grant a request, load the app or read a session.
function externalDocument(req,host,origin,login) {
  const h=req.headers;
  if (req.method!=='GET' || req.url!=='/' || h.origin!==undefined ||
      h['sec-fetch-mode']!=='navigate' || h['sec-fetch-dest']!=='document' ||
      !['cross-site','same-site'].includes(h['sec-fetch-site']) ||
      (h['sec-fetch-user']!==undefined && h['sec-fetch-user']!=='?1') ||
      !h.accept?.split(',').some(type=>type.trim()==='text/html') ||
      !trustedRequest(req,host,origin,login) || ownerCookie(h.cookie)!=='') return false;
  for (const [name,values] of Object.entries(req.headersDistinct)) {
    if (/^(?:x-printroom|content-|transfer-encoding$|purpose$|sec-purpose$)/.test(name)) return false;
    if (/^(?:accept|sec-fetch-mode|sec-fetch-dest|sec-fetch-user)$/.test(name) &&
        (values.length!==1 || values[0]!==h[name])) return false;
  }
  if (h.referer===undefined) return true;
  const from=URL.parse(h.referer);
  return !!from && ['https:','http:'].includes(from.protocol) && from.origin!==origin &&
    !from.username && !from.password && !from.hash;
}

// One instance per listener and exact login. Only the local owner may issue
// a code or revoke all phones. Restarting discards all sessions and codes.
export function createOwnerAuth({origin,login},alive=()=>true) {
  const url=typeof origin==='string' && URL.parse(origin);
  if (!url || url.protocol!=='https:' || url.origin!==origin || url.port==='0' ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
      !isOwnerLogin(login)) throw Error('Invalid owner origin or login.');
  const sessions=new Map(),issued=[];
  let pending=null;
  const accepts=req=>acceptsRequest(req,url.host,origin,login);
  const api=req=>accepts(req) && req.headers['x-printroom']==='1';
  const jsonPost=req=>req.method==='POST' && api(req) && req.headers['content-type']==='application/json';

  function revoke() {
    pending=null;
    sessions.clear();
  }

  function purge() {
    const now=Date.now();
    if (pending && now>=pending.expires) pending=null;
    for (const [key,s] of sessions) if (now>=s.expires) sessions.delete(key);
    while (issued.length && issued[0]+codeLife<=now) issued.shift();
    return now;
  }

  function info() {
    purge();
    return {sessions:sessions.size,codeExpires:pending?.expires??null};
  }

  function issue() {
    const now=purge();
    if (issued.length>=5) return null;
    issued.push(now);
    // Each byte contributes five independent bits to a 60-bit code.
    const code=Array.from(randomBytes(12),byte=>alphabet[byte&31]).join('');
    pending={hash:digest(code),expires:now+codeLife,attempts:5};
    return {code,expires:pending.expires};
  }

  function enroll(req,res,code,publicKey) {
    if (!jsonPost(req) || (publicKey!==undefined &&
        (typeof publicKey!=='string' || !/^[A-Za-z0-9_-]{122}$/.test(publicKey)))) return null;
    const now=purge();
    if (!pending) return null;
    const value=typeof code==='string' && /^[A-Za-z0-9 -]{12,32}$/.test(code)
      ? code.replace(/[ -]/g,'').toUpperCase() : '';
    if (!timingSafeEqual(digest(value),pending.hash)) {
      if (--pending.attempts===0) pending=null;
      return null;
    }
    pending=null;
    return grant(req,res,now,{commit:publicKey && {publicKey,expires:now+minute}});
  }

  // Trusted call site only. The unlock route must first verify the signed
  // one-use challenge against a device enrolled by this owner.
  function start(req,res,device,until) {
    if (req.url!=='/api/unlock' || !jsonPost(req)) return null;
    return grant(req,res,purge(),{device,until});
  }

  function grant(req,res,now,{commit,device,until=Infinity}) {
    // Always rotate an existing session. Never return its cookie in JSON.
    const absolute=Math.min(now+sessionLife,until);
    if (!(absolute>now)) return null;
    const id=secret(),csrf=secret(),expires=Math.min(now+idleLife,absolute);
    sessions.delete(sessionKey(req));
    if (sessions.size>=8) sessions.delete(sessions.keys().next().value);
    sessions.set(digest(id).toString('hex'),{csrf,expires,absolute,commit,device});
    res.setHeader('Set-Cookie',cookieName+'='+id+cookieFlags);
    return {csrf,expires};
  }

  function sessionKey(req) {
    return digest(ownerCookie(req.headers.cookie)).toString('hex');
  }

  function verified(req) {
    if (!api(req)) return null;
    purge();
    const current=sessions.get(sessionKey(req));
    if (!current) return null;
    // Cookies span ports. The independent in-memory token is required on
    // reads too, so a sibling HTTPS service cannot use the cookie alone.
    const csrf=req.headers['x-printroom-csrf'];
    if (!csrf || !token.test(csrf) || !timingSafeEqual(Buffer.from(csrf),Buffer.from(current.csrf))) return null;
    return current;
  }

  // An undelivered mobile approval dies with this exact grant. Neither
  // the request, its cookie nor its CSRF secret leaves the gateway.
  function reviewer(req) {
    const current=verified(req);
    if (!current) return null;
    const key=sessionKey(req);
    return current.reviewer??=Object.freeze({active() {
      purge();
      return alive() && sessions.get(key)===current;
    }});
  }

  function session(req,touch=false) {
    const current=verified(req);
    if (!current) return null;
    // Polling and passive reads must never keep a phone signed in.
    if (req.method==='POST' && touch===true) current.expires=Math.min(Date.now()+idleLife,current.absolute);
    return {csrf:current.csrf,expires:current.expires};
  }

  // Only a code exchange can authorize remembering a key. A session cannot
  // substitute another key or extend the one-minute registration window.
  function bindDevice(req,publicKey,id) {
    const current=verified(req);
    if (!current?.commit || current.commit.publicKey!==publicKey || Date.now()>=current.commit.expires) return false;
    if (id) {
      current.commit=null;
      current.device=id;
    }
    return true;
  }

  function forgetDevice(req,id) {
    const current=verified(req);
    if (!current || !id || current.device!==id) return false;
    current.device=null; // Leave this session able to sign out normally.
    for (const [key,session] of sessions) if (session.device===id) sessions.delete(key);
    return true;
  }

  function logout(req,res,removeDevice) {
    const current=verified(req);
    if (req.method!=='POST' || !current) return false;
    // Forget the key associated with this grant even if the browser cannot
    // read its local storage. This also invalidates sibling sessions.
    if (current.device) {
      const id=current.device;
      if (!removeDevice || !forgetDevice(req,id)) return false;
      removeDevice(id);
    }
    sessions.delete(sessionKey(req));
    res.setHeader('Set-Cookie',cookieName+'='+cookieFlags+'; Max-Age=0');
    return true;
  }

  return {accepts,externalDocument:req=>externalDocument(req,url.host,origin,login),
    issue,info,enroll,start,session,reviewer,bindDevice,forgetDevice,logout,revoke};
}
