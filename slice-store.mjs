// Synchronous repository for the slicing worker. The owner service chooses
// the directory and checks the source bytes against the pinned model version.
// This module never opens the model database, Studio or a printer connection.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,linkSync,lstatSync,mkdirSync,openSync,readdirSync,unlinkSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fields,LibraryError,requireValue} from './model-errors.mjs';
import {formatOf} from './models.mjs';

const application=0x5043534c; // PCSL
const version=1;
const maxBytes=64*1024*1024;
const pageSize=24;
const active="status IN ('queued','running')";
const missing='This slicing job is unavailable. Refresh the list.';
const stale='This profile changed in another window. Reopen it before saving.';
const terminal='This job is no longer active. Refresh the list.';
const unavailable='Slicing storage is unavailable. Keep the existing files and check storage.';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// The schema is private and versioned separately from library.sqlite. Check
// the full definition, including indexes and constraints, before any writes.
const schema=[
  // Distinguish an interrupted first setup from a used store whose last
  // profile has since been removed. A used store never accepts a second link.
  'CREATE TABLE repository (id INTEGER PRIMARY KEY CHECK(id=1), created INTEGER NOT NULL) STRICT',
  `CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    folded TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL CHECK(revision>0),
    settings TEXT NOT NULL CHECK(length(settings)<=16384),
    modified INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE jobs (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version>0),
    sourceHash TEXT NOT NULL CHECK(length(sourceHash)=64),
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    settings TEXT NOT NULL CHECK(length(settings)<=16384),
    engine TEXT NOT NULL,
    proof TEXT NOT NULL CHECK(length(proof)=64),
    status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed','cancelled','interrupted')),
    created INTEGER NOT NULL,
    started INTEGER,
    finished INTEGER,
    message TEXT,
    info TEXT CHECK(length(info)<=16384),
    warnings TEXT NOT NULL DEFAULT '[]' CHECK(length(warnings)<=16384),
    bytes INTEGER CHECK(bytes BETWEEN 1 AND ${maxBytes}),
    sha256 TEXT CHECK(length(sha256)=64),
    geometryHash TEXT CHECK(length(geometryHash)=64),
    layersHash TEXT CHECK(length(layersHash)=64),
    CHECK((status='queued')=(started IS NULL AND finished IS NULL)),
    CHECK((${active})=(finished IS NULL)),
    CHECK((status='completed')=(sha256 IS NOT NULL AND bytes IS NOT NULL AND info IS NOT NULL
      AND geometryHash IS NOT NULL AND layersHash IS NOT NULL))
  ) STRICT`,
  'CREATE INDEX model_jobs ON jobs(model,version,seq)',
  `CREATE UNIQUE INDEX active_settings ON jobs(model,version,settings) WHERE ${active}`,
  "CREATE UNIQUE INDEX single_running ON jobs(status) WHERE status='running'",
  `CREATE TABLE results (
    job TEXT NOT NULL REFERENCES jobs(id),
    kind TEXT NOT NULL CHECK(kind IN ('archive','geometry','layers')),
    data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND ${maxBytes}),
    PRIMARY KEY(job,kind)
  ) STRICT`
];
const normalized=sql=>sql.replace(/\s+/g,' ').trim();
const definitions=new Set(schema.map(normalized));
function verify(db) {
  if (db.prepare('PRAGMA application_id').get().application_id!==application ||
      db.prepare('PRAGMA user_version').get().user_version!==version)
    throw Error('Unknown slicing database');
  const entries=db.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
  if (entries.length!==schema.length || entries.some(row=>!definitions.has(normalized(row.sql))))
    throw Error('Unknown slicing schema');
}

const stat=path=>lstatSync(path,{throwIfNoEntry:false,bigint:true});
const privateMode=info=>process.platform==='win32' || !(info.mode & 0o077n);
const sidecars=['-journal','-wal','-shm'];
const configure=db=>db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=1000');
function createStore(directory,file) {
  // Publish exclusively, and only after the empty database has committed.
  const stage=join(directory,'.creating-slices-'+randomUUID()+'.sqlite');
  closeSync(openSync(stage,'wx',0o600));
  try {
    const db=new DatabaseSync(stage);
    try {
      configure(db);
      db.exec(`BEGIN IMMEDIATE; PRAGMA application_id=${application}; PRAGMA user_version=${version};`);
      for (const statement of schema) db.exec(statement);
      db.exec('COMMIT');
      verify(db);
    } finally { db.close(); }
    if (sidecars.some(s=>stat(file+s))) throw Error('Unexpected recovery file');
    linkSync(stage,file);
  } finally { unlinkSync(stage); }
}

function stagedAlias(directory,file,info) {
  // A process can exit after publishing and before removing the second
  // name. Recognize only that exact case for a pristine, empty database.
  if (info.nlink!==2n || !info.ino || sidecars.some(s=>stat(file+s))) return;
  for (const name of readdirSync(directory)) {
    if (!/^\.creating-slices-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.sqlite$/.test(name)) continue;
    const alias=join(directory,name), candidate=stat(alias);
    if (!candidate?.isFile() || candidate.ino!==info.ino || candidate.dev!==info.dev) continue;
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      configure(db);
      verify(db);
      if (!db.prepare('SELECT 1 FROM repository UNION ALL SELECT 1 FROM profiles UNION ALL SELECT 1 FROM jobs '+
        'UNION ALL SELECT 1 FROM results LIMIT 1').get())
        return alias;
    } finally { db.close(); }
  }
}

function open(directory,write,create) {
  if (!directory || !isAbsolute(directory)) throw Error('Expected a private Models folder');
  if (create) mkdirSync(directory,{recursive:true,mode:0o700});
  const folder=stat(directory);
  if (!folder) return null;
  if (!folder.isDirectory() || !privateMode(folder)) throw Error('Expected a private Models folder');
  const file=join(directory,'slices.sqlite'), existing=stat(file);
  for (const suffix of sidecars) {
    const side=stat(file+suffix);
    if (side && (!existing || !side.isFile() || side.nlink!==1n || !privateMode(side)))
      throw Error('Unexpected slicing recovery file');
  }
  if (!existing) {
    if (!create) return null;
    createStore(directory,file);
    return open(directory,write,false);
  }
  if (!existing.isFile() || !privateMode(existing)) throw Error('Unexpected slicing file');
  if (existing.nlink!==1n) {
    const alias=stagedAlias(directory,file,existing);
    if (!alias) throw Error('Unexpected slicing link');
    if (!create) return null;
    unlinkSync(alias);
    return open(directory,write,false);
  }
  const db=new DatabaseSync(file,{readOnly:!write});
  try {
    configure(db);
    db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
    verify(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function idOf(id) {
  requireValue(typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));
  return id;
}
function positive(n) { requireValue(Number.isSafeInteger(n) && n>0); }
function text(s,limit) {
  requireValue(typeof s==='string' && s.length<=limit && s.isWellFormed() &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(s),'Shorten the text or remove unsupported characters.');
  return s;
}
function label(s,limit) {
  const value=text(s,limit).trim();
  requireValue(value.length>0);
  return value;
}

// Canonical ordering makes equivalent settings compare equally even across
// clients. Reject values JSON would silently coerce or discard.
function jsonObject(value) {
  let remaining=1024;
  function canonical(v,depth) {
    requireValue(depth<=8 && --remaining>=0);
    if (v===null || typeof v==='boolean' || Number.isFinite(v)) return v;
    if (typeof v==='string') return text(v,2048);
    if (Array.isArray(v)) {
      requireValue(v.length<=256);
      return Array.from(v,item=>canonical(item,depth+1));
    }
    requireValue(v && typeof v==='object' && [Object.prototype,null].includes(Object.getPrototypeOf(v)));
    const keys=Object.keys(v);
    requireValue(keys.length<=256);
    const result=Object.create(null);
    for (const key of keys.sort()) {
      requireValue(!['__proto__','prototype','constructor'].includes(key));
      result[text(key,128)]=canonical(v[key],depth+1);
    }
    return result;
  }
  requireValue(value && typeof value==='object' && !Array.isArray(value));
  const result=JSON.stringify(canonical(value,0));
  requireValue(Buffer.byteLength(result)<=16384,'These settings are too large.');
  return result;
}
function snapshot(input) {
  fields(input,['model','version','sourceHash','title','filename','settings','engine']);
  const {model,version,sourceHash,title,filename,engine}=input;
  idOf(model);
  positive(version);
  requireValue(typeof sourceHash==='string' && /^[0-9a-f]{64}$/.test(sourceHash));
  try { formatOf(filename); }
  catch { throw new LibraryError('Check the original filename.'); }
  return {model,version,sourceHash,title:label(title,120),filename,engine:label(engine,160),
    settings:jsonObject(input.settings)};
}

function proof(r) {
  return digest(JSON.stringify([r.id,r.model,r.version,r.sourceHash,r.title,r.filename,r.settings,r.engine,r.created]));
}
function job(row) {
  requireValue(row,missing,404);
  if (row.proof!==proof(row)) throw Error('Damaged slicing source record');
  const {seq,proof:checksum,geometryHash,layersHash,...out}=row;
  return {...out,settings:JSON.parse(row.settings),info:JSON.parse(row.info),warnings:JSON.parse(row.warnings)};
}
function get(db,id) {
  return job(db?.prepare('SELECT * FROM jobs WHERE id=?').get(idOf(id)));
}
function profile(row) {
  const {folded,...out}=row;
  return {...out,settings:JSON.parse(row.settings)};
}
function checkProfile(db,id,revision) {
  const row=db?.prepare('SELECT revision FROM profiles WHERE id=?').get(id);
  requireValue(row && row.revision===revision,stale,409);
}

function preparedResults(input) {
  fields(input,['archive','geometry','info','layers','warnings']);
  const {archive,geometry,layers,info,warnings}=input;
  requireValue(archive instanceof Uint8Array && archive.byteLength && archive.byteLength<=maxBytes &&
    geometry instanceof Float32Array && geometry.byteLength && geometry.byteLength<=maxBytes && geometry.length%6===0,
    'The slice or path preview is empty or exceeds 64 MiB.',422);
  for (let i=0;i<geometry.length;i++) {
    if (!Number.isFinite(geometry[i]) || Math.abs(geometry[i])>1e8)
      throw new LibraryError('The slice has invalid path coordinates.',422);
  }
  requireValue(Array.isArray(layers) && layers.length>0 && layers.length<=10000);
  let prior=0;
  for (const [i,layer] of layers.entries()) {
    fields(layer,['number','z','end']);
    requireValue(layer.number===i+1 && Number.isFinite(layer.z) && layer.z>0 && layer.z<=1e8 &&
      Number.isSafeInteger(layer.end) && layer.end>prior && layer.end<=geometry.length/6);
    prior=layer.end;
  }
  requireValue(prior===geometry.length/6);
  const metadata=jsonObject(info);
  requireValue(!Object.hasOwn(info,'count') || info.count===prior);
  requireValue(Array.isArray(warnings) && warnings.length<=32);
  const notes=JSON.stringify(Array.from(warnings,s=>label(s,512)));
  requireValue(Buffer.byteLength(notes)<=16384);
  const data={archive,geometry:Buffer.from(geometry.buffer,geometry.byteOffset,geometry.byteLength),
    layers:Buffer.from(JSON.stringify(layers))};
  return {data,info:metadata,warnings:notes};
}

export function sliceStore(directory) {
  function run(mode,action) {
    try {
      const db=open(directory,mode!=='read',mode==='create');
      try {
        const value=action(db);
        if (mode==='create') db.prepare('INSERT OR IGNORE INTO repository VALUES(1,?)').run(Date.now());
        db?.exec('COMMIT');
        return value;
      } finally { db?.close(); } // SQLite rolls back every failed transaction.
    } catch (error) {
      if (error instanceof LibraryError) throw error;
      throw new LibraryError(unavailable,503);
    }
  }
  function finish(id,status,message) {
    idOf(id);
    return run('write',db=>{
      const current=get(db,id);
      requireValue(current.status==='running' || (status==='cancelled' && current.status==='queued'),terminal,409);
      db.prepare('UPDATE jobs SET status=?,finished=?,message=? WHERE id=?').run(status,Date.now(),message,id);
      return get(db,id);
    });
  }
  return {
    profiles() {
      return run('read',db=>db?.prepare('SELECT * FROM profiles ORDER BY folded').all().map(profile) ?? []);
    },
    save(input) {
      fields(input,['id','revision','name','settings']);
      const editing=Object.hasOwn(input,'id');
      requireValue(editing===Object.hasOwn(input,'revision'));
      const id=editing?idOf(input.id):randomUUID();
      if (editing) positive(input.revision);
      const name=label(label(input.name,80).normalize('NFC'),80);
      const folded=name.toLowerCase(), settings=jsonObject(input.settings);
      return run(editing?'write':'create',db=>{
        if (editing) checkProfile(db,id,input.revision);
        requireValue(!db.prepare('SELECT 1 FROM profiles WHERE folded=? AND id<>?').get(folded,id),
          'Choose a different profile name. This name is already in use.',409);
        if (editing) db.prepare('UPDATE profiles SET name=?,folded=?,settings=?,revision=revision+1,modified=? WHERE id=?')
          .run(name,folded,settings,Date.now(),id);
        else {
          requireValue(db.prepare('SELECT count(*) AS n FROM profiles').get().n<100,
            'The profile limit is 100. Remove an unused profile first.',409);
          db.prepare('INSERT INTO profiles VALUES(?,?,?,1,?,?)').run(id,name,folded,settings,Date.now());
        }
        return profile(db.prepare('SELECT * FROM profiles WHERE id=?').get(id));
      });
    },
    remove(input) {
      fields(input,['id','revision']);
      const id=idOf(input.id);
      positive(input.revision);
      return run('write',db=>{
        checkProfile(db,id,input.revision);
        db.prepare('DELETE FROM profiles WHERE id=?').run(id);
        return {removed:true};
      });
    },
    enqueue(input) {
      const row={...snapshot(input),id:randomUUID(),created:Date.now()};
      return run('create',db=>{
        requireValue(!db.prepare(`SELECT 1 FROM jobs WHERE ${active} AND model=? AND version=? AND settings=?`)
          .get(row.model,row.version,row.settings),'This model version is already queued or running with these settings.',409);
        requireValue(db.prepare(`SELECT count(*) AS n FROM jobs WHERE ${active}`).get().n<8,
          'Eight jobs are already active. Wait for one to finish or cancel a queued job.',429);
        db.prepare(`INSERT INTO jobs(id,model,version,sourceHash,title,filename,settings,engine,proof,status,created)
          VALUES(?,?,?,?,?,?,?,?,?,'queued',?)`).run(row.id,row.model,row.version,row.sourceHash,row.title,
          row.filename,row.settings,row.engine,proof(row),row.created);
        return get(db,row.id);
      });
    },
    jobs(input={}) {
      fields(input,['model','version','offset']);
      const where=[], args=[];
      if ('model' in input) { where.push('model=?'); args.push(idOf(input.model)); }
      if ('version' in input) { positive(input.version); where.push('version=?'); args.push(input.version); }
      const offset='offset' in input?input.offset:0;
      requireValue(Number.isSafeInteger(offset) && offset>=0 && offset%pageSize===0);
      const clause=where.length?' WHERE '+where.join(' AND '):'';
      return run('read',db=>{
        const total=db?.prepare('SELECT count(*) AS n FROM jobs'+clause).get(...args).n ?? 0;
        const start=Math.min(offset,Math.max(0,Math.floor((total-1)/pageSize)*pageSize));
        const jobs=db?.prepare('SELECT * FROM jobs'+clause+' ORDER BY seq DESC LIMIT ? OFFSET ?')
          .all(...args,pageSize,start).map(job) ?? [];
        return {jobs,total,offset:start};
      });
    },
    get(id,latestOnly=false) {
      idOf(id);
      return run('read',db=>{
        const row=get(db,id);
        // Library repeats must still point at the latest attempt when the
        // host quotes and reserves. Ordinary history can open older jobs.
        if (latestOnly) requireValue(db.prepare('SELECT id FROM jobs WHERE model=? AND version=? ORDER BY seq DESC LIMIT 1')
          .get(row.model,row.version)?.id===id,'A newer slice exists. Return to Models to compare the results.',409);
        return row;
      });
    },
    // Read the most recent attempt per model version, including failures.
    // Never open the queue, Bambu Studio or a result BLOB to draw a card.
    latest() {
      return run('read',db=>{
        const rows=[];
        if (db) for (const entry of db.prepare('SELECT * FROM jobs WHERE seq IN '+
            '(SELECT max(seq) FROM jobs GROUP BY model,version)').iterate()) {
          const {id,model,version,sourceHash,status,sha256,settings,warnings,info}=job(entry);
          rows.push({id,model,version,sourceHash,status,sha256,warnings:warnings.length,
            printer:settings.machine?.replace(/^Bambu Lab /,'').replace(/ nozzle$/,' mm'),
            material:settings.filament?.split(' @')[0],grams:info?.grams,seconds:info?.seconds});
        }
        return rows;
      });
    },
    // A display-only split against the immediately preceding completed
    // slice of this version. Never feed estimates back into print admission.
    detail(id) {
      idOf(id);
      return run('read',db=>{
        const row=get(db,id);
        const usable=j=>j.status==='completed' && Array.isArray(j.warnings) && !j.warnings.length &&
          !j.info?.progressTotal && Number.isSafeInteger(j.info?.seconds) && j.info.seconds>0 &&
          Number.isFinite(j.info.grams) && j.info.grams>0;
        if (!usable(row)) return row;
        const prior=db.prepare(`SELECT * FROM jobs WHERE model=? AND version=? AND status='completed'
          AND seq<(SELECT seq FROM jobs WHERE id=?) ORDER BY seq DESC LIMIT 1`).get(row.model,row.version,id);
        if (!prior) return row;
        let last;
        try { last=job(prior); }
        catch { return row; } // A damaged earlier entry cannot hide this result.
        const sameSetup=['edition','machine','filament','plate','copies','scale'];
        if (usable(last) && last.engine===row.engine && last.sourceHash===row.sourceHash &&
            JSON.stringify(row.settings)!==prior.settings && sameSetup.every(k=>row.settings?.[k]!=null && row.settings[k]===last.settings?.[k])) {
          row.previousEstimate={seconds:last.info.seconds,grams:last.info.grams};
        }
        return row;
      });
    },
    claim() {
      return run('write',db=>{
        if (!db || db.prepare("SELECT 1 FROM jobs WHERE status='running'").get()) return null;
        const next=db.prepare("SELECT id FROM jobs WHERE status='queued' ORDER BY seq LIMIT 1").get();
        if (!next) return null;
        db.prepare("UPDATE jobs SET status='running',started=? WHERE id=?").run(Date.now(),next.id);
        return get(db,next.id);
      });
    },
    cancel(id) { return finish(id,'cancelled','Slicing cancelled.'); },
    fail(id,message) { return finish(id,'failed',label(message,512)); },
    complete(id,input) {
      idOf(id);
      const {data,info,warnings}=preparedResults(input);
      const hashes={archive:digest(data.archive),geometry:digest(data.geometry),layers:digest(data.layers)};
      return run('write',db=>{
        requireValue(get(db,id).status==='running',terminal,409);
        const save=db.prepare('INSERT INTO results VALUES(?,?,?)');
        for (const [kind,bytes] of Object.entries(data)) save.run(id,kind,bytes);
        db.prepare(`UPDATE jobs SET status='completed',finished=?,info=?,warnings=?,bytes=?,sha256=?,
          geometryHash=?,layersHash=? WHERE id=?`).run(Date.now(),info,warnings,data.archive.byteLength,
          hashes.archive,hashes.geometry,hashes.layers,id);
        return get(db,id);
      });
    },
    result(id,kind) {
      idOf(id);
      requireValue(['archive','geometry','layers'].includes(kind));
      return run('read',db=>{
        const record=db?.prepare('SELECT * FROM jobs WHERE id=?').get(id);
        const current=job(record);
        requireValue(current.status==='completed','This job does not have a completed slice.',409);
        const expected=kind==='archive'?record.sha256:kind==='layers'?record.layersHash:record.geometryHash;
        const row=db.prepare('SELECT data FROM results WHERE job=? AND kind=?').get(id,kind);
        if (!row || !row.data.length || row.data.length>maxBytes || expected!==digest(row.data) ||
            (kind==='archive' && row.data.length!==current.bytes))
          throw new LibraryError('The saved slice failed verification. Keep the original and slice again.',503);
        return kind==='layers'?JSON.parse(new TextDecoder().decode(row.data)):row.data;
      });
    },
    interrupt() {
      return run('write',db=>db?.prepare(`UPDATE jobs SET status='interrupted',finished=?,message=? WHERE ${active}`)
        .run(Date.now(),'Slicing stopped. Queue a new job to try again.').changes ?? 0);
    }
  };
}

// Hold one OS-backed SQLite lock across asynchronous Studio calls. It has no
// data and is automatically released by the OS if the owning process exits.
// A second service must never "recover" a first service's active queue.
export function sliceSession(directory,writing) {
  try {
    const folder=stat(directory);
    if (!isAbsolute(directory) || !folder?.isDirectory() || !privateMode(folder)) throw Error();
    if (!writing && !stat(join(directory,'slices.sqlite'))) return null;
    const path=join(directory,'.slices.lock');
    if (!stat(path)) {
      try { closeSync(openSync(path,'wx',0o600)); }
      catch (e) { if (e.code!=='EEXIST') throw e; }
    }
    const check=stat(path);
    if (!check?.isFile() || !privateMode(check) || check.nlink!==1n || check.size ||
        sidecars.some(s=>stat(path+s))) throw Error();
    let db;
    try {
      db=new DatabaseSync(path);
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
      return ()=>db.close();
    } catch (e) {
      db?.close();
      if ((e.errcode & 255)===5) throw new LibraryError('Another Print Circuit service owns this queue. Open that copy to continue.',409);
      throw e;
    }
  } catch (e) {
    if (e instanceof LibraryError) throw e;
    throw new LibraryError(unavailable,503);
  }
}
