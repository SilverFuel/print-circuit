// Wall display protection. Only the two display preferences are persisted.
(() => {
  'use strict';
  const minute = 60_000;
  const delays = [0, 5, 10, 15, 30, 60];
  const enabledKey = 'pr-oled-enabled';
  const delayKey = 'pr-oled-delay';
  const interactions = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'focus'];
  const body = document.body;
  const root = document.documentElement.style;
  function read(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }
  function save(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch { /* Session only. */ }
  }
  const savedDelay = Number(read(delayKey) ?? 15);
  let saverMinutes = delays.includes(savedDelay) ? savedDelay : 15;
  let enabled = read(enabledKey) !== 'off';
  let wall = false, active = false, canRest = false, previous = '';
  let lastActivity = 0, shiftTimer, idleTimer, previewTimer, dialogs;
  let x = 0, y = 0, dx = 1, dy = 1;

  // Traverse a 7 by 7 square in single-pixel steps, including turns. No
  // interpolated motion, large jumps or reset to center on each update.
  function shift() {
    if (Math.abs(x + dx) > 3) {
      dx = -dx;
      if (Math.abs(y + dy) > 3) dy = -dy;
      y += dy;
    } else {
      x += dx;
    }
    root.setProperty('--shift-x', x + 'px');
    root.setProperty('--shift-y', y + 'px');
  }

  function refresh() {
    clearTimeout(idleTimer);
    if (!active) return;
    const elapsed = Math.max(0, Date.now() - lastActivity);
    const saverAt = saverMinutes * minute;
    body.classList.toggle('oledDim', elapsed >= 5 * minute);
    body.classList.toggle('oledRest', canRest && elapsed >= 15 * minute);
    body.classList.toggle('oledSaver', saverAt > 0 && elapsed >= saverAt &&
      !document.querySelector('dialog[open]'));
    const pending = [5 * minute, 15 * minute, saverAt].filter(t => t > elapsed);
    if (pending.length) idleTimer = setTimeout(refresh, Math.min(...pending) - elapsed);
  }

  function wake(event) {
    if (!active) return;
    // The key that wakes the display must not activate a focused control.
    if (event?.type === 'keydown' && body.classList.contains('oledSaver')) {
      event.preventDefault();
      event.stopPropagation();
    }
    lastActivity = Date.now();
    // A pointer can report many times per second. While bright, the
    // pending timer will use the new activity time at its next check.
    if (body.classList.contains('oledDim')) refresh();
  }
  function endPreview() {
    if (previewTimer === undefined) return;
    clearTimeout(previewTimer);
    previewTimer = undefined;
    window.removeEventListener('click', dismiss, true);
    window.removeEventListener('keydown', dismiss, true);
    body.classList.remove('previewSaver');
    wake();
  }
  function dismiss(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) endPreview();
  }
  function preview() {
    endPreview();
    wake();
    body.classList.add('previewSaver');
    // Closing a dialog can trigger focus and pointer movement in Firefox.
    // Wait for a complete click/tap so it can't land on a control underneath.
    window.addEventListener('click', dismiss, true);
    window.addEventListener('keydown', dismiss, true);
    previewTimer = setTimeout(endPreview, 12000);
  }
  function shown() {
    if (!document.hidden) wake();
  }
  function sync() {
    const requested = enabled && wall;
    if (requested === active) return;
    active = requested;
    if (active) {
      body.classList.add('oledActive');
      root.setProperty('--shift-x', '0px');
      root.setProperty('--shift-y', '0px');
      shiftTimer = setInterval(shift, minute);
      for (const event of interactions) window.addEventListener(event, wake, {capture:true, passive:event!=='keydown'});
      document.addEventListener('visibilitychange', shown);
      dialogs = new MutationObserver(wake);
      dialogs.observe(body, {attributes:true, attributeFilter:['open'], subtree:true});
      lastActivity = Date.now();
      refresh();
    } else {
      clearInterval(shiftTimer);
      clearTimeout(idleTimer);
      dialogs.disconnect();
      for (const event of interactions) window.removeEventListener(event, wake, true);
      document.removeEventListener('visibilitychange', shown);
      body.classList.remove('oledActive', 'oledDim', 'oledRest', 'oledSaver');
      root.removeProperty('--shift-x');
      root.removeProperty('--shift-y');
      x = y = 0;
      dx = dy = 1;
    }
  }
  function observe(devices, inWallView, connected) {
    wall = !!inWallView;
    const visible = devices.filter(d => !d.hidden);
    canRest = !!connected && visible.length > 0 && visible.every(d =>
      d.connection === 'live' && ['idle', 'finished'].includes(d.state) && !d.fault && !d.faultDetail);
    // Age, progress, temperatures, position and time remaining change often.
    // None of them should wake the screen on an otherwise routine poll.
    const events = visible.map(d => [d.id, d.connection, d.state, d.job, d.fault, d.faultDetail]);
    events.sort((a,b) => String(a[0]).localeCompare(String(b[0])));
    const snapshot = JSON.stringify([!!connected, events]);
    sync();
    if (snapshot !== previous) wake();
    previous = snapshot;
  }
  function setEnabled(on) {
    enabled = !!on;
    save(enabledKey, enabled ? 'on' : 'off');
    sync();
    return enabled;
  }
  function setDelay(minutes) {
    const value = Number(minutes);
    if (!delays.includes(value) || minutes === null || minutes === '' || typeof minutes === 'boolean') return saverMinutes;
    saverMinutes = value;
    save(delayKey, value);
    lastActivity = Date.now();
    refresh();
    return saverMinutes;
  }
  window.PrintCircuitOLED = Object.freeze({
    enabled: () => enabled, delay: () => saverMinutes, setEnabled, setDelay, observe, preview, endPreview,
  });
})();
