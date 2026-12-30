import {createPublicKey,randomBytes,verify} from 'node:crypto';

const minute=60_000,trustLife=30*24*60*minute;
const result=(status,body={})=>({status,body});
const fields=(data,...names)=>data && typeof data==='object' && !Array.isArray(data) &&
  Object.keys(data).length===names.length && names.every(name=>Object.hasOwn(data,name) && typeof data[name]==='string');

function publicKey(encoded) {
  // WebCrypto exports an uncompressed P-256 SPKI. Require its complete
  // canonical encoding, including the named curve, before storing a key.
  if (!/^[A-Za-z0-9_-]{122}$/.test(encoded)) return null;
  try {
    const key=createPublicKey({key:Buffer.from(encoded,'base64url'),format:'der',type:'spki'});
    if (key.asymmetricKeyType==='ec' && key.asymmetricKeyDetails.namedCurve==='prime256v1' &&
        key.export({format:'der',type:'spki'}).toString('base64url')===encoded) return key;
  } catch { /* Do not return parsing errors or key material to the caller. */ }
  return null;
}

function proof(key,challenge,signature) {
  if (!/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  const bytes=Buffer.from(signature,'base64url');
  if (bytes.toString('base64url')!==signature) return false;
  try {
    // WebCrypto ECDSA signatures are fixed-width IEEE P1363, not DER.
    return verify('sha256',Buffer.from(challenge,'utf8'),{key,dsaEncoding:'ieee-p1363'},bytes);
  } catch { return false; }
}

// One registry per owner listener. No private keys or trusted-device records
// are written to the host's disk. Restart and local revocation forget all.
export function createDeviceTrust({origin,auth}) {
  const devices=new Map();

  function count() {
    const now=Date.now();
    for (const [id,device] of devices) if (now>=device.expires) devices.delete(id);
    return devices.size;
  }

  function remember(req,data) {
    if (!auth.session(req)) return result(401);
    if (!fields(data,'publicKey')) return result(400);
    const key=publicKey(data.publicKey);
    if (!key) return result(400);
    const full=count()>=8 || [...devices.values()].some(device=>device.key.equals(key));
    const id=full?null:randomBytes(16).toString('base64url');
    if (!auth.bindDevice(req,data.publicKey,id)) return result(403);
    if (full) return result(409);
    const expires=Date.now()+trustLife;
    devices.set(id,{key,expires,issued:[],failures:[],pending:null});
    return result(200,{id,expires});
  }

  function handle(req,res,data) {
    if (req.method!=='POST' || !auth.accepts(req) || req.headers['x-printroom']!=='1' ||
        req.headers['content-type']!=='application/json') return result(403);
    if (req.url==='/api/remember') return remember(req,data);
    if (!['/api/challenge','/api/unlock','/api/forget'].includes(req.url)) return result(404);
    if (req.url==='/api/forget' && !auth.session(req)) return result(401);
    const unlock=req.url==='/api/unlock';
    if (!(unlock?fields(data,'id','challenge','signature'):fields(data,'id')) ||
        !/^[A-Za-z0-9_-]{22}$/.test(data.id)) return result(400);
    const {id,challenge,signature}=data;
    count();
    const device=devices.get(id);
    if (!device) return result(410);
    if (req.url==='/api/forget') {
      if (!auth.forgetDevice(req,id)) return result(403);
      devices.delete(id);
      return result(200,{ok:true});
    }

    // No per-client map for unknown IDs. Each registered device has a
    // single outstanding nonce and two bounded, rolling rate limits.
    const now=Date.now();
    device.failures=device.failures.filter(at=>now-at<5*minute);
    if (device.failures.length>=5) return result(429);
    if (!unlock) {
      device.issued=device.issued.filter(at=>now-at<minute);
      if (device.issued.length>=10) return result(429);
      device.issued.push(now);
      const nonce=randomBytes(32).toString('base64url');
      const text=JSON.stringify(['Print Circuit owner unlock v1',origin,id,nonce]);
      device.pending={text,expires:now+minute};
      return result(200,{challenge:text});
    }

    const pending=device.pending;
    // Consume a matching nonce even for a wrong signature. A stale reply
    // must not cancel a more recent challenge issued to this device.
    if (pending?.text===challenge) device.pending=null;
    if (!pending || pending.text!==challenge || now>=pending.expires || !proof(device.key,challenge,signature)) {
      device.failures.push(now);
      return result(403);
    }
    device.failures=[];
    const session=auth.start(req,res,id,device.expires);
    return session?result(200,session):result(403);
  }

  function revoke() {
    devices.clear();
    auth.revoke();
  }

  return {handle,count,revoke,logout:(req,res)=>auth.logout(req,res,id=>devices.delete(id))};
}
