// Run only via PrintCircuit.exe --self-test. No browser, Studio profile or printer access.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {createApp} from '../server.mjs';
import {copyArtwork} from './artwork.mjs';

assert.equal(process.execPath.toLowerCase(),join(process.cwd(),'node.exe').toLowerCase());
assert.equal(process.arch,'x64');
assert.match(readFileSync('NODE-LICENSE.txt','utf8'),/Node\.js/);
assert.match(readFileSync('LICENSE.md','utf8'),/Print Circuit license/);
process.env.APPDATA=process.env.ProgramFiles=join(process.cwd(),'missing-studio');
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
} finally { app.close(); }
