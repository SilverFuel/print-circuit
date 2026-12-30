// Accept only a newly created one-plate result with the requested settings.
// A successful result.json alone has been observed after a failed export.
import {lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decodeSlice} from './slice-output.mjs';
import {LibraryError,requireValue} from './model-errors.mjs';

const incomplete='Studio did not export one complete plate. Check the model, placement and available disk space.';
const mismatch='The exported settings differ from your request. Review the process and filament in Bambu Studio.';
const MiB=1024*1024;
function read(folder,name,cap) {
  const path=join(folder,name);
  const file=lstatSync(path);
  requireValue(file.isFile() && file.nlink===1 && file.size>0,incomplete,422);
  requireValue(file.size<=cap,'The Studio export exceeds the local size limit. Try a smaller plate.',422);
  const bytes=readFileSync(path);
  requireValue(bytes.length===file.size,incomplete,422);
  return bytes;
}
const near=(value,n,delta)=>Number.isFinite(value) && Math.abs(value-n)<=delta;

export function verifySlice(folder,s,prepared,warnings) {
  try {
    const {copies,size,triangles,model,nozzle}=prepared;
    const report=JSON.parse(read(folder,'result.json',MiB));
    const [plate]=report.sliced_plates;
    requireValue(report.return_code===0 && report.sliced_plates.length===1 && plate.id===1 &&
      plate.triangle_count===triangles*copies && plate.objects.length===copies &&
      plate.objects.every(({triangle_count,bbox})=>triangle_count===triangles && near(bbox.height,size[2],.02) &&
        near(bbox.width,size[0],.02) && near(bbox.depth,size[1],.02) && near(bbox.z,0,.02)) &&
      plate.total_predication>0 && plate.total_predication<=31536000 &&
      plate.filaments.length===1 && plate.filaments[0].total_used_g>0 && plate.filaments[0].total_used_g<=1e6,incomplete,422);
    const archive=read(folder,'result.3mf',64*MiB);
    const {settings:p,info,geometry,layers}=decodeSlice(archive);
    requireValue(p.printer_model===model && p.printer_settings_id===s.machine &&
      p.print_settings_id===s.process && p.filament_settings_id.length===1 && p.filament_settings_id[0]===s.filament &&
      (p.filament_ids===undefined || (Array.isArray(p.filament_ids) && p.filament_ids.length===1 &&
        p.filament_ids[0]===plate.filaments[0].filament_id)) &&
      p.nozzle_diameter.length && p.nozzle_diameter.every(d=>Number(d)===nozzle) && p.curr_bed_type===s.plate &&
      Number(p.layer_height)===s.layerHeight && Number(p.wall_loops)===s.walls && p.sparse_infill_density===s.infill+'%' &&
      p.enable_support===(s.support==='off'?'0':'1') && (s.support==='off' || p.support_type===s.support+'(auto)') &&
      near(report.layer_height,s.layerHeight,.00001) && report.wall_loops===s.walls &&
      report.sparse_infill_density===s.infill,mismatch,422);
    const grams=plate.filaments[0].total_used_g, seconds=plate.total_predication;
    requireValue(Number.isFinite(seconds) && Number.isFinite(grams) &&
      (info.seconds===undefined || near(info.seconds,seconds,1)) &&
      (info.grams===undefined || near(info.grams,grams,.02)),incomplete,422);
    if (info.progressTotal) warnings.push('Studio exported '+layers.length+' layers but its progress markers list '+
      info.progressTotal+'. Inspect the final layer and fine features in Studio.');
    if (plate.warning_message) warnings.push('Studio recorded a plate warning. Inspect placement, supports and material before using the file.');
    return {archive,geometry,layers,warnings,
      info:{...info,seconds:info.seconds??Math.round(seconds),grams:info.grams??grams,
        nozzle,layerHeight:s.layerHeight,layers:layers.length,size,triangles}};
  } catch (e) {
    if (e instanceof LibraryError) throw e;
    throw new LibraryError(incomplete,422);
  }
}
