// A single owner revision covers Workshop stock, reservations and production.
// No live telemetry, printer connection or user-supplied path enters this store.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,unlinkSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {isAsyncFunction} from 'node:util/types';
import {LibraryError,requireValue} from './model-errors.mjs';
import {boundedJSON,fingerprint,maxSectionBytes,validateRecords} from './production-records.mjs';

const application=0x50435052; // PCPR
const version=1;
const unavailable='Production storage is unavailable. Preserve the library folder and check storage.';
const stale='Production changed in another window. Refresh before saving.';
const schema=[
  'CREATE TABLE revisions ('+
    'revision INTEGER PRIMARY KEY CHECK(revision>0), '+
    'records BLOB NOT NULL CHECK(length(records) BETWEEN 1 AND '+maxSectionBytes+'), '+
    'runs BLOB NOT NULL CHECK(length(runs) BETWEEN 1 AND '+maxSectionBytes+'), '+
    'proof TEXT NOT NULL CHECK(length(proof)=64)) STRICT',
  'CREATE TABLE current ('+
    'id INTEGER PRIMARY KEY CHECK(id=1), '+
    'source TEXT NOT NULL CHECK(length(source)=64), '+
    'revision INTEGER NOT NULL REFERENCES revisions(revision)) STRICT'
];
const stat=path=>lstatSync(path,{throwIfNoEntry:false,bigint:true});
const privateMode=info=>process.platform==='win32' || !(info.mode&0o077n);
const privateFile=info=>info.isFile() && info.nlink===1n && privateMode(info);
const sidecars=['-journal','-wal','-shm'];
const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const checksum=(source,revision,records,runs)=>createHash('sha256')
  .update(JSON.stringify([source,revision])).update(records).update('\0').update(runs).digest('hex');
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
const positive=value=>Number.isSafeInteger(value) && value>0;
function check(ok) { if (!ok) throw new LibraryError(unavailable,503); }

function inspect(directory,file) {
  check(isAbsolute(directory));
  const folder=stat(directory);
  if (!folder) return null;
  check(folder.isDirectory() && privateMode(folder));
  const existing=stat(file);
  for (const suffix of sidecars) {
    const side=stat(file+suffix);
    if (side) check(existing && privateFile(side));
  }
  // Allow SQLite room for both revisions and a new one being staged.
  if (existing) check(privateFile(existing) && existing.size>0n && existing.size<=96n*1024n*1024n);
  return existing??null;
}
function configure(db,write) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1500');
  if (write) db.exec('PRAGMA synchronous=FULL; PRAGMA fullfsync=ON');
  db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
}

function encodeRuns(runs) {
  const json=boundedJSON(runs);
  const ids=new Set();
  requireValue(Array.isArray(runs),'Check the production runs.');
  for (const run of runs) {
    requireValue(run && uuid(run.id) && !ids.has(run.id),'Check for duplicate or invalid production run IDs.');
    ids.add(run.id);
  }
  return Buffer.from(json);
}
function append(db,source,revision,state) {
  requireValue(state && Object.hasOwn(state,'records') && Object.hasOwn(state,'runs') && Reflect.ownKeys(state).length===2,
    'Save a complete production revision.');
  const records=Buffer.from(JSON.stringify(validateRecords(state.records))), runs=encodeRuns(state.runs);
  // Leave room for the remaining lifecycle, including a printer name
  // change at start, a full rejection note and its Workshop passport.
  // Starting a reservation consumes only the smaller assignment allowance.
  let recordSpace=0,runSpace=0;
  for (const run of state.runs) {
    if (run.status==='reserved'||run.status==='printing') {
      recordSpace+=8192;
      runSpace+=run.status==='reserved'?5120:4096;
    }
  }
  requireValue(records.length+recordSpace<=maxSectionBytes && runs.length+runSpace<=maxSectionBytes,
    'Keep space for open inspections. Back up production and reduce the new booking or Workshop changes.',413);
  const proof=checksum(source,revision,records,runs);
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').run(revision,records,runs,proof);
  if (revision===1) db.prepare('INSERT INTO current VALUES(1,?,1)').run(source);
  else {
    check(db.prepare('UPDATE current SET revision=? WHERE id=1 AND revision=?').run(revision,revision-1).changes===1);
    db.prepare('DELETE FROM revisions WHERE revision<?').run(revision-1);
  }
  return {revision,source,records:decode(records),runs:decode(runs)};
}

function readSnapshot(db) {
  try {
    check(db.prepare('PRAGMA application_id').get().application_id===application &&
      db.prepare('PRAGMA user_version').get().user_version===version);
    const defs=db.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 3").all();
    check(defs.length===schema.length && schema.every(sql=>defs.some(row=>row.sql===sql)));
    const heads=db.prepare('SELECT id,revision,CASE WHEN length(CAST(source AS BLOB))=64 THEN source END AS source FROM current LIMIT 2').all();
    check(heads.length===1 && heads[0].id===1);
    const {source,revision}=heads[0];
    check(positive(revision) && /^[a-f0-9]{64}$/.test(source));
    // Bound BLOB reads before allocating anything for a damaged snapshot.
    const rows=db.prepare('SELECT revision,length(records) AS a,length(runs) AS b,'+
      'CASE WHEN length(CAST(proof AS BLOB))=64 THEN proof END AS proof FROM revisions ORDER BY revision DESC LIMIT 3').all();
    check(rows.length===Math.min(2,revision));
    let result;
    for (const [i,row] of rows.entries()) {
      check(row.revision===revision-i && row.a>0 && row.a<=maxSectionBytes && row.b>0 && row.b<=maxSectionBytes);
      const bytes=db.prepare('SELECT records,runs FROM revisions WHERE revision=?').get(row.revision);
      check(row.proof===checksum(source,row.revision,bytes.records,bytes.runs));
      if (i===0) {
        const records=decode(bytes.records), runs=decode(bytes.runs);
        if (revision===1) check(fingerprint(records)===source && runs.length===0);
        else validateRecords(records);
        encodeRuns(runs);
        result={revision,source,records,runs};
      }
    }
    return result;
  } catch { throw new LibraryError(unavailable,503); }
}

// A failed setup never leaves an empty database in the real location.
// The hard link publishes the committed file without replacing a competing import.
function publish(directory,file,records,source) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  if (inspect(directory,file)) return;
  const stage=join(directory,'.creating-production-'+randomUUID()+'.sqlite');
  closeSync(openSync(stage,'wx',0o600));
  try {
    const db=new DatabaseSync(stage);
    try {
      configure(db,true);
      db.exec('PRAGMA application_id='+application+'; PRAGMA user_version='+version);
      for (const sql of schema) db.exec(sql);
      append(db,source,1,{records,runs:[]});
      db.exec('COMMIT');
    } finally { db.close(); }
    if (!inspect(directory,file)) {
      try { linkSync(stage,file); }
      catch (error) { if (error.code!=='EEXIST') throw error; }
    }
  } finally { unlinkSync(stage); }
  if (process.platform!=='win32') {
    const fd=openSync(directory,'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
}

export function productionStore(directory) {
  let known;
  function use(write,action,initial) {
    try {
      const file=join(directory,'production.sqlite');
      let info=inspect(directory,file);
      if (!info) {
        check(!known);
        if (!initial) return action(null,null);
        publish(directory,file,initial.records,initial.source);
        info=inspect(directory,file);
        check(info);
      }
      const db=new DatabaseSync(file,{readOnly:!write});
      try {
        configure(db,write);
        const current=readSnapshot(db);
        check(!known || known.source===current.source && known.revision<=current.revision);
        known={source:current.source,revision:current.revision};
        const result=action(db,current);
        const end=inspect(directory,file);
        check(end && end.dev===info.dev && end.ino===info.ino);
        db.exec('COMMIT');
        known={source:result.source,revision:result.revision};
        return result;
      } finally { db.close(); } // Any uncommitted change is rolled back.
    } catch (error) {
      if (error instanceof LibraryError) throw error;
      throw new LibraryError(unavailable,503);
    }
  }
  return {
    // Dashboard polling can advertise shared storage without opening,
    // creating or reading the contents of a database. Errors fail closed.
    present() {
      if (!directory || !isAbsolute(directory)) return false;
      try {
        const file=join(directory,'production.sqlite');
        return !!(known || stat(file) || sidecars.some(suffix=>stat(file+suffix)));
      }
      catch { return true; }
    },
    read() { return use(false,(_,current)=>current); },
    create(records,source) {
      requireValue(fingerprint(records)===source,'The Workshop comparison changed. Review the current records.');
      return use(false,(_,current)=>{
        requireValue(current.source===source,'Production already has a different Workshop import. Refresh the comparison.',409);
        return current;
      },{records,source});
    },
    update(revision,fn) {
      requireValue(positive(revision) && typeof fn==='function' && !isAsyncFunction(fn),'Check the production revision.');
      return use(true,(db,current)=>{
        requireValue(current && current.revision===revision && positive(revision+1),stale,409);
        const state=fn({records:current.records,runs:current.runs});
        return append(db,current.source,revision+1,state);
      });
    }
  };
}
