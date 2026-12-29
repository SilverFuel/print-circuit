// Build from a ZIP or checkout using tools already on this Windows PC.
// No network downloads, printer connections or Studio configuration reads.
import {existsSync, statSync} from 'node:fs';
import {copyArtwork} from './artwork.mjs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const compiler = join(process.env.WINDIR || 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');

function build() {
  const exe = join(root, 'Printroom.exe');
  const inputs = ['Printroom.cs','Printroom.ico'].map(name => join(root,'launcher',name));
  if (existsSync(exe) && !process.argv.includes('--rebuild') &&
      inputs.every(file => statSync(file).mtimeMs <= statSync(exe).mtimeMs)) return;
  if (!existsSync(compiler)) throw Error('The 64-bit Windows .NET Framework compiler is missing.');
  const result = spawnSync(compiler, [
    '/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',
    '/reference:System.Windows.Forms.dll','/win32icon:'+inputs[1],
    '/out:Printroom.exe',inputs[0]
  ], {cwd:root, stdio:'inherit', windowsHide:true});
  if (result.status !== 0) throw Error('Could not build the launcher. Extract all files to a folder you can write to.');
}

try {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Install Node.js 24 LTS or newer and try again.');
  build();
  try { copyArtwork(); } catch { console.warn('Using the built-in printer picture.'); }
} catch (error) {
  console.error('Print Circuit setup failed.', error.message);
  process.exitCode = 1;
}
