// Artwork comes only from this user's local Studio installation.
import {copyFileSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const images = join(root, 'public/images');
const models = {
  'A1-mini':'n1', A1:'n2s', A2L:'N9', H2C:'o1c', H2D:'h2d', 'H2D-Pro':'o1e',
  H2S:'o1s', H3C:'N10', P1P:'p1p', P1S:'p1s', P2S:'N7', P3C:'N11',
  X1:'', X1C:'x1c', X1E:'x1e', X2D:'N6'
};

export function copyArtwork() {
  const artwork = join(process.env.ProgramFiles || 'C:/Program Files', 'Bambu Studio/resources/images');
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
