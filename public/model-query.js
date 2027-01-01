// Same search and organization rules for the host's private catalog and the
// fictional offline collection. Only the requested page goes over the wire.
(() => {
  'use strict';
  function fold(text) {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  }
  const compare = new Intl.Collator(undefined, {numeric:true, sensitivity:'base'}).compare;
  function search(records, options = {}, reviewable = false) {
    const {q = '', folder = '', category = '', format = '', tag = '', view = 'all', show = '',
      sort = 'recent', offset = 0} = options;
    const words = fold(q).trim().split(/\s+/).filter(Boolean);
    const folders = new Map(), categories = new Set(), tags = new Set();
    const counts = {all:0, favorites:0, archive:0, unfiled:0};
    const hits = [];
    // Both shortcuts describe the same search, across all pages. A passed
    // inspection alone cannot make an archived or superseded plate reusable.
    const repeats = reviewable?{ready:0, next:0}:null;
    for (const row of records) {
      if (row.archived) counts.archive++;
      else {
        counts.all++;
        if (row.favorite) counts.favorites++;
        if (!row.folder) counts.unfiled++;
      }
      if (!!row.archived !== (view === 'archive')) continue;
      if (row.folder) {
        let prefix = '';
        for (const part of row.folder.split('/')) {
          prefix += (prefix ? '/' : '') + part;
          folders.set(prefix,(folders.get(prefix)||0)+1);
        }
      }
      if (row.category) categories.add(row.category);
      for (const value of row.tags) tags.add(value);
      if ((view === 'favorites' && !row.favorite) || (view === 'unfiled' && row.folder) ||
          (folder && row.folder !== folder && !row.folder.startsWith(folder + '/')) ||
          (category && row.category !== category) || (tag && !row.tags.includes(tag)) ||
          (format && row.format !== format)) continue;
      const {run,slice}=row.activity||{};
      if (words.length) {
        const haystack = fold([row.title,row.folder,row.category,...row.tags,row.description,
          row.name,row.format,row.setup,row.history,run?.printer,run?.material,slice?.printer,slice?.material].join(' '));
        if (!words.every(word => haystack.includes(word))) continue;
      }
      const canRepeat=reviewable && !row.archived && run?.repeatable===true;
      if (repeats && !row.archived) repeats[canRepeat?'ready':'next']++;
      // Apply these before paging, so shortcuts and cleanup views search
      // the entire selection rather than just the visible thumbnails.
      if (show==='untagged' && row.tags.length || show==='category' && row.category ||
          show==='preview' && row.tone!==null || show==='versions' && row.version<2 ||
          show==='sliced' && slice?.status!=='completed' || show==='jobs' && !run ||
          show==='passed' && run?.status!=='passed' ||
          show==='repeat' && !canRepeat || show==='next' && (!reviewable || row.archived || canRepeat) ||
          show==='active' && !['reserved','printing'].includes(run?.status) ||
          show==='review' && !run?.held && !['partial','failed'].includes(run?.status) &&
            !['failed','interrupted'].includes(slice?.status) && !slice?.warnings) continue;
      const {description, setup, history, ...card} = row;
      hits.push(card);
    }
    hits.sort((a,b) => (sort === 'name' ? compare(a.title,b.title) : sort === 'size' ? b.bytes-a.bytes :
      sort === 'oldest' ? a.created-b.created : sort === 'versions' ? b.version-a.version :
      sort === 'job' ? (b.activity?.run?.at||0)-(a.activity?.run?.at||0) :
      sort === 'added' ? b.created-a.created : b.modified-a.modified) || compare(a.title,b.title) || a.id.localeCompare(b.id));
    const pageSize = 24;
    const start = Math.min(offset, Math.max(0,Math.floor((hits.length-1)/pageSize)*pageSize));
    const choices = set => [...set].sort(compare);
    const paths=choices(folders.keys());
    return {models:hits.slice(start,start+pageSize), total:hits.length, offset:start, pageSize, counts, repeats,
      folders:paths, folderCounts:paths.map(path=>folders.get(path)), categories:choices(categories), tags:choices(tags)};
  }
  const api = Object.freeze({search});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.CircuitModelQuery = api;
})();
