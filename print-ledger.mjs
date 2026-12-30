// Only outstanding handoffs live here. Approval itself is a short-lived
// memory grant. A claim must be durable before any file leaves the host.
import {createHash} from 'node:crypto';
import {closeSync,constants,fsyncSync,lstatSync,mkdirSync,openSync,unlinkSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {matchesPlate,sameDocument} from './print-handoff.mjs';
import {isAbsolute,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {LibraryError,requireValue} from './model-errors.mjs';

const unavailable='The handoff record is unavailable. Keep the entire library and check storage before trying again.';
const changed='This handoff changed. Refresh the result and check Studio before trying again.';
const changedCopy='The handoff copy changed. Move it to a safe location on the host before releasing the record.';
const held='A matching plate or printer already has a handoff. Refresh and check the earlier result.';
const app=0x50434846; // PCHF
const schema=`CREATE TABLE holds (
  id TEXT PRIMARY KEY,
  job TEXT UNIQUE NOT NULL,
  printer TEXT UNIQUE NOT NULL,
  archive TEXT UNIQUE NOT NULL,
  content TEXT UNIQUE NOT NULL,
  setup TEXT UNIQUE NOT NULL,
  details TEXT NOT NULL CHECK(length(details)<4096),
  proof TEXT NOT NULL CHECK(length(proof)=64)
) STRICT`;
const keys=['id','job','printer','archive','content','setup'];
const proof=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function check(ok) { if (!ok) throw Error('Invalid private handoff record'); }
function privatePath(path,directory=false) {
  const s=stat(path);
  check(s && (directory?s.isDirectory():s.isFile() && s.nlink===1) &&
    (process.platform==='win32' || !(s.mode&0o077)));
  return s;
}
function syncFolder(path) {
  if (process.platform==='win32') return;
  const fd=openSync(path,'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function encode(record) {
  const {id,job,printer,archive,content,setup,slot,model,label,color,material,created,state,decision,run}=record;
  check((run===undefined || uuid(run)) && uuid(id) && uuid(job) && /^[a-f0-9]{24}$/.test(printer) &&
    [archive,content,setup,decision].every(x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)) &&
    /^\d-\d$/.test(slot) && (color===null || /^#[a-f0-9]{6}$/i.test(color)) &&
    [label,model,material].every(x=>typeof x==='string' && x.length>0 && x.length<=80 && !/[<>\p{Cc}\p{Cf}]/u.test(x)) &&
    Number.isSafeInteger(created) && created>0 && ['claimed','opened','uncertain'].includes(state));
  const fields=[id,job,printer,archive,content,setup,JSON.stringify({slot,model,label,color,material,created,state,decision,run})];
  return [...fields,proof(fields)];
}
function decode(row) {
  const base=Object.fromEntries(keys.map(key=>[key,row[key]]));
  check(proof([...Object.values(base),row.details])===row.proof);
  const record={...base,...JSON.parse(row.details)};
  check(encode(record).at(-1)===row.proof);
  return record;
}

export function conflicts(a,b) {
  return ['job','archive','content','setup','printer'].some(k=>a[k] && a[k]===b[k]);
}

export function printLedger(directory) {
  const folder=join(directory||'','handoffs'),file=join(folder,'guard.sqlite');
  let known=false;
  function use(change,action,create=false) {
    let db;
    try {
      check(isAbsolute(directory));
      privatePath(directory,true);
      const fresh=!stat(folder);
      if (fresh) {
        check(!known);
        if (!create) return action(null,[]);
        mkdirSync(folder,{mode:0o700});
        closeSync(openSync(file,'wx',0o600));
      }
      privatePath(folder,true);
      privatePath(file);
      for (const suffix of ['-journal','-shm','-wal']) if (stat(file+suffix)) privatePath(file+suffix);
      db=new DatabaseSync(file);
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON');
      db.exec(change?'BEGIN IMMEDIATE':'BEGIN');
      if (fresh) db.exec('PRAGMA application_id='+app+'; PRAGMA user_version=1; '+schema+'; COMMIT; BEGIN IMMEDIATE');
      const entries=db.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
      check(db.prepare('PRAGMA application_id').get().application_id===app &&
        db.prepare('PRAGMA user_version').get().user_version===1 && entries.length===1 && entries[0].sql===schema);
      const rows=db.prepare('SELECT * FROM holds LIMIT 129').all();
      check(rows.length<=128);
      const result=action(db,rows.map(decode));
      db.exec('COMMIT');
      if (fresh) { syncFolder(folder); syncFolder(directory); }
      known=true;
      return result;
    } catch (error) {
      if (error instanceof LibraryError) throw error;
      throw new LibraryError(unavailable,503);
    } finally { db?.close(); }
  }
  function document(id) {
    check(uuid(id));
    return join(folder,'Plate-'+id+'.gcode.3mf');
  }
  return {
    list() { return use(false,(_,rows)=>rows); },
    find(query) {
      return use(false,(_,rows)=>rows.find(r=>r.job===query.job) || rows.find(r=>conflicts(r,query)));
    },
    claim(record) {
      return use(true,(db,rows)=>{
        requireValue(!rows.some(r=>conflicts(r,record)),held,409);
        requireValue(rows.length<128,'Resolve outstanding handoffs on the host before opening another plate.',409);
        check(record.state==='claimed' || record.state==='uncertain');
        check(!stat(document(record.id)));
        db.prepare('INSERT INTO holds VALUES(?,?,?,?,?,?,?,?)').run(...encode(record));
        return document(record.id);
      },true);
    },
    opened(id) {
      return use(true,(db,rows)=>{
        const current=rows.find(r=>r.id===id);
        requireValue(current?.state==='uncertain',changed,409);
        const next={...current,state:'opened'};
        const [details,proof]=encode(next).slice(-2);
        db.prepare('UPDATE holds SET details=?,proof=? WHERE id=?').run(details,proof,id);
        return next;
      });
    },
    async release(job,id,state,valid) {
      const selected=rows=>{
        const current=rows.find(r=>r.id===id && r.job===job);
        requireValue(current && current.state===state,changed,409);
        return current;
      };
      const path=document(id);
      // Do not hold a write transaction across file I/O. The claim remains
      // in force until both the record and the file have been rechecked.
      const {record,info}=use(false,(_,rows)=>({record:selected(rows),
        info:state!=='claimed' && stat(path)?privatePath(path):null}));
      if (info) {
        let matches;
        try {
          const flags=constants.O_RDONLY | (constants.O_NOFOLLOW??0) | (constants.O_NONBLOCK??0);
          const handle=await open(path,flags);
          try { matches=await matchesPlate(handle,info,record.archive); }
          finally { await handle.close(); }
        } catch { throw new LibraryError(unavailable,503); }
        requireValue(matches,changedCopy,409);
      }
      return use(true,(db,rows)=>{
        requireValue(valid(record) && encode(selected(rows)).at(-1)===encode(record).at(-1),changed,409);
        if (info) {
          requireValue(sameDocument(info,privatePath(path)),changedCopy,409);
          unlinkSync(path);
          syncFolder(folder);
        } else if (state!=='claimed') requireValue(!stat(path),changedCopy,409);
        db.prepare('DELETE FROM holds WHERE id=?').run(id);
      });
    }
  };
}
