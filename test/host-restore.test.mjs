// Isolated host lifetimes, real loopback handlers, synthetic private identity.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,
  symlinkSync,writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ownerRestore,restoreLife} from '../owner-restore.mjs';
import {hostFixture,transportFixture,hostname,login,origin,served,host} from './remote-fixture.mjs';

const localTest=(name,run)=>test(name,{skip:!process.getuid && 'The Mac restart store requires POSIX ownership.'},run);
const plan={hostname,login,node:'node-test',port:8444};
function room(t) {
  const root=mkdtempSync(join(tmpdir(),'Print Circuit restart '));
  const dir=join(root,'access.local'),file=join(dir,'resume.local.json');
  const store=ownerRestore(root),hosts=[];
  t.after(async()=>{
    for (const app of hosts) await app.close(false);
    rmSync(root,{recursive:true,force:true});
  });
  const read=()=>JSON.parse(readFileSync(file));
  const write=record=>writeFileSync(file,JSON.stringify(record)+'\n',{mode:0o600});
  async function launch(transport=transportFixture(),disk=store) {
    const app=hostFixture(root,transport,0,{},disk);
    hosts.push(app);
    const port=await app.listen();
    const local='http://127.0.0.1:'+port;
    const {instance}=await (await fetch(local+'/api/state')).json();
    const control=async (op,data={},expected=200)=>{
      const result=await fetch(local+'/api/remote/'+op,{method:'POST',body:JSON.stringify(data),
        headers:{origin:local,'x-printroom':'1','x-printroom-instance':instance,'content-type':'application/json'}});
      assert.equal(result.status,expected,op);
      return result.json();
    };
    async function ready() {
      for (let tries=0;tries<160;tries++) {
        const state=await control('status');
        if (!['checking','stopping'].includes(state.state)) return state;
        await delay(20);
      }
      assert.fail('Restart failed to settle');
    }
    async function start(restore=true) {
      const {ticket,restoreAvailable}=await control('inspect',{port:8444});
      assert.equal(restoreAvailable,true);
      return control('start',{ticket,restricted:true,...(restore?{restore:true}:{})});
    }
    function phone(path,data,auth={}) {
      return new Promise((resolve,reject)=>{
        const body=data && JSON.stringify(data);
        const r=request({host:'127.0.0.1',port:transport.backend,path:'/api/'+path,agent:false,
          method:body?'POST':'GET',headers:{...served,origin,'x-printroom':'1',...auth,
            ...(body?{'content-type':'application/json','content-length':Buffer.byteLength(body)}:{})}},res=>{
          let text='';
          res.on('data',b=>{text+=b;});
          res.on('error',reject);
          res.on('end',()=>{
            const payload=JSON.parse(text);
            resolve({status:res.statusCode,body:payload,auth:{cookie:res.headers['set-cookie']?.[0].split(';')[0],
              'x-printroom-csrf':payload.csrf}});
          });
        });
        r.on('error',reject);
        r.end(body);
      });
    }
    return {app,control,transport,phone,ready,start};
  }
  return {root,dir,file,store,read,write,launch};
}

localTest('desktop consent defaults off and requires a current local review plus explicit restore opt-in',async t=>{
  const r=room(t),a=await r.launch();
  assert.deepEqual(await a.ready(),{state:'off',error:''});
  assert.equal(a.transport.reads,0);
  const {ticket}=await a.control('inspect');
  await a.control('start',{ticket,restricted:false,restore:true},409);
  await a.control('start',{ticket,restricted:true,restore:'yes'},400);
  await a.control('start',{ticket,restricted:true,restore:true,grants:[]},400);
  assert.equal(a.transport.opens,0);
  assert.equal((await a.start(false)).restore,undefined);
  await a.app.close();
  assert(!existsSync(r.dir));
  const b=await r.launch();
  assert.equal((await b.ready()).state,'off');
  assert.equal(b.transport.reads,0);
  assert(!existsSync(join(r.root,'models.local')));
});

localTest('a normal quit saves only public registrations and reopens the exact route with a fresh proof',async t=>{
  const r=room(t),a=await r.launch();
  assert.equal((await a.start()).restore,true);
  const {privateKey,publicKey:key}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const publicKey=key.export({type:'spki',format:'der'}).toString('base64url');
  const {code}=await a.control('code');
  const old=await a.phone('enroll',{code,publicKey});
  assert.equal(old.status,200);
  const {id,expires}=(await a.phone('remember',{publicKey},old.auth)).body;
  const proof=challenge=>({id,challenge,signature:sign('sha256',Buffer.from(challenge),
    {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')});
  const pending=proof((await a.phone('challenge',{id})).body.challenge);
  const unused=await a.control('code');
  assert(!existsSync(r.file));
  await a.app.close();
  const record=r.read();
  assert.deepEqual(record,{version:1,...plan,approved:record.approved,saved:record.saved,grants:[{id,publicKey,expires}]});
  assert.equal(statSync(r.dir).mode&0o777,0o700);
  assert.equal(statSync(r.file).mode&0o777,0o600);
  const b=await r.launch();
  const opened=await b.ready();
  assert.equal(opened.origin,origin);
  assert.equal(opened.restore,true);
  assert.equal(opened.remembered,1);
  assert.equal(opened.sessions,0);
  assert.equal(opened.codeExpires,null);
  assert(!existsSync(r.file));
  assert.equal((await b.phone('session',undefined,old.auth)).status,401);
  assert.equal((await b.phone('enroll',{code:unused.code})).status,401);
  assert.equal((await b.phone('unlock',pending)).status,403);
  const fresh=proof((await b.phone('challenge',{id})).body.challenge);
  const current=await b.phone('unlock',fresh);
  assert.equal(current.status,200);
  assert.notEqual(current.auth.cookie,old.auth.cookie);
  assert.equal((await b.phone('session',undefined,current.auth)).status,200);
  await b.app.close();
  assert.equal(r.read().approved,record.approved);
  assert.deepEqual(r.read().grants,record.grants);
  const c=await r.launch();
  assert.equal((await c.ready()).remembered,1);
  await c.control('revoke');
  await c.app.close();
  assert.deepEqual(r.read().grants,[]);
  const d=await r.launch();
  assert.equal((await d.ready()).remembered,0);
  assert.equal((await d.phone('challenge',{id})).status,410);
  await d.control('stop');
  await d.app.close();
  assert(!existsSync(r.file));
  const e=await r.launch();
  assert.equal((await e.ready()).state,'off');
  assert.equal(e.transport.opens,0);
});

localTest('saved access never changes owner, node, hostname or port and refuses Funnel, tags and conflicts',async t=>{
  const r=room(t);
  for (const change of [
    s=>{s.status.Self.ID='changed';},
    s=>{s.status.User[7].LoginName='different@example.test';},
    s=>{s.status.Self.DNSName='other.example.ts.net.';s.status.CertDomains=['other.example.ts.net'];},
    s=>{s.status.Self.Tags=['tag:lab'];},
    s=>{s.status.CurrentTailnet.MagicDNSEnabled=false;},
    s=>{s.status.CertDomains=[];},
    s=>{s.status.Self.Online=false;},
    s=>{s.config.AllowFunnel={[host]:true};},
    s=>{s.config.TCP[8444]={HTTPS:true};},
    s=>{s.config.Services={existing:{TCP:{8444:{HTTPS:true}}}};},
    s=>{const inspect=s.inspect;s.inspect=()=>{if (s.reads===1) s.config.TCP[8444]={HTTPS:true};return inspect();};}
  ]) {
    r.store.save(plan,Date.now(),[]);
    const transport=transportFixture();
    change(transport);
    const a=await r.launch(transport);
    assert.equal((await a.ready()).state,'off');
    assert.equal(transport.opens,0);
    assert.equal(transport.closes,0);
    await a.app.close();
    assert(!existsSync(r.file));
    assert(transport.config.TCP[8443]);
  }
});

localTest('restore rejects stale, corrupt, unexpected, broadly readable or linked records before Serve',async t=>{
  const r=room(t);
  r.store.save(plan,Date.now(),[]);
  const saved=r.read();
  for (const change of [
    ()=>r.write({...saved,approved:Date.now()-restoreLife-1000,saved:Date.now()-2000}),
    ()=>r.write({...saved,saved:Date.now()+60000}),
    ()=>r.write({...saved,port:443}),()=>r.write({...saved,version:2}),
    ()=>r.write({...saved,code:'never'}),()=>r.write({...saved,grants:[{privateKey:'unexpected'}]}),
    ()=>writeFileSync(r.file,'{"version":1,"version":1,'+JSON.stringify(saved).slice(1)+'\n'),
    ()=>writeFileSync(r.file,'{'),()=>writeFileSync(r.file,Buffer.alloc(8193)),
    ()=>chmodSync(r.file,0o644),()=>chmodSync(r.dir,0o755),
    ()=>linkSync(r.file,join(r.dir,'other')),
    ()=>{rmSync(r.file);symlinkSync(join(r.root,'absent'),r.file);},
    ()=>{rmSync(r.dir,{recursive:true});symlinkSync(r.root,r.dir);}
  ]) {
    rmSync(r.dir,{recursive:true,force:true});
    mkdirSync(r.dir,{mode:0o700});
    r.write(saved);
    change();
    const a=await r.launch();
    const state=await a.ready();
    assert.equal(state.state,'off');
    assert(state.error);
    assert.equal(a.transport.reads,0);
    assert.equal(a.transport.opens,0);
    await a.app.close();
  }
});

localTest('the owner can recover from a partial file or both links of an interrupted save',async t=>{
  const r=room(t);
  for (const phase of ['partial','linked','corrupt']) {
    r.store.prepare();
    const temp=join(r.dir,randomUUID()+'.tmp');
    if (phase==='linked') {
      r.store.save(plan,Date.now(),[]);
      linkSync(r.file,temp);
    } else writeFileSync(phase==='partial'?temp:r.file,'{',{mode:0o600});
    const a=await r.launch();
    assert.equal((await a.ready()).blocked,true);
    assert.equal(a.transport.reads,0);
    assert.equal((await a.control('discard',{confirmed:true})).state,'off');
    assert(!existsSync(temp) && !existsSync(r.file));
    assert.equal(a.transport.reads,0);
    assert.equal((await a.start()).remembered,0);
    await a.control('stop');
    await a.app.close();
  }
});

localTest('discard never removes unexpected files, symlinks, external links or unsafe storage',async t=>{
  const r=room(t),outside=join(r.root,'untouched');
  writeFileSync(outside,'safe',{mode:0o600});
  for (const phase of ['unknown','symlink','external','permissions','directory']) {
    rmSync(r.dir,{recursive:true,force:true});
    r.store.prepare();
    const temp=join(r.dir,phase==='unknown'?'unrelated.tmp':randomUUID()+'.tmp');
    if (phase==='unknown') writeFileSync(r.file,'{',{mode:0o600});
    if (phase==='symlink') symlinkSync(outside,temp);
    else if (phase==='external') linkSync(outside,temp);
    else if (phase==='directory') mkdirSync(temp,{mode:0o700});
    else writeFileSync(temp,'x',{mode:phase==='permissions'?0o644:0o600});
    if (phase==='permissions') chmodSync(temp,0o644);
    const a=await r.launch();
    await a.control('discard',{confirmed:true},409);
    assert.equal((await a.ready()).blocked,true);
    assert.equal(a.transport.reads,0);
    assert(existsSync(temp));
    if (phase==='unknown') assert(existsSync(r.file));
    assert.equal(readFileSync(outside,'utf8'),'safe');
    await a.app.close();
  }
});

localTest('interrupted startup, unclean quit and uncertain withdrawal cannot leave a restart grant',async t=>{
  const r=room(t);
  r.store.save(plan,Date.now(),[]);
  const stalled=transportFixture(),inspect=stalled.inspect;
  let release;
  stalled.inspect=()=>new Promise(resolve=>{release=()=>resolve(inspect());});
  const a=await r.launch(stalled);
  assert.equal((await a.control('status')).state,'checking');
  await a.control('stop');
  release();
  await a.app.close();
  assert(!existsSync(r.file));
  assert.equal(stalled.opens,0);
  for (const mode of ['crash','lost','forwarded','disk']) {
    const transport=transportFixture(),open=transport.open;
    if (mode==='lost') transport.open=(...args)=>{
      const route=open(...args);
      return {close(){route.close();throw Error('No acknowledgement');}};
    };
    if (mode==='forwarded') transport.stillForwarding=()=>true;
    const disk=mode==='disk'?{...r.store,save(){throw Error('Storage unavailable');}}:r.store;
    const b=await r.launch(transport,disk);
    await b.start();
    await b.app.close(mode!=='crash');
    assert(!existsSync(r.file),mode);
  }
});
