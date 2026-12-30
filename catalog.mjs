// Owner library. This module runs on the model worker, never on a printer
// callback. IDs come from the original store. Client strings never form SQL.
import {accessLibrary,catalogInstalled as installed,formatOf} from './models.mjs';
import {LibraryError,fields,requireValue} from './model-errors.mjs';
import query from './public/model-query.js';
import {derive} from './model-import.mjs';

const conflict = 'This model changed in another window. Reopen it before saving.';
const missing = 'This model or version is unavailable. Refresh the library.';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const validID = id => requireValue(typeof id === 'string' && uuid.test(id));
const positive = n => requireValue(Number.isSafeInteger(n) && n > 0);
const asJSON = value => JSON.stringify(value);

function text(value, limit, multiline = false) {
  requireValue(typeof value === 'string' && value.isWellFormed() && value.length <= limit &&
    !/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value) &&
    (multiline || !value.includes('\n')), 'Shorten the text or remove unsupported characters.');
  const result = value.trim().normalize('NFC');
  requireValue(result.length <= limit,'Shorten the text and try again.');
  return result;
}
function folderName(value) {
  const name = text(value,160);
  if (!name) return '';
  const parts = name.split('/').map(s => s.trim());
  requireValue(parts.length <= 6 && parts.every(part => part && part.length <= 64 &&
    !/^(?:\.|\.\.)$|[\\:*?"<>|]/.test(part)), 'Use up to six folder names separated by / and leave out paths or empty names.');
  return parts.join('/');
}
function edits(input) {
  const limits = {title:120,category:64,description:2400,setup:400};
  fields(input,[...Object.keys(limits),'favorite','archived','folder','tags']);
  requireValue(Object.keys(input).length);
  const out = {};
  for (const [k,v] of Object.entries(input)) {
    if (k === 'tags') {
      requireValue(Array.isArray(v) && v.length <= 16, 'Choose up to 16 tags.');
      const tags = v.map(t=>text(t,32));
      requireValue(tags.every(t=>t && !t.includes(',')), 'Separate tags with commas. Use up to 32 characters per tag.');
      out.tags = [...new Map(tags.map(t=>[t.toLowerCase(),t])).values()];
    } else if (k === 'folder') out.folder = folderName(v);
    else if (k === 'favorite' || k === 'archived') {
      requireValue(typeof v === 'boolean');
      out[k] = v;
    } else out[k] = text(v,limits[k],k==='description'||k==='setup');
  }
  requireValue(out.title !== '', 'Enter a model name.');
  return out;
}
function options(data) {
  fields(data,['q','category','folder','tag','format','sort','view','offset']);
  const o = {};
  for (const [k,n] of Object.entries({q:160,category:64,folder:160,tag:32,format:12,sort:10,view:12}))
    if (k in data) o[k] = text(data[k],n);
  requireValue(['all','favorites','archive','unfiled'].includes(o.view ?? 'all') &&
    ['recent','name','added','size'].includes(o.sort ?? 'recent') &&
    ['','stl','3mf','gcode','gcode.3mf','obj','step'].includes(o.format ?? ''));
  o.offset = data.offset ?? 0;
  requireValue(Number.isSafeInteger(o.offset) && o.offset >= 0 && o.offset % 24 === 0);
  return o;
}

// The Phase 1 application ID, user_version and immutable originals are
// untouched. Install catalog tables atomically on the first explicit write.
function ensureCatalog(db) {
  if (!installed(db)) db.exec(`
    CREATE TABLE model_catalog (
      id INTEGER PRIMARY KEY CHECK(id=1),
      version INTEGER NOT NULL
    ) STRICT;
    INSERT INTO model_catalog VALUES(1,1);
    CREATE TABLE model_items (
      id TEXT PRIMARY KEY REFERENCES originals(id),
      title TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      setup TEXT NOT NULL DEFAULT '',
      favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
      created INTEGER NOT NULL,
      modified INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
      version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
    ) STRICT;
    CREATE TABLE model_versions (
      model TEXT NOT NULL REFERENCES model_items(id),
      version INTEGER NOT NULL CHECK(version>0),
      original TEXT NOT NULL REFERENCES originals(id),
      saved INTEGER NOT NULL,
      note TEXT NOT NULL,
      restored INTEGER,
      PRIMARY KEY (model,version)
    ) STRICT;
    CREATE INDEX model_originals ON model_versions(original);
    CREATE TABLE model_views (
      original TEXT NOT NULL REFERENCES originals(id),
      part INTEGER NOT NULL,
      info TEXT NOT NULL,
      geometry BLOB NOT NULL,
      thumbnail BLOB,
      tone INTEGER NOT NULL,
      PRIMARY KEY (original,part)
    ) STRICT;
  `);
  // A Phase 1 repository may also have been written since the last rollback.
  // Adopt its unattached originals without loading, reformatting or running them.
  for (const row of db.prepare(unlinked).all()) attach(db,row,'','');
}
const unlinked = 'SELECT id,name,format,bytes,saved_at FROM originals o WHERE NOT EXISTS '+
  '(SELECT 1 FROM model_versions v WHERE v.original=o.id)';
function titleFor(row) {
  const base = row.name.slice(0, row.format === 'gcode.3mf' ? -10 : row.name.lastIndexOf('.'));
  return base.trim().normalize('NFC').slice(0,120).replace(/[\ud800-\udbff]$/,'').trim() || 'Untitled model';
}
function legacy(row) {
  return {id:row.id,title:titleFor(row),category:'',tags:[],folder:'',description:'',setup:'',favorite:false,
    archived:false,created:row.saved_at,modified:row.saved_at,revision:1,version:1,format:row.format,
    name:row.name,bytes:row.bytes,tone:null};
}
function attach(db,row,folder,note) {
  db.prepare('INSERT INTO model_items (id,title,folder,created,modified) VALUES(?,?,?,?,?)')
    .run(row.id,titleFor(row),folder,row.saved_at,row.saved_at);
  db.prepare('INSERT INTO model_versions VALUES(?,1,?,?,?,NULL)').run(row.id,row.id,row.saved_at,note);
}
function plain(row) {
  return {...row,tags:JSON.parse(row.tags),archived:!!row.archived,favorite:!!row.favorite};
}
function* cards(db,searching) {
  if (!installed(db)) {
    for (const row of db.prepare('SELECT id,name,format,bytes,saved_at FROM originals').iterate()) yield legacy(row);
    return;
  }
  // Only search stored display metadata. Never scan source files, toolpath
  // coordinates or thumbnail bytes to answer a text query.
  const history = searching ? `,
    (SELECT group_concat(f.name||' '||h.note,' ') FROM model_versions h
       JOIN originals f ON h.original=f.id WHERE h.model=i.id) || ' ' ||
    coalesce((SELECT group_concat(coalesce(info->>'printer','')||' '||coalesce(info->>'material','')||
       ' '||coalesce(info->>'process',''),' ') FROM model_views
       WHERE original IN (SELECT original FROM model_versions WHERE model=i.id)), '') AS history` : '';
  for (const row of db.prepare('SELECT i.*,o.name,o.bytes,o.format,p.tone'+history+
    ' FROM model_items i JOIN model_versions v ON v.model=i.id AND v.version=i.version'+
    ' JOIN originals o ON o.id=v.original LEFT JOIN model_views p ON p.original=o.id AND p.part=0').iterate())
    yield plain(row);
  for (const row of db.prepare(unlinked).iterate()) yield legacy(row);
}
function getItem(db,id) {
  const known = installed(db);
  if (known) {
    const row = db.prepare('SELECT * FROM model_items WHERE id=?').get(id);
    if (row) return plain(row);
  }
  const row = db.prepare(known ? unlinked+' AND o.id=?' :
    'SELECT id,name,format,bytes,saved_at FROM originals WHERE id=?').get(id);
  requireValue(row,missing,404);
  return legacy(row);
}
function history(db,item) {
  const known = installed(db);
  if (!known || item.tone === null) {
    const row = db.prepare('SELECT name,bytes,format,sha256,saved_at AS saved FROM originals WHERE id=?').get(item.id);
    return [{...row,version:1,note:'',restored:null,views:[],tone:null}];
  }
  const views = db.prepare('SELECT info,tone FROM model_views WHERE original=? ORDER BY part');
  return db.prepare('SELECT v.version,v.original,v.saved,v.note,v.restored,o.name,o.bytes,o.format,o.sha256 '+
    'FROM model_versions v JOIN originals o ON o.id=v.original WHERE v.model=? ORDER BY v.version DESC')
    .all(item.id).map(({original,...version})=>{
      const rows=views.all(original);
      return {...version,views:rows.map(row=>JSON.parse(row.info)),tone:rows[0]?.tone ?? null};
    });
}
function originalFor(db,id,version) {
  positive(version);
  const known = installed(db);
  const row = known && db.prepare('SELECT original FROM model_versions WHERE model=? AND version=?').get(id,version);
  if (row) return row.original;
  requireValue(version === 1 && getItem(db,id).tone === null,missing,404);
  return id;
}
function current(db,id,revision) {
  validID(id);
  positive(revision);
  const item = getItem(db,id);
  requireValue(item.revision === revision,conflict,409);
  return item;
}
function write(directory,action) {
  return accessLibrary(directory,true,(db,originals)=>{
    db.exec('BEGIN IMMEDIATE');
    try {
      ensureCatalog(db);
      const result = action(db,originals);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
}

function appendVersion(db,item,original,note,restored = null) {
  requireValue(!item.archived,'Move this model out of the archive before changing its versions.',409);
  const version = item.version + 1, now = Date.now();
  db.prepare('INSERT INTO model_versions VALUES(?,?,?,?,?,?)').run(item.id,version,original,now,note,restored);
  db.prepare('UPDATE model_items SET version=?,revision=revision+1,modified=? WHERE id=?').run(version,now,item.id);
  return {id:item.id,version};
}
function saveViews(db,original,views) {
  const save = db.prepare('INSERT INTO model_views VALUES(?,?,?,?,?,?)');
  views.forEach(({info,geometry,thumbnail,tone},index)=>{
    save.run(original,index,asJSON(info),Buffer.from(geometry.buffer,geometry.byteOffset,geometry.byteLength),thumbnail ?? null,tone);
  });
}
function match(db,id) {
  const prior = installed(db) && db.prepare('SELECT v.model AS id,v.version,i.title,i.archived FROM model_versions v '+
    'JOIN model_items i ON i.id=v.model WHERE original=? ORDER BY v.version DESC LIMIT 1').get(id);
  if (prior) return {...prior,archived:!!prior.archived,duplicate:true};
  const original = getItem(db,id);
  return {id,version:1,title:original.title,archived:false,duplicate:true};
}
function importFile(directory,data,bytes) {
  fields(data,['name','id','revision','folder','note']);
  let format;
  try { format = formatOf(data.name); }
  catch { throw new LibraryError('Use a plain filename ending in .stl, .3mf, .step, .stp, .obj, .gcode or .gcode.3mf.'); }
  requireValue(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= 64*1024*1024,
    'Choose a nonempty file up to 64 MiB.',413);
  const note = text(data.note ?? '',240);
  const folder = folderName(data.folder ?? '');
  if ('id' in data) {
    validID(data.id);
    positive(data.revision);
    requireValue(!folder);
  } else requireValue(!('revision' in data));
  // Parse before taking any write lock. A failed preview cannot leave an
  // incomplete model or a new current version behind.
  const duplicate = accessLibrary(directory,false,(db,originals)=>{
    installed(db);
    if (data.id) current(db,data.id,data.revision);
    const id = originals.find(bytes);
    return id && match(db,id);
  });
  if (duplicate) return duplicate;
  const views = derive(format,bytes);
  return write(directory,(db,originals)=>{
    const item = data.id && current(db,data.id,data.revision);
    const {id,duplicate} = originals.save(data.name,bytes);
    if (duplicate) return match(db,id);
    saveViews(db,id,views);
    if (item) return appendVersion(db,item,id,note);
    const row = db.prepare('SELECT id,name,format,saved_at FROM originals WHERE id=?').get(id);
    attach(db,row,folder,note);
    return {id,version:1};
  });
}

function update(db,target,changes) {
  const item = {...current(db,target.id,target.revision),...changes};
  db.prepare('UPDATE model_items SET title=?,folder=?,category=?,tags=?,description=?,setup=?,favorite=?,archived=?,'+
    'modified=?,revision=revision+1 WHERE id=?').run(item.title,item.folder,item.category,asJSON(item.tags),
    item.description,item.setup,Number(item.favorite),Number(item.archived),Date.now(),item.id);
  return {id:item.id,revision:item.revision+1};
}
// Organize a selection in one transaction. A stale model, repeated ID or
// overlong merged tag list rolls back every change in the selection.
function organize(directory,data) {
  fields(data,['items','changes']);
  requireValue(Array.isArray(data.items) && data.items.length && data.items.length<=100,
    'Choose between 1 and 100 models.');
  fields(data.changes,['tags','folder','category','favorite']);
  const changes = edits(data.changes);
  requireValue(Object.keys(changes).length===1);
  if (changes.tags) requireValue(changes.tags.length,'Enter at least one tag.');
  return write(directory,db=>{
    const seen = new Set();
    for (const target of data.items) {
      fields(target,['id','revision']);
      requireValue(!seen.has(target.id));
      seen.add(target.id);
      let delta = changes;
      if (changes.tags) {
        const prior=current(db,target.id,target.revision);
        const merged=new Map([...prior.tags,...changes.tags].map(tag=>[tag.toLowerCase(),tag]));
        delta=edits({tags:[...merged.values()]});
      }
      update(db,target,delta);
    }
    return {updated:seen.size};
  });
}

export function catalogOperation(directory,op,data,bytes) {
  if (op === 'organize') return organize(directory,data);
  if (op === 'import') return importFile(directory,data,bytes);
  if (op === 'list') {
    const filters = options(data);
    return accessLibrary(directory,false,db=>query.search(cards(db,!!filters.q),filters));
  }
  fields(data,['id','version','part','revision','changes']);
  validID(data.id);
  if (op === 'edit') {
    fields(data,['id','revision','changes']);
    const changes = edits(data.changes);
    return write(directory,db=>update(db,data,changes));
  }
  if (op === 'restore') {
    fields(data,['id','revision','version']);
    return write(directory,(db,originals)=>{
      const item = current(db,data.id,data.revision);
      requireValue(data.version < item.version,'Choose an earlier version to restore.');
      const original = originalFor(db,data.id,data.version);
      requireValue(originals.read(original),missing,404);
      return appendVersion(db,item,original,'',data.version);
    });
  }
  if (op === 'index') {
    fields(data,['id','revision','version']);
    const {format,content} = accessLibrary(directory,false,(db,originals)=>{
      current(db,data.id,data.revision);
      return originals.read(originalFor(db,data.id,data.version));
    });
    const views = derive(format,content);
    return write(directory,db=>{
      current(db,data.id,data.revision);
      const original = originalFor(db,data.id,data.version);
      db.prepare('DELETE FROM model_views WHERE original=?').run(original);
      saveViews(db,original,views);
      db.prepare('UPDATE model_items SET revision=revision+1 WHERE id=?').run(data.id);
      return {id:data.id,version:data.version};
    });
  }
  return accessLibrary(directory,false,(db,originals)=>{
    if (op === 'detail') {
      fields(data,['id']);
      const item = getItem(db,data.id);
      return {...item,versions:history(db,item)};
    }
    fields(data,op === 'preview' ? ['id','version','part'] : ['id','version']);
    const original = originalFor(db,data.id,data.version);
    if (op === 'download') {
      const row = originals.read(original);
      requireValue(row,missing,404);
      return {binary:row.content,filename:row.name};
    }
    requireValue(op === 'thumbnail' || op === 'preview');
    const part = data.part ?? 0;
    requireValue(Number.isSafeInteger(part) && part >= 0 && part < 100);
    requireValue(installed(db),'Generate the missing preview from the original.',404);
    const sql = op === 'thumbnail' ? 'SELECT thumbnail AS data FROM model_views WHERE original=? AND part=?' :
      'SELECT geometry AS data FROM model_views WHERE original=? AND part=?';
    const row = db.prepare(sql).get(original,part);
    requireValue(row?.data?.length,'Generate the missing preview from the original.',404);
    return {binary:row.data};
  });
}
