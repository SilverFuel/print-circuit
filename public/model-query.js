// Same search and organization rules for the host's private catalog and the
// fictional offline collection. Only the requested page goes over the wire.
(() => {
  'use strict';
  function fold(text) {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  }
  const compare = new Intl.Collator(undefined, {numeric:true, sensitivity:'base'}).compare;
  function search(records, options = {}) {
    const {q = '', folder = '', category = '', format = '', tag = '', view = 'all',
      sort = 'recent', offset = 0} = options;
    const words = fold(q).trim().split(/\s+/).filter(Boolean);
    const folders = new Set(), categories = new Set(), tags = new Set();
    const counts = {all:0, favorites:0, archive:0, unfiled:0};
    const hits = [];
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
          folders.add(prefix);
        }
      }
      if (row.category) categories.add(row.category);
      for (const value of row.tags) tags.add(value);
      if ((view === 'favorites' && !row.favorite) || (view === 'unfiled' && row.folder) ||
          (folder && row.folder !== folder && !row.folder.startsWith(folder + '/')) ||
          (category && row.category !== category) || (tag && !row.tags.includes(tag)) ||
          (format && row.format !== format)) continue;
      if (words.length) {
        const haystack = fold([row.title,row.folder,row.category,...row.tags,row.description,
          row.name,row.format,row.setup,row.history].join(' '));
        if (!words.every(word => haystack.includes(word))) continue;
      }
      const {description, setup, history, ...card} = row;
      hits.push(card);
    }
    hits.sort((a,b) => (sort === 'name' ? compare(a.title,b.title) : sort === 'size' ? b.bytes-a.bytes :
      sort === 'added' ? b.created-a.created : b.modified-a.modified) || compare(a.title,b.title) || a.id.localeCompare(b.id));
    const pageSize = 24;
    const start = Math.min(offset, Math.max(0,Math.floor((hits.length-1)/pageSize)*pageSize));
    const choices = set => [...set].sort(compare);
    return {models:hits.slice(start,start+pageSize), total:hits.length, offset:start, pageSize, counts,
      folders:choices(folders), categories:choices(categories), tags:choices(tags)};
  }
  const api = Object.freeze({search});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.CircuitModelQuery = api;
})();
