// Desktop notifications are opt-in. The dashboard supplies the same live
// snapshots it already displays. There is no network or printer access here.
(() => {
  'use strict';
  const preference = 'pr-desktop-alerts';
  const ledgerKey = 'pr-alert-cooldowns';
  const batchGap = 30_000;
  const printerGap = 5 * 60_000;
  let previous = new Map();
  const pending = new Map();

  function supported() {
    return window.isSecureContext !== false && typeof window.Notification === 'function'
      && typeof window.Notification.requestPermission === 'function';
  }

  function enabled() {
    try {
      return supported() && window.Notification.permission === 'granted'
        && window.localStorage.getItem(preference) === 'on';
    } catch { return false; }
  }

  async function setEnabled(on) {
    pending.clear();
    try {
      const api = window.Notification;
      if (on && supported() && api.permission === 'default') await api.requestPermission();
      if (on && supported() && api.permission === 'granted') window.localStorage.setItem(preference, 'on');
      else window.localStorage.removeItem(preference);
    } catch { return false; }
    return enabled();
  }

  // A routine HMS advisory may predate the print. Keep it on the dashboard
  // unless it describes an actionable fault affecting an active job.
  function reason(d) {
    if (!d.fault || !['preparing','printing','paused','failed'].includes(d.state)) return '';
    const detail = String(d.faultDetail || d.fault)
      .replace(/^(?:HMS [\dA-F-]+|Print error [\dA-F]+)(?: · )?/i, '')
      .replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
    if (/\b(?:MQTT|firmware|maintenance|lubricat\w*|camera lens|calibration reminder)\b/i.test(detail)) return '';
    const printError = /^Print error\b/i.test(d.fault);
    const blocked = /\b(?:jam(?:med)?|clog(?:ged)?|tangl\w*|blocked|stuck|run[ -]?out|(?:has |have )?run out|ran out|spaghetti|overheat\w*|thermal runaway|filament (?:is )?(?:broken|empty|missing|depleted)|fail(?:ed|ure)? to (?:feed|extrude|load|retract)|heating failed)\b/i;
    if (!printError && !blocked.test(detail)) return '';
    return detail.split(/(?<=[.!?])\s/)[0].slice(0, 110) || 'Check the error in Bambu Handy.';
  }

  function issue(d) {
    const detail = reason(d);
    const label = d.state === 'failed' ? 'Print failed' : d.state === 'paused' ? 'Print paused'
      : detail ? 'Printer error' : '';
    if (!label) return null;
    const name = String(d.name || d.model || 'Printer')
      .replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 48);
    return {id:d.id, name, label, detail, failed:d.state === 'failed'};
  }

  function notify(batch) {
    const first = batch[0];
    const group = batch.length > 1;
    const title = group ? batch.length + ' printers need attention' : first.name + ' · ' + first.label;
    const body = group ? batch.slice(0, 2).map(e => e.name + ' · ' + e.label).join('\n')
      + (batch.length > 2 ? '\n+' + (batch.length - 2) + ' more in Print Circuit' : '')
      : first.detail || 'Check the printer in Print Circuit.';
    const notice = new window.Notification(title, {
      body, silent:true, tag:'printroom-attention', icon:'mark.svg',
    });
    notice.onclick = () => { window.focus(); notice.close(); };
  }

  function flush() {
    if (!enabled()) { pending.clear(); return; }
    if (!pending.size) return;
    const now = Date.now();
    const store = window.localStorage;
    const sent = JSON.parse(store.getItem(ledgerKey) || '[]')
      .filter(e => now >= e.at && now - e.at < printerGap);
    const batch = [];
    for (const [id, event] of pending) {
      // A failed job may escalate a previous pause, even during the cooldown.
      if (sent.some(e => e.id === id && (e.failed || !event.failed))) pending.delete(id);
      else batch.push(event);
    }
    if (!batch.length || sent.some(e => now - e.at < batchGap)) return;
    pending.clear();
    batch.sort((a,b) => Number(b.failed) - Number(a.failed));
    notify(batch);
    // No names, job details or messages are persisted.
    store.setItem(ledgerKey, JSON.stringify(sent.concat(batch.map(e => ({id:e.id, failed:e.failed, at:now})))));
  }

  function observe(devices, allowed) {
    const current = new Map();
    const active = enabled();
    for (const d of devices) {
      if (d.hidden || d.connection !== 'live' || !d.state || d.state === 'unknown') continue;
      const event = issue(d);
      current.set(d.id, event);
      // Keep the baseline even when muted. Re-enabling must never replay a
      // dismissed incident, including one queued during the quiet period.
      if (active && event && allowed) {
        let permitted = false;
        try { permitted = allowed(d); } catch { /* A broken preference stays quiet. */ }
        if (!permitted) {
          pending.delete(d.id);
          continue;
        }
      }
      const old = previous.get(d.id);
      // Establish a separate baseline for every printer, including reconnects.
      if (active && event && previous.has(d.id) &&
          (!old || (event.failed && !old.failed) || pending.has(d.id))) pending.set(d.id, event);
    }
    previous = current;
    for (const id of pending.keys()) if (!active || !current.get(id)) pending.delete(id);
    if (!pending.size) return;
    // Serialize browser tabs. Never let denied storage or an unsupported
    // desktop notification interrupt the dashboard's normal status polling.
    try {
      if (window.navigator?.locks) window.navigator.locks.request(ledgerKey, flush).catch(() => pending.clear());
      else flush();
    } catch { pending.clear(); }
  }

  window.PrintroomAlerts = Object.freeze({supported, enabled, setEnabled, observe});
})();
