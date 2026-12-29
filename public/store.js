// Plain external links only. There are no retailer requests on page load.
(() => {
  'use strict';
  const stores = {us:'United States',ca:'Canada',uk:'United Kingdom',eu:'Europe',au:'Australia',mx:'Mexico',asia:'Asia'};
  const referral = 'https://us.store.bambulab.com/referral/3dprinter?ref=UNJY5ULTWGZY&skr=yes';
  // Direct catalogs. Printer referrals don't apply to filament.
  const catalogs = [
    ['Polymaker','https://shop.polymaker.com/collections/pla-filament'],
    ['ELEGOO','https://us.elegoo.com/collections/pla-filament']
  ];
  const disclosure = 'Print Circuit’s creator may earn a Bambu gift card if you use this referral to buy an eligible U.S. printer. No extra discount.';
  const link = (href,label,sponsored=false) =>
    '<a href="'+href.replaceAll('&','&amp;')+'" target="_blank" rel="noopener noreferrer'+
      (sponsored?' sponsored':'')+'" referrerpolicy="no-referrer">'+label+' ↗</a>';

  const key='storeRegion';
  function selected(ctx){
    const saved=ctx.read(key,'us');
    return typeof saved==='string'&&Object.hasOwn(stores,saved)?saved:'us';
  }
  function footer(ctx){
    if(!ctx||selected(ctx)!=='us')return '';
    return '<div class="storeFoot"><span>'+disclosure+'</span><div class="storeLinks">'+
      link(referral,'Support Print Circuit',true)+link('https://us.store.bambulab.com/','Store without referral')+'</div></div>';
  }
  function deals(){
    return '<div class="storeDeals"><div class="storeRow"><strong>Compare prices on SpoolHound</strong>'+
      '<div class="storeLinks">'+link('https://spoolhound.com/best-pla-deals','PLA deals')+
      link('https://spoolhound.com/best-petg-deals','PETG deals')+
      link('https://spoolhound.com/filament-price-index','Filament price index')+'</div></div>'+
      '<div class="storeRow makerShop"><span>From the maker of Print Circuit</span>'+
      '<div class="storeLinks">'+link('https://chamferworks.com/shop/','Chamferworks shop')+'</div></div></div>';
  }
  function mount(box,ctx){
    if(!box||!ctx)return;
    const region=selected(ctx);
    box.classList.add('sp-store');
    box.innerHTML='<div class="storeRow filamentStores"></div>'+deals()+'<div class="storeRow"><strong>Bambu Store</strong>'+
      '<select aria-label="Store region">'+Object.entries(stores).map(([id,label])=>
        '<option value="'+id+'">'+label+'</option>').join('')+'</select>'+
      '<div class="storeLinks accountLinks"></div></div><div class="storeSupport"></div>';
    const select=box.querySelector('select');
    const links=box.querySelector('.accountLinks');
    const filament=box.querySelector('.filamentStores');
    const support=box.querySelector('.storeSupport');
    select.value=region;
    function show(){
      const site='https://'+select.value+'.store.bambulab.com/';
      filament.innerHTML='<strong>Shop PLA</strong><div class="storeLinks">'+
        (select.value==='us'?catalogs.map(([name,url])=>link(url,name)).join(''):'')+
        link(site+'collections/pla','Bambu Lab')+'</div>';
      links.innerHTML=link(site+'rewards','Shopping rewards')+link(site+'referral','My referrals');
      support.innerHTML='<p>Sign in at Bambu to earn credits on eligible orders. Use the same region at checkout.</p>'+
        (select.value==='us'?'<div class="storeInvite"><div><strong>Support Print Circuit</strong>'+
          '<p>'+disclosure+'</p></div><div class="storeLinks">'+link(referral,'Use printer referral',true)+
          link(site,'Store without referral')+'<button type="button" class="btn">Copy invite</button></div></div>'+
          '<div class="storeFeedback" role="status"></div>':'');
      const copy=support.querySelector('button');
      if(!copy)return;
      copy.onclick=async()=>{
        const note=support.querySelector('.storeFeedback');
        const invite=disclosure+'\n'+referral;
        try{
          await navigator.clipboard.writeText(invite);
          note.textContent='Invite copied with the gift card disclosure.';
        }catch{
          note.textContent='Select and copy the invite below.';
          const field=document.createElement('textarea');
          field.readOnly=true;
          field.setAttribute('aria-label','Referral invite');
          field.value=invite;
          note.append(field);
          field.focus();
          field.select();
        }
      };
    }
    select.onchange=()=>{
      show();
      if(!ctx.write(key,select.value))ctx.message('Could not save this store region in your browser.');
      else box.dispatchEvent(new CustomEvent('storechange',{bubbles:true}));
    };
    show();
  }
  function append(parent,ctx){
    if(!parent||!ctx)return;
    const box=document.createElement('section');
    box.setAttribute('aria-label','Filament and Bambu store');
    parent.append(box);
    mount(box,ctx);
  }
  window.CircuitStore=Object.freeze({mount,append,footer,deals});
})();
