// Browser-only test harness. A private CONNECT proxy terminates TLS for one
// fictional name. It cannot connect to Tailscale or proxy arbitrary targets.
import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {host,served,hostFixture,transportFixture} from './remote-fixture.mjs';
import {modelStatus} from '../models.mjs';
import {catalogOperation} from '../catalog.mjs';
import {tetra} from './slice-fixture.mjs';
import {printFixture} from './print-fixture.mjs';
import {ownerRestore} from '../owner-restore.mjs';

const folder=process.argv[2],dir=join(folder,'models.local');
let transport=transportFixture();
const fixture=process.argv[3]==='print-fixture'?printFixture():null;
const restartable=process.argv[3]==='restore-fixture';
const makeApp=()=>hostFixture(folder,transport,0,fixture?.options,restartable?ownerRestore(folder):undefined);
let app=makeApp();
modelStatus(dir,true);
catalogOperation(dir,'import',{name:'Stand.obj',folder:'Workshop'},tetra);
// Reuse a bounded set of loopback connections across reloads in this fixture.
// The browser still connects through its separate TLS session.
const upstream=new http.Agent({keepAlive:true,maxSockets:12,maxFreeSockets:6});
const secure=https.createServer({
  key:readFileSync(join(folder,'test.key')),cert:readFileSync(join(folder,'test.pem'))
},(req,res)=>{
  if (!transport.backend || req.headers.host!==host || !req.url.startsWith('/')) return res.writeHead(403).end();
  const forward=http.request({host:'127.0.0.1',port:transport.backend,path:req.url,method:req.method,
    headers:{...req.headers,...served},agent:upstream},answer=>{
    res.writeHead(answer.statusCode,answer.headers);
    answer.pipe(res);
  });
  forward.on('error',()=>res.headersSent?res.destroy():res.writeHead(502).end());
  res.once('close',()=>{if (!res.writableFinished) forward.destroy();});
  req.pipe(forward);
});
const proxy=http.createServer((req,res)=>res.writeHead(403).end());
const connections=new Set();
proxy.on('connect',(req,socket,head)=>{
  if (req.url!==host) return socket.destroy();
  connections.add(socket);
  socket.once('close',()=>connections.delete(socket));
  socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  if (head.length) socket.unshift(head);
  secure.emit('connection',socket);
});
const desktop=await app.listen();
await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
console.log(desktop,proxy.address().port);
if (restartable) {
  // Only the parent test process can request a restart. The TLS fixture
  // stays put while the host, transport and trust registry are replaced.
  for await (const input of createInterface({input:process.stdin})) {
    if (input!=='restart') throw Error('Unknown test command');
    upstream.destroy();
    await app.close();
    if (transport.backend) throw Error('Previous route stayed open');
    transport=transportFixture();
    app=makeApp();
    console.log(await app.listen(desktop));
  }
} else {
  await new Promise(resolve=>{
    process.stdin.once('end',resolve);
    process.stdin.resume();
  });
}
proxy.close();
for (const socket of connections) socket.destroy();
proxy.closeAllConnections();
upstream.destroy();
await app.close();
