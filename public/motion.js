// Changes to the board are visual only. Status and layout work without animations.
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const canMove = () => !reduced.matches && !document.hidden &&
    !document.body.matches('.oledSaver,.previewSaver') && !!Element.prototype.animate;
  const ease = 'cubic-bezier(.2,.75,.28,1)';
  const lift = [{ transform:'translateY(7px)', opacity:.4 },{ transform:'none', opacity:1 }];
  // Keep the same green hue as lightness falls from 76% to 36%.
  const printColor = percent => 'hsl(139 88% ' + (76 - .4 * percent) + '%)';

  function leader(el,id) {
    const next = id || '';
    if (el.dataset.leader !== undefined && next && next !== el.dataset.leader && canMove()) {
      el.animate(lift,{duration:420,easing:ease});
    }
    el.dataset.leader = next;
  }

  // Only measure a reshuffle. Unchanged lists never need a layout read here.
  function positions(fleet,rows) {
    if (fleet.children.length !== rows.length ||
        rows.every((row,i) => fleet.children[i].dataset.id === row.id) || !canMove()) return;
    const before = new Map([...fleet.children].map(el => [el,el.getBoundingClientRect()]));
    const scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    return () => {
      for (const [el,rect] of before) {
        if (!el.isConnected) continue;
        const dest = el.getBoundingClientRect();
        const x = (rect.x - dest.x) / scale, y = (rect.y - dest.y) / scale;
        if (Math.abs(x) + Math.abs(y) > 1) {
          el.animate([{transform:'translate('+x+'px,'+y+'px)'},{transform:'none'}],
            {duration:300,easing:ease});
        }
      }
    };
  }

  // Keep the current animation phase when a temperature or timestamp changes.
  function retain(old,fresh) {
    const pending = [];
    for (const selector of ['.status','.issueEdge','.track','.metric strong.text']) {
      const from = old.querySelector(selector), to = fresh.querySelector(selector);
      if (!from || !to || from.className.toString() !== to.className.toString()) continue;
      for (const animation of from.getAnimations?.({subtree:true}) || []) {
        if (!animation.animationName || animation.currentTime == null) continue;
        pending.push([to,animation.animationName,animation.currentTime]);
      }
    }
    return () => {
      for (const [node,name,time] of pending) {
        const copy = node.getAnimations({subtree:true}).find(a => a.animationName === name);
        if (copy) copy.currentTime = time;
      }
    };
  }

  function reading(el,id,state,percent) {
    const same = el.dataset.printer === id;
    const last = same ? el.dataset.state : null;
    const from = el.dataset.progress;
    el.dataset.printer = id;
    el.dataset.state = state;
    el.dataset.progress = percent ?? '';
    if (state === 'printing' && percent != null) el.style.setProperty('--print-fill',printColor(percent));
    else el.style.removeProperty('--print-fill');
    if (!canMove() || document.body.classList.contains('stillFlags')) return;
    if (!same && el.id === 'detail') el.animate(lift,{duration:240,easing:ease});
    if (last === 'printing' && state === 'printing' && from && percent != null && +from !== percent) {
      const frames = [from,percent].map(p => ({width:p+'%', backgroundColor:printColor(p)}));
      for (const bar of el.querySelectorAll('.miniTrack i,.track i'))
        bar.animate(frames,{duration:700,easing:ease});
    }
    // Never replay a finish on startup, reconnect, return from filtering or sort.
    if (state === 'finished' && ['printing','paused','preparing'].includes(last)) {
      const panel = el.querySelector('.jobPanel') || el;
      panel.animate([
        { boxShadow:'inset 0 0 0 2px #07090c' },
        { boxShadow:'inset 0 0 0 2px #ffe091, inset 0 0 28px #f0c76730',offset:.42 },
        { boxShadow:'inset 0 0 0 2px #07090c' }
      ],{duration:1550,iterations:2,easing:'ease-in-out'});
      el.querySelector('.check')?.animate([
        {boxShadow:'0 0 0 1px #f3ca7055'},
        {boxShadow:'0 0 12px 2px #f9ce7380',offset:.42},
        {boxShadow:'0 0 0 1px #f3ca7055'}
      ],{duration:1550,iterations:2,easing:'ease-in-out'});
    }
  }
  window.PrintCircuitMotion = Object.freeze({leader,positions,retain,reading});
})();
