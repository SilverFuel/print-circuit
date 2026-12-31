import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {createOwnerAuth} from '../owner-auth.mjs';
import {createDeviceTrust} from '../owner-devices.mjs';

const host='workshop.example.ts.net:8444',origin='https://'+host,login='owner@example.test';
const month=30*24*60*60_000;
const newID=()=>randomBytes(16).toString('base64url');

// Synthetic browser and local requests only. The test never opens a socket.
function device() {
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  return {
    publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64url'),
    proof(id,challenge) {
      const signature=sign('sha256',Buffer.from(challenge),{key:privateKey,dsaEncoding:'ieee-p1363'});
      return {id,challenge,signature:signature.toString('base64url')};
    }
  };
}
function request(action,extra={}) {
  const headers={origin,host,'tailscale-user-login':login,'x-printroom':'1','content-type':'application/json',...extra};
  return {url:'/api/'+action,method:'POST',headers,socket:{localAddress:'127.0.0.1',remoteAddress:'127.0.0.1'},
    headersDistinct:Object.fromEntries(Object.entries(headers).map(([key,value])=>[key,[value]]))};
}
function response() {
  return {setHeader(name,value){assert.equal(name,'Set-Cookie');this.cookie=value.split(';')[0];}};
}
function listener(grants) {
  const auth=createOwnerAuth({origin,login});
  const trust=createDeviceTrust({origin,auth,grants});
  function call(action,data,headers) {
    const res=response();
    const {status,body}=trust.handle(request(action,headers),res,data);
    return {status,body,headers:{cookie:res.cookie,'x-printroom-csrf':body.csrf}};
  }
  function remember({publicKey}) {
    const res=response();
    const grant=auth.enroll(request('enroll'),res,auth.issue().code,publicKey);
    return call('remember',{publicKey},{cookie:res.cookie,'x-printroom-csrf':grant.csrf});
  }
  return {auth,trust,call,remember};
}

test('only public registrations survive reopening and signing in requires a new challenge',t=>{
  t.mock.timers.enable({apis:['Date'],now:1_700_000_000_000});
  const first=listener(),phone=device();
  const {id,expires}=first.remember(phone).body;
  const old=first.call('unlock',phone.proof(id,first.call('challenge',{id}).body.challenge));
  assert.equal(old.status,200);
  const pending=phone.proof(id,first.call('challenge',{id}).body.challenge);
  const code=first.auth.issue().code;
  const expected=[{id,publicKey:phone.publicKey,expires:Date.now()+month}];
  const copy=first.trust.grants();
  assert.deepEqual(copy,expected);
  copy[0].expires=1;
  copy.push({});
  assert.deepEqual(first.trust.grants(),expected);
  const saved=JSON.parse(JSON.stringify(first.trust.grants()));
  first.trust.revoke();
  t.mock.timers.tick(month-100);
  const next=listener(saved);
  saved[0].id='changed';
  assert.deepEqual(next.trust.grants(),expected);
  assert.deepEqual(next.auth.info(),{sessions:0,codeExpires:null});
  assert.equal(next.auth.enroll(request('enroll'),response(),code),null);
  assert.equal(next.auth.session(request('session',old.headers)),null);
  assert.equal(next.call('unlock',pending).status,403);
  assert.equal(next.call('challenge',{id},{'tailscale-user-login':'other@example.test'}).status,403);
  const challenge=next.call('challenge',{id}).body.challenge;
  assert.notEqual(challenge,pending.challenge);
  const current=next.call('unlock',phone.proof(id,challenge));
  assert.equal(current.status,200);
  assert.equal(current.body.expires,expires);
  assert.deepEqual(next.trust.grants(),expected);
  t.mock.timers.tick(100);
  assert.equal(next.auth.session(request('session',current.headers)),null);
  assert.deepEqual(next.trust.grants(),[]);
  assert.equal(listener(expected).call('challenge',{id}).status,410);
});

test('forgotten, signed-out and revoked devices stay removed after the next restart',()=>{
  const one=listener(),phone=device(),desktop=device(),laptop=device();
  const a=one.remember(phone).body.id,b=one.remember(desktop).body.id,c=one.remember(laptop).body.id;
  const two=listener(one.trust.grants());
  const unlock=(client,id)=>two.call('unlock',client.proof(id,two.call('challenge',{id}).body.challenge));
  const phoneSession=unlock(phone,a),desktopSession=unlock(desktop,b);
  assert.equal(two.call('forget',{id:a},phoneSession.headers).status,200);
  assert.equal(two.trust.logout(request('logout',desktopSession.headers),response()),true);
  const three=listener(two.trust.grants());
  assert.equal(three.call('challenge',{id:a}).status,410);
  assert.equal(three.call('challenge',{id:b}).status,410);
  assert.equal(three.call('challenge',{id:c}).status,200);
  three.trust.revoke();
  assert.equal(listener(three.trust.grants()).trust.count(),0);
});

test('malformed, noncanonical, duplicate and oversized grant sets fail closed before use',t=>{
  t.mock.timers.enable({apis:['Date'],now:1_700_000_000_000});
  const row=()=>({id:newID(),publicKey:device().publicKey,expires:Date.now()+month});
  const a=row(),b=row(),expired={...b,expires:Date.now()};
  const eight=Array.from({length:8},row);
  const full=listener(eight);
  assert.deepEqual(full.trust.grants(),eight);
  assert.equal(full.remember(device()).status,409);
  assert.deepEqual(listener([a,expired]).trust.grants(),[a]);
  const badRows=[null,[],{},'key',{...a,privateKey:'no'},{...a,pending:null},{...a,csrf:'no'},
    {...a,publicKey:a.publicKey+'='},{...a,publicKey:'A'.repeat(122)},{...a,publicKey:42},
    {...a,id:a.id.slice(0,-1)+'B'},{...a,id:'X'.repeat(21)},{...a,id:1},
    ...[0,-1,Date.now()+0.5,Date.now()+month+1,null,NaN,Infinity,'1'].map(expires=>({...a,expires}))];
  for (const invalid of [false,null,{},new Array(1),[...eight,a],[a,a],[a,{...b,id:a.id}],
    [a,{...expired,publicKey:a.publicKey}],[a,{...expired,token:'no'}],...badRows.map(item=>[b,item])])
    assert.throws(()=>listener(invalid),/Invalid saved device access/);
});
