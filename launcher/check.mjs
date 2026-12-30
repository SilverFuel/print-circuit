// Run only via PrintCircuit.exe --self-test. No browser, Studio profile or printer access.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createApp} from '../server.mjs';
import {copyArtwork} from './artwork.mjs';

assert.equal(process.execPath.toLowerCase(),join(process.cwd(),'node.exe').toLowerCase());
assert.equal(process.arch,'x64');
assert.match(readFileSync('NODE-LICENSE.txt','utf8'),/Node\.js/);
assert.match(readFileSync('LICENSE.md','utf8'),/Print Circuit license/);
process.env.APPDATA=process.env.ProgramFiles=join(process.cwd(),'missing-studio');
const temp=mkdtempSync(join(tmpdir(),'Print Circuit self-test '));
process.env.PRINT_CIRCUIT_DATA=temp;
copyArtwork();
const app=createApp(undefined,60000,false);
try {
  const port=await app.listen();
  const get=async path=>{
    const response=await fetch('http://127.0.0.1:'+port+'/'+path);
    assert.equal(response.status,200,path);
    return response.text();
  };
  const html=await get('');
  assert.match(html,/<title>Print Circuit<\/title>/);
  for(const [,path] of html.matchAll(/(?:href|src)="([\w.-]+)"/g))assert.ok(await get(path));
  assert.ok(await get('printer.svg'));
  const state=JSON.parse(await get('api/state'));
  assert.ok(state.owner && state.browserMode && !state.enabled);
  assert.equal(state.devices.length,0);
  assert.match(state.warning,/Bambu Studio/);
  const library=await fetch('http://127.0.0.1:'+port+'/api/models',{
    headers:{'X-Printroom':'1','X-Printroom-Instance':state.instance}
  });
  assert.equal(library.status,200);
  assert.equal((await library.json()).ready,false);
  const origin='http://127.0.0.1:'+port;
  const access=await fetch(origin+'/api/remote/status',{method:'POST',
    headers:{'X-Printroom':'1','X-Printroom-Instance':state.instance,Origin:origin,'Content-Type':'application/json'},
    body:'{}'});
  assert.equal(access.status,200);
  assert.equal((await access.json()).state,'off');
  assert.equal((await fetch(origin+'/mobile.js')).status,404);
  assert.match(await get('print-review.js'),/CircuitPrintReview/);
  assert.match(await get('production.js'),/CircuitProduction/);
  assert.match(await get('production-insights.js'),/CircuitProductionInsights/);
  assert.equal((await fetch(origin+'/api/models/production-board')).status,403);
  assert.equal((await fetch(origin+'/production-store.mjs')).status,404);
  assert.equal((await fetch(origin+'/api/models/print-open')).status,403);
  assert.equal((await fetch(origin+'/print-handoff.mjs')).status,404);
  const post=async(op,data,bytes)=>{
    const result=await fetch(origin+'/api/models/'+op,{method:'POST',headers:{
      'X-Printroom':'1','X-Printroom-Instance':state.instance,Origin:origin,
      ...(bytes?{'Content-Type':'application/octet-stream','X-Printroom-File':encodeURIComponent(JSON.stringify(data))}:
        {'Content-Type':'application/json'})
    },body:bytes||JSON.stringify(data)});
    assert.equal(result.status,200,op);
    return result;
  };
  const file=Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  assert.deepEqual(await (await post('production-board',{})).json(),{enabled:false});
  await post('check',{});
  const {id,version}=await (await post('import',{name:'test.obj'},file)).json();
  assert.equal(version,1);
  const original=await post('download',{id,version});
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),file);
  assert.equal((await (await post('slice-config',{})).json()).available,false);
  assert.equal((await (await post('slice-jobs',{})).json()).total,0);
  const source={scope:'owner',records:{planner:[],rolls:[],passports:[],calibrations:[],projects:[],costPresets:[]}};
  const {ticket}=await (await post('production-preview',source)).json();
  const setup=await (await post('production-enable',{...source,ticket,confirmed:true})).json();
  assert.equal(setup.revision,1);
  assert.deepEqual((await (await post('production-board',{})).json()).runs,[]);
} finally {
  app.close();
  rmSync(temp,{recursive:true,force:true});
}
