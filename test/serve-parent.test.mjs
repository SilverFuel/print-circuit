import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

async function until(condition) {
  for (let i=0;i<180;i++) {
    if (condition()) return;
    await delay(25);
  }
  assert.fail('Fixture process timed out');
}

// Only import isolated copies. Replace the entire executable resolver before
// writing either module. There is no custom executable or test mode at runtime.
async function fixture(t,mode='normal') {
  const dir=mkdtempSync(join(tmpdir(),'Print Circuit supervisor '));
  const path=name=>join(dir,name);
  const file=name=>JSON.stringify(path(name));
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  const exists=name=>existsSync(path(name));
  const text=name=>readFileSync(path(name),'utf8');
  const events=[];
  let route,host;
  t.after(async()=>{
    if (host && host.exitCode===null && host.signalCode===null) host.kill('SIGKILL');
    await route?.close().catch(()=>{});
    rmSync(dir,{recursive:true,force:true});
  });

  const resolver=mode==='missing'?file('nonexistent-cli'): 'process.execPath';
  let source=read('tailscale.mjs').replace(/export function cliPath\([\s\S]*?(?=export function cliEnvironment)/,
    'export function cliPath() {return '+resolver+';}\n');
  assert.doesNotMatch(source,/Tailscale\.app|tailscale\.exe/);
  assert(source.includes('function cliPath() {return '+resolver+';}'));
  source=source.replace('const proc=fork(', 'const proc=helper=fork(')+'\nexport let helper;\n';
  if (mode==='slow') source=source.replace('},5000);','},120);');
  writeFileSync(path('tailscale.mjs'),source);
  writeFileSync(path('owner-auth.mjs'),read('owner-auth.mjs'));

  // The disposable helper records child closure independently of its IPC
  // acknowledgement. Test messages exercise exits without signalling a PID.
  const shim=[
    "import {spawn as launch} from 'node:child_process';",
    "import {writeFileSync} from 'node:fs';",
    "function spawn(exe,args,options) {",
    "  const child=launch(exe,["+file('stub.mjs')+",...args],options);",
    "  child.once('close',()=>writeFileSync("+file('closed')+",'yes'));",
    "  return child;",
    "}",
    "process.on('message',message=>{",
    "  if (message==='test-exit') process.exit(77);",
    "  if (message==='test-signal') process.emit('SIGTERM');",
    "  if (message==='test-slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);",
    "});"
  ].join('\n');
  const helper=read('serve-parent.mjs').replace("import {spawn} from 'node:child_process';",shim);
  assert(helper.includes("function spawn(exe,args,options)"));
  writeFileSync(path('serve-parent.mjs'),helper);
  writeFileSync(path('stub.mjs'),[
    "import {writeFileSync,appendFileSync} from 'node:fs';",
    "process.on('SIGINT',()=>{",
    "  writeFileSync("+file('interrupt')+",'yes');",
    mode==='stubborn'?'':"  setTimeout(()=>process.exit(0),50);",
    "});",
    "writeFileSync("+file('started')+",JSON.stringify(process.argv.slice(2)));",
    mode==='exit'?"process.exit(0);":"",
    "setInterval(()=>appendFileSync("+file('pulse')+",'.'),20);",
    "setTimeout(()=>process.exit(91),10000);"
  ].join('\n'));
  const api=await import(pathToFileURL(path('tailscale.mjs')));
  function start() {
    route=api.openRoute({port:8444},50001,reason=>events.push(reason));
    return route;
  }
  function runHost() {
    writeFileSync(path('host.mjs'),"import {openRoute} from './tailscale.mjs'; openRoute({port:8444},50001,()=>{});");
    host=fork(path('host.mjs'),[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
    return host;
  }
  async function noPulse() {
    // Windows can terminate a child without delivering a JS signal.
    await delay(350);
    const before=text('pulse');
    await delay(200);
    assert.equal(text('pulse'),before);
  }
  return {api,start,events,exists,text,runHost,noPulse,ready:()=>until(()=>exists('pulse'))};
}

test('an immediate cancellation does not launch the CLI',async t=>{
  const f=await fixture(t),route=f.start();
  await route.close();
  assert(!f.exists('started'));
  assert.deepEqual(f.events,[]);
});

test('normal shutdown waits for this foreground child and is idempotent',async t=>{
  const f=await fixture(t),route=f.start();
  await f.ready();
  assert.deepEqual(JSON.parse(f.text('started')),['serve','--https=8444','http://127.0.0.1:50001']);
  const closed=route.close();
  assert.equal(route.close(),closed);
  await closed;
  assert(f.exists('closed'));
  assert.deepEqual(f.events,[]);
});

test('a foreground process ignoring the first signal is still reaped',async t=>{
  const f=await fixture(t,'stubborn'),route=f.start();
  await f.ready();
  await route.close();
  if (process.platform!=='win32') assert(f.exists('interrupt'));
  assert(f.exists('closed'));
  assert.deepEqual(f.events,[]);
});

for (const [mode,expected] of [['exit','cli-exit'],['missing','cli-start-failed'],['signal','supervisor-signaled']]) {
  test('the host receives one confirmed '+expected+' notification',async t=>{
    const f=await fixture(t,mode),route=f.start();
    if (mode==='signal') {
      await f.ready();
      f.api.helper.send('test-signal');
    }
    await until(()=>f.events.length);
    await route.close();
    assert.deepEqual(f.events,[expected]);
    assert(f.exists('closed'));
  });
}

test('a synchronous supervisor exit kills its child and reports unconfirmed cleanup',async t=>{
  const f=await fixture(t),route=f.start();
  await f.ready();
  f.api.helper.send('test-exit');
  await until(()=>f.events.length);
  await assert.rejects(route.close(),{reason:'supervisor-lost'});
  assert.deepEqual(f.events,['supervisor-lost']);
  await f.noPulse();
});

test('a slow supervisor reports a timeout, then reaps the child on IPC loss',async t=>{
  const f=await fixture(t,'slow'),route=f.start();
  await f.ready();
  f.api.helper.send('test-slow');
  await assert.rejects(route.close(),{reason:'supervisor-timeout'});
  await until(()=>f.exists('closed'));
  assert.deepEqual(f.events,[]);
});

test('abrupt loss of the desktop host stops the foreground process',async t=>{
  const f=await fixture(t),host=f.runHost();
  await f.ready();
  assert(host.kill('SIGKILL'));
  await f.noPulse();
});
