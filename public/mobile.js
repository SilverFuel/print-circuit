// Only served by the dedicated HTTPS listener. No dashboard or paired-screen
// credentials, browser preferences, cached models or background submissions.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const gate=$('gate'), workspace=$('workspace'), content=$('content'), nav=workspace.querySelector('nav');
  const device=window.CircuitDevice;
  const icons={
    grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2"/>',
    find:'<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
    down:'<path d="m6 9 6 6 6-6"/>',left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
    arrow:'<path d="M20 12H4m7 7-7-7 7-7"/>',close:'<path d="M6 6l12 12M18 6 6 18"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    layer:'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    bed:'<path d="M2 15h20v4H2zM6 4c-4 4 3 4 0 8m6-8c-4 4 3 4 0 8m6-8c-4 4 3 4 0 8"/>',
    nozzle:'<path d="M6 3h12v4H6zM4 10h16v5H4zM8 15v2l4 4 4-4v-2M9 7v3m6-3v3"/>',
    cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zm0 20V12m9-5-9 5-9-5m4.5-2.5 9 5"/>',
    warn:'<path d="m10 4-8 14a2 2 0 0 0 2 3h16a2 2 0 0 0 2-3L14 4a2.3 2.3 0 0 0-4 0ZM12 9v5m0 3h.01"/>',
    off:'<path d="m3 3 18 18M2 8q2-2 4-2.2M11 4q6-1 11 4m-17 4q3-3 6-3m5 1 3 2M8 16q4-4 8 0m-4 4h.01"/>',
    gear:'<path d="M10 2h4l.7 2.5 2.2 1.3 2.6-.6 2 3.5-1.9 2v2.6l1.9 2-2 3.5-2.6-.6-2.2 1.3L14 22h-4l-.7-2.5-2.2-1.3-2.6.6-2-3.5 1.9-2v-2.6l-1.9-2 2-3.5 2.6.6 2.2-1.3Z"/><circle cx="12" cy="12" r="3.5"/>',
    spool:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="m16 20 5 1"/>',
    fleet:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 8h16M8 17h8M10 8v3l2 2 2-2V8M7 5.5h1"/>',
    account:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0Z"/>',
    key:'<circle cx="8" cy="15" r="5"/><path d="m11.5 11.5 9-9m-2.5 2.5 3 3m-6 0 2 2"/>'
  };
  function icon(name,s=18){return '<svg aria-hidden="true" width="'+s+'" height="'+s+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';}
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  let session, view, expiry, heartbeat, fleetTimer, installPrompt, lastActive;
  let remembered=false, disconnected=false, section, validating=false, generation=0, screen=0;
  let pendingLaunch=false, launching=false, autoReconnect=false;
  const standalone=()=>matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const valid=s=>typeof s?.csrf==='string' && s.csrf.length>0 && typeof s.instance==='string' &&
    s.instance.length>0 && Number.isSafeInteger(s.expires) && s.expires>Date.now();
  const connected=()=>session && !disconnected && valid(session);
  const visible=()=>connected() && !workspace.hidden && !document.hidden;

  // The cookie by itself must never unlock the workspace. Only a successful
  // enrollment or a fresh signed challenge supplies the in-memory proof.
  async function request(path,data,proof=session?.csrf) {
    const headers={'X-Printroom':'1'};
    if (path!=='enroll') {
      if (!proof) throw Error();
      headers['X-Printroom-CSRF']=proof;
    }
    if (data) headers['Content-Type']='application/json';
    const res=await fetch('/api/'+path,{method:data?'POST':'GET',headers,body:data?JSON.stringify(data):undefined,
      credentials:'same-origin',mode:'same-origin',referrerPolicy:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
    if (!res.ok) throw Object.assign(Error(),{status:res.status});
    if (!res.headers.get('Content-Type')?.startsWith('application/json')) throw Error();
    return res.json();
  }

  function installation(root) {
    if (standalone()) return;
    root.append($('install-guide').content.cloneNode(true));
    root.querySelector('[data-install]').hidden=!installPrompt;
  }
  addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    installPrompt=event;
    const button=document.querySelector('[data-install]');
    if (button) button.hidden=false;
  });
  addEventListener('appinstalled',()=>{
    installPrompt=null;
    document.querySelector('.install')?.remove();
  });
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-install]');
    if (!button || !installPrompt) return;
    button.hidden=true;
    const prompt=installPrompt;
    installPrompt=null;
    try { await prompt.prompt(); } catch { /* The browser steps remain available. */ }
  });

  function lock(html) {
    workspace.querySelector('dialog[open]')?.close();
    workspace.inert=true;
    workspace.hidden=true;
    gate.hidden=false;
    gate.innerHTML='<div class="connect">'+html+'</div>';
    gate.scrollTop=0;
  }
  function wait(message) { lock('<h2 role="status">'+message+'</h2>'); }
  function reset() {
    generation++;
    session=null;
    pendingLaunch=launching=autoReconnect=false;
    disconnected=validating=remembered=false;
    clearTimeout(expiry);
    clearTimeout(heartbeat);
    leave();
    section=null;
    $('notice').hidden=true;
    $('notice').textContent='';
  }
  function unavailable() {
    if (disconnected) return;
    // Preserve an unfinished form only in this locked page until the same
    // session is verified. A connection change never submits or retries it.
    disconnected=true;
    pendingLaunch=launching=false;
    generation++;
    validating=false;
    clearTimeout(heartbeat);
    clearTimeout(fleetTimer);
    lock('<div class="symbol">'+icon('off',29)+'</div><h2>Connection lost</h2>'+
      '<p>Check Tailscale and keep Print Circuit running on your computer.</p>'+
      '<p>If you were saving or importing, check what finished before trying again.</p>'+
      '<button class="btn primary" id="check">Check connection</button>');
    $('check').onclick=()=>{
      if (navigator.onLine===false) {
        $('check').textContent='Still offline · Check again';
        return;
      }
      if (!session) return signIn();
      reconnect();
    };
  }
  async function reconnect() {
    if (!disconnected || !session || validating || document.hidden || navigator.onLine===false) return;
    const button=$('check');
    if (!button) return;
    button.disabled=true;
    button.textContent='Checking access…';
    await verify(false,true);
    if (button.isConnected) {
      button.disabled=false;
      button.textContent='Check connection';
    }
  }
  function denied(status) {
    if (autoReconnect) device.pause().catch(()=>{});
    signIn(status===403?'Check that you’re using the owner’s Tailscale account. Sign in again to continue.':
      'Your session ended. Sign in again to continue.');
  }
  function failed(error) {
    if ([401,403,409].includes(error.status)) denied(error.status);
    else unavailable();
  }
  // Only a new, visible document can spend this one chance. Focus, an
  // expired session, network recovery and history restores never get one.
  function launch() {
    if (!pendingLaunch || document.hidden || document.prerendering) return;
    const type=performance.getEntriesByType('navigation')[0]?.type;
    signIn('',type==='navigate' || type==='reload');
  }
  async function signIn(message='',fresh=false) {
    reset();
    if (navigator.onLine===false) return unavailable();
    launching=fresh;
    wait('Checking access…');
    const ticket=generation;
    let canRemember=false, known=false;
    try {
      canRemember=!!device?.available();
      if (canRemember) known=await device.registration();
    } catch { canRemember=false; }
    if (ticket!==generation) return;
    if (fresh && known==='automatic' && !document.hidden) return enroll(null,true,true);
    launching=false;
    const register='<p>On your computer, open <strong>Settings → Private access → Create code</strong> in Print Circuit. Codes last 5 minutes.</p>'+
      '<form id="enroll" autocomplete="off"><label for="code">One-time code</label>'+
      '<input id="code" type="text" inputmode="text" maxlength="32" required autocomplete="off" autocapitalize="characters" '+
      'autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="XXXX-XXXX-XXXX">'+
      (canRemember?'<label class="remember"><input type="checkbox" id="remember" aria-controls="reconnectChoice"><span>Remember this device'+
        '<small>Sign in without a code for up to 30 days while Print Circuit stays open on your computer.</small></span></label>'+
        '<label class="remember" id="reconnectChoice" hidden><input type="checkbox" id="autoReconnect" disabled><span>Reconnect automatically'+
        '<small>Sign in when you open the app. Anyone who can use this browser could open your library. Only use this on your own device.</small></span></label>':'')+
      '<button class="btn primary" type="submit">Connect device'+icon('right')+'</button></form>';
    lock('<div class="symbol">'+icon(known?'account':'key',29)+'</div><h2>'+(known?'Welcome back':'Connect this device')+'</h2>'+
      (message?'<p class="feedback" role="status">'+esc(message)+'</p>':'')+
      (known?'<p>This browser is linked to your computer. Keep Tailscale connected to sign in.</p>'+
        '<button class="btn primary" id="unlock">Sign in on this device</button>'+
        '<p>To replace this link, sign in and choose Sign out &amp; forget in Account, or revoke all devices on your computer.</p>':
        (!standalone()?'<p class="install-tip">On iPhone or iPad, add Print Circuit to your home screen first. Enter your code in the app.</p>':'')+register));
    installation(gate.firstElementChild);
    if (known) {
      $('unlock').onclick=()=>enroll(null,true);
      if (message) gate.focus({preventScroll:true});
      return;
    }
    if (canRemember) {
      const remember=$('remember'), automatic=$('autoReconnect');
      remember.checked=automatic.checked=false;
      remember.onchange=()=>{
        $('reconnectChoice').hidden=automatic.disabled=!remember.checked;
        if (!remember.checked) automatic.checked=false;
      };
    }
    $('enroll').onsubmit=event=>{
      event.preventDefault();
      const field=$('code'), code=field.value.replace(/[\s-]/g,'').toUpperCase();
      if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code)) {
        field.setCustomValidity('Enter the 12 letters and numbers from your computer.');
        field.reportValidity();
        return;
      }
      const remember=$('remember')?.checked;
      field.value='';
      enroll(code,remember,remember && $('autoReconnect').checked);
    };
    $('code').oninput=()=>$('code').setCustomValidity('');
    if (message) gate.focus({preventScroll:true});
  }
  async function enroll(code,remember,automatic=false) {
    const ticket=generation;
    const active=()=>ticket===generation && (!automatic || !document.hidden && navigator.onLine!==false);
    wait(automatic && !code?'Reconnecting…':'Signing in…');
    try {
      let publicKey;
      if (code && remember) {
        try { publicKey=await device.prepare(); } catch { /* Still allow this session. */ }
        if (ticket!==generation) return;
      }
      const result=code?await request('enroll',{code,publicKey:publicKey||undefined}):await device.unlock({automatic,active});
      if (ticket!==generation) return;
      if (!valid(result)) throw Error();
      let saved=!code, enabled=false;
      if (publicKey) {
        try { saved=await device.remember(result.csrf,automatic); } catch { saved=false; }
        enabled=saved && automatic;
      } else if (!code) {
        enabled=await device.pause(false,()=>active() && valid(result)).catch(()=>false);
      }
      if (ticket!==generation) return;
      if (!valid(result)) return denied(401);
      launching=false;
      remembered=saved;
      autoReconnect=enabled;
      if (remember && !saved) {
        $('notice').textContent='Signed in for this session. This browser couldn’t remember your device.';
        $('notice').hidden=false;
      }
      session=result;
      lastActive=Date.now();
      schedule();
      if (document.hidden) return;
      reveal();
    } catch (error) {
      if (ticket!==generation) return;
      if (error.status===429) return signIn('Too many attempts. Wait a few minutes, then try again.');
      if (error.status===403) return denied(403);
      if (!code && error.status===401) return denied(401);
      if (!code && error.status===410) return signIn('This device needs a new code from your computer.');
      if (!code) return signIn('Couldn’t sign in. Check Tailscale and try signing in again.');
      if (error.status===401 || error.status===400)
        return signIn('That code is incorrect or expired. Check the code or create a new one.');
      unavailable();
    }
  }
  async function signOut() {
    const {csrf}=session,linked=remembered;
    reset();
    const ticket=generation;
    wait('Signing out…');
    // Remove the local key even if the host is slow or unreachable.
    const [forgotten,ended]=await Promise.all([
      linked?device.forget().then(()=>true,()=>false):true,
      request('logout',{},csrf).then(result=>result?.ok===true,()=>false)
    ]);
    if (ticket!==generation) return;
    signIn(!ended || !forgotten?'Couldn’t confirm sign-out. Revoke all devices in Private access on your computer.':'Signed out.');
  }

  function expiresAt() {
    return new Date(session.expires).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  }
  function schedule() {
    clearTimeout(heartbeat);
    clearTimeout(expiry);
    expiry=setTimeout(()=>denied(401),Math.max(0,session.expires-Date.now()));
    // A read checks for revocation without extending an idle session.
    heartbeat=setTimeout(()=>{if (visible()) verify();},30000);
    if ($('ends')) $('ends').textContent=expiresAt();
  }
  function reveal() {
    gate.hidden=true;
    gate.replaceChildren();
    workspace.inert=false;
    workspace.hidden=false;
    if (!section) navigate('models');
    else if (section==='fleet') navigate('fleet');
    else view?.refresh();
  }
  async function verify(activity=false,retry=false) {
    if (!session || validating || disconnected && !retry || document.hidden) return;
    if (!valid(session)) return denied(401);
    validating=true;
    const ticket=generation;
    try {
      const next=await (activity?request('active',{}):request('session'));
      if (ticket!==generation) return;
      if (!valid(next) || next.instance!==session.instance || next.csrf!==session.csrf) return denied(401);
      disconnected=false;
      session.expires=next.expires;
      schedule();
      if (workspace.hidden && !document.hidden) reveal();
    } catch (error) {
      if (ticket===generation) failed(error);
    } finally { if (ticket===generation) validating=false; }
  }
  function activity(event) {
    if (event.isTrusted && visible() && !validating && Date.now()-lastActive>=60000) {
      lastActive=Date.now();
      verify(true);
    }
  }
  for (const key of ['pointerdown','keydown','wheel']) addEventListener(key,activity,{passive:true});
  addEventListener('pagehide',()=>{reset();wait('Access locked');});
  addEventListener('focus',()=>verify());
  document.addEventListener('visibilitychange',()=>{
    if (pendingLaunch) return launch();
    if (launching && document.hidden) return signIn();
    if (!session) return;
    if (disconnected) return reconnect();
    if (document.hidden) {
      clearTimeout(fleetTimer);
      wait('Checking access…');
    } else verify();
  });

  const printerStatus=window.CircuitStatus;
  function duration(minutes) {
    if (minutes<1) return 'Under 1 min';
    const hours=Math.floor(minutes/60);
    return [hours && hours+' h', minutes%60 && minutes%60+' min'].filter(Boolean).join(' ');
  }
  function age(ms) {
    return !Number.isFinite(ms)?'No update yet':ms<10000?'Just now':
      ms<60000?Math.floor(ms/1000)+' s ago':duration(Math.floor(ms/60000))+' ago';
  }
  function printer(d) {
    const live=d.connection==='live';
    const status=printerStatus.key(d);
    const job=live && ['printing','preparing','paused','failed','finished'].includes(status);
    const pct=job && Number.isFinite(d.percent)?Math.max(0,Math.min(100,Math.round(d.percent))):null;
    const temp=n=>Number.isFinite(n)?Math.round(n)+'°C':'—';
    const layer=Number.isFinite(d.layer)?'Layer '+d.layer+(Number.isFinite(d.layers)?' / '+d.layers:''):'';
    const time=Number.isFinite(d.minutes)?duration(d.minutes)+' left':'';
    return '<article class="printer '+esc(status)+'"><div class="printer-title"><div><h3>'+esc(d.name||'Printer')+'</h3>'+
      '<p>'+esc(d.model)+'</p></div><span class="state">'+printerStatus.label(status)+'</span></div>'+
      (job?'<div class="progress"><strong>'+(pct===null?'—':pct+'%')+'</strong>'+
        '<div>'+(status==='printing'?'<b>'+time+'</b>':'')+'<span>'+layer+'</span></div></div>'+
        (pct!==null?'<progress max="100" value="'+pct+'" aria-label="Print progress"></progress>':''):'')+
      '<div class="readings">'+(live?'<span>'+icon('nozzle',17)+'Nozzle <b>'+temp(d.nozzle)+'</b></span>'+
        '<span>'+icon('bed',17)+'Bed <b>'+temp(d.bed)+'</b></span>':'<span>'+icon('clock',16)+'Last update</span>')+
      '<span>'+age(d.age)+'</span></div></article>';
  }
  async function fleet() {
    const page=screen,ticket=generation;
    try {
      const snapshot=await request('fleet');
      if (page!==screen || ticket!==generation || !visible()) return;
      const {enabled,devices}=snapshot;
      if (typeof enabled!=='boolean' || !Array.isArray(devices)) throw Error();
      const connectedCount=devices.filter(printerStatus.connected).length;
      const count=group=>devices.filter(d=>printerStatus.group(printerStatus.key(d))===group).length;
      const heading='<div class="fleet-title"><h2>Fleet</h2><span>Read-only</span></div>';
      if (!enabled || !devices.length) {
        content.innerHTML=heading+'<div class="empty"><div class="symbol">'+icon('fleet',29)+'</div><h3>'+
          (enabled?'No printers yet':'Monitoring is off')+'</h3><p>Open Print Circuit on your computer to set up monitoring.</p></div>';
      } else {
        content.innerHTML=heading+'<p class="counts">'+connectedCount+' of '+devices.length+' connected · '+count('printing')+
          ' printing · '+count('unknown')+' waiting for job details · '+count('offline')+' offline</p>'+
          '<div class="printers">'+devices.map(printer).join('')+'</div>';
      }
      fleetTimer=setTimeout(fleet,3000);
    } catch (error) {
      if (page===screen && ticket===generation) failed(error);
    }
  }
  function account() {
    content.innerHTML='<section class="account"><h2>Account</h2><div class="access"><h3>'+icon('account',22)+'Owner access</h3>'+
      '<p>'+(autoReconnect?'This browser reconnects when you open the app. To turn this off, sign out and forget this device.':
        remembered?'You can sign in again on this device for up to 30 days while the host stays open.':
        'Sign in again after closing or reloading the app.')+'</p>'+
      '<p>Sessions end after 30 minutes of inactivity or 12 hours in total.</p>'+
      '<p>Access expires <strong id="ends">'+esc(expiresAt())+'</strong>.</p>'+
      '<button type="button" class="btn" id="logout">'+(remembered?'Sign out &amp; forget':'Sign out')+'</button></div>'+
      '<p>Models, profiles and slices stay on your computer. Keep Tailscale connected and the computer awake. '+
      'Sign-out leaves your downloads on this device.</p></section>';
    $('logout').onclick=signOut;
    installation(content.firstElementChild);
  }

  const destinations=[['models','Models','cube'],['slices','Slices','layer'],['fleet','Fleet','fleet'],['account','Account','account']];
  nav.innerHTML=destinations.map(([key,name,symbol])=>'<button type="button" data-tab="'+key+'">'+icon(symbol,22)+name+'</button>').join('');
  function select(name) {
    section=name;
    for (const b of nav.children) {
      if (b.dataset.tab===name) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
  }
  function leave() {
    screen++;
    clearTimeout(fleetTimer);
    view?.dispose();
    view=null;
    content.replaceChildren();
  }
  function navigate(name) {
    if (!visible() || view?.busy()) return;
    leave();
    select(name);
    workspace.scrollTop=0;
    content.focus({preventScroll:true});
    if (name==='account') return account();
    if (name==='fleet') {
      content.innerHTML='<h2>Fleet</h2><p class="counts" role="status">Reading printer reports…</p>';
      return fleet();
    }
    const current=session, page=screen;
    const library=(...args)=>{
      // A response from a previous connection must never continue a batch
      // after the same session has been verified on a new connection.
      const turn=generation;
      const active=()=>turn===generation && page===screen && current===session && connected();
      return window.CircuitModelSync.client({
        instance:current.instance,csrf:current.csrf,active,
        onUnauthorized:status=>{ if (active()) denied(status); },
        onUnavailable:()=>{ if (active()) unavailable(); }
      })(...args);
    };
    const root=document.createElement('div');
    content.append(root);
    view=window.CircuitModels.mount(root,{mobile:true,esc,icon,library,onSection:name=>{
      if (page===screen) select(name);
    }},name);
  }
  nav.onclick=event=>{
    const button=event.target.closest('[data-tab]');
    if (button) navigate(button.dataset.tab);
  };
  workspace.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || event.defaultPrevented || event.target.closest('dialog')!==workspace) return;
    if (!view?.back() && section!=='models') navigate('models');
    event.preventDefault();
  });

  if (!window.isSecureContext || location.protocol!=='https:') {
    lock('<h2>Private access needs HTTPS</h2><p>Open the secure Tailscale address shown by Print Circuit on your computer.</p>');
  } else if (!window.CircuitModelSync || !window.CircuitModels || !window.CircuitSlicing ||
      !window.CircuitViewer || !window.CircuitSliceViewer || !window.CircuitSurface ||
      !window.CircuitProduction?.mount || !window.CircuitProductionInsights?.mount || !window.CircuitPrintReview?.mount) {
    lock('<h2>Couldn’t load the app</h2><p>Check Tailscale and reload Print Circuit.</p><a href="/">Reload</a>');
  } else {
    addEventListener('offline',unavailable);
    addEventListener('online',reconnect);
    addEventListener('pageshow',event=>{if (event.persisted) signIn();});
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.register('/mobile-sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{});
    pendingLaunch=true;
    document.addEventListener('prerenderingchange',launch,{once:true});
    launch();
  }
})();
