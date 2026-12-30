// Browser-only test harness. A private CONNECT proxy terminates TLS for one
// fictional name. It cannot connect to Tailscale or proxy arbitrary targets.
import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {host,served,hostFixture,transportFixture} from './remote-fixture.mjs';
import {modelStatus} from '../models.mjs';
import {catalogOperation} from '../catalog.mjs';
import {tetra} from './slice-fixture.mjs';
import {printFixture} from './print-fixture.mjs';

const folder=process.argv[2],dir=join(folder,'models.local');
const transport=transportFixture();
const fixture=process.argv[3]==='print-fixture'?printFixture():null;
const app=hostFixture(folder,transport,0,fixture?.options);
modelStatus(dir,true);
catalogOperation(dir,'import',{name:'Stand.obj',folder:'Workshop'},tetra);
const secure=https.createServer({
  key:readFileSync(join(folder,'test.key')),cert:readFileSync(join(folder,'test.pem'))
},(req,res)=>{
  if (!transport.backend || req.headers.host!==host || !req.url.startsWith('/')) return res.writeHead(403).end();
  const forward=http.request({host:'127.0.0.1',port:transport.backend,path:req.url,method:req.method,
    headers:{...req.headers,...served},agent:false},answer=>{
    res.writeHead(answer.statusCode,answer.headers);
    answer.pipe(res);
  });
  forward.on('error',()=>res.headersSent?res.destroy():res.writeHead(502).end());
  res.once('close',()=>forward.destroy());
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
process.stdin.once('end',async()=>{
  proxy.close();
  for (const socket of connections) socket.destroy();
  proxy.closeAllConnections();
  await app.close();
});
process.stdin.resume();
