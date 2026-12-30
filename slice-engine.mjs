// The parent owns the process handle so cancellation and shutdown still work
// while the geometry worker is busy. No shell, inherited credentials or IPC.
import {spawn} from 'node:child_process';
import {join,parse} from 'node:path';
import {LibraryError,requireValue} from './model-errors.mjs';

const stopped='Studio stopped before it could export a complete plate. Check the model, settings and local graphics session.';
const timedOut='Studio exceeded the time limit. Try fewer copies or a simpler mesh.';
const diagnostics='Studio reported an error. Check the mesh, printer and process in Bambu Studio.';

export function studioCommand(folder,copies) {
  requireValue(Number.isInteger(copies) && copies>=1 && copies<=16);
  const args=['--datadir',join(folder,'config'),'--outputdir',folder,'--debug','3',
    '--load-settings','machine.json;process.json','--load-filaments','filament.json',
    '--check-preset','--allow-rotations=0','--arrange','1','--orient','0','--ensure-on-bed'];
  if (copies>1) args.push('--clone-objects',String(copies),'--load-filament-ids','1');
  args.push('--slice','0','--mstpp','180','--mtcpp','1500000','--export-3mf','result.3mf','model.stl');
  const env={HOME:folder,TMPDIR:folder};
  if (process.platform==='win32') {
    const root=process.env.SystemRoot || 'C:\\Windows';
    const drive=parse(folder).root.replace(/\\$/,'');
    Object.assign(env,{SystemRoot:root,WINDIR:root,PATH:join(root,'System32')+';'+root,TEMP:folder,TMP:folder,
      USERPROFILE:folder,HOMEDRIVE:drive,HOMEPATH:folder.slice(drive.length),APPDATA:folder,LOCALAPPDATA:folder});
  } else Object.assign(env,{CFFIXED_USER_HOME:folder,PATH:'/usr/bin:/bin'});
  return {args,options:{cwd:folder,env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']}};
}

// The installed H2C templates contain special selectors that this version's
// own processor flags. Only those exact diagnostics become review warnings.
export function studioLog(known,progress,support) {
  const commands=new Set();
  let warning=false, organic=false, error=false;
  function line(s) {
    if (s.includes('Starting the slicing process')) progress('Slicing layers');
    if (s.includes('Exporting G-code')) progress('Exporting plate');
    if (/\[(?:error|fatal)\]/i.test(s)) {
      const match=/\[error\]\s+\[GCodeProcessor\.cpp:\d+ process_T\] Invalid T command \((T\d+)\)\.\s*$/.exec(s);
      if (match && known.includes(match[1])) commands.add(match[1]);
      else error=true;
    }
    if (/\[warning\]/i.test(s) && !/Current BambuStudio Version|no filament colors found in projects/.test(s)) {
      // Studio also resolves the dormant tree style when supports are off.
      if (/\[SupportParameters\.hpp:\d+ SupportParameters\] tree support default to organic support\s*$/.test(s))
        organic=support==='tree';
      else warning=true;
    }
  }
  function finish() {
    requireValue(!error,diagnostics,422);
    const warnings=[];
    if (commands.size) warnings.push('Review required. Studio flagged '+[...commands].join(', ')+
      ' in its stock H2C routines. Check the export in Bambu Studio. Tool changes and AMS mapping are unverified.');
    if (organic) warnings.push('Studio selected the organic tree support style. Review supports in the exported plate.');
    if (warning) warnings.push('Studio reported a warning. Open the exported plate in Studio and check the toolpaths and settings.');
    return warnings;
  }
  return {line,finish};
}

export async function runStudio({installation,folder,prepared,signal,progress,timeout=240000},launch=spawn) {
  const {args,options}=studioCommand(folder,prepared.copies);
  const log=studioLog(prepared.known,progress,prepared.support);
  signal.throwIfAborted();
  progress('Running Bambu Studio');
  const child=launch(installation.executable,args,options);
  let failure,total=0;
  function stop(message) {
    failure??=message;
    child.kill('SIGKILL');
  }
  const cancel=()=>stop(stopped);
  const timer=setTimeout(()=>stop(timedOut),timeout);
  signal.addEventListener('abort',cancel,{once:true});
  try {
    for (const stream of [child.stdout,child.stderr]) {
      let carry='';
      stream.on('error',cancel);
      stream.on('data',bytes=>{
        if (failure) return;
        total+=bytes.length;
        if (total>8*1024*1024) return stop(diagnostics);
        const lines=(carry+bytes.toString('latin1')).split(/\r?\n/);
        carry=lines.pop();
        if (carry.length>65536) return stop(diagnostics);
        for (const line of lines) log.line(line);
      });
      stream.on('end',()=>{ if (carry) log.line(carry); });
    }
    const code=await new Promise(resolve=>{
      child.once('error',()=>{ failure??='Could not open the installed Studio application. Check its location and permissions.'; });
      child.once('close',resolve);
    });
    if (failure || code!==0) throw new LibraryError(failure || stopped,422);
    return log.finish();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',cancel);
  }
}
