import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerAuth,isOwnerLogin} from '../owner-auth.mjs';

const host='workshop.tail.example:8443',origin='https://'+host,login='Test.Owner+phone@example.test';
const minute=60_000;
function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:1_700_000_000_000});
  return createOwnerAuth({origin,login});
}

// Synthetic Node requests only. Keep headersDistinct separate so a duplicate
// dropped by Node's usual Host handling remains visible to the guard.
function request(extra={},method='GET') {
  const headers={host,'tailscale-user-login':login,'x-printroom':'1',
    ...method==='POST'?{origin,'content-type':'application/json'}:{},...extra};
  for (const name in headers) if (headers[name]===undefined) delete headers[name];
  const headersDistinct=Object.fromEntries(Object.entries(headers).map(([key,value])=>[key,[value]]));
  return {method,url:'/api/session',headers,headersDistinct,
    socket:{remoteAddress:'127.0.0.1',localAddress:'127.0.0.1'}};
}
const post=headers=>request(headers,'POST');
function response() {
  return {setHeader(name,value) { assert.equal(name,'Set-Cookie'); this.cookie=value; }};
}
function enroll(auth,code=auth.issue().code,extra={}) {
  const res=response();
  const result=auth.enroll(post(extra),res,code);
  assert.match(res.cookie,/^__Host-PrintCircuitOwner=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  const cookie=res.cookie.split(';')[0];
  assert.deepEqual(Object.keys(result).sort(),['csrf','expires']);
  assert.match(result.csrf,/^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(result.csrf,cookie.split('=')[1]);
  assert.equal(result.expires,Date.now()+30*minute);
  return {cookie,csrf:result.csrf,expires:result.expires,headers:{cookie,'x-printroom-csrf':result.csrf}};
}

test('configuration takes a single exact Serve login and a canonical HTTPS origin',()=>{
  for (const bad of [undefined,null,{},'',login+' ',login+',guest','alice;guest','alice\n','alice@@test',
    'tag:machine','=?utf-8?Q?owner?=','*','é@example.test','a'.repeat(255)]) {
    assert.equal(isOwnerLogin(bad),false);
    assert.throws(()=>createOwnerAuth({origin,login:bad}),/^Error: Invalid owner origin or login\.$/);
  }
  assert.equal(isOwnerLogin(login),true);
  for (const bad of [null,'','http://'+host,'https://me@'+host,origin+'/',origin+'?data',origin+'#test',
    'https://127.0.0.1','https://wrong.test:0','https://*.test','https://example.test:443']) {
    assert.throws(()=>createOwnerAuth({origin:bad,login}),/^Error: Invalid owner origin or login\.$/);
  }
  assert(createOwnerAuth({origin:'https://workshop.tail.example',login}));
});

test('Serve may supply forwarding metadata but only exact loopback, Host and login establish identity',t=>{
  const auth=setup(t);
  const serve={'x-forwarded-host':host,'x-forwarded-proto':'https','x-forwarded-for':'2001:db8::1',
    'tailscale-user-name':'Test Owner','tailscale-user-profile-pic':'','tailscale-headers-info':'https://tailscale.com/s/serve-headers'};
  assert(auth.accepts(request(serve)));
  assert(auth.accepts(request({'sec-fetch-site':'none','x-printroom':undefined})));
  assert(auth.accepts(post({...serve,referer:origin+'/','sec-fetch-site':'same-origin'})));
  for (const bad of [{host:undefined},{host:'127.0.0.1:49731'},{host:host.split(':')[0]},
    {host:host.toUpperCase()},{'tailscale-user-login':undefined},{'tailscale-user-login':login.toLowerCase()},
    {'tailscale-user-login':login+', guest'},{'tailscale-user-login':'guest@example.test'},
    {'tailscale-funnel-request':'?1'},{'tailscale_user_login':login},{'tailscale-user-id':'guest'},
    {'x-forwarded-proto':'http'},{'x-forwarded-host':'elsewhere.example'},{'x-forwarded-for':'192.0.2.1, 192.0.2.2'},
    {forwarded:'for=owner'},{'x-forwarded-user':login},{'x-screen':'paired'},
    {authorization:'Bearer wrong'}]) assert.equal(auth.accepts(request({...serve,...bad})),false);
  for (const key of ['localAddress','remoteAddress']) {
    const req=request(serve);
    req.socket[key]='192.0.2.3';
    assert.equal(auth.accepts(req),false);
  }
  for (const name of ['host','tailscale-user-login','origin','cookie','referer','sec-fetch-site',
    'x-forwarded-host','x-printroom','x-printroom-instance','x-printroom-csrf','content-type']) {
    const req=post({...serve,cookie:'other=1',referer:origin+'/','sec-fetch-site':'same-origin','x-printroom-instance':'mobile','x-printroom-csrf':'test'});
    req.headersDistinct[name].push(req.headers[name]);
    assert.equal(auth.accepts(req),false,name);
  }
});

test('cross-origin reads, unsafe requests and URL parameters never reach a session or consume a code',t=>{
  const auth=setup(t),{code}=auth.issue();
  const denied=[post({origin:undefined}),post({'sec-fetch-site':'none'}),request({},'DELETE'),
    ...[{origin:'null'},{origin:'http://'+host},{origin:origin+'.other.test'},
      {'sec-fetch-site':'same-site'},{'sec-fetch-site':'cross-site'},{referer:origin+'@other.test/'}]
      .flatMap(headers=>[request(headers),post(headers)])];
  for (const url of ['//example.test',origin+'/api/session','/api/session?code=placeholder','/api/session#fragment'])
    denied.push({...post(),url});
  for (const req of denied) {
    assert.equal(auth.accepts(req),false);
    assert.equal(auth.enroll(req,response(),code),null);
  }
  for (const req of [request(),post({'x-printroom':undefined}),post({'content-type':'text/plain'})])
    assert.equal(auth.enroll(req,response(),code),null);
  enroll(auth,code);
});

test('local issuance is bounded, replaces the previous challenge and reveals no secret in status',t=>{
  const auth=setup(t);
  const first=auth.issue(),next=auth.issue();
  assert.match(next.code,/^[0-9A-HJKMNP-TV-Z]{12}$/);
  assert.equal(next.expires,Date.now()+5*minute);
  assert.deepEqual(auth.info(),{sessions:0,codeExpires:next.expires});
  assert.equal(auth.enroll(post(),response(),first.code),null);
  const grouped=next.code.toLowerCase().match(/.{4}/g).join('-');
  enroll(auth,grouped);
  assert.equal(auth.enroll(post(),response(),next.code),null);
  assert.deepEqual(auth.info(),{sessions:1,codeExpires:null});
  auth.issue(); auth.issue(); auth.issue();
  assert.equal(auth.issue(),null);
  auth.revoke();
  assert.equal(auth.issue(),null);
  t.mock.timers.tick(5*minute);
  assert(auth.issue());
});

test('five invalid entries exhaust a code, and the expiry instant is excluded',t=>{
  const auth=setup(t),{code}=auth.issue();
  for (const wrong of [null,[code],{code},'a'.repeat(1000),'invalid']) {
    const res=response();
    assert.equal(auth.enroll(post(),res,wrong),null);
    assert.equal(res.cookie,undefined);
  }
  assert.equal(auth.info().codeExpires,null);
  assert.equal(auth.enroll(post(),response(),code),null);
  const replacement=auth.issue();
  t.mock.timers.tick(5*minute);
  assert.equal(auth.enroll(post(),response(),replacement.code),null);
  assert.deepEqual(auth.info(),{sessions:0,codeExpires:null});
});

test('credentials are separate per phone, CSRF-protected on POST and checked against Serve again',t=>{
  const auth=setup(t),a=enroll(auth),b=enroll(auth);
  assert.notEqual(a.cookie,b.cookie);
  assert.notEqual(a.csrf,b.csrf);
  const withCookie={cookie:'unrelated=yes; '+a.cookie,'x-printroom-instance':'mobile'};
  assert.equal(auth.session(request(withCookie)),null);
  assert.deepEqual(auth.session(request({...a.headers,...withCookie})),{csrf:a.csrf,expires:a.expires});
  for (const bad of [{cookie:undefined},{cookie:a.cookie+'; '+a.cookie},{cookie:a.cookie+'; '+b.cookie},
    {cookie:a.cookie+'extra'},{cookie:'x'+a.cookie},{'tailscale-user-login':'other@example.test'},
    {'x-printroom':undefined},{origin:'null'},{'x-printroom-csrf':undefined},{'x-printroom-csrf':b.csrf},
    {'x-printroom-csrf':a.csrf+'x'},{'x-printroom-csrf':a.cookie.split('=')[1]}]) {
    const req=post({...a.headers,...bad}),res=response();
    assert.equal(auth.session(request({...a.headers,...bad})),null);
    assert.equal(auth.session(req,true),null);
    assert.equal(auth.logout(req,res),false);
    assert.equal(res.cookie,undefined);
  }
  assert.equal(auth.logout(request(a.headers),response()),false);
  const res=response();
  assert(auth.logout(post(a.headers),res));
  assert.equal(res.cookie,'__Host-PrintCircuitOwner=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
  assert.equal(auth.session(request(a.headers)),null);
  assert(auth.session(post(b.headers)));
  assert.equal(auth.info().sessions,1);
});

test('verified device unlock starts a fresh grant only through a same-origin JSON POST',t=>{
  const auth=setup(t),a=enroll(auth),res=response();
  const unlock=req=>({...req,url:'/api/unlock'});
  for (const denied of [post(a.headers),unlock(request(a.headers)),unlock(post({origin:'null'})),
    unlock(post({'x-printroom':undefined})),unlock(post({'content-type':'text/plain'})),
    unlock(post({'tailscale-user-login':'someone-else@example.test'}))]) {
    assert.equal(auth.start(denied,res),null);
    assert.equal(res.cookie,undefined);
  }
  const b=auth.start(unlock(post({cookie:a.cookie})),res);
  const cookie=res.cookie.split(';')[0];
  assert.notEqual(cookie,a.cookie);
  assert.notEqual(b.csrf,a.csrf);
  assert.equal(auth.info().sessions,1);
  assert.equal(auth.session(request(a.headers)),null);
  assert.equal(auth.session(request({cookie})),null);
  assert.deepEqual(auth.session(request({cookie,'x-printroom-csrf':b.csrf})),b);
});

test('rotation, restart and desktop revocation invalidate old credentials and pending codes',t=>{
  const auth=setup(t),a=enroll(auth),b=enroll(auth,auth.issue().code,{cookie:a.cookie});
  assert.equal(auth.session(request(a.headers)),null);
  assert.equal(auth.info().sessions,1);
  const pending=auth.issue();
  const restarted=createOwnerAuth({origin,login});
  assert.equal(restarted.session(post(b.headers)),null);
  assert.equal(restarted.enroll(post(),response(),pending.code),null);
  auth.revoke();
  assert.deepEqual(auth.info(),{sessions:0,codeExpires:null});
  assert.equal(auth.enroll(post(),response(),pending.code),null);
  assert.equal(auth.session(post(b.headers)),null);
});

test('the ninth phone evicts the oldest grant without growing unbounded state',t=>{
  const auth=setup(t),phones=[];
  for (let i=0;i<9;i++) {
    if (i===5) t.mock.timers.tick(5*minute);
    phones.push(enroll(auth));
  }
  assert.equal(auth.info().sessions,8);
  assert.equal(auth.session(post(phones.shift().headers)),null);
  for (const phone of phones) assert(auth.session(post(phone.headers)));
});

test('only a deliberate authenticated POST refreshes idle time, never past 12 hours',t=>{
  const auth=setup(t),passive=enroll(auth),active=enroll(auth),start=Date.now();
  t.mock.timers.tick(29*minute);
  assert.equal(auth.session(request(passive.headers),true).expires,passive.expires);
  assert.equal(auth.session(post(passive.headers)).expires,passive.expires);
  assert.equal(auth.session(post(active.headers),true).expires,start+59*minute);
  t.mock.timers.tick(minute);
  assert.equal(auth.session(post(passive.headers),true),null);
  for (let elapsed=30;elapsed<720;elapsed+=15) {
    const grant=auth.session(post(active.headers),true);
    assert.equal(grant.expires,start+Math.min(elapsed+30,720)*minute);
    t.mock.timers.tick(15*minute);
  }
  assert.equal(auth.session(post(active.headers),true),null);
  assert.equal(auth.info().sessions,0);
});

test('pending decisions require both the exact active mobile grant and a verified route',t=>{
  t.mock.timers.enable({apis:['Date'],now:1_700_000_000_000});
  let verified=true;
  const auth=createOwnerAuth({origin,login},()=>verified);
  const first=enroll(auth),second=enroll(auth);
  const a=auth.reviewer(post(first.headers)),b=auth.reviewer(post(second.headers));
  assert.equal(auth.reviewer(post(first.headers)),a);
  assert.equal(auth.reviewer(post({cookie:first.cookie})),null);
  assert.notEqual(a,b);
  assert(a.active());
  assert.equal(JSON.stringify(a),'{}');
  verified=false;
  assert(!a.active() && !b.active());
  verified=true;
  assert(auth.logout(post(first.headers),response()));
  assert(!a.active() && b.active());
  t.mock.timers.tick(30*minute);
  assert(!b.active());
});
