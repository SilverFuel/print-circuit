// The layout belongs to this browser. Only opaque device IDs are saved.
(() => {
  'use strict';
  const memory = new Map();
  let last = [], editor;

  function storageKey(ids) {
    return ids[0]?.startsWith('example') ? 'pr-room-order-sample' : 'pr-room-order';
  }

  function read(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      const ids = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(ids)) return [...new Set(ids.filter(id => typeof id === 'string'))];
    } catch { /* Missing or unavailable storage uses discovery order. */ }
    return [];
  }

  function write(key, ids) {
    try {
      if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
      else localStorage.removeItem(key);
      memory.delete(key);
    } catch {
      memory.set(key, ids);
    }
  }

  function sort(devices) {
    const saved = read(storageKey(devices.map(d => d.id)));
    const positions = new Map(saved.map((id, i) => [id, i]));
    const rank = d => positions.get(d.id) ?? saved.length;
    const sorted = [...devices].sort((a, b) => rank(a) - rank(b));
    last = sorted.map(d => d.id);
    return sorted;
  }

  const cards = () => Array.from(editor.fleet.children).filter(el => el.matches('.card[data-id]'));
  const current = () => editor ? cards().map(el => el.dataset.id) : [...last];

  function move(id, slot) {
    const ids = current();
    const from = ids.indexOf(id);
    if (from < 0 || !Number.isInteger(slot) || slot < 1 || slot > ids.length || from === slot - 1) return;
    ids.splice(from, 1);
    ids.splice(slot - 1, 0, id);
    // Keep hidden printers in their previous slots when the visible set changes.
    const key = storageKey(ids), visible = new Set(ids);
    let i = 0;
    const merged = read(key).map(old => visible.has(old) ? ids[i++] : old);
    write(key, merged.concat(ids.slice(i)));
    last = ids;
  }

  function reset() {
    const ids = current();
    if (ids.length) write(storageKey(ids), []);
  }

  function tile(element) {
    const card = element?.closest('.card[data-id]');
    return card?.parentElement === editor.fleet ? card : null;
  }

  function focusMoved(card) {
    if (!card) return;
    card.focus({preventScroll:true});
    const reveal = () => {
      if (editor?.reveal !== reveal || document.activeElement !== card) return;
      const rect = card.getBoundingClientRect();
      const top = document.getElementById('arrangeBar').getBoundingClientRect().bottom;
      const bottom = innerHeight - document.getElementById('bottomRail').getBoundingClientRect().height;
      if (rect.top < top || rect.bottom > bottom) {
        card.scrollIntoView({block:'center', inline:'nearest'});
      }
    };
    // During a reshuffle the card starts at its old visual coordinates.
    // Only reveal the most recent keyboard move once that animation settles.
    editor.reveal = reveal;
    const shifts = (card.getAnimations?.() || []).filter(a =>
      a.effect.getKeyframes().some(frame => frame.transform) && a.effect.getTiming().iterations !== Infinity);
    if (shifts.length) Promise.allSettled(shifts.map(a => a.finished)).then(reveal);
    else reveal();
  }

  function commit(card, slot, focus) {
    const id = card.dataset.id;
    move(id, slot);
    editor.onChange(id, slot);
    if (focus && editor) focusMoved(cards().find(el => el.dataset.id === id));
  }

  function cancel() {
    const drag = editor?.drag;
    if (!drag) return;
    editor.drag = null;
    // A release over the same card can still dispatch a click after Escape,
    // lost capture or blur. Only a completed tap should open the slot picker.
    editor.suppressClick = true;
    if (drag.frame) cancelAnimationFrame(drag.frame);
    drag.card.classList.remove('dragging');
    drag.target?.classList.remove('dropTarget');
    if (drag.card.hasPointerCapture(drag.pointer)) drag.card.releasePointerCapture(drag.pointer);
  }

  function down(e) {
    if (e.button !== 0 || !e.isPrimary || editor.drag) return;
    editor.suppressClick = false;
    const card = tile(e.target);
    if (!card || e.target.closest('input, select, textarea, a')) return;
    // Let touch users scroll a tall list by swiping anywhere but the grip.
    if (e.pointerType === 'touch' && card.querySelector('.dragHandle') && !e.target.closest('.dragHandle')) return;
    card.setPointerCapture(e.pointerId);
    editor.drag = {card, pointer:e.pointerId, startX:e.clientX, startY:e.clientY};
  }

  function highlight(drag) {
    const target = tile(document.elementFromPoint(drag.x, drag.y));
    if (drag.target !== target) drag.target?.classList.remove('dropTarget');
    drag.target = target;
    drag.card.classList.add('dragging');
    if (target && target !== drag.card) target.classList.add('dropTarget');
  }

  function scrollEdge() {
    const drag = editor?.drag;
    if (!drag?.started) return;
    drag.frame = null;
    const edge = Math.min(84, innerHeight / 5);
    const dy = Math.min(0, drag.y - edge) + Math.max(0, drag.y + edge - innerHeight);
    if (dy && drag.x >= 0 && drag.x <= innerWidth) {
      const before = scrollY;
      window.scrollBy(0, Math.sign(dy) * Math.min(20, Math.ceil(Math.abs(dy) / 4)));
      if (scrollY !== before) {
        highlight(drag);
        drag.frame = requestAnimationFrame(scrollEdge);
      }
    }
  }

  function pointerMove(e) {
    const drag = editor.drag;
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!drag.started && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
    drag.started = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    highlight(drag);
    if (!drag.frame) drag.frame = requestAnimationFrame(scrollEdge);
  }

  function up(e) {
    const drag = editor.drag;
    if (!drag || e.pointerId !== drag.pointer) return;
    const target = drag.started && tile(document.elementFromPoint(e.clientX, e.clientY));
    cancel();
    editor.suppressClick = !!drag.started;
    if (target && target !== drag.card && editor.fleet.contains(drag.card)) {
      commit(drag.card, cards().indexOf(target) + 1, false);
    }
  }

  function keydown(e) {
    if (e.key === 'Escape' && editor.drag) {
      cancel();
      e.stopPropagation();
      return;
    }
    const card = tile(e.target);
    if (!card || e.target !== card || editor.drag || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = cards(), i = all.indexOf(card);
    const nextRow = all.findIndex(el => el.offsetTop !== all[0].offsetTop);
    const columns = nextRow === -1 ? all.length : nextRow;
    let next;
    switch (e.key) {
      case 'ArrowLeft': next = i - 1; break;
      case 'ArrowRight': next = i + 1; break;
      case 'ArrowUp': next = i - columns; break;
      case 'ArrowDown': next = i + columns; break;
      case 'Home': next = 0; break;
      case 'End': next = all.length - 1; break;
      default: return;
    }
    e.preventDefault();
    if (next >= 0 && next < all.length && next !== i) commit(card, next + 1, true);
  }

  function end() {
    cancel();
    editor?.listeners.abort();
    editor = null;
  }

  function begin(fleet, onChange) {
    if (editor?.fleet === fleet) { editor.onChange = onChange; return; }
    end();
    const listeners = new AbortController();
    const options = {signal:listeners.signal};
    editor = {fleet, onChange, listeners};
    fleet.addEventListener('pointerdown', down, options);
    fleet.addEventListener('pointermove', pointerMove, options);
    fleet.addEventListener('pointerup', up, options);
    for (const type of ['pointercancel','lostpointercapture']) {
      fleet.addEventListener(type, e => { if (e.pointerId === editor.drag?.pointer) cancel(); }, options);
    }
    fleet.addEventListener('keydown', keydown, options);
    fleet.addEventListener('click', e => {
      if (editor.suppressClick && e.detail) {
        editor.suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, {...options, capture:true});
    window.addEventListener('blur', cancel, options);
  }

  window.PrintroomOrder = {sort, move, reset, begin, end};
})();
