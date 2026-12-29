import {randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {isIPv4} from 'node:net';
import {dirname} from 'node:path';

export function writePrivate(file,entries) {
  const temp=file+'.'+randomUUID()+'.tmp';
  try {
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    writeFileSync(temp,JSON.stringify(Object.fromEntries(entries)),{mode:0o600,flag:'wx'});
    renameSync(temp,file);
  } catch(error) {
    try { unlinkSync(temp); } catch { /* No temporary file to remove. */ }
    throw error;
  }
}

// A missing browser profile must not re-enable an excluded printer. Store only
// the Studio-derived hashes and their hide/show decisions, outside the bundle.
export class Visibility {
  entries=new Map();
  unreadable=false;
  importFailed=false;
  constructor(file) {
    this.file=file;
    if(!file)return;
    try {
      const info=lstatSync(file);
      if(!info.isFile() || info.size>1024*1024)throw Error('Invalid visibility file');
      const saved=JSON.parse(readFileSync(file,'utf8'));
      if(!saved || typeof saved!=='object' || Array.isArray(saved) ||
        !Object.entries(saved).every(([id,hidden])=>/^[a-f0-9]{18}$/.test(id) && typeof hidden==='boolean'))
        throw Error('Invalid visibility preferences');
      this.entries=new Map(Object.entries(saved));
    } catch(error) { this.unreadable=error.code!=='ENOENT'; }
  }

  apply(changes,restore) {
    if(!this.file)return;
    // Preserve choices for printers temporarily missing from Studio. Import a
    // legacy hide only once. Explicitly showing it again must also persist.
    const next=new Map(this.entries);
    let changed=this.unreadable;
    for(const entry of changes) {
      const id=entry.d.row.id;
      if(restore && next.has(id))entry.hidden=next.get(id);
      if(next.get(id)===entry.hidden || (restore && !entry.hidden))continue;
      next.set(id,entry.hidden);
      changed=true;
    }
    if(!changed)return;
    try { writePrivate(this.file,next); }
    catch {
      // A browser exclusion still applies for this session if migration fails.
      if(restore){this.importFailed=true;return;}
      throw Error('Could not save printer visibility.',{cause:'visibility'});
    }
    this.entries=next;
    this.unreadable=false;
    this.importFailed=false;
  }
}

export function localIP(ip) {
  if (typeof ip !== 'string' || !isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a===10 || (a===192 && b===168) || (a===172 && b>=16 && b<32);
}

// Hints only. The normal TLS identity check, login and status subscription
// are required on every connection, even when an address was saved locally.
export class AddressBook {
  #rows;
  entries=new Map();
  warning='';

  constructor(file,rows) {
    this.#rows=rows;
    if(!file || !rows.length)return;
    this.file=file;
    try {
      const info=lstatSync(file);
      if(!info.isFile() || info.size>1024*1024)return;
      const saved=JSON.parse(readFileSync(file,'utf8'));
      for(const row of rows) {
        const entry=saved?.[row.id];
        if(localIP(entry?.ip))this.entries.set(row.id,{ip:entry.ip,name:this.printerName(entry.name)});
      }
    } catch { /* A missing or broken file just means we start with discovery. */ }
  }

  // An advertised name must never include a saved serial or access code,
  // including those of another printer in the room.
  printerName(name) {
    if(typeof name!=='string' || !/^[\p{L}\p{M}\p{N} ._()+-]{1,64}$/u.test(name))return '';
    const text=name.toUpperCase();
    return this.#rows.some(row=>[row.serial,row.code].some(s=>s && text.includes(s.toUpperCase())))?'':name;
  }

  remember(id,ip,name) {
    if(!this.file || !localIP(ip))return;
    const previous=this.entries.get(id);
    name=this.printerName(name);
    if(!this.warning && previous?.ip===ip && previous.name===name)return;
    this.entries.set(id,{ip,name});
    this.save();
  }

  forget(id) {
    if(this.entries.delete(id))this.save();
  }

  save() {
    try {
      writePrivate(this.file,this.entries);
      this.warning='';
    } catch {
      this.warning='Printer addresses could not be saved on this computer. Monitoring is still on.';
    }
  }
}
