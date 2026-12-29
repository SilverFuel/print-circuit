import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

// Prefixes from Bambu Studio's printer definitions. No serial or access code
// leaves the process. The hashed identifier keeps names stable across runs.
const models = {
  '00M':'X1C','00W':'X1','01S':'P1P','01P':'P1S','03W':'X1E','030':'A1 mini',
  '039':'A1','32X':'H3C','331':'P3C','20P':'X2D','22E':'P2S','26A':'A2L',
  '31B':'H2C','094':'H2D','239':'H2D Pro','093':'H2S'
};

export function parseStudio(text, retired = new Set()) {
  const config = JSON.parse(text.replace(/^\uFEFF/, '').replace(/\r?\n\s*#[\s\S]*$/, ''));
  const codes = {...config.access_code, ...config.user_access_code};
  const rows = [];
  for (const [serial,code] of Object.entries(codes)) {
    if (!/^[A-Z0-9]{12,24}$/.test(serial) || typeof code !== 'string' || !/^[a-zA-Z0-9]{8}$/.test(code)) continue;
    const model = models[serial.slice(0,3)] ?? 'Printer';
    const id = createHash('sha256').update('printroom-device/' + serial).digest('hex').slice(0,18);
    if (retired.has(id)) continue;
    rows.push({id,serial,code,model});
  }
  const order = ['H3C','H2C','H2S','P3C','X1C','A2L','P1P','A1'];
  const rank = m => order.indexOf(m) < 0 ? 100 : order.indexOf(m);
  rows.sort((a,b) => rank(a.model)-rank(b.model) || a.model.localeCompare(b.model) || a.serial.localeCompare(b.serial));
  const counts = {};
  return rows.map(r => {
    counts[r.model]=(counts[r.model]||0)+1;
    const duplicate = rows.filter(t=>t.model===r.model).length>1;
    return {...r,label:r.model+(duplicate?' · '+String(counts[r.model]).padStart(2,'0'):'')};
  });
}

export function readStudio() {
  let rows = [], ca = '', warning = '';
  // A new installation has no local exclusions. Never ignore a broken list.
  let retired = new Set();
  try {
    // A release unpacks to a versioned directory. Keep exclusions across updates.
    const path=process.env.PRINT_CIRCUIT_DATA?join(process.env.PRINT_CIRCUIT_DATA,'retired.json'):
      new URL('./retired.json',import.meta.url);
    const ids=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
    if (!Array.isArray(ids) || !ids.every(id=>typeof id==='string'&&/^[0-9a-f]{18}$/.test(id))) throw Error();
    retired=new Set(ids);
  } catch (error) {
    if (error.code!=='ENOENT') {
      return {rows,ca,warning:'Could not read Print Circuit’s retired.json. Check the file before restarting monitoring.'};
    }
  }
  try {
    rows=parseStudio(readFileSync(join(process.env.APPDATA,'BambuStudio','BambuStudio.conf'),'utf8'),retired);
    if (!rows.length) warning = 'Bambu Studio has no saved printers on this PC.';
  } catch {
    warning = 'Print Circuit couldn’t find a readable Bambu Studio profile on this PC.';
  }
  try {
    ca = readFileSync(join(process.env.ProgramFiles || 'C:/Program Files','Bambu Studio','resources','cert','printer.cer'),'utf8');
    if (!ca.includes('BEGIN CERTIFICATE')) throw Error();
  } catch {
    ca = '';
    warning ||= 'Bambu Studio’s printer certificates are unavailable. Check the Studio installation on this PC.';
  }
  return {rows,ca,warning};
}
