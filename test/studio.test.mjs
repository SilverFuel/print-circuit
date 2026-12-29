import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {parseStudio,readStudio,studioPaths} from '../studio.mjs';
import {artworkFile,copyArtwork} from '../launcher/artwork.mjs';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'print-circuit-studio-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const home=join(root,'Test Home'), support=join(home,'Library','Application Support');
  const env={HOME:home,APPDATA:join(root,'Roaming'),ProgramFiles:join(root,'Programs'),
    PRINT_CIRCUIT_DATA:join(support,'Print Circuit')};
  const applications=join(root,'Applications');
  return {home,support,applications,env,mac:()=>studioPaths({platform:'darwin',env,applications})};
}
function save(path,contents) {
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,contents);
}
const profile=JSON.stringify({access_code:{'26A000000000001':'TEST0000','039000000000001':'TEST0000'}});
const certificate='-----BEGIN CERTIFICATE-----\nFixture only';

test('Mac finds Studio, retains exclusions and serves only known images in place',t=>{
  const {support,applications,env,mac}=fixture(t);
  const resources=join(applications,'BambuStudio.app','Contents','Resources');
  save(join(support,'BambuStudio','BambuStudio.conf'),profile);
  save(join(env.PRINT_CIRCUIT_DATA,'retired.json'),JSON.stringify([parseStudio(profile)[1].id]));
  save(join(resources,'cert','printer.cer'),certificate);
  save(join(resources,'images','printer_preview_N9.png'),'fixture');
  const paths=mac();
  const studio=readStudio(paths);
  assert.equal(studio.warning,'');
  assert.equal(studio.ca,certificate);
  assert.deepEqual(studio.rows.map(row=>row.model),['A2L']);
  copyArtwork(paths);
  assert.equal(readFileSync(artworkFile('A2L',paths),'utf8'),'fixture');
  for (const name of ['unknown','constructor','../cert/printer','__proto__']) {
    assert.equal(artworkFile(name,paths),null);
  }
});

test('Mac checks user Applications and refuses to monitor without a valid Studio profile and certificate',t=>{
  const {support,home,mac}=fixture(t);
  assert.match(readStudio(mac()).warning,/profile on this Mac/);
  save(join(support,'BambuStudio','BambuStudio.conf'),profile);
  assert.match(readStudio(mac()).warning,/certificates/);
  const resources=join(home,'Applications','Bambu Studio.app','Contents','Resources');
  save(join(resources,'cert','printer.cer'),'invalid');
  assert.match(readStudio(mac()).warning,/certificates/);
  save(join(resources,'cert','printer.cer'),certificate);
  assert.equal(mac().resources,resources);
  assert.equal(readStudio(mac()).warning,'');
  save(mac().retired,'invalid');
  assert.match(readStudio(mac()).warning,/retired.json/);
  assert.deepEqual(readStudio(mac()).rows,[]);
});

test('Windows continues to use the Studio profile, installed certificate and local model images',t=>{
  const {env}=fixture(t);
  save(join(env.APPDATA,'BambuStudio','BambuStudio.conf'),profile);
  save(join(env.ProgramFiles,'Bambu Studio','resources','cert','printer.cer'),certificate);
  const paths=studioPaths({platform:'win32',env});
  assert.equal(readStudio(paths).warning,'');
  assert.deepEqual(readStudio(paths).rows.map(row=>row.model),['A2L','A1']);
  assert.ok(artworkFile('A2L',paths).endsWith(join('public','images','A2L.png')));
});
