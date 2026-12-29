import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {parseStudio,readStudio,studioPaths} from '../studio.mjs';
import {Monitor} from '../monitor.mjs';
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

const serial='26A000000000001';
const oldIP='192.168.7.31', newIP='10.1.0.51';
function saveProfile(paths,ips={},codes={[serial]:'TEST0000'}) {
  const scratch=paths.config+'.tmp';
  save(scratch,'\uFEFF'+JSON.stringify({access_code:codes,ip_address:ips})+'\n# checksum');
  renameSync(scratch,paths.config);
}

function startMonitor(t,paths,prefs=[]) {
  const calls=[];
  let receiver,starts=0;
  save(join(paths.resources,'cert','printer.cer'),certificate);
  const mon=new Monitor(readStudio(paths),{
    subscribe(options) {
      calls.push(options);
      options.onStatus('connecting','');
      return ()=>{};
    },
    discover(onFound,warn) {
      starts++;
      receiver=onFound;
      warn('busy',2021);
      return ()=>{receiver=null;};
    }
  });
  t.after(()=>mon.stop());
  mon.configure(prefs);
  mon.start();
  return {mon,calls,starts:()=>starts,announce:ip=>receiver({ip,serial,name:'Desk'})};
}

for(const platform of ['win32','darwin']) {
  test(platform+' reads saved IPs on first launch with neither discovery port available',t=>{
    const {env,applications}=fixture(t);
    const paths=studioPaths({platform,env,applications});
    saveProfile(paths,{[serial]:oldIP});
    const original=readFileSync(paths.config);
    const {mon,calls,starts}=startMonitor(t,paths);
    assert.equal(starts(),0);
    assert.deepEqual(calls.map(o=>[o.serial,o.ip]),[[serial,oldIP]]);
    assert(!existsSync(paths.addressFile));
    assert(!JSON.stringify(mon.snapshot(true)).includes(oldIP));
    calls[0].onStatus('connected','');
    assert.equal(starts(),0);
    assert.equal(mon.snapshot().devices[0].foundIP,oldIP);
    assert.equal(Object.values(JSON.parse(readFileSync(paths.addressFile)))[0].ip,oldIP);
    assert(!JSON.stringify(mon.snapshot(false)).includes(oldIP));
    assert.deepEqual(readFileSync(paths.config),original);
  });
}

test('only private IPs matched by exact saved printer ID can be used',()=>{
  for(const value of ['127.0.0.1','::1','169.254.1.4','1.1.1.1','printer.local','10.1.2.3:8883',
    '10.001.002.003','https://10.1.2.3/',[oldIP],{ip:oldIP},null,123]) {
    const rows=parseStudio(JSON.stringify({access_code:{[serial]:'TEST0000'},
      ip_address:{[serial]:value,[serial.toLowerCase()]:oldIP,'039000000000001':oldIP}}));
    assert.equal(rows.length,1);
    assert.equal(rows[0].studioIP,undefined);
  }
});

test('Studio can supply a missing address at runtime without adding devices or changing credentials',t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const paths=fixture(t).mac();
  saveProfile(paths);
  const {mon,calls,starts}=startMonitor(t,paths);
  assert.equal(starts(),1);
  save(paths.config,'incomplete');
  t.mock.timers.tick(5000);
  const extra='26A000000000002';
  saveProfile(paths,{[serial]:oldIP,[extra]:newIP},{[serial]:'TEST9999',[extra]:'TEST0001'});
  t.mock.timers.tick(5000);
  assert.equal(calls.length,0);
  saveProfile(paths,{[serial]:newIP});
  t.mock.timers.tick(5000);
  assert.deepEqual(calls.map(o=>o.ip),[newIP]);
  calls[0].onStatus('connected','');
  assert.equal(mon.snapshot().warning,'');
  saveProfile(paths,{[serial]:oldIP});
  t.mock.timers.tick(10000);
  assert.equal(calls.length,1);
  mon.stop();
  t.mock.timers.tick(10000);
  assert.equal(calls.length,1);
});

test('fixed addresses, hidden printers and retired printers take precedence over Studio IPs',t=>{
  const paths=fixture(t).mac();
  const ids=parseStudio(profile).map(d=>d.id);
  saveProfile(paths,{[serial]:oldIP,'039000000000001':oldIP},JSON.parse(profile).access_code);
  save(paths.retired,JSON.stringify([ids[1]]));
  const pref={id:ids[0],hidden:true,manual:'',alias:''};
  const {mon,calls,starts}=startMonitor(t,paths,[pref]);
  assert.equal(starts(),0);
  assert.equal(calls.length,0);
  mon.configure([{...pref,hidden:false,manual:newIP}]);
  assert.deepEqual(calls.map(o=>o.ip),[newIP]);
  assert.equal(mon.devices.length,1);
});

test('a verified IP is tried first, then Studio, then passive discovery after a mismatch',t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const paths=fixture(t).mac();
  const id=parseStudio(profile)[0].id;
  saveProfile(paths,{[serial]:newIP});
  save(paths.addressFile,JSON.stringify({[id]:{ip:oldIP,name:'Bench'}}));
  const {mon,calls,announce}=startMonitor(t,paths);
  assert.equal(calls[0].ip,oldIP);
  calls[0].onStatus('disconnected','Printer connection timed out.');
  t.mock.timers.tick(2);
  assert.equal(calls[1].ip,newIP);
  calls[1].onStatus('disconnected','Could not verify the printer certificate.');
  assert.equal(JSON.parse(readFileSync(paths.addressFile))[id].ip,oldIP);
  announce('192.168.7.53');
  calls[2].onStatus('connected','');
  assert.equal(JSON.parse(readFileSync(paths.addressFile))[id].ip,'192.168.7.53');
  assert.equal(mon.snapshot().warning,'');
});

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
