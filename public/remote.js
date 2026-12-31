// Only the direct owner dashboard can request a route. Restore is a
// separate choice for the current review. Never save it in the browser.
(() => {
  'use strict';
  function open(root,{instance,active,esc,ico}) {
    const dialog=root.closest('dialog');
    const q=selector=>root.querySelector(selector);
    let timer,ticker,busy=false,current,challenge,controller;
    const visible=()=>root.isConnected && dialog.open;
    const usable=()=>visible() && active();
    const button=(id,text,style='')=>'<button type="button" class="btn '+style+'" data-private="'+id+'">'+text+'</button>';
    const status=(head,description,on=false)=>'<section class="ra-status'+(on?' on':'')+'"><span>'+
      ico('screen',22)+'</span><div><h3>'+head+'</h3><p>'+description+'</p></div></section>';
    const facts=r=>'<dl class="ra-facts"><div><dt>Tailscale owner</dt><dd>'+esc(r.login)+'</dd></div>'+
      '<div><dt>Private address</dt><dd>'+esc(r.origin)+'</dd></div></dl>';
    const message=(text,alert=false)=>{
      if (!visible()) return;
      const area=q('.ra-message');
      if (!area) return;
      area.classList.toggle('bad',alert);
      area.textContent=text;
    };
    function discard() {
      challenge=null;
      clearInterval(ticker);
      if (q('.ra-code')) q('.ra-code').replaceChildren();
    }
    function clear() {
      discard();
      clearTimeout(timer);
      controller?.abort();
      current=null;
      root.replaceChildren();
    }
    dialog.addEventListener('close',clear,{once:true});
    function expires() {
      if (!usable() || !challenge || Date.now()>=challenge.expires) {
        discard();
        return;
      }
      const left=Math.ceil((challenge.expires-Date.now())/1000);
      q('.ra-expiry').textContent='Expires in '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    }
    function showCode(value) {
      discard();
      challenge={expires:value.expires};
      q('.ra-code').innerHTML='<p>Enter this one-time code on your phone</p><strong>'+
        esc(value.code.match(/.{4}/g).join(' '))+'</strong><span class="ra-expiry"></span>';
      expires();
      ticker=setInterval(expires,1000);
    }
    function counts(r) {
      q('.ra-counts').textContent=r.sessions+' active session'+(r.sessions===1?'':'s')+
        ' · '+r.remembered+' remembered device'+(r.remembered===1?'':'s');
      if (challenge && challenge.expires!==r.codeExpires) discard();
      const create=q('[data-private=code]');
      create.textContent=r.codeExpires?'Replace code':'Create code';
      q('[data-private=revoke]').disabled=!(r.sessions || r.remembered || r.codeExpires);
    }
    function resetReview() {
      q('#ra-consent').checked=false;
      const restore=q('#ra-restore');
      if (restore) restore.checked=false;
      q('[data-private=start]').disabled=true;
    }
    function draw(r) {
      if (r.state==='on' && current?.state==='on' && r.origin===current.origin && r.login===current.login &&
          r.restore===current.restore) {
        counts(r);
        if (r.error) message(r.error,true);
        else if (current.error) message('');
        current=r;
        return;
      }
      const fresh=current?.state!==r.state;
      current=r;
      discard();
      let body;
      if (r.state==='off' && r.blocked) {
        body=status('Private access needs a reset','Forget the saved connection, then check Tailscale and pair your devices again. Your models and printer settings stay on this Mac.')+
          '<div class="ra-actions">'+button('discard','Reset saved access','ra-danger')+'</div>'+
          '<div class="ra-confirm" hidden></div>';
      } else if (r.state==='off') {
        body=status('Phone access is off','Connect privately to this computer through Tailscale.')+
          '<ol class="ra-steps"><li><b>Connect both devices</b><p>Sign in to Tailscale on this computer and your phone with the same personal account.</p></li>'+
          '<li><b>Check your private address</b><p>Print Circuit checks your account, HTTPS and free Serve ports. This check makes no changes.</p></li>'+
          '<li><b>Pair your phone</b><p>Start access, scan the address and enter a one-time code. Printer controls stay disabled.</p></li></ol>'+
          '<div class="ra-actions">'+button('inspect','Check Tailscale','primary')+'</div>';
      } else if (r.state==='review') {
        body=status('Ready to review','Confirm who can reach this address before you start.')+facts(r)+
          '<label class="ra-port">HTTPS port<select id="ra-port">'+r.choices.map(port=>
            '<option'+(port===r.port?' selected':'')+'>'+esc(port)+'</option>').join('')+'</select></label>'+
          '<p>Only unused ports are listed. Existing Serve routes stay in place. Use the same address each time to keep your home-screen app working.</p>'+
          '<div class="ra-note"><b>Before starting</b><p>In Tailscale, restrict TCP '+esc(r.port)+' on this computer to the account above. Check for broader grants and ACLs. Print Circuit cannot verify your tailnet policy.</p>'+
          '<p>HTTPS certificate logs may publicly list the device DNS name. Your content stays private.</p>'+
          '<p>Access stays on after you close your browser. Return here to stop it.</p></div>'+
          '<label class="ra-consent"><input type="checkbox" id="ra-consent" autocomplete="off"><span>I’ve restricted this port to my Tailscale account.</span></label>'+
          (r.restoreAvailable===true?'<div class="ra-restore"><label class="ra-consent">'+
            '<input type="checkbox" id="ra-restore" autocomplete="off" aria-describedby="ra-restore-help">'+
            '<span>Restore private access when Print Circuit opens</span></label>'+
            '<p id="ra-restore-help">Optional. Keep trusted devices for up to 30 days on this computer with the same Tailscale account and address. '+
            'Anyone using an unlocked trusted device can open your library. Choose Stop private access to forget all devices.</p></div>':'')+
          '<div class="ra-actions">'+button('status','Cancel')+button('start','Start private access','primary')+'</div>';
      } else if (r.state==='on') {
        const qr=window.CircuitAccessQR?.svg(r.origin);
        const restore=r.restore===true;
        body=status('Private access is on',restore?
          'Restore is on. Quitting pauses access until you reopen Print Circuit. Choose Stop private access to turn off restore and forget all devices.':
          'Closing browser tabs keeps access on. Use Stop private access to end it.',true)+
          '<div class="ra-connect">'+(qr?'<div class="ra-qr">'+qr+'</div>':'')+'<div><h3>Open on your phone</h3>'+
          '<p>'+(qr?'Scan the address or open it':'Open the address')+' with Tailscale connected. Add Print Circuit to your home screen before entering a code.</p>'+
          '<div class="ra-url">'+esc(r.origin)+'</div>'+button('copy','Copy address','link')+'</div></div>'+
          '<div class="ra-device"><div class="ra-actions"><div><h3>Sign in</h3><p class="ra-counts"></p></div>'+button('code','Create code','primary')+'</div>'+
          '<div class="ra-code" role="status"></div></div>'+
          '<details><summary>Access and privacy</summary><p>Owner · '+esc(r.login)+'</p>'+
          '<p>The QR code contains only the address. Codes expire in five minutes. An inactive session ends after 30 minutes.</p>'+
          (restore?'<p>Trusted devices can sign in for up to 30 days. Restarting requires the same Tailscale account and private address. Keep this computer awake.</p>':
            '<p>Remembered browsers can sign in for up to 30 days while this app stays open. Keep this computer awake. Quitting ends access and forgets devices.</p>')+'</details>'+
          '<div class="ra-actions">'+button('revoke','Revoke all')+button('stop','Stop private access','ra-danger')+'</div>'+
          '<div class="ra-confirm" hidden></div>';
      } else {
        body=r.state==='guarded'?status('Phone access is blocked','Print Circuit can’t confirm that Tailscale stopped forwarding port '+esc(r.port)+'. This listener rejects all requests. Check Serve on this computer.')+
          '<div class="ra-actions">'+button('stop','Check again')+'</div>':
          status(r.state==='stopping'?'Stopping access…':'Checking private access…','Keep this computer connected to Tailscale.')+
          (r.state==='checking'?'<div class="ra-actions">'+button('stop','Stop private access')+'</div>':'');
      }
      root.innerHTML=body+'<p class="ra-message" role="status"></p>';
      if (r.state==='on') counts(r);
      if (r.state==='review') resetReview();
      if (fresh) dialog.scrollTop=0;
      if (r.error) message(r.error,true);
    }
    function confirm(action) {
      const box=q('.ra-confirm');
      box.hidden=false;
      box.innerHTML='<p>'+(action==='discard'?'Forget all saved devices? Private access will stay off until you start it again.':
        action==='revoke'?'Sign out and forget all devices? The private address will stay on.':
        current?.restore===true?'Stop private access, turn off restore and forget all devices? Queued slices will continue.':
        'Close the private address, sign out all devices and remove their access? Queued slices will continue.')+'</p>'+
        '<div class="ra-actions">'+button('dismiss','Cancel')+button('yes-'+action,
          action==='discard'?'Forget saved devices':action==='revoke'?'Revoke all access':'Stop and forget','ra-danger')+'</div>';
      box.querySelector('button').focus();
    }
    async function run(action,data={},background=false) {
      if (!visible() || busy && background) return;
      if (!active()) {
        clear();
        root.textContent='Reconnect to the dashboard and reopen Private access.';
        return;
      }
      clearTimeout(timer);
      if (busy) {
        if (!busy.background) return;
        controller.abort();
      }
      const request=busy={background};
      controller=new AbortController();
      const signal=controller.signal;
      const timeout=setTimeout(()=>{if (request===busy) controller.abort();},35000);
      if (!background) {
        root.setAttribute('aria-busy','true');
        if (action==='start') message('Starting and verifying the private Serve route…');
        else if (action==='inspect') message('Checking the installed Tailscale app…');
        else message('');
      }
      try {
        const response=await fetch('/api/remote/'+action,{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',cache:'no-store',
          headers:{'Content-Type':'application/json','X-Printroom':'1','X-Printroom-Instance':instance},
          body:JSON.stringify(data),signal,redirect:'error'});
        const result=await response.json();
        if (busy!==request || !usable()) return;
        if (!response.ok) {
          if (result.access) draw(result.access);
          else if (response.status===403) {
            clear();
            root.textContent='Reconnect to the dashboard and reopen Private access.';
            return;
          }
          message(result.error||'Reopen Private access on this computer.',true);
          return;
        }
        if (action==='code') {
          const {code,expires,...state}=result;
          draw(state);
          showCode({code,expires});
        } else if (!(background && result.state==='off' && current?.state==='off' && result.error===current.error &&
            result.blocked===current.blocked)) draw(result);
        if (action==='discard') message('Saved access reset. Check Tailscale to start again.');
        if (action==='revoke') {
          q('.ra-confirm').hidden=true;
          message('All devices signed out. Create a code to enroll again.');
        }
      } catch {
        if (busy===request && visible()) {
          discard();
          draw({state:'checking'});
          message('Could not confirm the current state. Rechecking with the host…',true);
        }
      } finally {
        clearTimeout(timeout);
        if (busy===request) {
          busy=false;
          root.removeAttribute('aria-busy');
          if (visible() && current && ['off','on','checking','stopping','guarded'].includes(current.state))
            timer=setTimeout(()=>run('status',{},true),['off','on'].includes(current.state)?4000:1500);
        }
      }
    }
    root.addEventListener('change',event=>{
      if (event.target.id==='ra-consent') q('[data-private=start]').disabled=!event.target.checked;
      if (event.target.id==='ra-port') {
        resetReview();
        run('inspect',{port:Number(event.target.value)});
      }
    });
    root.addEventListener('click',async event=>{
      const action=event.target.closest('button')?.dataset.private;
      if (!action || busy && !busy.background) return;
      if (action==='copy') {
        try {await navigator.clipboard.writeText(current.origin);message('Private address copied.');}
        catch {
          const range=document.createRange();
          range.selectNodeContents(q('.ra-url'));
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          message('Address selected. Copy it with your keyboard.');
        }
      } else if (action==='start') {
        if (current?.state!=='review' || !q('#ra-consent').checked || Number(q('#ra-port').value)!==current.port) return;
        const options={ticket:current.ticket,restricted:true};
        if (current.restoreAvailable===true && q('#ra-restore')?.checked) options.restore=true;
        run('start',options);
      } else if (action==='stop' && !q('.ra-confirm')) run('stop');
      else if (['stop','revoke','discard'].includes(action)) confirm(action);
      else if (action==='dismiss') q('.ra-confirm').hidden=true;
      else if (action==='yes-discard') run('discard',{confirmed:true});
      else if (action.startsWith('yes-')) run(action.slice(4));
      else run(action);
    });
    root.innerHTML='<p class="ra-message" role="status">Reading access status…</p>';
    run('status');
  }
  window.CircuitRemote=Object.freeze({open});
})();
