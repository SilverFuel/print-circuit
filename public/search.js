// Search only the fields the dashboard displays. No index or query is persisted.
(() => {
  'use strict';
  const links = {
    live:'connected online reporting', waiting:'connected online syncing',
    unseen:'offline disconnected unreachable missing', disconnected:'offline unreachable lost',
    lost:'reconnecting', stale:'connected online outdated overdue',
    searching:'finding', connecting:'connecting', saved:'saved',
  };
  const states = {
    printing:'running active busy', preparing:'starting preparing active busy',
    paused:'pause stuck halted attention', failed:'failure error stopped attention',
    finished:'done complete completed success successful', idle:'ready available free standby',
    unknown:'partial incomplete listening job',
  };

  function normalize(value) {
    return String(value ?? '').normalize('NFKD').toLowerCase()
      .replace(/\p{M}/gu,'').replace(/ß/g,'ss')
      .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }
  const compact = text => text.replaceAll(' ','');
  const numeric = text => /\p{N}/u.test(text);

  // A single insertion, deletion, substitution or adjacent key swap.
  // Compare whole words so a spelling error cannot silently change a code.
  function near(a,b) {
    if(a.length<4 || b.length<4 || Math.abs(a.length-b.length)>1)return false;
    if(a.length>b.length)return near(b,a);
    let i=0;
    while(i<a.length && a[i]===b[i])i++;
    if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
    return a.slice(i+1)===b.slice(i+1) ||
      (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
  }

  // Rack 2 must not match Rack 20, even with the spaces removed.
  function contains(text,term) {
    if(!numeric(term))return text.includes(term);
    for(let i=text.indexOf(term);i>=0;i=text.indexOf(term,i+1)){
      if(numeric(term[0]) && i && numeric(text[i-1]))continue;
      const end=i+term.length;
      if(numeric(term.at(-1)) && end<text.length && numeric(text[end]))continue;
      return true;
    }
    return false;
  }

  function matches(device,query) {
    if(!device || device.hidden)return false;
    const input=String(query??'').trim();
    if(!input)return true;
    const link=device.connection || 'live';
    const live=link==='live';
    const model=compact(normalize(device.model));
    const fields=[device.name,device.location];
    const codes=[model];
    const aliases=[link,links[link]];
    const status=window.CircuitStatus;
    const key=status.key({...device,connection:link});
    if(status.group(key)==='unknown'){
      aliases.push('unknown',states.unknown);
      codes.push('Job unknown',status.label(key));
    }
    if(model==='x1c')codes.push('X1 Carbon');
    if(model==='x1carbon')codes.push('X1C');
    if(model==='h2dpro')codes.push('H2D');
    if(link==='unseen')codes.push('Not found');
    if(link==='saved')codes.push('Monitoring off');
    if(live){
      if(key!=='unknown')aliases.push(key,states[key]);
      fields.push(device.job,device.fault,device.faultDetail);
      if(device.fault){
        aliases.push('attention alert issue fault');
        const problem=[device.fault,device.faultDetail].join(' ');
        if(/blocked|clog|jam|stuck|tangle/i.test(problem))aliases.push('stuck jam jammed');
        if(/run[ -]?out|out of filament/i.test(problem))aliases.push('stuck runout');
      }
      codes.push(device.tool,device.speed,device.material);
      for(const unit of device.units||[]){
        codes.push(unit.name);
        for(const slot of unit.slots||[])if(!slot.empty)codes.push(slot.material);
      }
    }
    const phrases=fields.filter(Boolean).map(normalize);
    const joined=phrases.map(compact);
    const words=phrases.flatMap(s=>s.split(' ')).concat(joined).filter(s=>!numeric(s));
    const exact=new Set(codes.filter(Boolean).map(s=>compact(normalize(s))));
    const tags=aliases.filter(Boolean).flatMap(s=>normalize(s).split(' '));
    // A standalone model query such as A1 should not also find an A2L
    // because it happens to sit in "Rack A · 1". Explicit rack queries
    // still use both parts of the shelf position together.
    const single=compact(normalize(input));
    if(/^(?:a1|[aphx]\d[cdelps])$/.test(single)){
      return model.startsWith(single) || exact.has(single) || phrases.some(s=>s.split(' ').includes(single));
    }
    // Do not treat "connected" as a substring of "disconnected". Do not
    // search bare digits inside model, tool, filament and AMS identifiers.
    function termMatches(term,quoted) {
      if(exact.has(term) || tags.includes(term))return true;
      if(joined.some(s=>contains(s,term)))return true;
      if(quoted)return false;
      if(/^[aphx]\d$/.test(term) && model.startsWith(term))return true;
      if(!numeric(term)){
        if([...exact].some(s=>s.includes(term)))return true;
        if(term.length>=3 && tags.some(s=>s.startsWith(term)))return true;
        if(term.length>=4 && (words.some(s=>near(term,s)) || tags.some(s=>near(term,s))))return true;
      }
      return false;
    }
    // Keep split model codes and shelf positions together before matching
    // the remaining words independently across name, location and job.
    let found=false;
    for(const part of input.matchAll(/"([^"]+)"|([^"]+)/g)){
      const quoted=part[1]!==undefined;
      const text=normalize(part[1]??part[2]).replace(/^bambu(?: *lab)? +(?=[aphx] *\d)/,'');
      if(!text)continue;
      found=true;
      const terms=quoted?[compact(text)]:text
        .replace(/\b(?:out of filament|filament run out)\b/g,'runout')
        .replace(/\bneeds? attention\b/g,'attention')
        .replace(/\bams +(\d+) +([hp])\b/g,'ams$1$2')
        .replace(/\bams +(\d+[a-z]*)\b/g,'ams$1')
        .replace(/\b([a-z]) *(\d+) +([a-z])\b/g,'$1$2$3')
        .replace(/\b([a-z]) +(\d+)/g,'$1$2').split(' ');
      if(!terms.every(term=>termMatches(term,quoted)))return false;
    }
    return found;
  }
  window.CircuitSearch=Object.freeze({matches});
})();
