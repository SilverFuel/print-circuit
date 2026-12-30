// Private host storage. Only the service chooses the path. The catalog worker
// handles user files, independently of the monitoring state and snapshots.
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, unlinkSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const application = 0x50434d4c; // PCML
const schema = 1;
const formats = ['stl', '3mf', 'step', 'obj', 'gcode', 'gcode.3mf'];
const maxBytes = 64 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function formatOf(name) {
  if (typeof name !== 'string' || name !== name.trim() || !name.isWellFormed() ||
      Buffer.byteLength(name) > 255 || /[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/u.test(name) ||
      /^(?:\.|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\.)/i.test(name)) throw Error('Invalid original name');
  const lower = name.toLowerCase();
  const format = lower.endsWith('.gcode.3mf') ? 'gcode.3mf' : lower.split('.').at(-1);
  if (lower.endsWith('.stp')) return 'step';
  if (!lower.includes('.') || !formats.includes(format)) throw Error('Unknown model format');
  return format;
}

// One private file makes originals and their metadata atomic, including when
// storage runs out. Format is an extension classification, never proof of safety.
function initialize(db) {
  db.exec(`
    BEGIN IMMEDIATE;
    PRAGMA application_id = ${application};
    PRAGMA user_version = ${schema};
    CREATE TABLE library (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      checked_at INTEGER
    ) STRICT;
    INSERT INTO library VALUES (1, NULL);
    CREATE TABLE originals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      format TEXT NOT NULL CHECK (format IN ('${formats.join("','")}')),
      bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND ${maxBytes} AND bytes = length(content)),
      sha256 TEXT NOT NULL UNIQUE CHECK (length(sha256) = 64),
      saved_at INTEGER NOT NULL,
      content BLOB NOT NULL
    ) STRICT;
    CREATE INDEX original_counts ON originals(format, bytes);
    COMMIT;
  `);
}

// Explicitly recognize the two supported layouts. A future release could
// add columns without changing the set of tables. Never adopt those fields
// as catalog data or write into an unfamiliar layout.
const columns = {
  library:'id checked_at',
  originals:'id name format bytes sha256 saved_at content',
  model_catalog:'id version',
  model_items:'id title folder category tags description setup favorite archived created modified revision version',
  model_versions:'model version original saved note restored',
  model_views:'original part info geometry thumbnail tone'
};
function verifyColumns(db) {
  const fields = db.prepare('SELECT name FROM pragma_table_xinfo(?) ORDER BY cid');
  const tables = db.prepare("SELECT name,strict FROM pragma_table_list WHERE schema='main' AND name NOT GLOB 'sqlite_*'");
  for (const {name,strict} of tables.all()) {
    if (!strict || !Object.hasOwn(columns,name) || fields.all(name).map(row=>row.name).join(' ') !== columns[name])
      throw Error('Unknown library table layout');
  }
}

// Reject partial or future catalog migrations for every connection, even
// the temporary Phase 1 probe. An unrecognized catalog stays untouched.
export function catalogInstalled(db) {
  const tables = db.prepare("SELECT type,name FROM sqlite_schema WHERE type IN ('table','view','trigger') " +
    "AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
  const match = names => tables.length === names.length &&
    tables.every((t,i)=>t.type === 'table' && t.name === names[i]);
  if (match(['library','originals'])) return false;
  if (!match(['library','model_catalog','model_items','model_versions','model_views','originals']) ||
      db.prepare('SELECT version FROM model_catalog WHERE id=1').get()?.version !== 1)
    throw Error('Unknown model catalog');
  return true;
}

const stat = path => lstatSync(path, {throwIfNoEntry:false, bigint:true});
const sidecars = ['-journal', '-shm', '-wal'];
const privateMode = info => process.platform === 'win32' || !(info.mode & 0o077n);
const configure = db => db.exec('PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY');

function createStore(directory, file) {
  // Never expose the final name until the schema transaction has committed.
  // A hard link publishes exclusively on the same filesystem. A competing
  // creator (or an unexpected file) wins without ever being overwritten.
  const staged = join(directory, '.creating-' + randomUUID() + '.sqlite');
  closeSync(openSync(staged, 'wx', 0o600));
  try {
    const db = new DatabaseSync(staged);
    try { configure(db); initialize(db); } finally { db.close(); }
    if (sidecars.some(suffix => stat(file + suffix))) throw Error('Unexpected recovery file');
    linkSync(staged, file);
  } finally { unlinkSync(staged); }
}

function stagedAlias(directory, file, info) {
  // A process can stop between link and unlink. Recognize only the exact
  // second name of a pristine, fully initialized store. Keep every unrelated
  // hard link, unknown schema and nonempty library blocked.
  if (info.nlink !== 2n || !info.ino || sidecars.some(suffix => stat(file + suffix))) return;
  for (const name of readdirSync(directory)) {
    if (!/^\.creating-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.sqlite$/.test(name)) continue;
    const alias = join(directory,name), candidate = stat(alias);
    if (!candidate?.isFile() || candidate.ino !== info.ino || candidate.dev !== info.dev) continue;
    const db = new DatabaseSync(file, {readOnly:true});
    try {
      configure(db);
      verifyColumns(db);
      if (db.prepare('PRAGMA application_id').get().application_id === application &&
          db.prepare('PRAGMA user_version').get().user_version === schema && !catalogInstalled(db) &&
          db.prepare('SELECT checked_at FROM library WHERE id=1').get()?.checked_at === null &&
          !db.prepare('SELECT 1 FROM originals LIMIT 1').get()) return alias;
    } finally { db.close(); }
  }
}

function open(directory, write, create = write) {
  if (!directory || !isAbsolute(directory)) throw Error('Missing application data directory');
  const file = join(directory, 'library.sqlite');
  if (create) mkdirSync(directory, {recursive:true, mode:0o700});
  const folder = stat(directory);
  if (!folder) return null;
  if (!folder.isDirectory() || !privateMode(folder))
    throw Error('Expected a private Models folder');
  const existing = stat(file);
  for (const suffix of sidecars) {
    const info = stat(file + suffix);
    // An incomplete restore cannot be paired with a fresh database.
    if (info && (!existing || !info.isFile() || info.nlink !== 1n || !privateMode(info)))
      throw Error('Unexpected Models file');
  }
  if (!existing) {
    if (!create) return null;
    createStore(directory,file);
    return open(directory,write,false);
  }
  if (!existing.isFile() || !privateMode(existing)) throw Error('Unexpected Models file');
  if (existing.nlink !== 1n) {
    const alias = stagedAlias(directory,file,existing);
    if (!alias) throw Error('Unexpected Models link');
    if (!create) return null;
    unlinkSync(alias);
    return open(directory,write,false);
  }
  const db = new DatabaseSync(file, {readOnly:!write});
  try {
    configure(db);
    if (db.prepare('PRAGMA application_id').get().application_id !== application ||
        db.prepare('PRAGMA user_version').get().user_version !== schema)
      throw Error('Unknown library database');
    catalogInstalled(db);
    verifyColumns(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Internal repository for immutable originals. Keep bounded BLOB work off
// the dashboard's polling path. No update, delete, extraction or execution.
function readOriginal(db, id) {
  const row = db.prepare('SELECT * FROM originals WHERE id = ?').get(id);
  if (!row) return null;
  if (row.bytes !== row.content.length || row.sha256 !== digest(row.content) ||
      formatOf(row.name) !== row.format) throw Error('Original failed verification');
  return row;
}

function saveOriginal(db, name, content) {
  const format = formatOf(name);
  if (!(content instanceof Uint8Array) || !content.length || content.length > maxBytes)
    throw Error('Expected 1 byte to 64 MiB');
  const id = randomUUID(), hash = digest(content);
  const result = db.prepare(`INSERT INTO originals (id, name, format, bytes, sha256, saved_at, content)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sha256) DO NOTHING`)
    .run(id, name, format, content.length, hash, Date.now(), content);
  if (result.changes) return {id, duplicate:false};
  const prior = db.prepare('SELECT id FROM originals WHERE sha256 = ?').get(hash);
  readOriginal(db, prior.id);
  return {id:prior.id, duplicate:true};
}

function summary(db) {
  const rows = db?.prepare('SELECT format, count(*) AS count, sum(bytes) AS bytes FROM originals GROUP BY format').all() ?? [];
  const checkedAt = db ? db.prepare('SELECT checked_at FROM library WHERE id = 1').get().checked_at : null;
  return {ready:!!db, checkedAt, formats:formats.map(format => {
    const row = rows.find(r => r.format === format);
    return {format, count:row?.count ?? 0, bytes:row?.bytes ?? 0};
  })};
}

// The callback is synchronous. Closing after it returns keeps file handles
// short-lived, including when a validation or database operation throws.
export function withModelLibrary(directory, action) {
  const db = open(directory, true);
  try {
    return action({
      saveOriginal:(name, content) => saveOriginal(db, name, content),
      readOriginal:id => readOriginal(db, id),
      summary:() => summary(db)
    });
  } finally { db.close(); }
}

// Catalog operations require the owner's explicit setup. They can attach
// version metadata and derivatives to the same transaction as the bytes.
export function accessLibrary(directory, write, action) {
  const db = open(directory, write, false);
  if (!db) throw Error('Library is not initialized');
  try {
    return action(db, {
      save:(name, content) => saveOriginal(db, name, content),
      read:id => readOriginal(db, id),
      find:content => {
        const row=db.prepare('SELECT id FROM originals WHERE sha256 = ?').get(digest(content));
        if (row) readOriginal(db,row.id);
        return row?.id;
      }
    });
  } finally { db.close(); }
}

// The status endpoint exposes only aggregates and the last successful check.
// A status request never provisions storage. The explicit check exercises
// the actual byte path, rolls it back and commits only a check timestamp.
export function modelStatus(directory, check = false, create = check) {
  if (check) {
    const db = open(directory, true, create);
    if (!db) throw Error('Expected an existing library for recovery');
    try {
      db.exec('BEGIN IMMEDIATE; SAVEPOINT probe');
      const bytes = Buffer.from('# Print Circuit ' + randomUUID() + '\nv 0 0 0\n');
      const {id, duplicate} = saveOriginal(db, 'storage-check.obj', bytes);
      if (duplicate || !bytes.equals(readOriginal(db, id).content)) throw Error('Storage check failed');
      db.exec('ROLLBACK TO probe; RELEASE probe');
      if (readOriginal(db, id)) throw Error('Storage check rollback failed');
      db.prepare('UPDATE library SET checked_at = ? WHERE id = 1').run(Date.now());
      db.exec('COMMIT');
    } finally { db.close(); } // SQLite rolls back an interrupted check.
  }
  const db = open(directory, false);
  try { return summary(db); } finally { db?.close(); }
}
