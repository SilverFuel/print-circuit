// Synthetic monitor input. No account, known host, network transport or
// executable. These two spools are valid PLA and mismatched PETG.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Telemetry} from '../telemetry.mjs';
import {fixturePlate} from './slice-fixture.mjs';

export function printFixture() {
  let time=Date.now();
  const printer=new Telemetry('P1S');
  const openings=[];
  const pla={id:0,tray_type:'PLA',tray_info_idx:'GFA00',tag_uid:'1234ABCD',tray_color:'5CA48EFF',remain:73,
    nozzle_temp_min:190,nozzle_temp_max:235};
  const petg={id:1,tray_type:'PETG',tray_info_idx:'GFG00',tag_uid:'9876AABA',tray_color:'EC8230FF',remain:29,
    nozzle_temp_min:220,nozzle_temp_max:260};
  const ams={tray_exist_bits:'3',ams_exist_bits:'1',ams:[{id:0,tray:[pla,petg,{id:2,tray_type:'Empty'},{id:3,tray_type:'Empty'}]}]};
  const idle={gcode_state:'IDLE',nozzle_diameter:'0.4',print_error:0,hms:[],ams};
  const send=(report=idle)=>printer.ingest({print:report},time);
  send();
  const ready={id:'private-station',generation:'private-generation',name:'Fern',model:'P1S',connection:'live'};
  const printSnapshot=()=>({enabled:true,now:time,devices:[
    {...ready,age:time-printer.readingAt,...printer.printSnapshot()},
    {id:'second',generation:'other-generation',name:'Ember',model:'H2C',connection:'stale',age:121000,slots:[]},
    {id:'hidden',name:'Invisible',model:'P1S',hidden:true}
  ]});
  const studio={
    available:()=>true,
    verify:async()=>'fixture',
    async open(name,path) {
      assert.equal(name,'fixture');
      openings.push({path,bytes:readFileSync(path)});
    }
  };
  const options={printSnapshot,studio,now:()=>time,run:async({folder,prepared})=>{
    fixturePlate(folder,prepared);
    return [];
  }};
  return {options,openings,ready,studio,send,advance:ms=>{time+=ms;}};
}
