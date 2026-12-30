// Mac document opening only. No network API, control URI, shell, Studio
// plugin, printer argument or automation of the vendor's confirmation dialog.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {dirname,isAbsolute,join} from 'node:path';
import {promisify} from 'node:util';
import {installedStudio} from './slice-profiles.mjs';
import {studioPaths} from './studio.mjs';
import {LibraryError,requireValue} from './model-errors.mjs';

const signature='-R=anchor apple generic and identifier "com.bambulab.bambu-studio" and certificate leaf[subject.OU] = "T3UBR9Y3B2"';
const verifyError='Could not verify the installed Bambu Studio app. Check its signature or download the approved plate for manual review.';
const options={shell:false,timeout:15000,killSignal:'SIGKILL',maxBuffer:16384,cwd:'/',
  env:{HOME:homedir(),TMPDIR:tmpdir(),PATH:'/usr/bin:/bin'}};
// Bound readback memory and yield to monitoring between chunks, including
// when a host reconciles a large, older Studio document.
export function sameDocument(a,b) {
  return a.isFile() && b?.isFile() && a.nlink===1 && b.nlink===1 &&
    a.dev===b.dev && a.ino===b.ino && a.size===b.size &&
    a.ctimeMs===b.ctimeMs && a.mtimeMs===b.mtimeMs;
}

export async function matchesPlate(handle,info,sha256) {
  if (info.size<=0 || info.size>64*1024*1024 || !sameDocument(info,await handle.stat())) return false;
  const buffer=Buffer.alloc(Math.min(info.size,256*1024));
  const hash=createHash('sha256');
  let position=0;
  while (position<info.size) {
    const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,info.size-position),position);
    if (!bytesRead) return false;
    hash.update(buffer.subarray(0,bytesRead));
    position+=bytesRead;
  }
  return hash.digest('hex')===sha256 && sameDocument(info,await handle.stat());
}

function bundle(installation) {
  if (process.platform!=='darwin' || !installation?.manifest) return;
  const known=installedStudio(studioPaths().resources);
  if (!known || installation.executable!==known.executable || installation.resources!==known.resources ||
      installation.manifest!==known.manifest) return;
  const path=dirname(dirname(known.manifest));
  try {
    if (!isAbsolute(path) || realpathSync(path)!==path || realpathSync(known.executable)!==known.executable ||
        !lstatSync(path).isDirectory() || !lstatSync(known.executable).isFile()) return;
    return path;
  } catch { return; }
}

export function studioHandoff(installation,run=promisify(execFile)) {
  return {
    available:()=>!!bundle(installation),
    async verify() {
      const app=bundle(installation);
      requireValue(app,verifyError,409);
      try { await run('/usr/bin/codesign',['--verify','--strict',signature,app],options); }
      catch { throw new LibraryError(verifyError,409); }
      return app;
    },
    async open(app,path) {
      requireValue(app && app===bundle(installation) && isAbsolute(path) &&
        /^Plate-[a-f0-9-]{36}\.gcode\.3mf$/.test(path.slice(path.lastIndexOf('/')+1)),verifyError,409);
      await run('/usr/bin/open',['-a',app,path],options);
    }
  };
}

// Called only after the durable claim. A provisional file or an ambiguous
// command outcome leaves the hold intact for explicit host reconciliation.
export async function stagePlate(path,bytes,sha256) {
  const handle=await open(path,'wx+',0o400);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
    const info=await handle.stat();
    requireValue(info.size===bytes.byteLength && await matchesPlate(handle,info,sha256) &&
      sameDocument(info,lstatSync(path)),'Could not verify the local handoff copy.',503);
  } finally { await handle.close(); }
}
