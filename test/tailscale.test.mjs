import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AccessError,accessPlan,cliEnvironment,inspectTailscale,privatePorts,
  sameOwner,serveArguments,stillForwarding,verifiedRoute} from '../tailscale.mjs';
import {foreground,hostname,host,login,origin,transportFixture} from './remote-fixture.mjs';

test('preflight reads only the local node and existing Serve configuration',async()=>{
  const {status}=transportFixture(),queries=[];
  const state=await inspectTailscale(async args=>{
    queries.push(args);
    return args[0]==='status'?status:null;
  });
  assert.deepEqual(queries,[['status','--peers=false','--json'],['serve','status','--json']]);
  assert.deepEqual(accessPlan(state),{origin,hostname,login,node:'node-test',port:8444,choices:privatePorts});
  assert.deepEqual(serveArguments(8444,51111),['serve','--https=8444','http://127.0.0.1:51111']);
  for (const key of ['NODE_OPTIONS','HTTP_PROXY','HTTPS_PROXY','TS_AUTHKEY','NODE_PATH'])
    assert(!Object.hasOwn(cliEnvironment(),key));
  for (const args of [[443,51111],[8443,51111],[10000,51111],[8444,49731],[8444,0],[8444,65536],
    [8444,'51001'],['8444',51001]]) assert.throws(()=>serveArguments(...args),AccessError);
});

test('offline, tagged, unidentified and invalid private HTTPS hosts fail closed',async()=>{
  for (const change of [s=>s.Self.Online=false,s=>s.Self.Expired=true,s=>s.Self.Tags=['tag:test'],
    s=>s.BackendState='NeedsLogin',s=>s.CurrentTailnet.MagicDNSEnabled=false,s=>s.CertDomains=[],
    s=>s.Self.ID='',s=>s.User[7].LoginName='',s=>s.User=null,
    s=>s.CertDomains=[s.Self.DNSName='workshop.example.invalid'],
    s=>s.CertDomains=[s.Self.DNSName='name@workshop.example.ts.net']]) {
    const fixture=transportFixture();
    change(fixture.status);
    await assert.rejects(fixture.inspect(),AccessError);
  }
  await assert.rejects(inspectTailscale(async()=>{throw Error('sensitive output');}),
    e=>e instanceof AccessError && !e.message.includes('sensitive'));
});

test('preflight reserves service and foreground ports and refuses public or unknown configurations',async()=>{
  const t=transportFixture();
  t.config.Services={printer:{TCP:{8444:{HTTPS:true}}}};
  t.config.Foreground={x:foreground(8445,55000)};
  t.config.AllowFunnel={[hostname+':8446']:false};
  const state=await t.inspect();
  assert.equal(accessPlan(state).port,8447);
  for (const n of [443,8443,8444,8445,8446,8454]) assert.throws(()=>accessPlan(state,n),AccessError);
  assert.equal(accessPlan(state,8453).port,8453);
  assert.throws(()=>accessPlan({...state,used:new Set(privatePorts)}),AccessError);
  for (const config of [{AllowFunnel:{[host]:true}},{Foreground:{a:{AllowFunnel:{[host]:true}}}},
    {TCP:{'123x':{}}},{Web:{invalid:{}}},{Services:{invalid:null}},{Config:{TCP:{8444:{}}}},[],true]) {
    await assert.rejects(inspectTailscale(async args=>args[0]==='status'?t.status:config),AccessError);
  }
});

test('the dedicated Serve proxy is checked by endpoint, node, owner and foreground lifetime',async()=>{
  const t=transportFixture(),plan=accessPlan(await t.inspect());
  const route=t.open(plan,54444,assert.fail);
  const state=await t.inspect();
  assert(verifiedRoute(state,plan,54444));
  assert(await t.stillForwarding(54444));
  assert.equal(await t.stillForwarding(54445),false);
  assert.equal(verifiedRoute(state,plan,54445),false);
  const live=state.config.Foreground.fixture;
  live.Web[host].Handlers['/'].Proxy+='/';
  assert(verifiedRoute(state,plan,54444));
  for (const key of ['login','node','hostname']) assert(!sameOwner({...state,[key]:'other'},plan));
  for (const change of [c=>c.Foreground.another=live,c=>c.TCP[8444]={HTTPS:true},
    c=>c.Foreground.fixture.TCP[8444].HTTPS=false,c=>c.Foreground.fixture.TCP[8451]={HTTPS:true},
    c=>c.Foreground.fixture.Web[host].Handlers['/other']={Proxy:'http://127.0.0.1:54444'},
    c=>c.Foreground.fixture.Web[host].Handlers['/'].Proxy='http://localhost:54444',
    c=>c.Foreground.fixture.Services={other:foreground(8444,54444)},
    c=>delete c.Foreground,c=>Object.assign(c,live)]) {
    const config=structuredClone(state.config);
    change(config);
    assert.equal(verifiedRoute({...state,config},plan,54444),false);
  }
  route.close();
  assert.equal(await t.stillForwarding(54444),false);
  assert.equal(await stillForwarding(54444,async()=>null),false);
  assert.deepEqual([...state.used],[443,8443,8444]);
});
