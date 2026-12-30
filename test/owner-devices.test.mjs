import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createOwnerAuth} from '../owner-auth.mjs';
import {createDeviceTrust} from '../owner-devices.mjs';

const host='workshop.tail.example:8443',origin='https://'+host,login='owner@example.test';
const minute=60_000,month=30*24*60*minute;
const encode=bytes=>Buffer.from(bytes).toString('base64url');

// Exercise the same wire format a browser creates, without exporting the
// private key, consulting any account, or contacting a server.
async function browser(namedCurve='P-256') {
  const {subtle}=webcrypto;
  const keys=await subtle.generateKey({name:'ECDSA',namedCurve},false,['sign','verify']);
  assert.equal(keys.privateKey.extractable,false);
  const publicKey=encode(await subtle.exportKey('spki',keys.publicKey));
  async function sign(challenge) {
    return encode(await subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(challenge)));
  }
  return {publicKey,sign};
}

function request(name,extra={},method='POST') {
  const headers={origin,host,'tailscale-user-login':login,'x-printroom':'1','content-type':'application/json',...extra};
  for (const name in headers) if (headers[name]===undefined) delete headers[name];
  return {url:'/api/'+name,method,headers,socket:{localAddress:'127.0.0.1',remoteAddress:'127.0.0.1'},
    headersDistinct:Object.fromEntries(Object.entries(headers).map(([key,value])=>[key,[value]]))};
}
function response() {
  return {setHeader(name,value) { assert.equal(name,'Set-Cookie'); this.cookie=value.split(';')[0]; }};
}

function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:1_700_000_000_000});
  const auth=createOwnerAuth({origin,login}),trust=createDeviceTrust({origin,auth});
  function call(name,data,headers,method) {
    const res=response();
    const {status,body}=trust.handle(request(name,headers,method),res,data);
    if (status!==200) {
      assert.deepEqual(body,{});
      assert.equal(res.cookie,undefined);
    }
    return {status,body,cookie:res.cookie};
  }
  function enroll(publicKey) {
    const res=response();
    const grant=auth.enroll(request('enroll'),res,auth.issue().code,publicKey);
    assert(grant);
    return {cookie:res.cookie,'x-printroom-csrf':grant.csrf};
  }
  function register({publicKey}) {
    const headers=enroll(publicKey);
    const {status,body}=call('remember',{publicKey},headers);
    assert.equal(status,200);
    assert.match(body.id,/^[A-Za-z0-9_-]{22}$/);
    assert.equal(body.expires,Date.now()+month);
    return {...body,headers};
  }
  async function proof(id,phone) {
    const {status,body}=call('challenge',{id});
    assert.equal(status,200);
    assert.deepEqual(Object.keys(body),['challenge']);
    const signature=await phone.sign(body.challenge);
    assert.equal(signature.length,86);
    return {id,challenge:body.challenge,signature};
  }
  return {auth,trust,call,enroll,register,proof};
}

test('only one key explicitly committed during enrollment can be registered, for one minute',async t=>{
  const {call,enroll,trust}=setup(t);
  const {publicKey}=await browser(),other=await browser();
  assert.equal(call('remember',{publicKey},enroll()).status,403);
  const headers=enroll(publicKey);
  assert.equal(call('remember',{publicKey},{cookie:headers.cookie}).status,401);
  assert.equal(call('remember',{publicKey},{'x-printroom-csrf':headers['x-printroom-csrf']}).status,401);
  assert.equal(call('remember',{publicKey:other.publicKey},headers).status,403);
  assert.equal(call('remember',{publicKey},headers).status,200);
  assert.equal(call('remember',{publicKey},headers).status,403);
  assert.equal(call('remember',{publicKey},enroll(publicKey)).status,409);
  const delayed=enroll(other.publicKey);
  t.mock.timers.tick(minute);
  assert.equal(call('remember',{publicKey:other.publicKey},delayed).status,403);
  assert.equal(trust.count(),1);
});

test('the API denies wrong owner, method, origin, keys, data shape and URL credentials',async t=>{
  const {auth,call,enroll,trust}=setup(t);
  const {publicKey}=await browser(),wrongCurve=await browser('P-384');
  const headers=enroll(publicKey);
  for (const bad of [{origin:undefined},{origin:'https://another.example'},{'x-printroom':undefined},
    {'content-type':'text/plain'},{'tailscale-user-login':'other@example.test'},{'x-screen':'paired'}]) {
    for (const route of ['remember','challenge','unlock','forget'])
      assert.equal(call(route,{}, {...headers,...bad}).status,403);
  }
  assert.equal(call('remember',{publicKey},headers,'GET').status,403);
  assert.equal(call('remember?key=none',{publicKey},headers).status,403);
  assert.equal(call('unknown',{publicKey},headers).status,404);
  for (const bad of [null,[],{}, {publicKey,extra:''},{publicKey:null},{publicKey:'A'.repeat(122)},
    {publicKey:publicKey+'=='},{publicKey:wrongCurve.publicKey}])
    assert.equal(call('remember',bad,headers).status,400);
  assert.equal(auth.enroll(request('enroll'),response(),auth.issue().code,wrongCurve.publicKey),null);
  for (const bad of [{id:'x'},{id:123},{id:'A'.repeat(22),extra:''},[]])
    assert.equal(call('challenge',bad).status,400);
  assert.equal(call('unlock',{id:'A'.repeat(22),signature:'untrusted'}).status,400);
  assert.equal(trust.count(),0);
});

test('a WebCrypto proof rotates the session and never grants permission to add a device',async t=>{
  const {auth,call,register,proof}=setup(t);
  const phone=await browser(),other=await browser();
  const {id,headers}=register(phone);
  const data=await proof(id,phone);
  const [purpose,site,device,nonce]=JSON.parse(data.challenge);
  assert.equal(purpose,'Print Circuit owner unlock v1');
  assert.equal(site,origin);
  assert.equal(device,id);
  assert.match(nonce,/^[A-Za-z0-9_-]{43}$/);
  const {status,body,cookie}=call('unlock',data,{cookie:headers.cookie});
  assert.equal(status,200);
  assert.deepEqual(Object.keys(body).sort(),['csrf','expires']);
  assert.notEqual(cookie,headers.cookie);
  assert.notEqual(body.csrf,headers['x-printroom-csrf']);
  assert.equal(auth.session(request('session',headers)),null);
  const active={cookie,'x-printroom-csrf':body.csrf};
  assert.deepEqual(auth.session(request('session',active)),body);
  assert.equal(call('unlock',data).status,403);
  assert.equal(call('remember',{publicKey:other.publicKey},active).status,403);
  assert.equal(call('remember',{publicKey:phone.publicKey},active).status,403);
});

test('a stale reply cannot cancel a newer challenge, and wrong signatures consume their nonce',async t=>{
  const {call,register,proof}=setup(t);
  const phone=await browser(),other=await browser();
  const {id}=register(phone);
  const first=await proof(id,phone),next=await proof(id,phone);
  assert.notEqual(first.challenge,next.challenge);
  assert.equal(call('unlock',first).status,403);
  assert.equal(call('unlock',next).status,200);
  const wrong=await proof(id,other);
  assert.equal(call('unlock',wrong).status,403);
  assert.equal(call('unlock',{...wrong,signature:await phone.sign(wrong.challenge)}).status,403);
  const old=await proof(id,phone);
  t.mock.timers.tick(minute);
  assert.equal(call('unlock',old).status,403);
  const good=await proof(id,phone);
  const challenge=good.challenge.replace(origin,'https://other.example');
  assert.equal(call('unlock',{id,challenge,signature:await phone.sign(challenge)}).status,403);
  assert.equal(call('unlock',good).status,200);
});

test('nonce and failed-proof limits are per registered device with bounded cooldowns',async t=>{
  const {call,register,proof,trust}=setup(t);
  const phone=await browser(),other=await browser();
  const {id}=register(phone),second=register(other);
  for (let i=0;i<10;i++) assert.equal(call('challenge',{id}).status,200);
  assert.equal(call('challenge',{id}).status,429);
  t.mock.timers.tick(minute);
  const data=await proof(id,phone);
  for (let i=0;i<5;i++) assert.equal(call('unlock',{...data,signature:'bad'}).status,403);
  assert.equal(call('challenge',{id}).status,429);
  assert.equal(call('unlock',data).status,429);
  assert.equal(call('unlock',await proof(second.id,other)).status,200);
  t.mock.timers.tick(5*minute);
  assert.equal(call('unlock',await proof(id,phone)).status,200);
  assert.equal(call('challenge',{id:'A'.repeat(22)}).status,410);
  assert.equal(trust.count(),2);
});

test('forget requires the associated session, invalidates sibling grants and allows normal logout',async t=>{
  const {auth,call,register,proof,trust}=setup(t);
  const phone=await browser();
  const {id,headers}=register(phone),other=register(await browser());
  const active=call('unlock',await proof(id,phone));
  const fresh={cookie:active.cookie,'x-printroom-csrf':active.body.csrf};
  const pending=await proof(id,phone);
  assert.equal(call('forget',{id},{cookie:headers.cookie}).status,401);
  assert.equal(call('forget',{id},other.headers).status,403);
  assert.equal(call('forget',{id},fresh).status,200);
  assert.equal(call('forget',{id},fresh).status,410);
  assert.equal(call('challenge',{id}).status,410);
  assert.equal(call('unlock',pending).status,410);
  assert.equal(auth.session(request('session',headers)),null);
  assert(auth.logout(request('logout',fresh),response()));
  assert.equal(trust.count(),1);
});

test('remembered keys and fresh grants both stop at the fixed 30-day deadline',async t=>{
  const {auth,trust,call,register,proof}=setup(t);
  const phone=await browser(),{id,expires}=register(phone);
  t.mock.timers.tick(month-1);
  const {status,body,cookie}=call('unlock',await proof(id,phone));
  assert.equal(status,200);
  assert.equal(body.expires,expires);
  const active=request('active',{cookie,'x-printroom-csrf':body.csrf});
  assert.equal(auth.session(active,true).expires,expires);
  t.mock.timers.tick(1);
  assert.equal(auth.session(active),null);
  assert.equal(call('challenge',{id}).status,410);
  assert.equal(trust.count(),0);
});

test('a ninth device is refused, and restart or desktop revocation forgets every key and grant',async t=>{
  const {auth,trust,call,enroll,register,proof}=setup(t);
  for (let i=0;i<7;i++) {
    if (i===5) t.mock.timers.tick(5*minute);
    register(await browser());
  }
  const phone=await browser(),{id,headers}=register(phone);
  const {publicKey}=await browser();
  assert.equal(call('remember',{publicKey},enroll(publicKey)).status,409);
  assert.equal(trust.count(),8);
  const pending=await proof(id,phone),code=auth.issue().code;
  const restarted=createDeviceTrust({origin,auth:createOwnerAuth({origin,login})});
  assert.equal(restarted.handle(request('unlock'),response(),pending).status,410);
  trust.revoke();
  assert.equal(trust.count(),0);
  assert.equal(call('unlock',pending).status,410);
  assert.equal(auth.enroll(request('enroll'),response(),code),null);
  assert.equal(auth.session(request('session',headers)),null);
  assert.deepEqual(auth.info(),{sessions:0,codeExpires:null});
});

test('logout forgets the bound device without a browser ID lookup or separate request',async t=>{
  const {auth,trust,call,register,proof}=setup(t);
  const phone=await browser(),{id,headers}=register(phone);
  const sibling=call('unlock',await proof(id,phone));
  const active={cookie:sibling.cookie,'x-printroom-csrf':sibling.body.csrf};
  const pending=await proof(id,phone);
  assert.equal(trust.logout(request('logout',{cookie:headers.cookie}),response()),false);
  assert.equal(trust.count(),1);
  assert.equal(trust.logout(request('logout',headers),response()),true);
  assert.equal(trust.count(),0);
  assert.equal(auth.session(request('session',active,'GET')),null);
  assert.equal(call('unlock',pending).status,410);
});
