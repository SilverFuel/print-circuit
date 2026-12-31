// Entirely synthetic. Only the fixture transport ever sees these addresses.
import {join} from 'node:path';
import {Monitor} from '../monitor.mjs';
import {createApp} from '../server.mjs';
import {inspectTailscale,stillForwarding} from '../tailscale.mjs';
import {fixtureInstallation,fixtureRun} from './slice-fixture.mjs';

export const hostname='workshop.example.ts.net',login='owner@example.test';
export const host=hostname+':8444',origin='https://'+host;
export const served={'tailscale-user-login':login,host,'x-forwarded-host':host,
  'x-forwarded-proto':'https','x-forwarded-for':'100.64.0.10'};

export function foreground(port,backend) {
  return {TCP:{[port]:{HTTPS:true}},
    Web:{[hostname+':'+port]:{Handlers:{'/':{Proxy:'http://127.0.0.1:'+backend}}}}};
}

export function transportFixture() {
  const status={BackendState:'Running',Self:{ID:'node-test',Online:true,UserID:7,DNSName:hostname+'.'},
    User:{7:{LoginName:login}},CurrentTailnet:{MagicDNSEnabled:true},CertDomains:[hostname]};
  const config={TCP:{443:{HTTPS:true},8443:{HTTPS:true}},
    Web:{[hostname+':443']:{Handlers:{'/':{Proxy:'http://127.0.0.1:8000'}}}}};
  const transport={status,config,reads:0,opens:0,closes:0,
    inspect() {
      transport.reads++;
      return inspectTailscale(async args=>args[0]==='status'?status:config);
    },
    stillForwarding:backend=>stillForwarding(backend,async()=>config),
    open(plan,backend,unexpectedExit) {
      transport.opens++;
      transport.backend=backend;
      transport.lost=unexpectedExit;
      config.Foreground={fixture:foreground(plan.port,backend)};
      return {close() {
        transport.closes++;
        delete transport.backend;
        delete config.Foreground;
      }};
    }};
  return transport;
}

export function hostFixture(folder,transport,idle=0,options={},restoreStore) {
  const room={rows:[],ca:'',warning:'No printers'};
  const monitor=new Monitor(room,{});
  const snapshot=monitor.snapshot.bind(monitor);
  monitor.snapshot=owner=>owner?snapshot(true):{enabled:true,devices:[
    {model:'P1S',name:'Atlas',age:2000,connection:'live',state:'printing',percent:42,minutes:33,
      layer:16,layers:40,nozzle:{current:219.8},bed:{current:55.1},
      job:'sensitive.gcode',id:'sensitive-serial',address:'sensitive-network',raw:{ams:'sensitive'}},
    {model:'H2C',name:'Delta',connection:'stale',age:230000,state:'printing',percent:75},
    {model:'P1P',name:'Harbor',connection:'live',age:4000,state:'unknown',nozzle:{current:39},percent:80},
    {model:'A2L',name:'Meadow',connection:'disconnected',age:45000,state:'finished',percent:100},
    {model:'P1S',name:'Hidden sensitive',hidden:true,connection:'live'}]};
  return createApp(monitor,idle,false,()=>room,join(folder,'models.local'),
    {installation:fixtureInstallation(folder),run:fixtureRun,...options},transport,restoreStore);
}
