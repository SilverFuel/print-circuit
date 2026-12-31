// A clean quit can leave one resume record. Consume it before opening any
// route, so a crash or a failed save cannot bring back a revoked device.
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,
  readFileSync,readdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isOwnerLogin} from './owner-auth.mjs';
import {createDeviceTrust} from './owner-devices.mjs';
import {privatePorts} from './tailscale.mjs';

export const restoreLife=30*24*60*60*1000;
const maxBytes=8192;
const check=value=>{if (!value) throw Error('Private access could not be restored safely.');};
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const keys=['version','hostname','login','node','port','approved','saved','grants'];

function validate(record) {
  check(record && Object.getPrototypeOf(record)===Object.prototype && Object.keys(record).length===keys.length &&
    keys.every(key=>Object.hasOwn(record,key)));
  const {version,hostname,login,node,port,approved,saved,grants}=record;
  check(version===1 && isOwnerLogin(login) && typeof node==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(node) &&
    typeof hostname==='string' && hostname.length<=253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(hostname) && privatePorts.includes(port));
  check(Number.isSafeInteger(approved) && approved>0 && Number.isSafeInteger(saved) &&
    approved<=saved && saved<=Date.now() && saved-approved<restoreLife);
  // Validate P-256 keys and device limits using the same parser as the
  // gateway. Never serialize a session, pending challenge or pairing code.
  check(Array.isArray(grants) && grants.length<=8 && grants.every(item=>item?.expires<=saved+restoreLife));
  return {...record,grants:createDeviceTrust({grants}).grants()};
}

export function ownerRestore(root) {
  check(typeof process.getuid==='function' && isAbsolute(root));
  const uid=process.getuid(),directory=join(root,'access.local'),file=join(directory,'resume.local.json');
  function folder(create=false) {
    if (create) mkdirSync(root,{recursive:true,mode:0o700});
    const parent=stat(root);
    if (!parent && !create) return false;
    check(parent?.isDirectory() && parent.uid===uid && !(parent.mode&0o022));
    if (create && !stat(directory)) mkdirSync(directory,{mode:0o700});
    const d=stat(directory);
    if (!d && !create) return false;
    check(d?.isDirectory() && d.uid===uid && (d.mode&0o777)===0o700);
    return true;
  }
  function syncFolder() {
    const fd=openSync(directory,constants.O_DIRECTORY|constants.O_NOFOLLOW|constants.O_RDONLY);
    try {fsyncSync(fd);} finally {closeSync(fd);}
  }
  function take() {
    if (!folder()) return null;
    const entries=readdirSync(directory);
    if (!entries.length) return null;
    const info=stat(file);
    check(entries.length===1 && info?.isFile() && info.uid===uid && info.nlink===1 &&
      (info.mode&0o777)===0o600 && info.size>0 && info.size<=maxBytes);
    const fd=openSync(file,constants.O_NOFOLLOW|constants.O_RDONLY);
    let data;
    try {
      const opened=fstatSync(fd);
      check(opened.ino===info.ino && opened.dev===info.dev && opened.size===info.size);
      data=readFileSync(fd);
    } finally {closeSync(fd);}
    const record=JSON.parse(data.toString('utf8'));
    check(data.equals(Buffer.from(JSON.stringify(record)+'\n')));
    const snapshot=validate(record);
    const latest=stat(file);
    check(latest?.ino===info.ino && latest.dev===info.dev && latest.nlink===1);
    unlinkSync(file);
    syncFolder();
    return snapshot;
  }
  function prepare() {
    folder(true);
    check(!readdirSync(directory).length);
    syncFolder();
  }
  // Only after the local owner confirms a failed restore. A crash can
  // leave the temporary file, or both names for the same completed write.
  function discard() {
    if (!folder()) return;
    const paths=readdirSync(directory).map(name=>{
      const path=join(directory,name);
      check(path===file || /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/.test(name));
      return path;
    });
    if (!paths.length) return syncFolder();
    check(paths.length===1 || paths.length===2 && paths.includes(file));
    const info=stat(paths[0]);
    const matches=(path,links)=>{
      const entry=stat(path);
      check(entry?.isFile() && entry.uid===uid && (entry.mode&0o777)===0o600 &&
        entry.dev===info.dev && entry.ino===info.ino && entry.nlink===links);
    };
    for (const path of paths) matches(path,paths.length);
    // Remove the resumable name first. A second interruption must never
    // leave only a valid registration for the next launch to consume.
    if (paths[1]===file) paths.reverse();
    for (const [i,path] of paths.entries()) {
      check(folder());
      matches(path,paths.length-i);
      unlinkSync(path);
      syncFolder();
    }
    check(!readdirSync(directory).length);
  }
  function save(plan,approved,grants) {
    const {hostname,login,node,port}=plan;
    const record=validate({version:1,hostname,login,node,port,approved,saved:Date.now(),grants});
    const data=Buffer.from(JSON.stringify(record)+'\n');
    check(data.length<=maxBytes);
    prepare();
    const temp=join(directory,randomUUID()+'.tmp');
    const fd=openSync(temp,'wx',0o600);
    try {
      try {writeFileSync(fd,data);fsyncSync(fd);} finally {closeSync(fd);}
      // Publish only a complete file. Never replace an unexpected entry.
      linkSync(temp,file);
    } finally {unlinkSync(temp);}
    syncFolder();
  }
  return {take,prepare,save,discard};
}
