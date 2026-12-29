// Build from a ZIP or checkout using tools already on this Windows PC.
// No network downloads, printer connections or Studio configuration reads.
import {copyFileSync, existsSync, mkdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const compiler = join(process.env.WINDIR || 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const artwork = join(process.env.ProgramFiles || 'C:/Program Files', 'Bambu Studio/resources/images');
const images = join(root, 'public/images');
const models = {
  'A1-mini':'n1', A1:'n2s', A2L:'N9', H2C:'o1c', H2D:'h2d', 'H2D-Pro':'o1e',
  H2S:'o1s', H3C:'N10', P1P:'p1p', P1S:'p1s', P2S:'N7', P3C:'N11',
  X1:'', X1C:'x1c', X1E:'x1e', X2D:'N6'
};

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

function copyArtwork() {
  if (!existsSync(artwork)) return;
  mkdirSync(images, {recursive:true});
  for (const [name,model] of Object.entries(models)) {
    const target = join(images, name+'.png');
    const filename = name === 'A2L' ? 'printer_preview_N9.png' :
      name === 'X1' ? 'printer_thumbnail_png.png' : 'printer_thumbnail_'+model+'_png.png';
    const src = join(artwork, filename);
    if (!existsSync(target) && existsSync(src)) copyFileSync(src,target);
  }
}

try {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Install Node.js 24 LTS or newer and try again.');
  build();
  try { copyArtwork(); } catch { console.warn('Using the built-in printer picture.'); }
} catch (error) {
  console.error('Print Circuit setup failed.', error.message);
  process.exitCode = 1;
}
