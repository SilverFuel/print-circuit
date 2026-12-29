// Artwork comes only from this user's local Studio installation.
import {copyFileSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {studioPaths} from '../studio.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const images = join(root, 'public/images');
const models = {
  'A1-mini':'n1', A1:'n2s', A2L:'N9', H2C:'o1c', H2D:'h2d', 'H2D-Pro':'o1e',
  H2S:'o1s', H3C:'N10', P1P:'p1p', P1S:'p1s', P2S:'N7', P3C:'N11',
  X1:'', X1C:'x1c', X1E:'x1e', X2D:'N6'
};

// A Mac app bundle must stay intact. Read only known model pictures directly
// from Studio there. Windows keeps its local copies for offline file previews.
function source(name,resources) {
  const filename = name === 'A2L' ? 'printer_preview_N9.png' :
    name === 'X1' ? 'printer_thumbnail_png.png' : 'printer_thumbnail_'+models[name]+'_png.png';
  return join(resources,'images',filename);
}

export function artworkFile(name,paths=studioPaths()) {
  if (!Object.hasOwn(models,name)) return null;
  return paths.mac ? source(name,paths.resources) : join(images,name+'.png');
}

export function copyArtwork(paths=studioPaths()) {
  if (paths.mac || !existsSync(join(paths.resources,'images'))) return;
  mkdirSync(images, {recursive:true});
  for (const name of Object.keys(models)) {
    const target = artworkFile(name,paths);
    const src = source(name,paths.resources);
    if (!existsSync(target) && existsSync(src)) copyFileSync(src,target);
  }
}
