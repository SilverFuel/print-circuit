// Care is a browser-local work log. It never acknowledges a printer alert.
(() => {
  'use strict';
  const key = 'care';
  const recentLimit = 12;
  const flag = '<span class="careFlag" aria-hidden="true"></span>';
  const live = (ctx,d) => ctx && ctx.monitoring !== false && d?.connection === 'live' && !d.hidden;

  function issues(d) {
    if (d.issues?.length) return d.issues;
    if (!d.fault && d.state !== 'paused' && d.state !== 'failed') return [];
    return [{label:d.fault || (d.state === 'paused' ? 'Paused' : 'Failed'), detail:d.faultDetail || ''}];
  }

  function read(ctx) {
    const db = ctx.read(key,{next:1,prior:0,rows:[]});
    if (!Number.isSafeInteger(db?.next) || !Number.isSafeInteger(db.prior) || !Array.isArray(db.rows) ||
        !db.rows.every(r=>Number.isSafeInteger(r?.number) && typeof r.label==='string' &&
          typeof r.title==='string' && Number.isFinite(r.at))) return null;
    return db;
  }

  // A missing printer, a delta received after reconnect, or a truncated list
  // cannot establish that work on the previous warning is complete.
  function cleared(ctx,d,row) {
    if (!live(ctx,d) || !['idle','finished','printing','preparing','paused','failed'].includes(d.state)) return false;
    if (issues(d).some(issue=>issue.label === row.label)) return false;
    if (row.source === 'state') return !['paused','failed'].includes(d.state);
    if (row.source === 'fault') return d.fault === null && !d.faultDetail && !['paused','failed'].includes(d.state);
    if (!Array.isArray(d.issues) || d.issues.length >= 12) return false;
    return ctx.sample || (row.source === 'hms' ? d.hmsReported === true : d.errorReported === true);
  }

  function observe(ctx) {
    if (!ctx || ctx.monitoring === false) return;
    const db = read(ctx);
    if (!db?.rows.length) return;
    const devices = new Map(ctx.devices.map(d=>[d.id,d]));
    let changed = false;
    const rows = db.rows.map(row=>{
      if (!row.open || !cleared(ctx,devices.get(row.device),row)) return row;
      changed = true;
      return {...row,open:false};
    });
    if (changed) ctx.write(key,{...db,rows});
  }

  function current(db,d,label) {
    return db.rows.find(row=>row.open && row.device === d.id && row.label === label);
  }

  function undo(row) {
    return '<button type="button" data-care="undo" data-entry="'+row.number+'" class="careUndo">Undo</button>';
  }

  function controls(ctx,issue,row) {
    if (row) return '<span role="status" class="careSaved">'+flag+'Care logged</span>'+undo(row);
    return '<button type="button" class="careLog" data-care="log" data-label="'+ctx.esc(issue.label)+
      '" aria-label="Log care for '+ctx.esc(issue.label)+'">Log care</button>';
  }

  function button(ctx,d,issue) {
    if (!live(ctx,d) || !issue?.label || !issues(d).some(i=>i.label===issue.label)) return '';
    const db = read(ctx);
    if (!db) return '';
    return '<span class="careAction">'+controls(ctx,issue,current(db,d,issue.label))+'</span>';
  }

  function summary(ctx) {
    if (!ctx) return '';
    const db = read(ctx);
    if (!db) return '';
    const total = db.prior + db.rows.length;
    const names = new Map(ctx.devices.map(d=>[d.id,d.name]));
    const rows = db.rows.slice(0,recentLimit).map(row=>{
      const stamp = new Date(row.at).toLocaleString([], {dateStyle:'medium',timeStyle:'short'});
      return '<li><div><b>'+ctx.esc(names.get(row.device)||'Printer')+'</b> · '+ctx.esc(row.title)+
        '<small>'+ctx.esc(stamp)+'</small></div>'+undo(row)+'</li>';
    }).join('');
    return '<details class="careSummary"><summary>'+flag+'<b>'+total+' care '+(total===1?'entry':'entries')+
      '</b><span>Recent work</span></summary>'+
      (rows?'<ol>'+rows+'</ol>':'<p>Choose Log care beside a printer warning to record your work here.</p>')+
      '<p>Saved in this browser. Logging care leaves printer alerts unchanged.</p></details>';
  }

  function handle(target,ctx,d) {
    const action = target?.dataset.care;
    if (!ctx || !['log','undo'].includes(action)) return false;
    const db = read(ctx);
    if (!db) {
      ctx.message('Could not read your care log. No changes made.');
      return true;
    }
    const inline = target.closest('.careAction');
    const panel = target.closest('.careSummary');
    let next, issue, row;
    if (action === 'log') {
      const device = ctx.devices.find(device=>device.id===d?.id);
      issue = live(ctx,device) && issues(device).find(i=>i.label===target.dataset.label);
      if (!issue) {
        ctx.message('This issue is no longer reporting. No entry added.');
        return true;
      }
      const previous = current(db,device,issue.label);
      if (previous) {
        if (inline) inline.innerHTML=controls(ctx,issue,previous);
        return true;
      }
      const {label,detail} = issue;
      const source = device.issues?.length ? (label.startsWith('Print error ') ? 'error' : 'hms')
        : device.fault ? 'fault' : 'state';
      const title = String(detail || label).slice(0,180);
      row = {number:db.next,device:device.id,label,source,title,at:Date.now(),open:true};
      // Bound completed history while retaining every unresolved issue.
      const rows = [row,...db.rows].filter((r,i)=>r.open || i<recentLimit);
      next = {next:db.next+1,prior:db.prior+db.rows.length+1-rows.length,rows};
    } else {
      row = db.rows.find(r=>r.number===Number(target.dataset.entry));
      if (!row) return true;
      next = {...db,rows:db.rows.filter(r=>r!==row)};
      const device = ctx.devices.find(device=>device.id===row.device);
      issue = live(ctx,device) && issues(device).find(i=>i.label===row.label);
    }

    if (!ctx.write(key,next)) {
      ctx.message('Could not save the care log. Check browser storage.');
      return true;
    }
    if (inline) {
      inline.innerHTML = issue ? controls(ctx,issue,action==='log'?row:null) : '';
      inline.classList.toggle('careWin',action==='log');
      inline.querySelector('button')?.focus({preventScroll:true});
    }
    if (panel) {
      const wrapper = panel.parentElement;
      panel.outerHTML = summary(ctx);
      const updated = wrapper.querySelector('.careSummary');
      updated.open = true;
      updated.querySelector('summary').focus({preventScroll:true});
      // A printer's detail panel can still be mounted behind the workshop.
      if (row.open && issue) {
        const stale = wrapper.ownerDocument.querySelector('.careAction [data-entry="'+row.number+'"]');
        if (stale) stale.closest('.careAction').innerHTML=controls(ctx,issue,null);
      }
    }
    if (action==='undo') ctx.message('Care entry removed.');
    return true;
  }

  window.CircuitCare = Object.freeze({observe,button,handle,summary});
})();
