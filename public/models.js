// Owner views share a host library. Samples stay offline and in memory.
(() => {
  'use strict';
  const types = {
    stl:['STL','cube'], '3mf':['3MF','layer'], step:['STEP','cube'],
    obj:['OBJ','cube'], gcode:['G-code','nozzle'], 'gcode.3mf':['G-code.3MF','layer']
  };
  function size(bytes) {
    const units=['B','KiB','MiB','GiB','TiB'];
    let i=0;
    while(bytes>=1024 && i<units.length-1){ bytes/=1024; i++; }
    return bytes.toLocaleString(undefined,{maximumFractionDigits:1})+' '+units[i];
  }
  const amount=n=>Number.isSafeInteger(n)&&n>=0;
  function valid(data) {
    return typeof data?.ready==='boolean' && (data.checkedAt===null ||
      amount(data.checkedAt)&&Number.isFinite(new Date(data.checkedAt).getTime())) &&
      Array.isArray(data.formats) && data.formats.length===Object.keys(types).length &&
      data.formats.every((row,i)=>row?.format===Object.keys(types)[i] && amount(row.count) && amount(row.bytes));
  }

  // Layered Print Circuit mark on the build plate. This is an illustration,
  // never a thumbnail derived from an owner's model.
  const plate='<svg class="ml-plate" aria-hidden="true" viewBox="0 0 320 156" fill="none">'+
    '<g stroke="#609989" stroke-width=".8" stroke-opacity=".52">'+
    '<path d="M38 91 160 30 282 91 160 152Z" fill="#224138" fill-opacity=".3"/>'+
    '<path d="M69 76 191 137M99 61 221 122M129 46 251 107M69 107 191 46M99 122 221 61M129 137 251 76"/>'+
    '<path d="M22 91H54M38 83V99M266 91H298M282 83V99M160 4V145" stroke-dasharray="3 3"/></g>'+
    '<path d="m105 91 55-27 55 27-55 28z" fill="#0d1e1b"/>'+
    [0,1,2].map((i)=>'<g transform="translate(0 '+(i*-21)+')">'+
      '<path d="M109 86 160 61 211 86 160 111Z" fill="'+['#296d5c','#379878','#60ebba'][i]+'" stroke="#8bfbd0"/>'+
      '<path d="M109 86 160 111V120L109 95Z" fill="#248268"/>'+
      '<path d="M211 86 160 111V120L211 95Z" fill="#48c69e"/>'+
      '</g>').join('')+
    '<path d="m137 44 23-11 23 11-23 11z" stroke="#bcffe5" stroke-width="1.5"/>'+
    '<path d="M97 39 76 29H53M223 66 244 55H267" stroke="#68a290"/>'+
    '<path d="M52 29h5m206 26h5" stroke="#80f8c9" stroke-width="3"/></svg>';

  const paths={
    storage:'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
    select:'M4 4h16v16H4zM8 12l3 3 5-6',
    star:'m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9Z',
    folder:'M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm0 4h18',
    add:'M12 4v16M4 12h16',upload:'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    download:'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    filter:'M3 7h7m4 0h7M3 17h12m4 0h2M14 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm5 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    archive:'M3 4h18v5H3zM5 9v11h14V9M10 13h4',large:'M4 4h16v16H4zM4 15h16',
    edit:'m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
    restore:'M4 10a8 8 0 1 1 2 8m-3-8h6M3 10V4m9 5v4l3 2'
  };
  const svg=(name,s=18)=>'<svg width="'+s+'" height="'+s+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[name]+'"/></svg>';
  const date=stamp=>new Date(stamp).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  const value=n=>n.toLocaleString(undefined,{maximumFractionDigits:2});
  const count=(n,noun)=>n.toLocaleString()+' '+noun+(n===1?'':'s');
  const accepted='.stl,.3mf,.step,.stp,.obj,.gcode';
  const support='STL, 3MF, STEP, OBJ, G-code and G-code.3MF · Up to 64 MiB per file';
  const defaults={q:'',view:'all',sort:'recent',show:'',offset:0,folder:'',category:'',tag:'',format:''};
  const layouts=[['grid','Grid view','Grid'],['list','List view','List'],['large','Large previews','Large']];
  const cleanup=[['untagged','Missing tags'],['category','Missing category'],['preview','Missing preview'],
    ['versions','Multiple versions']];
  const work=[['repeat','Can repeat'],['next','Needs a step'],['sliced','Latest slice finished'],['jobs','Has a job'],['passed','Last job passed'],
    ['active','Reserved or in progress'],['review','Check job or slice']];
  const runStatus={reserved:'Reserved',printing:'In progress',passed:'Passed',partial:'Partly passed',
    failed:'Failed',cancelled:'Cancelled'};
  const sliceStatus={queued:'Queued',running:'Slicing',completed:'Sliced',failed:'Slice failed',
    cancelled:'Slice cancelled',interrupted:'Slice interrupted'};

  function mount(root,ctx,initial='models') {
    const {esc,icon,mobile=false}=ctx;
    const demo=ctx.sample ? window.CircuitModelSample.create() : null;
    const dialog=root.closest('dialog');
    root.innerHTML='<section class="ml" aria-label="Model library"><p class="ml-connection" role="status"></p>'+
      '<div><p class="ml-result" role="status">Reading storage…</p></div></section>';
    const panel=root.firstElementChild;
    const content=panel.lastElementChild;
    const find=s=>panel.querySelector(s);
    const control=(action,label,cls='',extra='')=>'<button type="button" class="btn '+cls+'" data-ml="'+action+'" '+extra+'>'+label+'</button>';
    const heading=(title,actions='')=>'<div class="ml-head"><h3>'+title+'</h3><div class="ml-actions">'+actions+'</div></div>';
    const back=()=>control('back',icon('arrow')+'Models','link');
    const emptyStatus='<div class="ml-stale" role="status" aria-atomic="true"></div><p class="ml-notice" role="status"></p>';
    const signal=new AbortController();
    let filter={...defaults},advanced=false,foldersOpen=false,layout='grid',display,storage,page,item,version,part=0;
    let requests=new AbortController(),disposeViewer,timer,serial=0,searchID=0,returnY=0,scrollToID='';
    let slicing,busy=0,startSlices=!demo && initial==='slices';
    let startProduction=!demo&&initial?.production;
    let importing=false, pending=[],selecting=false;
    const selected=new Map();
    // Keep at most two pages of compressed covers for back navigation and
    // filtering. The cache is scoped to this open Workshop view.
    const covers=new Map();
    function stop() {
      find('.ml-sheet[open]')?.close();
      slicing?.dispose();
      slicing=null;
      clearTimeout(timer);
      disposeViewer?.();
      disposeViewer=null;
      requests.abort();
      requests=new AbortController();
      serial++;
      searchID++;
    }
    function screen(name,html,scroll=0) {
      stop();
      display=name;
      const scope=!mobile&&!demo&&dialog.querySelector('.scope');
      if (scope) scope.textContent='On this computer';
      panel.classList.remove('ml-selecting');
      content.innerHTML=html;
      ctx.onSection?.(name==='slicing'||name==='production'?'slices':'models');
      dialog.scrollTop=scroll;
    }
    function notify(text,failed=false) {
      const target=find('.ml-notice');
      if (target) {
        target.textContent=text;
        target.classList.toggle('ml-bad',failed);
      }
    }
    function safeMessage(error) {
      return error?.name==='AbortError' ? 'The operation was interrupted. Reopen Models to check saved changes.' :
        error instanceof TypeError ? 'Could not reach the library. Check that Print Circuit is running.' :
        error?.message||'Reopen Models and try again.';
    }
    function call(op,data={},file,requestSignal=requests.signal) {
      if (demo || signal.signal.aborted || !root.isConnected || !ctx.library) throw Error('Open the owner dashboard to use your library.');
      if (mobile && ['check','recover','index'].includes(op)) throw Error('Use the host computer for library maintenance.');
      return ctx.library(op,data,file,requestSignal);
    }
    const readPage=()=>demo?demo.list(filter):call('list',{...filter,activity:true});
    const readModel=id=>demo?demo.detail(id):call('detail',{id,activity:true});
    function guarded(action) {
      return async event=>{
        busy++;
        try { await action(event); }
        catch (e) {
          if (root.isConnected && e.name!=='AbortError') notify(safeMessage(e),true);
        }
        finally {busy--;}
      };
    }
    const option=(v,label,selected)=>'<option value="'+esc(v)+'" '+(selected===v?'selected':'')+'>'+esc(label)+'</option>';
    const star=row=>control('favorite',svg('star',20),'ml-star','data-record="'+esc(row.id)+
      '" aria-label="Favorite '+esc(row.title)+'" aria-pressed="'+row.favorite+'" title="'+(row.favorite?'Remove from favorites':'Add to favorites')+'"');
    const backUp='<p>Quit Print Circuit and copy the entire <b>models.local</b> folder to private storage. On Mac, look in <b>~/Library/Application Support/Print Circuit</b>. On Windows, look in <b>%LOCALAPPDATA%\\Print Circuit</b>.</p>'+
      '<p>Workshop backups cover the records in this browser. Use the complete folder for models, profiles, slicing results, shared production and outstanding handoffs. Storage totals count originals only.</p>';
    function storageRows() {
      return storage.formats.map(({format,count,bytes})=>{
        const [label,symbol]=types[format];
        return '<tr><th scope="row"><span>'+icon(symbol,17)+label+'</span></th><td>'+count.toLocaleString()+
          '</td><td>'+(bytes?size(bytes):'—')+'</td></tr>';
      }).join('');
    }
    function summary() {
      if (mobile) return '';
      return '<details class="ml-storage"><summary>'+ (demo?'Example storage totals':'Storage and backup')+'</summary>'+
        '<div class="ml-store-grid"><div class="ml-formats"><table aria-label="Storage by file format">'+
        '<thead><tr><th>Format</th><th>Originals</th><th>Size</th></tr></thead><tbody>'+storageRows()+'</tbody></table></div>'+
        '<div>'+(demo?'<p>All files and totals are examples. The sample room never opens your library.</p>':
          backUp+(storage.ready?control('check','Check storage','ml-check'):''))+'</div></div></details>';
    }
    function demoStatus() {
      const formats=Object.keys(types).map(format=>{
        const rows=demo.items.filter(r=>r.format===format);
        return {format,count:rows.reduce((a,r)=>a+r.version,0),
          bytes:rows.reduce((a,r)=>a+r.bytes*r.version-8000*(r.version-1),0)};
      });
      return {ready:true,checkedAt:null,formats};
    }
    async function load(check=false,message='') {
      if (mobile && check) return;
      const ticket=serial;
      const action=find('.ml-check');
      if (action) action.disabled=true;
      if (check) find('.ml-result').textContent='Saving and reading a temporary file…';
      const waiting=setTimeout(()=>{
        if (ticket!==serial) return;
        const status=find('.ml-result');
        if (status) status.textContent='Waiting for the library to finish its current work…';
      },1800);
      try {
        const status=demo ? demoStatus() : await call(check==='recover'?'recover':check?'check':'status');
        if (ticket!==serial) return;
        if (!valid(status) || check && !status.checkedAt) throw Error();
        storage=status;
        if (!storage.ready) {
          if (mobile) {
            screen('setup',heading('Model library')+'<div class="ml-setup">'+plate+
              '<h4>Set up the library on your computer</h4><p>Open Workshop → Models in Print Circuit on the host, then choose Create library.</p>'+
              control('retry','Check again','primary')+'</div>');
            return;
          }
          screen('setup',heading('Model library')+'<div class="ml-setup">'+plate+
            '<h4>Keep your models on this computer</h4><p class="ml-description">Create a private library to import designs and keep every version. Your existing Workshop records stay in this browser.</p>'+
            control('check','Create library','primary ml-check')+'<p class="ml-result" role="status"></p></div>'+summary());
          return;
        }
        const results=await readPage();
        if (ticket!==serial) return;
        page=results;
        if (startProduction) {const view=startProduction;startProduction=null;openProduction(view);return;}
        if (startSlices) {startSlices=false;openSlices('jobs');return;}
        browse(check,message);
      } catch (error) {
        if (ticket!==serial) return;
        if (error.busy) {
          screen('failed',heading('Model library')+'<div class="ml-setup"><h4>Library busy</h4>'+
            '<p>Wait for the current import or preview to finish, then reopen the library.</p>'+
            control('retry','Try again',mobile?'primary':'primary ml-check')+'</div>');
          return;
        }
        if (mobile) {
          screen('failed',heading('Model library')+'<div class="ml-setup"><h4>Library unavailable</h4>'+
            '<p>Check your private connection and open Models on the host computer to check storage.</p>'+
            control('retry','Try again','primary')+'</div>');
          return;
        }
        if (error.needsRecovery) {
          screen('failed',heading('Model library')+'<div class="ml-setup"><h4>Recover an interrupted save</h4>'+
            '<p>SQLite needs to finish rolling back an interrupted write. Close other copies of Print Circuit and keep a backup of the entire models.local folder, including its journal.</p>'+
            control('recover','Recover and check storage','primary ml-check')+'<p class="ml-result" role="status">Your library will not be replaced.</p></div>');
          return;
        }
        screen('failed',heading('Model library')+'<div class="ml-setup"><h4>Library unavailable</h4>'+
          '<p class="ml-description">Check that Print Circuit is running and can use its data folder. Keep your existing files and check free space.</p>'+
          control('retry','Try again','primary ml-check')+'<p class="ml-result" role="status">Could not verify storage.</p></div>');
      } finally { clearTimeout(waiting); }
    }
    function select(key,label,choices) {
      if (filter[key] && !choices.some(v=>(Array.isArray(v)?v[0]:v)===filter[key])) choices=[filter[key],...choices];
      return '<select aria-label="'+label+'" data-choice="'+key+'">'+(key==='sort'?'':option('',label,filter[key]))+
        choices.map(v=>Array.isArray(v)?option(v[0],v[1],filter[key]):option(v,v,filter[key])).join('')+'</select>';
    }
    function browse(checked=false,message='',update=false) {
      const number=page.counts.all+page.counts.archive;
      const total=storage.formats.reduce((n,r)=>n+r.bytes,0);
      const caption=demo?count(number,'model')+' · '+storage.formats.reduce((n,r)=>n+r.count,0)+' example files':
        count(number,'model')+' · '+size(total)+'<span class="ml-original"> of original files</span>';
      const storageMsg=demo||mobile?'':checked?'Storage check passed. No test file was kept.':
        storage.checkedAt?'Last checked '+new Date(storage.checkedAt).toLocaleString():'';
      const tools=(number&&!demo?control('select',selecting?'Done':svg('select')+'<span>Select</span>','ml-select',
        'aria-pressed="'+selecting+'" aria-label="'+(selecting?'Finish selecting':'Select models')+'" title="Select models"'):'')+
        (selecting?'':(mobile?'':control('storage',svg('storage',19),'ml-icon','aria-label="Storage and backup" title="Storage and backup"'))+
        (demo?'':(mobile?'':control('jobs',icon('layer')+'Slices','ml-slices','title="Slicing queue, results and profiles"'))+
          control('pick',svg('add')+'Import','primary')));
      const sort=select('sort','Sort models',[['recent','Updated'],['name','Name A–Z'],['added','Newest'],
        ['oldest','Oldest'],['size','Largest'],['versions','Versions'],...(demo?[]:[['job','Last job']])]);
      const views='<div class="ml-layouts" role="group" aria-label="Model views">'+layouts.map(([key,label,text])=>
        control('layout',(key==='large'?svg(key,19):icon(key,19))+'<span>'+text+'</span>','ml-icon',
          'data-key="'+key+'" aria-pressed="'+(key===layout)+'" title="'+label+'" aria-label="'+label+'"')).join('')+'</div>';
      const search='<div class="ml-tools'+(mobile?' ml-mobile':'')+'"><label class="ml-search">'+icon('find',19)+
        '<input type="search" placeholder="Search models" maxlength="160" aria-label="Search models" value="'+esc(filter.q)+'" autocomplete="off" spellcheck="false"></label>'+
        control('filters',svg('filter')+'<span>'+(mobile?'Sort &amp; filter':'Filters')+'</span><b></b>','ml-filter',
          (mobile?'aria-haspopup="dialog" aria-controls="ml-filter-dialog"':'aria-controls="ml-filters"')+' aria-expanded="'+advanced+'" aria-label="Filters"')+
        (mobile?'':sort)+views+'</div>';
      const fields='<div id="ml-filters" '+(advanced||mobile?'':'hidden')+'>'+(mobile?'<label>Sort models'+sort+'</label>':'')+
        select('show','Show everything',demo?cleanup:[...work,...cleanup])+
        select('folder','All folders',page.folders)+select('category','All categories',page.categories)+
        select('tag','All tags',page.tags)+select('format','All formats',Object.entries(types).map(([k,[v]])=>[k,v]))+
        control('clear-filters','Clear filters','link')+'</div>';
      const browseTools=(mobile?'<dialog class="ml-sheet" id="ml-filter-dialog" aria-labelledby="ml-filter-title">'+
        '<div class="ml-sheet-head"><h4 id="ml-filter-title">Filters</h4>'+control('done','Done','primary')+'</div>'+fields+'</dialog>':fields)+
        '<div class="ml-buckets" role="group" aria-label="Library sections">'+
        [['all','All models',icon('grid',16)],['favorites','Favorites',svg('star',16)],
          ['unfiled','Unfiled',svg('folder',16)],['archive','Archive',svg('archive',16)]].map(([key,label,mark])=>
          control('section',mark+label+'<span>'+page.counts[key]+'</span>','','data-section="'+key+'" aria-pressed="'+(filter.view===key)+'"')).join('')+
          control('folders',svg('folder',17)+'Folders','ml-folders-toggle',
            'aria-expanded="'+foldersOpen+'" aria-controls="ml-folder-tree"')+
          (demo?'':control('production',icon('clock',16)+'Production','ml-production'))+'</div>'+
        '<div id="ml-folder-tree" class="ml-folders" hidden></div><div class="ml-chips"></div>';
      if (update) {
        window.CircuitModelSync.preserve(panel,dialog,()=>{
          find('.ml-head .ml-description').innerHTML=caption;
          if (!mobile) find('.ml-storage tbody').innerHTML=storageRows();
          if (number && !find('.ml-tools')) {
            find('.ml-head .ml-actions').innerHTML=tools;
            find('.ml-selection').insertAdjacentHTML('beforebegin',search+browseTools);
          }
          for (const el of panel.querySelectorAll('[data-section]'))
            el.querySelector('span').textContent=page.counts[el.dataset.section];
          for (const [key,list] of [['folder',page.folders],['category',page.categories],['tag',page.tags]]) {
            const el=find('[data-choice='+key+']');
            if (!el) continue;
            const current=filter[key];
            // Keep a filter visible even if the last matching row moved.
            const available=current && !list.includes(current)?[current,...list]:list;
            el.innerHTML=option('',el.getAttribute('aria-label'),current)+available.map(v=>option(v,v,current)).join('');
          }
          searchID++;
          renderPage();
        });
        return;
      }
      screen('browse','<div class="ml-head"><div><h3>Model library</h3><p class="ml-description">'+caption+'</p></div>'+
        '<div class="ml-actions">'+tools+'</div></div>'+emptyStatus+(number?search+browseTools:'')+
        '<div class="ml-selection" hidden></div><div class="ml-results"></div><p class="ml-result" role="status">'+esc(storageMsg)+'</p>'+summary()+
        (demo?'':'<input hidden type="file" class="ml-input" multiple accept="'+accepted+'">'));
      renderPage();
      if (message) notify(message);
      if (returnY) dialog.scrollTop=returnY;
      if (scrollToID) {
        const target=[...panel.querySelectorAll('.ml-open')].find(el=>el.dataset.record===scrollToID);
        target?.focus({preventScroll:true});
        scrollToID='';
      }
      returnY=0;
    }
    function selectionBar() {
      const bar=find('.ml-selection');
      bar.hidden=!selecting;
      panel.classList.toggle('ml-selecting',selecting);
      if (!selecting) return;
      const all=page.models.length && page.models.every(row=>selected.has(row.id));
      bar.innerHTML='<strong role="status">'+selected.size+' selected</strong>'+
        (page.models.length?control('select-page',all?'Clear page':'Select page','link'):'')+
        control('organize','Organize','',selected.size?'':'disabled')+
        control('move',svg('folder',16)+'Move','primary',selected.size?'':'disabled');
      for (const b of panel.querySelectorAll('.ml-open')) {
        b.setAttribute('aria-pressed',String(selected.has(b.dataset.record)));
      }
    }
    function selectRows(rows,remove) {
      if (!remove && new Set([...selected.keys(),...rows.map(r=>r.id)]).size>100) {
        notify('Select up to 100 models at a time.',true);
        return;
      }
      for (const row of rows) {
        if (remove) selected.delete(row.id);
        else if (!selected.has(row.id)) selected.set(row.id,{id:row.id,revision:row.revision,
          title:row.title,folder:row.folder,version:row.version,tags:row.tags});
      }
      selectionBar();
    }
    function renderFolders() {
      const tree=find('.ml-folders');
      if (!tree) return;
      tree.hidden=!foldersOpen;
      find('.ml-folders-toggle').setAttribute('aria-expanded',String(foldersOpen));
      if (foldersOpen) tree.innerHTML=folderTree(filter.folder);
    }
    function folderTree(branch,picking=false) {
      const parts=branch?branch.split('/'):[];
      const prefix=branch?branch+'/':'';
      const folder=(path,label,current=false)=>control(picking?'target-folder':'folder-node',label,'',
        'data-key="'+esc(path)+'"'+(current?' aria-current="location"':''));
      const crumbs=['All folders',...parts].map((name,i)=>folder(parts.slice(0,i).join('/'),esc(name),i===parts.length));
      const children=page.folders.map((path,i)=>{
        if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) return '';
        return folder(path,svg('folder',18)+'<span>'+esc(path.slice(prefix.length))+'</span><b>'+page.folderCounts[i]+'</b>');
      }).join('');
      return '<div class="ml-crumbs" role="group" aria-label="Folder path">'+crumbs.join(icon('right',14))+'</div>'+
        (children?'<div class="ml-branches">'+children+'</div>'+(picking?'':'<small>Counts include subfolders before search and filters.</small>'):
          picking?'':
          '<p class="ml-help">'+(prefix?'No subfolders here.':'Use Edit or Select → Move to put models in a folder.')+'</p>');
    }
    function activityWarning(state) {
      if (state?.production==='unavailable' || state?.slicing==='unavailable')
        return '<p role="status" class="ml-warning">Some job details are unavailable. Check Slices and Production before repeating a job.</p>';
      return '';
    }
    function repeatable(file,state) {
      return state?.production==='on' && state.slicing==='available' && file.activity?.run?.repeatable===true;
    }
    // Explain the host's decision. Only its exact version, slice and handoff
    // checks can enable the repeat action, even if a previous job passed.
    function repeatHint(file,state) {
      const {run,slice}=file.activity||{};
      if (state?.production==='unavailable'||state?.slicing==='unavailable')
        return ['Check job records','Check Slices and Production on the host. The repeat check could not finish.'];
      if (state?.production!=='on') return ['Production off',slice?.status==='completed'?
        'Open the slice to check the layers or reuse its settings. Enable shared production on the host to track jobs.':
        'Enable shared production on the host to track jobs and repeat a passed plate.'];
      if (repeatable(file,state)) return ['Can repeat','Review this plate with current stock and prices. Repeating still needs a new booking and approval.'];
      if (run?.held) return ['Check handoff','Check the previous handoff on the host before repeating.'];
      if (run?.status==='reserved') return ['Already reserved','Check the existing booking before planning more pieces.'];
      if (run?.status==='printing') return ['Job in progress','Wait for this job to finish and record its inspection.'];
      if (run?.status==='partial') return ['Review rejected pieces','Open the job to prepare only the rejected pieces.'];
      if (run?.status==='failed') return ['Review failed job','Open the last job and check the failure before trying again.'];
      if (file.tone===null || file.views?.length===0)
        return ['Build preview','Build the preview on the host before preparing a slice.'];
      if (file.format==='step'||file.mode==='paths'||file.views?.[0]?.mode==='paths')
        return ['Add a mesh','Use an unsliced STL, OBJ or mesh 3MF to prepare a plate.'];
      if (slice?.status==='running'||slice?.status==='queued')
        return ['Wait for slice','Let the latest slice finish. Open Slices to follow its progress.'];
      if (slice && slice.status!=='completed')
        return ['Check latest slice','Review the latest slice result before preparing a new plate.'];
      if (run?.status==='passed') return slice && slice.id!==run.job?
        ['Newer slice','A newer slice exists. Compare it with the last job before planning a run.']:
        ['Check saved plate','Check the saved slice and job on the host. A repeat requires the same verified plate.'];
      if (!slice) return ['Prepare first slice','Prepare the plate, then record a passed job for this version.'];
      if (slice.warnings) return ['Review slice warnings','Open this slice to review the warnings and layers before planning a job.'];
      return ['No passed job','Open this slice to check the layers. Record a fully passed job on this plate to repeat it.'];
    }
    function repeatBar() {
      const totals=page.repeats;
      if (demo||selecting||!totals||!page.counts.all||filter.view==='archive'||!['','repeat','next'].includes(filter.show)||
          page.activityState?.production!=='on'||page.activityState.slicing!=='available') return '';
      return '<div class="ml-readiness" role="group" aria-label="Repeat job status"><strong>Repeat job</strong>'+
        [['repeat','Can repeat',totals.ready],['next','Needs a step',totals.next]].map(([key,label,n])=>
          control('readiness',label+' <b>'+n+'</b>','',
            'data-key="'+key+'" aria-pressed="'+(filter.show===key)+'"')).join('')+'</div>';
    }
    function jobLabel({run,slice}) {
      if (run) return run.held?'Check handoff':runStatus[run.status];
      return slice.warnings?'Check slice':sliceStatus[slice.status];
    }
    function shortcut(row) {
      if (demo || selecting || row.archived) return '';
      const {run,slice}=row.activity||{};
      if (!run && !slice) return '';
      const repeat=repeatable(row,page.activityState);
      const action=repeat?'repeat':run?'run':'result';
      const label=repeat?'Repeat job':run?'View job':'View slice';
      return control(action,(repeat?svg('restore',16):'')+label,'ml-job-link'+(repeat?' ml-repeat':''),
        'data-record="'+esc(row.id)+'" aria-label="'+label+' for '+esc(row.title)+' v'+row.version+'"');
    }
    function card(row) {
      const format=types[row.format][0]+(row.format==='step' && row.tone!==null?' · Approx.':'');
      const folder=esc(row.folder.split('/').at(-1)||'Unfiled');
      const {run,slice}=row.activity||{};
      const job=run||slice;
      const caution=run?.held || ['failed','partial','interrupted'].includes(job?.status) || !run&&slice?.warnings;
      const badge=job?'<span class="ml-flag'+(caution?' ml-caution':job.status==='passed'?' ml-pass':'')+'">'+
        esc(jobLabel(row.activity))+'</span>':'';
      const bounds=Array.isArray(row.dimensions)&&row.dimensions.length===3&&row.dimensions.every(Number.isFinite)?
        (row.mode==='paths'?'Paths · ':row.approximate?'Approx. ':'')+row.dimensions.map(value).join(' × ')+' mm':size(row.bytes);
      const sub=[row.category,...row.tags.map(t=>'#'+t)].filter(Boolean).join(' · ');
      const more=[job?.printer,job?.material,run?count(run.copies,'piece'):''].filter(Boolean).join(' · ');
      const hint=!demo&&!selecting&&!row.archived&&page.activityState?.production==='on'?
        repeatHint(row,page.activityState):null;
      const reason=hint&&!repeatable(row,page.activityState)&&(!job||hint[0]!==jobLabel(row.activity))?
        '<small class="ml-guidance" title="'+esc(hint[1])+'">'+esc(hint[0])+'</small>':'';
      const editButton=demo||selecting?'':control('quick-edit',svg('edit',17),'ml-quick-edit',
        'title="Edit details" data-record="'+esc(row.id)+'" aria-label="Edit '+esc(row.title)+'"');
      return '<article class="ml-card"><button type="button" class="ml-open" data-ml="open" data-record="'+esc(row.id)+'">'+
        '<span class="ml-cover"><canvas width="384" height="272" aria-hidden="true"></canvas>'+
        '<span class="ml-badge">'+format+'</span>'+badge+'</span>'+
        '<span class="ml-caption"><b title="'+esc(row.title)+'">'+esc(row.title)+'</b>'+
        '<span title="'+esc(row.folder)+'">'+svg('folder',15)+'<span>'+folder+'</span><small>v'+row.version+'</small></span>'+
        '<small class="ml-bounds">'+esc(bounds)+'</small>'+reason+'</span>'+
        '<span class="ml-extra"><strong>'+esc(row.folder||'Unfiled')+'</strong><small>'+esc(row.name)+'</small>'+
        (sub?'<small>'+esc(sub)+'</small>':'')+'<small>'+esc(size(row.bytes))+' · '+date(row.modified)+'</small></span>'+
        (job?'<span class="ml-job-meta">'+esc(more)+(run?'<small>'+date(run.at)+'</small>':'')+'</span>':'')+
        '</button>'+star(row)+editButton+shortcut(row)+'</article>';
    }
    function renderPage() {
      const results=find('.ml-results');
      filter.offset=page.offset;
      selectionBar();
      renderFolders();
      const active=['show','folder','category','tag','format',...(mobile?['sort']:[])].filter(k=>filter[k]!==defaults[k]);
      const badge=find('.ml-filter b');
      if (badge) {
        badge.textContent=active.length||'';
        const repeat=repeatBar();
        // The selected shortcut doubles as the removable filter.
        find('.ml-chips').innerHTML=repeat+active.filter(k=>k!=='show'||!repeat).map(k=>{
          const label=find('[data-choice='+k+']').selectedOptions[0]?.textContent||filter[k];
          return control('chip','<span>'+esc(label)+'</span><b aria-hidden="true">×</b>','',
            'data-key="'+k+'" aria-label="Remove '+k+' filter, '+esc(label)+'"');
        }).join('');
      }
      const noun=count(page.total,'model'),warning=activityWarning(page.activityState);
      if (!page.counts.all && !page.counts.archive) {
        results.innerHTML='<div class="ml-setup ml-drop">'+plate+'<h4>Import your first model</h4>'+
          '<p>'+(mobile?'Choose files to save the originals and create previews on the host computer.':
            'Choose files or drop them here. Print Circuit keeps the originals and makes previews on this computer.')+'</p>'+
          control('pick',svg('upload')+'Choose files','primary')+'<small>'+support+'</small></div>';
        return;
      }
      if (!page.total) {
        const hint=['jobs','passed','active','repeat','next'].includes(filter.show) &&
          page.activityState?.production==='off'?'Jobs appear after shared production is set up on the host computer.':
          warning&&['repeat','next'].includes(filter.show)?'Check the host before trying this filter again.':
          filter.show==='next'&&page.repeats?.ready?'Every matching model has a passed plate to review.':
          filter.show==='repeat'?'Look for a passed job on the same version and slice. Check any pending Studio handoff.':
          'Try a different search or view all models.';
        results.innerHTML=warning+'<div class="ml-empty" role="status">'+icon('find',24)+'<h4>No models found</h4>'+
          '<p>'+hint+'</p>'+control('clear','Show all models')+'</div>';
        return;
      }
      const markup=page.models.map(card).join('');
      const pages=page.total>page.pageSize?'<div class="ml-pages">'+
        control('prev',icon('left')+'Previous','',page.offset?'':'disabled')+
        '<span>'+ (page.offset+1)+'–'+(page.offset+page.models.length)+' of '+page.total+'</span>'+
        control('next','Next'+icon('right'),'',page.offset+page.pageSize<page.total?'':'disabled')+'</div>':'';
      results.innerHTML=warning+'<p role="status" class="ml-count" '+(filter.q||active.length?'':'hidden')+'>'+noun+
        '</p><div class="ml-grid ml-view-'+layout+(layout==='list'?' ml-list':'')+'">'+markup+'</div>'+pages;
      if (selecting) selectionBar();
      const canvases=[...results.querySelectorAll('canvas')];
      const ticket=searchID;
      let cursor=0;
      async function fill() {
        while (ticket===searchID && cursor<canvases.length) {
          const i=cursor++,canvas=canvases[i],row=page.models[i];
          try {
            if (row.tone===null) throw Error();
            const pen=canvas.getContext('2d');
            if (demo) {
              const {geometry,info}=demo.view(row.id,row.version);
              const surface=window.CircuitSurface;
              const {rgb}=surface.raster(surface.scene(geometry,info.mode,row.tone),384,272);
              pen.putImageData(new ImageData(rgb,384,272),0,0);
            } else {
              const key=row.id+'-'+row.version;
              const file=covers.get(key) || await call('thumbnail',{id:row.id,version:row.version});
              if (!canvas.isConnected || ticket!==searchID) continue;
              const image=await createImageBitmap(file);
              if (canvas.isConnected && ticket===searchID) {
                covers.delete(key);
                covers.set(key,file);
                if (covers.size>48) covers.delete(covers.keys().next().value);
              }
              pen.drawImage(image,0,0,384,272);
              image.close();
            }
            canvas.dataset.ready='true';
          } catch {
            if (canvas.isConnected) {
              const text=document.createElement('span');
              text.textContent='Preview unavailable';
              canvas.replaceWith(text);
            }
          }
        }
      }
      for (let i=0;i<4;i++) fill();
    }
    async function search() {
      const ticket=++searchID;
      try {
        const result=await readPage();
        if (ticket!==searchID) return;
        page=result;
        browse(false,'',true);
      } catch (error) {
        if (ticket===searchID) notify(safeMessage(error),true);
      }
    }
    async function section(view,folder='') {
      clearTimeout(timer);
      filter={...defaults,view,folder,sort:filter.sort};
      advanced=false;
      const ticket=++searchID;
      const result=await readPage();
      if (ticket!==searchID) return;
      page=result;
      browse();
    }
    function summaryFields(info) {
      const dimensions=info.dimensions.map(n=>value(n)).join(' × ')+' mm';
      const kinds={mesh:'Triangles',paths:'Segments',wire:'Edges',points:'Points'};
      const fields=[[info.approximation?'Approx. bounds':'Bounds',dimensions],[kinds[info.mode],value(info.count)]];
      if (info.instances) fields.push(['Objects',value(info.instances)]);
      if (info.printer) fields.push(['Printer',info.printer]);
      if (info.process) fields.push(['Profile',info.process]);
      if (info.material) fields.push(['Material',info.material]);
      if (info.layerHeight) fields.push(['Layer height',value(info.layerHeight)+' mm']);
      if (info.nozzle) fields.push(['Nozzle',value(info.nozzle)+' mm']);
      if (info.seconds) {
        const m=Math.ceil(info.seconds/60);
        fields.push(['Est. time',(m>=60?Math.floor(m/60)+' h ':'')+(m%60?m%60+' min':'')]);
      }
      if (info.grams) fields.push(['Est. filament',value(info.grams)+' g']);
      if (info.cost!=null) fields.push(['File cost',value(info.cost)+' (file units)']);
      return '<dl class="ml-spec">'+fields.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+
        (info.limited?'<p class="ml-warning">'+icon('warn',16)+'The thumbnail uses reduced detail.</p>':'')+
        (info.assumedUnits?'<p class="ml-help">Millimeters assumed. Check the source units.</p>':'')+
        (info.mode==='paths'?'<p class="ml-help">Estimates come from the imported slice. Verify them in your slicer.</p>':'');
    }
    function record(){ return item.versions.find(row=>row.version===version); }
    async function openItem(id,n=0,message='') {
      clearTimeout(timer);
      if (display==='browse') {returnY=dialog.scrollTop;scrollToID=id;}
      const ticket=++searchID;
      const detail=await readModel(id);
      if (ticket!==searchID) return;
      item=detail;
      version=n||item.version;
      part=0;
      showDetail(message);
    }
    function sliceTools(file) {
      const reason=item.archived?'Unarchive this model to slice it.':
        !file.views.length?'Build the model preview'+(mobile?' on the host computer':'')+' before slicing.':
        file.format==='step'?'STEP is preview only. Export an STL, OBJ or mesh 3MF from CAD and add it as a version to slice.':
        file.views.length!==1 || file.views[0].mode!=='mesh'?
          'This file already contains toolpaths. Add the unsliced mesh as a version to slice again.':'';
      return '<div class="ml-slice-tools">'+jobSummary(file,reason)+(reason?'<p class="ml-help">'+reason+'</p>':'')+
        '<div class="ml-actions">'+(reason?'':control('prepare',icon('layer')+'Prepare slice','primary'))+
        control('slices',icon('clock',16)+'Slices for v'+version,'link')+
        control('production',icon('list',16)+'Production','link')+'</div></div>';
    }
    function jobSummary(file,sliceBlock) {
      const {run,slice}=file.activity||{};
      const warning=activityWarning(item.activityState);
      const [step,help]=repeatHint(file,item.activityState);
      if (!run && !slice) {
        const previous=item.versions.find(v=>v.version<file.version && v.activity?.run);
        if (previous) return warning+'<div class="ml-recap"><b>No jobs for v'+version+'</b>'+
          '<p>The last job used an earlier version.</p>'+control('previous-job','View v'+previous.version+' job','link',
            'data-key="'+previous.version+'"')+'</div>';
        if (warning||item.archived||sliceBlock) return warning;
        return '<div class="ml-recap ml-first-step"><h4>'+esc(step)+'</h4><p>'+esc(help)+'</p></div>';
      }
      const who=[(run||slice).printer,(run||slice).material].filter(Boolean);
      if (run) who.push(date(run.at));
      const recorded=run?.good!==undefined?[run.good+' of '+run.copies+' accepted',value(run.grams)+' g',value(run.minutes)+' min']:
        run?[count(run.copies,'piece')]:[slice.grams!=null?value(slice.grams)+' g':'',slice.seconds?Math.ceil(slice.seconds/60)+' min':''].filter(Boolean);
      const repeat=!item.archived && repeatable(file,item.activityState);
      const message=item.archived||warning||sliceBlock?'':help;
      return warning+'<section class="ml-recap"><h4>'+(run?'Job':'Latest slice')+' · v'+version+
        '</h4><b>'+esc(jobLabel(file.activity))+'</b><p>'+esc(who.join(' · '))+'</p>'+
        (recorded.length?'<p>'+esc(recorded.join(' · '))+'</p>':'')+
        (message?'<p class="ml-help">'+message+'</p>':'')+'<div class="ml-actions">'+
        (repeat?control('repeat',svg('restore',17)+'Repeat job','ml-repeat'):'')+
        (run?control('run','View job','link')+control('history','Job history','link'):'')+
        (slice&&(!run||slice.id!==run.job)?control('result','View slice','link'):'')+'</div></section>';
    }
    async function linkedAction(op,id) {
      if (demo || selecting) return;
      clearTimeout(timer);
      const card=display==='browse',before=card?page.models.find(row=>row.id===id):item;
      if (!before) return;
      const pinned=card?before:record();
      const ticket=++searchID;
      const fresh=await readModel(before.id);
      if (ticket!==searchID) return;
      const file=fresh.versions.find(v=>v.version===pinned.version);
      if (card) {returnY=dialog.scrollTop;scrollToID=before.id;}
      item=fresh;
      version=file?.version||item.version;
      part=0;
      const {run,slice}=file?.activity||{};
      // A change between render and click must never silently retarget a
      // different file, run or slice, even when its title is identical.
      if (!file || before.revision!==fresh.revision ||
          op==='result' && (!slice || pinned.activity?.slice?.id!==slice.id) ||
          ['run','repeat'].includes(op) && (!run || pinned.activity?.run?.id!==run.id) ||
          op==='repeat' && (item.archived || !repeatable(file,item.activityState) ||
            run.job!==pinned.activity.run.job || run.sha256!==pinned.activity.run.sha256)) {
        showDetail('The model or job changed. Check the latest details before continuing.');
        return;
      }
      if (op==='quick-edit') return edit(true);
      if (op==='result') return openSlices('recent',{id:slice.id,card});
      const view={model:item.id,version,title:item.title,tab:['printing','reserved'].includes(run?.status)&&op!=='history'?'schedule':'history'};
      if (op==='run') view.id=run.id;
      if (op==='repeat') Object.assign(view,{job:run.job,sha256:run.sha256,repeatOf:run.id,libraryRepeat:{revision:item.revision}});
      if (op!=='history') view.returnTo=card?'library':'model';
      openProduction(view);
    }
    function openProduction(view={}) {
      if (demo) return;
      if (!window.CircuitProduction?.mount||!window.CircuitProductionInsights?.mount||!window.CircuitPrintReview?.mount) {
        screen('failed',heading('Production')+'<p class="ml-warning">Production could not load. Reopen Print Circuit on the host.</p>'+control('retry','Back to models'));
        return;
      }
      screen('production','<div class="prod"></div>');
      slicing=window.CircuitProduction.mount(find('.prod'),{
        call,esc,icon,svg,dialog,mobile,view,safeMessage,
        stock:ctx.productionSource,accept:ctx.acceptProduction,workshop:ctx.openWorkshop,
        library:()=>load(),model:openItem,
        slices:(entry,back)=>openSlices('production',{entry,back})
      });
    }
    function openSlices(op,route) {
      if (demo) return;
      if (!window.CircuitSlicing) return notify('Slicing could not load. Reopen the dashboard.',true);
      const recent=op==='recent',fromLibrary=op==='jobs'||op==='production'||route?.card;
      if (fromLibrary && display==='browse') returnY=dialog.scrollTop;
      screen('slicing','<div class="sl"></div>');
      slicing=window.CircuitSlicing.mount(find('.sl'),{
        call,icon,svg,esc,size,safeMessage,dialog,mobile,initial:route?.entry||(recent?'job':op==='prepare'?'prepare':'jobs'),
        jobId:route?.id,item:fromLibrary?null:item,file:fromLibrary?null:record(),
        back:()=>route?.back?openProduction(route.back):fromLibrary?load():openItem(item.id,version),
        production:openProduction,open:openItem
      });
    }
    function showDetail(message='',update=false) {
      const current=record(), previous=version!==item.version;
      const actions=star(item)+(demo?'':control('edit',svg('edit',16)+'Edit')+
        (item.archived?control('unarchive','Unarchive','primary'):control('new',svg('add',16)+'New version','primary')));
      const side='<div class="ml-meta">'+
        (item.archived?'<span class="ml-warning">Archived</span>':'')+
        '<div class="ml-location">'+svg('folder',17)+esc(item.folder||'Unfiled')+'</div>'+
        '<h4>'+esc(item.title)+'</h4>'+
        '<div class="ml-tags">'+(item.category?'<b>'+esc(item.category)+'</b>':'')+
        item.tags.map(tag=>'<span>'+esc(tag)+'</span>').join('')+'</div>'+
        (item.description?'<p class="ml-note">'+esc(item.description)+'</p>':'')+
        (item.setup?'<div class="ml-setup-note"><b>Preferred setup</b><p>'+esc(item.setup)+'</p></div>':'')+
        '<div class="ml-source"><b>'+esc(current.name)+'</b><span>'+types[current.format][0]+' · '+size(current.bytes)+' · '+date(current.saved)+'</span></div>'+
        (current.note?'<p class="ml-note">'+esc(current.note)+'</p>':'')+
        '<div class="ml-facts"></div>'+
        (demo?'<p class="ml-help">Example design · No original file is stored.</p>':
          sliceTools(current)+'<div class="ml-actions">'+control('download',svg('download',16)+'Download original')+
          (previous&&!item.archived?control('restore','Restore v'+version):'')+'</div>'+
          '<details class="ml-hash"><summary>Original SHA-256</summary><code>'+esc(current.sha256)+'</code></details>')+
        '</div>';
      const versions=item.versions.map(row=>{
        const label=row.restored?'Restored from v'+row.restored:row.note;
        const time=new Date(row.saved).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
        const job=row.activity?.run||row.activity?.slice;
        const summary=job?[jobLabel(row.activity),job.printer,job.material].filter(Boolean).join(' · '):'';
        return '<button type="button" data-ml="version" data-version="'+row.version+'" aria-pressed="'+(row.version===version)+'">'+
          '<b>v'+row.version+'</b><span><strong>'+esc(row.name)+'</strong><small>'+esc(label||time)+'</small>'+
          (summary?'<small class="ml-history-job">'+esc(summary)+'</small>':'')+'</span>'+
          '<span class="ml-when">'+date(row.saved)+'</span><span class="ml-version-info">'+
          (row.version===item.version?'<em>Current</em>':size(row.bytes))+'</span>'+icon('right',16)+'</button>';
      }).join('');
      const views=current.views.map((v,i)=>option(String(i),v.plate?'Plate '+v.plate:'Mesh',String(part))).join('');
      const history='<h4>Version history <span>'+item.version+'</span></h4>'+versions;
      const end=(!mobile && current.views.length?control('index','Rebuild preview','link'):'')+
        (!item.archived?control('archive',svg('archive',16)+'Archive model','link'):'');
      if (update) {
        // The selected version is immutable. Keep its live camera, part,
        // controls and keyboard focus while replacing only the model details.
        window.CircuitModelSync.preserve(panel,dialog,()=>{
          const hash=find('.ml-hash'),focused=hash?.contains(document.activeElement);
          find('.ml-head .ml-actions').innerHTML=actions;
          find('.ml-version-head span').textContent=previous?'Previous version':'Current';
          find('.ml-meta').outerHTML=side;
          if (hash) find('.ml-hash').replaceWith(hash);
          if (focused) hash.querySelector('summary').focus({preventScroll:true});
          if (current.views[part]) find('.ml-facts').innerHTML=summaryFields(current.views[part]);
          find('.ml-history').innerHTML=history;
          find('.ml-end').innerHTML=end;
        });
        return;
      }
      screen('detail','<div class="ml-head">'+back()+'<div class="ml-actions">'+actions+'</div></div>'+emptyStatus+
        '<div class="ml-detail"><div class="ml-preview"><div class="ml-version-head"><b>Version '+version+'</b>'+
        '<span>'+(previous?'Previous version':'Current')+'</span>'+
        (current.views.length>1?'<select class="ml-part" aria-label="Preview part">'+views+'</select>':'')+
        '</div><div class="ml-stage"></div></div>'+side+'</div>'+
        '<div class="ml-history">'+history+'</div>'+(demo?'':'<div class="ml-end">'+end+'</div>'));
      if (message) notify(message);
      find('[data-ml=back]').focus({preventScroll:true});
      showView();
    }
    async function showView() {
      disposeViewer?.();
      disposeViewer=null;
      const stage=find('.ml-stage'), current=record(), info=current.views[part];
      const unavailable=()=>'<div class="ml-empty">'+icon('cube',34)+'<p>Preview unavailable. The original is preserved.</p>'+
        (demo?'':mobile?'<p>Rebuild the preview on the host computer.</p>':control('index','Build preview'))+'</div>';
      if (!info) {stage.innerHTML=unavailable();return;}
      find('.ml-facts').innerHTML=summaryFields(info);
      stage.innerHTML='<div class="ml-empty" role="status">Loading preview…</div>';
      const ticket=++searchID;
      try {
        const geometry=demo?demo.view(item.id,version).geometry:await call('preview',{id:item.id,version,part});
        if (ticket!==searchID) return;
        if (geometry.length!==info.count*(info.mode==='mesh'?9:info.mode==='points'?3:6)) throw Error();
        disposeViewer=window.CircuitViewer.mount(stage,geometry,info,current.tone);
      } catch {
        if (ticket===searchID) stage.innerHTML=unavailable();
      }
    }
    function suggestions(key,list) {
      return '<datalist id="ml-'+key+'">'+list.map(x=>'<option value="'+esc(x)+'"></option>').join('')+'</datalist>';
    }
    function folderInput(value) {
      return '<label>Folder<input name="folder" list="ml-folders" maxlength="160" placeholder="Unfiled" value="'+esc(value)+'" autocomplete="off">'+
        '<small>Choose or type a folder. Use / for subfolders.</small></label>'+suggestions('folders',page.folders);
    }
    function organize(moveOnly=false) {
      returnY=dialog.scrollTop;
      const rows=[...selected.values()];
      if (!rows.length) return;
      const review='<details class="ml-review-selection"><summary>Check selected models ('+rows.length+')</summary><ul>'+
        rows.map(r=>'<li><b>'+esc(r.title)+' · v'+r.version+'</b><small>'+esc(r.folder||'Unfiled')+'</small></li>').join('')+
        '</ul></details>';
      screen('organize','<div class="ml-form-wrap">'+heading((moveOnly?'Move ':'Organize ')+count(selected.size,'model'),control('cancel','Cancel','link'))+
        review+
        '<form class="ml-form" autocomplete="off">'+(moveOnly?'<input type="hidden" name="operation" value="folder">':
        '<label class="ml-wide">Apply to the selection'+
        '<select name="operation"><option value="folder">Move to folder</option><option value="tags">Add tags</option>'+
        (rows.some(r=>r.tags.length)?'<option value="removeTags">Remove tags</option>':'')+
        '<option value="category">Set category</option><option value="favorite">Add to favorites</option>'+
        '<option value="unfavorite">Remove from favorites</option></select></label>')+
        '<div class="ml-wide ml-delta"></div><div class="ml-wide">'+emptyStatus+
        '<button type="submit" class="btn primary">Apply changes</button></div></form></div>');
      organizeInput('folder');
      if (moveOnly&&!mobile) find('[name=folder]').focus({preventScroll:true});
    }
    function previewMove() {
      const form=find('.ml-form'),input=form.elements.folder;
      const unfiled=find('[data-ml=unfiled]').getAttribute('aria-pressed')==='true';
      const parts=input.value.trim().normalize('NFC').split('/').map(p=>p.trim());
      const folder=parts.join('/');
      const invalid=parts.length>6||parts.some(p=>!p||p.length>64||/^(?:\.|\.\.)$|[\\:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(p));
      const note=find('.ml-move-preview'),button=form.querySelector('[type=submit]');
      const same=[...selected.values()].filter(row=>row.folder===folder).length;
      const moves=selected.size-same;
      const valid=unfiled?!input.value:!invalid&&folder.length<=160;
      button.disabled=!valid||!moves||form.inert;
      button.textContent=valid&&moves?'Move '+count(moves,'model'):'Move models';
      note.classList.toggle('ml-invalid',!valid&&!!folder);
      note.textContent=!valid?(folder?'Use up to six names separated by /. Avoid empty names, special characters or names over 64 characters.':
        'Choose a destination. Select Unfiled to remove the folder.') :
        !moves?'All selected models are already here.':
        count(moves,'model')+' → '+(folder||'Unfiled')+(folder&&!page.folders.includes(folder)?' (new folder)':'')+
        (same?' · '+same+' already here':'');
      return button.disabled?null:folder;
    }
    function organizeInput(operation) {
      const target=find('.ml-delta');
      const submit=target.closest('form').querySelector('[type=submit]');
      submit.disabled=false;
      submit.textContent='Apply changes';
      if (operation==='folder') {
        target.innerHTML='<label>Destination folder<input name="folder" maxlength="160" autocomplete="off" '+
          'placeholder="Choose below or type a folder"><small>Use / for subfolders, like Parts/Gears.</small></label>'+
          '<div class="ml-destinations">'+
          (filter.folder?control('use-folder',svg('folder',16)+'<span>Current · '+esc(filter.folder)+'</span>'):'')+
          control('unfiled','Unfiled','','aria-pressed="false"')+'</div>'+
          (page.folders.length?'<div class="ml-folders ml-picker">'+folderTree('',true)+'</div>':'')+
          '<p class="ml-move-preview" role="status"></p><small>Only the library folder changes. Originals, versions and job records stay together.</small>';
        previewMove();
      }
      else if (operation==='tags') target.innerHTML='<label>Tags to add<input name="tags" required maxlength="542" placeholder="bench, spare">'+
        '<small>Separate tags with commas. Existing tags stay in place.</small></label>';
      else if (operation==='removeTags') {
        const tags=new Map();
        for (const row of selected.values()) for (const tag of row.tags) {
          const key=tag.toLowerCase();
          tags.set(key,{tag,n:(tags.get(key)?.n||0)+1});
        }
        const list=[...tags.values()].sort((a,b)=>a.tag.localeCompare(b.tag));
        target.innerHTML='<fieldset class="ml-remove"><legend>Choose up to 16 tags to remove</legend><div>'+
          list.map(({tag,n})=>'<label><input name="removeTags" type="checkbox" value="'+esc(tag)+'">'+esc(tag)+
            '<small>'+count(n,'model')+'</small></label>').join('')+'</div></fieldset>'+
          '<p class="ml-help">Only checked tags are removed. All other tags stay in place.</p>';
      }
      else if (operation==='category') target.innerHTML='<label>New category<input name="category" list="ml-categories" maxlength="64">'+
        '<small>Leave blank to clear the existing category.</small></label>'+suggestions('categories',page.categories);
      else target.textContent='';
    }
    async function applySelection(form) {
      const fields=new FormData(form),data=Object.fromEntries(fields), key=data.operation;
      if (key==='folder') {
        data.folder=previewMove();
        if (data.folder===null) return;
        form.querySelector('[type=submit]').disabled=true;
      }
      if (key==='removeTags') {
        data.removeTags=fields.getAll('removeTags');
        if (!data.removeTags.length || data.removeTags.length>16) return notify('Choose 1 to 16 tags to remove.',true);
      }
      const changes=['favorite','unfavorite'].includes(key)?{favorite:key==='favorite'}:
        key==='tags'?{tags:data.tags.split(',').map(s=>s.trim()).filter(Boolean)}:{[key]:data[key]};
      const items=Array.from(selected.values(),({id,revision})=>({id,revision}));
      // A move is one transaction. Keep Cancel and Back from leaving the
      // review until the host confirms whether the selection changed.
      const review=form.closest('.ml-form-wrap');
      review.inert=true;
      notify(key==='folder'?'Moving models…':'Saving changes…');
      let updated;
      try {({updated}=await call('organize',{items,changes}));}
      finally {review.inert=false;}
      selected.clear();
      selecting=false;
      filter.offset=0;
      returnY=0;
      await load(false,count(updated,'model')+' updated.'+(key==='folder'?' Moved to '+(data.folder||'Unfiled')+'.':''));
      if (key==='folder' && display==='browse' && filter.view!=='archive')
        find('.ml-notice')?.insertAdjacentHTML('beforeend',control('destination',data.folder?'Open folder':'View Unfiled','link',
          'data-key="'+esc(data.folder)+'"'));
    }
    function edit(fromCard=false) {
      screen('edit','<div class="ml-form-wrap">'+heading('Edit model',control('cancel','Cancel','link'))+
        '<form class="ml-form" autocomplete="off"'+(fromCard?' data-from-card':'')+'>'+
        '<label class="ml-wide">Model name<input name="title" value="'+esc(item.title)+'" maxlength="120" required></label>'+
        folderInput(item.folder)+
        '<label>Category<input name="category" list="ml-categories" maxlength="64" placeholder="e.g. Fixtures" value="'+esc(item.category)+'"></label>'+
        suggestions('categories',page.categories)+
        '<label class="ml-wide">Tags<input name="tags" placeholder="Prototype, bench, tools" value="'+esc(item.tags.join(', '))+'" maxlength="542">'+
        '<small>Separate up to 16 tags with commas.</small></label>'+
        '<label class="ml-wide">Description<textarea name="description" maxlength="2400" rows="4" placeholder="Add design notes…">'+esc(item.description)+'</textarea></label>'+
        '<label class="ml-wide">Preferred setup<textarea name="setup" maxlength="400" rows="2" placeholder="Printer, profile, nozzle, material…">'+esc(item.setup)+'</textarea>'+
        '<small>Reference notes only. No settings are sent to a printer.</small></label>'+
        '<div class="ml-wide">'+emptyStatus+'<button type="submit" class="btn primary">Save changes</button></div></form></div>');
      find('input').focus({preventScroll:true});
    }
    function confirmChange(action) {
      const restoring=action==='restore';
      screen('confirm','<div class="ml-form-wrap">'+heading(restoring?'Restore version '+version+'?':'Archive this model?')+
        '<p class="ml-note">'+esc(item.title)+'</p><p>'+(restoring?
          'Version '+(item.version+1)+' will use the exact file from v'+version+'. All earlier versions and the model details will stay available.':
          'This moves the model and all its versions to the archive. You can bring it back at any time.')+'</p>'+emptyStatus+
        '<div class="ml-actions">'+control('cancel','Cancel')+control('confirm-'+action,restoring?'Restore as new version':'Archive model','primary')+'</div></div>');
      find('[data-ml=cancel]').focus();
    }
    async function save(changes,message='Changes saved.') {
      const fromCard=!!find('form[data-from-card]');
      await call('edit',{id:item.id,revision:item.revision,changes});
      if (fromCard) return load(false,message);
      await openItem(item.id,version,message);
    }
    async function favorite(b) {
      const row=display==='detail'?item:page.models.find(r=>r.id===b.dataset.record);
      if (!row) return;
      const changes={favorite:!row.favorite};
      if (demo) Object.assign(demo.items.find(r=>r.id===row.id),changes);
      else await call('edit',{id:row.id,revision:row.revision,changes});
      if (!b.isConnected) return;
      if (display==='detail') {
        row.revision++;
        Object.assign(row,changes);
        b.setAttribute('aria-pressed',String(row.favorite));
        b.title=row.favorite?'Remove from favorites':'Add to favorites';
      } else {
        const ticket=++searchID;
        const result=await readPage();
        if (ticket!==searchID) return;
        page=result;
        browse(false,'',true);
        [...panel.querySelectorAll('.ml-star')].find(el=>el.dataset.record===row.id)?.focus({preventScroll:true});
      }
    }
    function review(input,adding=false) {
      if (demo || importing || selecting) return;
      const files=Array.from(input||[]);
      if (!adding && !files.length) return;
      if (files.length>(adding?1:50)) {
        notify(adding?'Select one file for a new version.':'Choose up to 50 files at a time.',true);
        return;
      }
      const note=find('.ml-form [name=note]')?.value||'';
      const folder=find('.ml-form [name=folder]')?.value ?? filter.folder;
      pending=files;
      const rows=files.map(file=>'<li><span>'+esc(file.name)+'</span><small>'+size(file.size)+'</small></li>').join('');
      const label=adding?'Add version '+(item.version+1):'Import '+count(files.length,'model');
      screen(adding?'new':'import','<div class="ml-form-wrap">'+heading(label,control('cancel','Cancel','link'))+
        '<p class="ml-help">'+(adding?'Keep all previous versions of <b>'+esc(item.title)+'</b>.':
        'Files will be stored on '+(mobile?'the host':'this')+' computer. Identical files are skipped.')+'</p>'+
        '<form class="ml-form" autocomplete="off"><div class="ml-wide ml-drop">'+
        '<ul class="ml-files">'+rows+'</ul>'+control('pick',svg('upload')+(files.length?'Change selection':'Choose a file'))+
        '<input class="ml-input" type="file" accept="'+accepted+'" hidden '+(adding?'':'multiple')+'><small>'+support+'</small></div>'+
        (adding?'<label class="ml-wide">Version note<input name="note" maxlength="240" value="'+esc(note)+'" placeholder="What changed?"></label>':
          '<div class="ml-wide">'+folderInput(folder)+'</div>')+
        '<div class="ml-wide">'+emptyStatus+'<button type="submit" class="btn primary" '+(files.length?'':'disabled')+'>'+label+'</button></div></form></div>');
    }
    async function storeFiles(form) {
      const adding=display==='new';
      const details=adding?{id:item.id,revision:item.revision,note:form.elements.note.value}:
        {folder:form.elements.folder.value};
      const results=[], list=[...panel.querySelectorAll('.ml-files li')];
      const controls=[...panel.querySelectorAll('button,input')];
      const ticket=serial;
      let interrupted=false;
      importing=true;
      controls.forEach(c=>c.disabled=true);
      try {
        for (const [i,file] of pending.entries()) {
          if (!root.isConnected || ticket!==serial) return;
          notify('Importing '+(i+1)+' of '+pending.length+' · '+file.name);
          const detail=list[i].querySelector('small');
          detail.textContent='Reading…';
          let result;
          try {
            if (!file.size || file.size>64*1024*1024) throw Error('Choose a nonempty file up to 64 MiB.');
            result=await call('import',{name:file.name,...details},file);
            detail.textContent=result.duplicate?'Already saved · v'+result.version:'Saved';
          } catch (error) {
            result={error:safeMessage(error)};
            if (error.interrupted || error.name==='AbortError') {
              // A lost response cannot tell us whether this file committed.
              // Do not advance the batch or repeat the ambiguous write.
              interrupted=true;
              results.push(result);
              detail.textContent='Check library';
              for (let j=i+1;j<pending.length;j++) results.push({error:'Not sent'});
              break;
            }
            detail.textContent='Skipped';
          }
          results.push(result);
        }
      } finally {
        importing=false;
        controls.forEach(c=>c.disabled=false);
      }
      if (!root.isConnected || ticket!==serial) return;
      const chosen=pending;
      pending=[];
      if (results.length===1 && results[0].id && !results[0].duplicate) {
        if (!adding) {filter={...defaults};advanced=false;}
        const {id,version:n}=results[0];
        await openItem(id,n,adding?'Version '+n+' saved.':'Model imported.');
        return;
      }
      if (results.length===1 && results[0].error) {
        pending=chosen;
        notify(results[0].error,true);
        return;
      }
      const n=results.filter(r=>!r.error && !r.duplicate).length;
      const rows=results.map((r,i)=>'<li><span>'+esc(chosen[i].name)+'</span>'+
        (r.error?'<small class="ml-bad">'+esc(r.error)+'</small>':
          '<button type="button" data-ml="matched" data-record="'+esc(r.id)+'" data-version="'+r.version+'">'+
          (r.duplicate?'Already saved as '+esc(r.title)+' · v'+r.version:'View model')+icon('right',16)+'</button>')+'</li>').join('');
      screen('receipt','<div class="ml-form-wrap">'+heading(n+' of '+results.length+' imported')+'<p class="ml-help">'+
        (n===results.length?'Your originals are saved on '+(mobile?'the host':'this')+' computer.':
          interrupted?'Import interrupted. Check the library before retrying.':'Duplicates and unreadable files were skipped. No existing version was replaced.')+
        '</p>'+emptyStatus+'<ul class="ml-files">'+rows+'</ul><div class="ml-actions">'+
        (adding?control('cancel','Back to model'):'')+control('back','View library','primary')+'</div></div>');
    }
    async function download() {
      const {name}=record(),ticket=serial;
      const blob=await call('download',{id:item.id,version});
      if (!panel.isConnected || ticket!==serial) return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download=name;
      panel.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
    function closeView() {
      pending=[];
      if (display==='organize') {browse();return;}
      if (['detail','import','receipt'].includes(display)||find('form[data-from-card]')) return load();
      if (find('.ml-stale:not(:empty)')) return openItem(item.id,version);
      if (['confirm','edit','new'].includes(display)) showDetail();
    }
    async function click(b) {
      const op=b.dataset.ml;
      switch (op) {
        case 'repeat':case 'history':case 'run':case 'result':case 'quick-edit':return linkedAction(op,b.dataset.record);
        case 'production':return openProduction(display==='detail'?{model:item.id,version,title:item.title}:{});
        case 'jobs':case 'prepare':case 'slices':return openSlices(op);
        case 'retry':return load();
        case 'check':return load(true);
        case 'recover':return load('recover');
        case 'refresh':
          pending=[];
          if (selecting) {
            selecting=false;
            selected.clear();
            return load();
          }
          return openItem(item.id,version);
        case 'back':pending=[];return load();
        case 'storage':{
          const details=find('.ml-storage');
          details.open=true;
          details.querySelector('summary').focus({preventScroll:true});
          details.scrollIntoView({block:'center'});
          return;
        }
        case 'pick':find('.ml-input').click();return;
        case 'layout':{
          layout=b.dataset.key;
          for (const btn of panel.querySelectorAll('[data-ml=layout]'))
            btn.setAttribute('aria-pressed',String(btn===b));
          const grid=find('.ml-grid');
          if (grid) grid.className='ml-grid ml-view-'+layout+(layout==='list'?' ml-list':'');
          return;
        }
        case 'folders':
          foldersOpen=!foldersOpen;
          renderFolders();
          return;
        case 'folder-node':
          clearTimeout(timer);
          if (filter.view==='unfiled') {
            filter.view='all';
            for (const el of panel.querySelectorAll('[data-section]'))
              el.setAttribute('aria-pressed',String(el.dataset.section==='all'));
          }
          filter.folder=b.dataset.key;
          find('[data-choice=folder]').value=filter.folder;
          filter.offset=0;
          await search();
          find('.ml-crumbs [aria-current]')?.focus({preventScroll:true});
          return;
        case 'done':find('.ml-sheet').close();return;
        case 'filters':
          if (mobile) {
            const sheet=find('.ml-sheet');
            sheet.onclose=()=>b.setAttribute('aria-expanded','false');
            sheet.onclick=e=>{
              if (e.target!==sheet) return;
              const r=sheet.getBoundingClientRect();
              if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) sheet.close();
            };
            b.setAttribute('aria-expanded','true');
            sheet.showModal();
            return;
          }
          advanced=!advanced;
          find('#ml-filters').hidden=!advanced;
          b.setAttribute('aria-expanded',String(advanced));
          return;
        case 'clear-filters':case 'chip':
          for (const field of panel.querySelectorAll('#ml-filters [data-choice]')) {
            const key=field.dataset.choice;
            if (op==='clear-filters' || key===b.dataset.key) field.value=filter[key]=defaults[key];
          }
          filter.offset=0;
          if (op==='chip') find('.ml-filter').focus({preventScroll:true});
          clearTimeout(timer);
          return search();
        case 'readiness':{
          clearTimeout(timer);
          filter.show=filter.show===b.dataset.key?'':b.dataset.key;
          find('[data-choice=show]').value=filter.show;
          filter.offset=0;
          await search();
          find('[data-ml=readiness][data-key="'+b.dataset.key+'"]')?.focus({preventScroll:true});
          return;
        }
        case 'section':return section(b.dataset.section);
        case 'clear':return section('all');
        case 'next':case 'prev':
          filter.offset+=page.pageSize*(op==='next'?1:-1);
          dialog.scrollTop=0;
          return search();
        case 'select':
          selected.clear();
          selecting=!selecting;
          return browse();
        case 'select-page':return selectRows(page.models,page.models.every(r=>selected.has(r.id)));
        case 'move':return organize(true);
        case 'destination':
          foldersOpen=!!b.dataset.key;
          return section(b.dataset.key?'all':'unfiled',b.dataset.key);
        case 'target-folder':case 'use-folder':case 'unfiled':{
          const button=find('[data-ml=unfiled]');
          const chosen=op==='unfiled'&&button.getAttribute('aria-pressed')!=='true';
          button.setAttribute('aria-pressed',String(chosen));
          const folder=op==='use-folder'?filter.folder:b.dataset.key||'';
          find('[name=folder]').value=folder;
          const picker=find('.ml-picker');
          if (picker) picker.innerHTML=folderTree(folder,true);
          if (op==='target-folder') picker.querySelector('[aria-current]').focus({preventScroll:true});
          previewMove();
          return;
        }
        case 'organize':return organize();
        case 'open':
          if (selecting) return selectRows(page.models.filter(r=>r.id===b.dataset.record),selected.has(b.dataset.record));
          return openItem(b.dataset.record);
        case 'matched':return openItem(b.dataset.record,Number(b.dataset.version));
        case 'favorite':return favorite(b);
        case 'previous-job':case 'version':version=Number(b.dataset.version||b.dataset.key);part=0;showDetail();return;
        case 'cancel':
          if (display==='receipt') {showDetail();return;}
          return closeView();
      }
      if (demo || !item) return;
      switch (op) {
        case 'download':return download();
        case 'new':review([],true);return;
        case 'edit':edit();return;
        case 'archive':case 'restore':confirmChange(op);return;
        case 'confirm-restore':{
          const result=await call('restore',{id:item.id,revision:item.revision,version});
          return openItem(item.id,result.version,'Restored as v'+result.version+'.');
        }
        case 'unarchive':return save({archived:false},'Moved back to the library.');
        case 'confirm-archive':
          await call('edit',{id:item.id,revision:item.revision,changes:{archived:true}});
          return load(false,'Model archived. Open Archive to bring it back.');
        case 'index':
          if (mobile) return;
          await call('index',{id:item.id,revision:item.revision,version});
          covers.clear();
          return openItem(item.id,version,'Preview rebuilt.');
      }
    }

    panel.onclick=guarded(async event=>{
      const button=event.target.closest('[data-ml]');
      if (!button || button.disabled || importing) return;
      button.disabled=true;
      try {await click(button);}
      finally {button.disabled=false;}
    });
    panel.onsubmit=guarded(async event=>{
      event.preventDefault();
      if (importing) return;
      const form=event.target;
      if (display==='new'||display==='import') return storeFiles(form);
      if (!['edit','organize'].includes(display)) return;
      const button=form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled=true;
      try {
        if (display==='organize') return await applySelection(form);
        const data=Object.fromEntries(new FormData(form));
        data.tags=data.tags.split(',').map(s=>s.trim()).filter(Boolean);
        await save(data);
      }
      finally {button.disabled=false;}
    });
    panel.oninput=e=>{
      if (display==='organize'&&e.target.name==='folder') {
        find('[data-ml=unfiled]').setAttribute('aria-pressed','false');
        previewMove();
        return;
      }
      if (display!=='browse' || e.target.type!=='search') return;
      clearTimeout(timer);
      filter.q=e.target.value;
      filter.offset=0;
      searchID++;
      timer=setTimeout(search,130);
    };
    panel.onchange=guarded(async e=>{
      const input=e.target;
      if (input.name==='operation') {organizeInput(input.value);return;}
      if (input.type==='file') {
        if (input.files.length) review(input.files,display==='new');
        input.value='';
      } else if (input.classList.contains('ml-part')) {
        part=Number(input.value);
        await showView();
      } else if (input.dataset.choice) {
        filter[input.dataset.choice]=input.value;
        filter.offset=0;
        clearTimeout(timer);
        await search();
      }
    });
    panel.ondragover=e=>{
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      if (!demo && !selecting && !importing && ['browse','import','new'].includes(display)) panel.classList.add('ml-drag');
    };
    panel.ondragleave=e=>{if (!panel.contains(e.relatedTarget)) panel.classList.remove('ml-drag');};
    panel.ondrop=e=>{
      e.preventDefault();
      panel.classList.remove('ml-drag');
      if (['browse','import','new'].includes(display)) review(e.dataTransfer.files,display==='new');
    };
    function goBack() {
      const sheet=find('.ml-sheet[open]');
      if (sheet) {sheet.close();return true;}
      if (dialog.classList.contains('mv-open')) {find('[data-camera=expand]')?.click();return true;}
      if (importing || display==='organize'&&find('.ml-form-wrap')?.inert) return true;
      if (display==='slicing' || display==='production') {slicing?.back();return true;}
      if (display==='browse' && selecting) {
        selected.clear();
        selecting=false;
        browse();
        return true;
      }
      if (['detail','import','receipt','confirm','edit','new','organize'].includes(display)) {
        guarded(closeView)();
        return true;
      }
      return false;
    }
    dialog.addEventListener('cancel',e=>{
      if (!e.defaultPrevented && !dialog.classList.contains('mv-open') && goBack()) e.preventDefault();
    },{signal:signal.signal});
    function stale(message,label) {
      const spot=find('.ml-stale');
      if (spot && !spot.childElementCount) spot.innerHTML='<span>'+message+'</span>'+control('refresh',label);
    }
    async function synchronize(changed,first,libraryChanged) {
      // Never acknowledge a token before the initial library read renders.
      if (!display) return false;
      if (busy || importing || dialog.classList.contains('mv-open')) return false;
      if (display==='slicing' || display==='production') return slicing?.refresh(changed);
      if (!changed.has('library') && (!changed.has('jobs') || !['browse','detail'].includes(display))) return;
      if (display==='setup' || display==='failed') {
        if (!first || display==='setup') await load();
        return;
      }
      if (selecting) {
        if (!libraryChanged) return;
        stale('The library changed. Your selection is still here.','Clear selection and refresh');
        return false;
      }
      const ticket=searchID;
      const current=()=>ticket===searchID && !busy && !dialog.classList.contains('mv-open') && root.isConnected;
      if (display==='browse') {
        const [status,results]=await Promise.all([changed.has('library')?call('status'):storage,readPage()]);
        if (!current()) return false;
        if (!valid(status) || !status.ready) throw Error();
        const complete=page.models.filter(row=>row.tone!==null).length<=panel.querySelectorAll('.ml-cover canvas').length;
        if (complete && JSON.stringify(page)===JSON.stringify(results) && JSON.stringify(storage)===JSON.stringify(status)) return;
        storage=status;
        page=results;
        browse(false,'',true);
        return;
      }
      if (!['detail','edit','new','confirm'].includes(display)) return;
      if (find('.ml-stale:not(:empty)')) return false;
      const latest=await readModel(item.id);
      if (!current()) return false;
      if (latest.revision===item.revision) {
        if (display==='detail' && JSON.stringify(latest)!==JSON.stringify(item)) {
          item=latest;
          showDetail('',true);
        }
        if (display==='detail' && record().views[part] && find('.ml-stage .ml-empty:not([role=status])')) await showView();
        return;
      }
      const pinned=latest.versions.find(row=>row.version===version);
      if (display==='detail' && pinned?.sha256===record().sha256 &&
          JSON.stringify(pinned.views)===JSON.stringify(record().views)) {
        item=latest;
        showDetail('',true);
        return;
      }
      stale('This model changed. Review the latest version before saving.',
        display==='edit'||display==='new'?'Discard edits and refresh':'Refresh model');
      return false;
    }
    const refresh=demo?()=>{}:window.CircuitModelSync.watch(call,signal.signal,synchronize,online=>{
      const el=find('.ml-connection');
      const text=online?'':'Live updates paused. Check your connection. Changes may be missing.';
      if (el.textContent!==text) el.textContent=text;
    });
    load();
    return {back:goBack,refresh,busy:()=>Boolean(busy || importing || slicing?.busy()),dispose(){
      signal.abort();
      covers.clear();
      stop();
      pending=[];
    }};
  }
  window.CircuitModels=Object.freeze({mount});
})();
