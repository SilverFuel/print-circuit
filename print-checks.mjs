// These checks authorize a single interactive Studio review only. The
// monitor remains a subscriber, and no branch controls a printer.
import {createHash} from 'node:crypto';
import {printFreshness} from './telemetry.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const key=device=>hash('print/'+device.id).slice(0,24);
export {key as printKey};
const slotKey=slot=>slot.unit+'-'+slot.number;
const slotLabel=slot=>'AMS '+(slot.unit+1)+' · Slot '+slot.number;
const ordinary=slot=>Number.isInteger(slot.unit) && slot.unit>=0 && slot.unit<4 &&
  Number.isInteger(slot.number) && slot.number>=1 && slot.number<=4 &&
  (slot.type==null || (Number.isInteger(slot.type) && slot.type>=0 && slot.type<6));
const eligibleSlots=d=>d.slots.filter(s=>ordinary(s) && !d.slots.some(t=>t.unit===s.unit && t.number>4));
const fresh=(now,at)=>Number.isSafeInteger(now) && Number.isSafeInteger(at) && now>=at && now-at<=printFreshness;
const visible=snapshot=>snapshot?.enabled===true ? snapshot.devices.filter(d=>!d.hidden && d.id) : [];
const text=value=>typeof value==='string'?value.replace(/[<>\p{Cc}\p{Cf}]/gu,'').slice(0,64).trim():'';
const display=d=>text(d.name)||text(d.model)||'Printer';
const live=d=>d.connection==='live' && Number.isSafeInteger(d.age) && d.age>=0 && d.age<=printFreshness;
const available=(s,field,now)=>fresh(now,s[field+'At'])?s[field]??null:null;

// Keep stable roll aliases, hardware IDs, raw mask bits, generation and
// timing evidence off both owner interfaces. Stale values never look current.
export function printChoices(snapshot) {
  const now=snapshot?.now;
  return visible(snapshot).map(d=>({
    id:key(d),name:display(d),model:text(d.model),connection:d.connection,age:d.age,
    state:live(d) && fresh(now,d.stateAt)?d.state:'unknown',
    slots:live(d)?eligibleSlots(d).sort((a,b)=>a.unit-b.unit || a.number-b.number).map(s=>({
      id:slotKey(s),label:slotLabel(s),empty:s.empty,material:available(s,'material',now),
      color:available(s,'color',now),remaining:available(s,'remaining',now)
    })):[]
  }));
}

// Only conventional single-material stock profiles have been checked. The
// family alone does not distinguish support, reinforced or decorative blends.
const ordinaryProfiles=new Map([
  ['PLA',['GFA00','GFL99']],['PETG',['GFG00','GFG99']],
  ['ABS',['GFB00','GFB99']],['ASA',['GFB01','GFB98']]
]);
function ordinaryMaterial(name,facts) {
  const label=/^[A-Za-z0-9]+ (PLA|PETG|ABS|ASA)(?: Basic)?(?: @.+)?$/.exec(name)?.[1];
  return label===facts.material && ordinaryProfiles.get(label)?.includes(facts.filamentId)===true;
}
const inRange=(readings,min,max)=>Array.isArray(readings) && readings.length===2 &&
  [readings[0],readings[1]].every(n=>Number.isFinite(n) && n>=min && n<=max);
const hasBit=(device,field,index,now)=>!(field in device) ||
  (fresh(now,device[field+'At']) && Number.isSafeInteger(device[field]) && !!(device[field] & (1<<index)));

export function printChecks(snapshot,job,facts,printer,slot) {
  const now=snapshot?.now;
  const devices=visible(snapshot), matches=devices.filter(d=>key(d)===printer);
  const d=matches.length===1?matches[0]:null;
  const trays=d?eligibleSlots(d).filter(s=>slotKey(s)===slot):[];
  const s=trays.length===1?trays[0]:null;
  const checks=[];
  const add=(label,status,detail)=>checks.push({label,status,detail});
  const test=(label,pass,yes,no)=>add(label,pass?'pass':'block',pass?yes:no);
  const finish=()=>{
    // Also bind the historical change counter. A fault, disconnect or roll
    // swap that reverts before approval must still retire the old review.
    const fingerprint=hash(JSON.stringify([job.id,job.sha256,job.sourceHash,facts.contentHash,facts.settingsHash,
      printer,slot,d?.id,d?.generation,d?.revision,d?.state,d?.error,d?.hms,d?.diameter,d?.trayMask,d?.unitMask,
      s?.type,s?.material,s?.color,s?.profile,s?.tag,s?.remaining,s?.nozzleMin,s?.nozzleMax,checks]));
    return {checks,fingerprint};
  };

  const settings=job.settings;
  const target=facts.model==='P1S' && [.2,.4,.6,.8].includes(facts.nozzle) &&
    settings.machine==='Bambu Lab P1S '+facts.nozzle+' nozzle';
  test('Slice',job.status==='completed' && job.info?.plate===1 && job.info.nozzle===facts.nozzle &&
    Number.isFinite(job.info.grams) && job.info.grams>0 && Number.isFinite(facts.grams) && facts.grams>0 &&
    Math.abs(job.info.grams-facts.grams)<=.02 && Array.isArray(job.warnings) &&
    !job.warnings.length && !job.info.progressTotal,
    'One verified plate with no Studio warnings.',
    'Use a completed single plate with no warnings. Inspect other exports in Studio.');
  if (!d) {
    add('Printer','block','Choose a visible printer with monitoring on.');
    return finish();
  }
  const unique=devices.filter(other=>display(other).toLowerCase()===display(d).toLowerCase()).length===1;
  const matchesModel=d.model===facts.model;
  const single=target && matchesModel && !d.multiTool;
  const mismatch=!unique?'Give this printer a unique name in Settings.':
    !matchesModel?'This plate requires '+facts.model+'. Choose a matching printer.':
    facts.model==='H2C'?'H2C matches the slice, but Vortek hotend changes and AMS routing need review in Studio.':
    'Only a single-nozzle P1S can use the reviewed handoff. Inspect this plate in Studio.';
  test('Printer',single && unique,display(d)+' · P1S',mismatch);
  const active=live(d) && d.generation && Number.isSafeInteger(d.revision);
  test('Status',active && d.state==='idle' && fresh(now,d.stateAt),
    'The printer reported idle.','Wait for a fresh idle report from the printer.');
  test('Alerts',active && d.error===0 && d.hms===0 && fresh(now,d.errorAt) && fresh(now,d.hmsAt),
    'No reported errors or alerts.','Resolve any errors and wait for fresh, clear printer and HMS reports.');

  if (!single) {
    add('Nozzle','block','Check the '+facts.nozzle+' mm tool and filament assignment on the intended printer in Studio.');
    return finish();
  }
  if (active && !('diameter' in d))
    add('Nozzle','confirm','Diameter unreported. Verify the installed '+facts.nozzle+' mm nozzle.');
  else {
    const reported=fresh(now,d.diameterAt) && Number.isFinite(d.diameter);
    test('Nozzle',target && reported && d.diameter===facts.nozzle,facts.nozzle+' mm nozzle reported.',
      reported?'The printer reports '+d.diameter+' mm. This slice requires '+facts.nozzle+' mm.':
        'The nozzle report is stale or invalid. Wait for an updated report.');
  }

  const thermal=inRange(facts.temperatures,1,300) && inRange(facts.bedTemperatures,1,100);
  if (thermal) add('Printer temperatures','pass','Nozzle up to '+Math.max(...facts.temperatures)+
    ' °C · bed up to '+Math.max(...facts.bedTemperatures)+' °C.');
  else add('Printer temperatures','block','Review the nozzle and bed settings in Studio.');
  if (settings.plate===facts.plate && facts.plate)
    add('Build plate','confirm','Verify a clean, clear '+facts.plate+' is installed.');
  else add('Build plate','block','The plate differs from the slice settings.');
  if (!s) {
    add('AMS slot','block','Choose a reported slot on a standard four-slot AMS.');
    return finish();
  }

  const once=!s.tag || devices.filter(live).flatMap(unit=>unit.slots).filter(t=>t.tag===s.tag).length===1;
  const present=active && s.empty===false && !s.conflict && s.material && fresh(now,s.materialAt) &&
    (!s.tag || fresh(now,s.tagAt)) && (!s.color || fresh(now,s.colorAt)) &&
    hasBit(d,'unitMask',s.unit,now) && hasBit(d,'trayMask',s.unit*4+s.number-1,now);
  test('AMS slot',present && once,slotLabel(s)+' · '+s.material,
    !once?'The same roll is reported in more than one slot.':'Verify the slot is loaded and wait for a fresh AMS report.');

  const same=s.material===facts.material || (s.material===facts.material+' Basic' && settings.filament.includes(' Basic'));
  const profile=!('profile' in s) || (fresh(now,s.profileAt) && s.profile===facts.filamentId);
  if (!ordinaryMaterial(settings.filament,facts))
    add('Material','block','Use a standard PLA, PETG, ABS or ASA profile. Inspect specialty materials in Studio.');
  else if (!same && present)
    add('Material','block',s.material+' is different from the slice. Choose a slot with '+facts.material+'.');
  else if (!same || !profile)
    add('Material','block','The AMS material or profile is missing, stale or different from the slice.');
  else add('Material','confirm','Verify the exact '+facts.material+' variant, color and slot in Studio.');

  if (!('nozzleMin' in s) && !('nozzleMax' in s))
    add('Roll temperature','confirm',thermal?'Verify the roll supports '+facts.temperatures.join(' / ')+' °C for first and later layers.':'Check the roll label.');
  else test('Roll temperature',fresh(now,s.nozzleMinAt) && fresh(now,s.nozzleMaxAt) &&
    Number.isInteger(s.nozzleMin) && Number.isInteger(s.nozzleMax) && s.nozzleMin<s.nozzleMax &&
    inRange(facts.temperatures,s.nozzleMin,s.nozzleMax),
    'First and later layers fit the reported '+s.nozzleMin+'–'+s.nozzleMax+' °C range.',
    'The roll range is incomplete, stale or excludes a required temperature.');

  if ('remaining' in s && (!fresh(now,s.remainingAt) || !Number.isInteger(s.remaining) ||
      s.remaining<=0 || s.remaining>100)) add('Quantity','block','This roll reports zero, invalid or stale remaining filament.');
  else add('Quantity','confirm',(s.remaining==null?'Amount unreported.':s.remaining+'% reported.')+
    ' Verify enough for '+Math.ceil(facts.grams*100)/100+' g plus a margin.');
  return finish();
}
