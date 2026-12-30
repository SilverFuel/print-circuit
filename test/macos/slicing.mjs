// Optional acceptance check for an installed Bambu Studio. No account,
// printer, saved settings or user input. Run in a logged-in graphics session.
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {printFixture} from '../print-fixture.mjs';
import {studioHandoff} from '../../print-handoff.mjs';
import {installedStudio} from '../../slice-profiles.mjs';
import {studioPaths} from '../../studio.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createApp} from '../../server.mjs';
import {tetra,zip} from '../slice-fixture.mjs';
import {Monitor} from '../../monitor.mjs';
import {decodeSlice,sliceGcode} from '../../slice-output.mjs';

function block(format) {
  const width=format==='stl'?8:15;
  const vertices=Array.from({length:8},(_,c)=>[c&1?width:0,c&2?8:0,c&4?8:0]);
  const faces=[];
  const bytes=Buffer.alloc(684);
  bytes.writeUInt32LE(12,80);
  let at=96;
  for (const [a,b,c,d] of [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[1,3,7,5],[0,4,6,2]]) {
    for (const face of [[a,b,c],[a,c,d]]) {
      faces.push(face);
      for (const corner of face) for (const value of vertices[corner]) {
        bytes.writeFloatLE(value,at);
        at+=4;
      }
      at+=14;
    }
  }
  if (format==='obj') return Buffer.from([...vertices.map(v=>'v '+v.join(' ')),
    ...faces.map(f=>'f '+f.map(i=>i+1).join(' '))].join('\n'));
  if (format==='3mf') return zip([['3D/3dmodel.model',
    '<model unit="millimeter"><resources><object id="1"><mesh><vertices>'+
    vertices.map(([x,y,z])=>'<vertex x="'+x+'" y="'+y+'" z="'+z+'"/>').join('')+'</vertices><triangles>'+
    faces.map(([a,b,c])=>'<triangle v1="'+a+'" v2="'+b+'" v3="'+c+'"/>').join('')+'</triangles></mesh></object>'+
    '</resources><build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 20 0 0"/></build></model>']]);
  return bytes;
}

const directory=mkdtempSync(join(tmpdir(),'Print Circuit – local exercise '));
const room={rows:[],warning:'No printers'};
// Only the slicing CLI and signature verification are real. The final
// opener inspects its exact argument list and reads the staged file instead.
const fixture=printFixture();
const install=installedStudio(studioPaths().resources);
const installed=studioHandoff(install);
let staged;
const studio=studioHandoff(install,async(command,args,options)=>{
  assert.equal(command,'/usr/bin/open');
  assert.equal(options.shell,false);
  assert.equal(args.length,3);
  assert.equal(args[0],'-a');
  assert.equal(join(args[1],'Contents','MacOS','BambuStudio'),install.executable);
  staged={path:args[2],bytes:readFileSync(args[2])};
});
studio.verify=installed.verify;
const app=createApp(new Monitor(room,{discover:assert.fail,subscribe:assert.fail}),0,false,()=>room,directory,
  {printSnapshot:fixture.options.printSnapshot,studio});
try {
  const origin='http://127.0.0.1:'+await app.listen();
  const state=await (await fetch(origin+'/api/state')).json();
  const send=async(op,data={},bytes)=>{
    const res=await fetch(origin+'/api/models/'+op,{method:'POST',headers:{
      Origin:origin,'X-Printroom':'1','X-Printroom-Instance':state.instance,
      ...(bytes?{'Content-Type':'application/octet-stream','X-Printroom-File':encodeURIComponent(JSON.stringify(data))}:
        {'Content-Type':'application/json'})},body:bytes||JSON.stringify(data)});
    if (!res.ok) throw Error(op+' '+res.status+' '+(await res.json()).error);
    return res.headers.get('Content-Type').startsWith('application/json')?res.json():Buffer.from(await res.arrayBuffer());
  };
  await send('check');
  const sources={};
  for (const format of ['stl','obj','3mf','tip']) {
    const original=format==='tip'?tetra:block(format);
    const {id}=await send('import',{name:format==='tip'?'Pointed tip.obj':'Local fixture.'+format},original);
    const {revision,versions}=await send('detail',{id});
    sources[format]={id,revision,original,sourceHash:versions[0].sha256};
  }
  const jobs=[];
  const profiles=[
    ['Generic PLA','GFL99','PLA'],['Generic PETG','GFG99','PETG'],
    ['Generic ABS','GFB99','ABS'],['Generic ASA','GFB98','ASA'],
    ['Bambu PETG Basic','GFG00','PETG'],['Bambu ABS','GFB00','ABS'],['Bambu ASA','GFB01','ASA'],
    ['Bambu PLA Matte','GFA01','PLA']
  ];
  for (const [model,copies,nozzle,format,plate,profile,code='GFA00',material='PLA'] of [
    ['P1S',1,.4,'stl','Textured PEI Plate'],['H2C',2,.4,'stl','Textured PEI Plate'],
    ['P1S',3,.6,'stl','Textured PEI Plate'],['H2C',1,.2,'stl','Cool Plate'],
    ['P1S',1,.2,'obj','High Temp Plate'],['H2C',1,.6,'3mf','Engineering Plate'],
    ['P1S',1,.8,'3mf','Supertack Plate'],['H2C',1,.8,'obj','3D Effect Plate'],
    ['P1S',1,.4,'tip','Textured PEI Plate'],['P1S',1,.6,'stl','Textured PEI Plate'],
    ...profiles.map(p=>['P1S',1,.4,'stl','Textured PEI Plate',...p])
  ]) {
    if (jobs.length>=8) {
      const id=jobs.at(-8)[0];
      while (['running','queued'].includes((await send('slice-job',{id})).status)) await delay(200);
    }
    const {id,revision,sourceHash}=sources[format];
    const machine='Bambu Lab '+model+' '+nozzle+' nozzle';
    const {selected:p,engine,edition,message}=await send('slice-config',{machine});
    assert(p,message);
    const filament=profile?p.filaments.find(f=>f.name.split(' @')[0]===profile)?.name:p.defaultFilament;
    assert(filament,'Missing local preset '+profile);
    const settings={edition,machine,process:p.defaultProcess,filament,
      layerHeight:nozzle===.4?.16:p.processes.find(i=>i.name===p.defaultProcess).layerHeight,
      infill:22,walls:3,plate,support:copies===1?'off':copies===2?'normal':'tree',
      rotateX:format==='obj'?90:0,rotateY:format==='3mf'?90:0,rotateZ:copies===3?45:0,scale:copies===3?125:100,copies};
    const job=await send('slice-queue',{model:id,version:1,revision,sourceHash,settings});
    assert.equal(job.engine,engine);
    jobs.push([job.id,format,nozzle,material,code]);
    console.log('Queued',engine,machine,copies,format,plate,filament);
  }
  const rolls=['PLA','PETG','ABS','ASA','PLA Matte'].map((material,n)=>({
    id:'test-roll-'+n,material,brand:'Fixture',color:'#5ca48e',grams:880,capacity:1000,price:22,
    paidIn:'USD',used:120,tare:140,slot:'',tag:'',low:85,location:'Test'}));
  const records={rolls,planner:[],passports:[],projects:[],costPresets:[],calibrations:[]};
  const {ticket}=await send('production-preview',{scope:'owner',records});
  await send('production-enable',{scope:'owner',records,ticket,confirmed:true});
  let reviewedPlates=0,bookings=0;
  for (const [jobID,format,nozzle,material,code] of jobs) {
    const {id,original,revision}=sources[format];
    let job;
    do {
      await delay(200);
      job=await send('slice-job',{id:jobID});
    } while (['running','queued'].includes(job.status));
    assert.equal(job.status,'completed',job.message);
    const content=await send('slice-project',{id:jobID});
    assert.equal(createHash('sha256').update(content).digest('hex'),job.sha256);
    const {geometry,layers}=decodeSlice(content);
    fixture.send({nozzle_diameter:nozzle,ams:{ams:[{id:0,tray:[{
      id:0,tray_type:material,tray_info_idx:code,tag_uid:'1234ABCD',tray_color:'5CA48EFF',
      remain:73,nozzle_temp_min:material==='PLA'?190:220,nozzle_temp_max:material==='PLA'?235:285
    }]}]}});
    const {printers}=await send('print-review',{id:jobID});
    const reviewed=await send('print-review',{id:jobID,printer:printers[0].id,slot:'0-1'});
    assert.equal(reviewed.archiveHash,job.sha256,reviewed.checks[0]?.detail);
    // Even an exact slot match cannot authorize a specialty profile, a
    // different machine or a warning. No real printer report is involved.
    if (!job.warnings.length && job.settings.machine.startsWith('Bambu Lab P1S ') && code!=='GFA01') {
      reviewedPlates++;
      assert(reviewed.ticket && reviewed.studio,JSON.stringify(reviewed.checks));
      const {receipt}=await send('print-approve',{id:jobID,ticket:reviewed.ticket,approved:true,
        confirmations:reviewed.checks.filter(c=>c.status==='confirm').map(c=>c.label)});
      const handoff={id:jobID,receipt:receipt.id};
      assert.equal((await send('print-open',handoff)).receipt.state,'opened');
      assert.deepEqual(staged.bytes,content);
      await assert.rejects(send('print-open',handoff),/409/);
      await send('print-release',{...handoff,state:'opened',verified:true});
      assert(!existsSync(staged.path));
    } else assert(!reviewed.ticket && reviewed.checks.some(c=>c.status==='block'));
    // Independently reserve the real sliced totals against a synthetic
    // roll. Booking and cancellation never trigger an opener or a printer.
    const source={job:jobID,sha256:job.sha256};
    const board=await send('production-board',source);
    const match=board.rolls.find(r=>r.compatible);
    assert.equal(match?.material,code==='GFA01'?'PLA Matte':material,job.settings.filament);
    assert.equal(board.plate.seconds,job.info.seconds);
    assert.equal(board.plate.grams,job.info.grams);
    assert.equal(board.plate.copies,job.settings.copies);
    const rates={currency:'USD',watts:110,energy:.15,machine:1.5,labor:15,minutes:2,extra:0};
    const booking={...source,revision:board.revision,printer:board.printers.find(p=>p.model===board.plate.printerModel).id,
      plan:{rollId:match.id,rates,prep:5,cool:10,start:Date.now()+60000,margin:3}};
    const {quote}=await send('production-quote',booking);
    assert(quote.held>=job.info.grams+3-1e-9 && quote.held<job.info.grams+3.01);
    assert.equal(quote.estimate.filament,22*job.info.grams/1000);
    const saved=await send('production-reserve',{...booking,confirmed:true});
    const held=await send('production-board');
    assert.equal(held.runs[0].id,saved.id);
    assert.deepEqual(held.runs[0].estimate,quote.estimate);
    assert.equal(held.runs[0].handoff,undefined);
    await send('production-change',{revision:saved.revision,event:{id:saved.id,action:'cancel'}});
    bookings++;
    assert.deepEqual(await send('slice-gcode',{id:jobID}),sliceGcode(content));
    assert.deepEqual(await send('slice-preview',{id:jobID}),Buffer.from(geometry.buffer,geometry.byteOffset,geometry.byteLength));
    assert.deepEqual((await send('slice-layers',{id:jobID})).layers,layers);
    assert.equal(layers.length,job.info.layers);
    assert(job.info.seconds>0 && job.info.grams>0);
    assert.deepEqual(await send('download',{id,version:1}),original);
    assert.equal((await send('detail',{id})).revision,revision);
    if (format==='3mf') assert.deepEqual(job.info.size,[8,8,15]);
    if (format==='obj') assert.deepEqual(job.info.size,[15,8,8]);
    if (format==='tip') {
      assert.deepEqual(job.info.size,[24,12,8]);
      if (job.info.progressTotal) {
        assert(job.info.progressTotal>layers.length);
        assert(job.warnings.some(s=>s.includes('progress markers')));
      }
    }
    console.log(job.settings.machine,'·',job.info.layers,'layers ·',job.info.seconds,'s ·',job.info.grams,'g ·',
      job.info.count,'segments',job.warnings);
  }
  assert.equal((await send('slice-jobs')).total,jobs.length);
  assert(staged);
  const workshop=await send('production-workshop');
  assert.equal(bookings,jobs.length);
  assert.deepEqual(workshop.records,records);
  assert.deepEqual(workshop.reservations,[]);
  console.log('Production totals, quotes, stock holds and cancellation verified on',bookings,'real slices.');
  console.log('Verified originals, downloads and previews for',jobs.length,'plates. Simulated opens:',reviewedPlates);
} finally {
  await app.close();
  rmSync(directory,{force:true,recursive:true});
}
