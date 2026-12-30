// Decode a completed local Studio export only. Never consult the source
// model, open an archive path, execute G-code or expose the settings as info.
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {archive,plateInfo} from './model-3mf.mjs';
import {gcode} from './model-gcode.mjs';
import {decode,finite,number} from './model-geometry.mjs';
import {LibraryError,validFile} from './model-errors.mjs';

const MiB=1024*1024, maxLayers=10000;
const plate='metadata/plate_1.gcode';
const failed='Studio did not produce a complete, verifiable single-plate slice.';

// Verify the preview container without decoding or displaying embedded art.
function checkPreview(png) {
  validFile(png.length>=57 && png.toString('hex',0,8)==='89504e470d0a1a0a');
  let image=false;
  for (let at=8;at+12<=png.length;) {
    const length=png.readUInt32BE(at), type=png.toString('latin1',at+4,at+8);
    const end=at+8+length;
    validFile(end+4<=png.length && crc32(png.subarray(at+4,end))===png.readUInt32BE(end));
    if (at===8) {
      validFile(type==='IHDR' && length===13);
      for (const size of [png.readUInt32BE(16),png.readUInt32BE(20)]) validFile(size>0 && size<=4096);
    } else if (type==='IDAT' && length) image=true;
    else if (type==='IEND') {
      validFile(image && !length && end+4===png.length);
      return;
    }
    at=end+4;
  }
  validFile(false);
}

function checkSettings(settings) {
  const label=value=>typeof value==='string' && value.trim() && value.length<=256 && !/[\x00-\x1f]/.test(value);
  validFile(settings && label(settings.printer_model) && /^Bambu Lab \S/.test(settings.printer_model) &&
    label(settings.printer_settings_id) && label(settings.print_settings_id) &&
    Array.isArray(settings.filament_settings_id) && settings.filament_settings_id.length>0 &&
    settings.filament_settings_id.length<=32 && settings.filament_settings_id.every(label) &&
    ['number','string'].includes(typeof settings.layer_height));
  const height=number(String(settings.layer_height));
  validFile(height>0 && height<=10);
}

// Studio emits several comments for one layer. The next marker closes the
// previous range at its *rendered* segment count, including subdivided arcs.
function layerSelector(hasChecksum,inspectSetting) {
  const layers=[];
  let seenConfig=false;
  let current, total, progressTotal, numbered=0, custom=false, config=false, executable=false, ending=false, ended=false;
  function declare(count,previous) {
    validFile(count>0 && count<=maxLayers && (!previous || previous===count));
    return count;
  }
  function close(end) {
    if (!current) return;
    const z=current.z ?? current.actualZ;
    validFile(finite(z) && z>0 && end>(layers.at(-1)?.end??0));
    layers.push({number:layers.length+1,z,end});
    current=null;
  }
  function begin(end) {
    close(end);
    validFile(layers.length<maxLayers);
    current={};
    custom=false;
  }
  function comment(raw,end) {
    const token=raw.slice(raw.indexOf(';')+1).trim();
    if (token==='CONFIG_BLOCK_START') {
      if (inspectSetting) validFile(!seenConfig && !executable);
      seenConfig=config=true;
      return;
    }
    if (token==='CONFIG_BLOCK_END') {
      if (inspectSetting) validFile(config);
      config=false;
      return;
    }
    if (config) {
      if (inspectSetting) inspectSetting(token);
      return;
    }
    if (token==='EXECUTABLE_BLOCK_START') {
      validFile(!executable && !current && (!inspectSetting || seenConfig));
      executable=true;
      return;
    }
    if (token==='EXECUTABLE_BLOCK_END') { ended=true; return false; }
    if (ending) return;
    const count=/^total layer number\s*:\s*(\d+)$/i.exec(token);
    if (count) total=declare(Number(count[1]),total);
    if (/^(?:CHANGE_LAYER|LAYER_CHANGE)$/i.test(token)) begin(end);
    const ordinal=/^layer num\/total_layer_count\s*:\s*(\d+)\s*\/\s*(\d+)$/i.exec(token);
    if (ordinal) {
      progressTotal=declare(Number(ordinal[2]),progressTotal);
      if (!current || current.actualZ!==undefined) begin(end);
      validFile(!current.numbered && Number(ordinal[1])===layers.length+1 && Number(ordinal[1])<=progressTotal);
      current.numbered=true;
      numbered++;
    }
    if (!current) return;
    const height=/^(?:Z_HEIGHT|Z)\s*:\s*(.*)$/i.exec(token);
    if (height) {
      const z=number(height[1]);
      validFile(z>0 && (current.z===undefined || current.z===z));
      current.z=z;
    }
    if (/^(?:FEATURE|TYPE)\s*:/i.test(token)) custom=/:\s*Custom\b/i.test(token);
    if (/^=*\s*(?:machine[ _]+)?end[ _]+g-?code\b/i.test(token)) ending=true;
    if (/^=*\s*filament[ _]+end[ _]+g-?code\b/i.test(token)) custom=true;
  }
  function extrusion(cmd,start,next) {
    if (!current || ending || custom || config || (cmd===1 && start[0]===next[0] && start[1]===next[1])) return false;
    current.actualZ ??= next[2];
    return true;
  }
  function finish(end) {
    close(end);
    validFile(!config && (!executable || ended) && layers.length && (!total || total===layers.length));
    if (inspectSetting) validFile(executable && total===layers.length && numbered===total);
    // Studio can retain a higher progress denominator when a pointed tip
    // is too small to extrude. Require the final header, every ordinal,
    // the complete executable block and the matching Studio checksum.
    if (progressTotal && progressTotal!==layers.length) {
      validFile(hasChecksum && executable && ended && total===layers.length &&
        numbered===total && progressTotal>total);
      return {layers,progressTotal};
    }
    return {layers};
  }
  return {comment,extrusion,finish};
}

function verified(bytes,inspect) {
  try {
    validFile(bytes instanceof Uint8Array && bytes.byteLength<=64*MiB);
    const pkg=archive(bytes);
    validFile(pkg.files.has(plate));
    for (const name of pkg.files.keys()) {
      const id=/^metadata\/plate_(\d+)[._]/.exec(name);
      validFile((!id || id[1]==='1') && (name===plate || !name.endsWith('.gcode')));
    }
    const settings=JSON.parse(decode(pkg.read('metadata/project_settings.config',4*MiB)));
    checkSettings(settings);
    checkPreview(pkg.read('metadata/plate_1.png',4*MiB));
    const details=plateInfo(pkg,1,inspect?.plate);
    validFile(!details.size || details.has(1));
    const source=pkg.read(plate);
    // Honor Studio's optional member checksum in addition to the ZIP CRC.
    const hasChecksum=pkg.files.has(plate+'.md5');
    if (hasChecksum) {
      const checksum=decode(pkg.read(plate+'.md5',128)).trim().toLowerCase();
      validFile(createHash('md5').update(source).digest('hex')===checksum);
    }
    if (inspect) {
      // A handoff requires the complete Studio format. Never silently
      // ignore a second program appended past the preview's stop marker.
      const marker='; EXECUTABLE_BLOCK_END',end=source.indexOf(marker)+marker.length;
      validFile(hasChecksum && end>=marker.length && source.length-end<=128 &&
        !source.toString('latin1',end).trim());
      inspect.layout(JSON.parse(decode(pkg.read('metadata/plate_1.json',4*MiB))),
        JSON.parse(decode(pkg.read('metadata/filament_sequence.json',4*MiB))));
    }
    const selector=layerSelector(hasChecksum,inspect?.setting);
    const {info:raw,geometry}=gcode(source,1,selector);
    validFile(raw.count>=2 && (raw.dimensions[0]>0 || raw.dimensions[1]>0));
    const {layers,progressTotal}=selector.finish(raw.count);
    const metadata=details.get(1);
    const reported={...metadata?.fallback,...raw,...metadata?.reported};
    // No profile names, G-code comments or user settings enter public info.
    const info={mode:raw.mode,plate:1,count:raw.count,dimensions:raw.dimensions,approximation:raw.approximation};
    if (progressTotal) info.progressTotal=progressTotal;
    for (const field of ['seconds','grams','cost','layerHeight','nozzle'])
      if (Number.isFinite(reported[field])) info[field]=reported[field];
    return {source,view:{settings,info,geometry,layers}};
  } catch {
    // JSON syntax errors and decompression messages may contain private data.
    throw new LibraryError(failed,422);
  }
}

export function decodeSlice(bytes) {
  return verified(bytes).view;
}

// Private worker only. Read the immutable plate and metadata once and
// fingerprint the exact instructions, without returning their backing store.
export function inspectSlice(bytes,inspect) {
  const {source,view}=verified(bytes,inspect);
  return {...view,contentHash:createHash('sha256').update(source).digest('hex')};
}

export function sliceGcode(bytes) {
  // A stored ZIP member can share its backing buffer with private settings.
  // Copy only the verified plate before a worker transfers it to the owner.
  const {source}=verified(bytes);
  const copy=Buffer.alloc(source.length);
  copy.set(source);
  return copy;
}
