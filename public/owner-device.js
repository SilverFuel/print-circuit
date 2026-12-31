// This trust is optional. The non-exportable signing key stays in this
// HTTPS origin's IndexedDB. No code, session token or design is stored here.
(() => {
  'use strict';
  let prepared, linked, generation=0;
  const validID=value=>typeof value==='string' && /^[\w-]{22}$/.test(value);
  const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  function available() {
    try {return !!(isSecureContext && location.protocol==='https:' && window.indexedDB && crypto.subtle);}
    catch {return false;}
  }
  // Read and change the current registration in one transaction. A late
  // response for an old device must never delete or re-enable a new link.
  function store(change) {
    return new Promise((resolve,reject)=>{
      if (!available()) return reject(Error('Device storage is unavailable.'));
      const request=indexedDB.open('PrintCircuitOwner',1);
      let blocked=false;
      request.onupgradeneeded=()=>request.result.createObjectStore('enrollment');
      request.onerror=request.onblocked=()=>{
        blocked=true;
        reject(Error('Device storage is unavailable.'));
      };
      request.onsuccess=()=>{
        const db=request.result;
        if (blocked) return db.close();
        try {
          const tx=db.transaction('enrollment','readwrite');
          const table=tx.objectStore('enrollment'),get=table.get('current');
          let result;
          get.onsuccess=()=>{
            try { result=change(get.result,table); }
            catch { tx.abort(); }
          };
          tx.oncomplete=()=>resolve(result);
          tx.onabort=()=>reject(Error('Device storage is unavailable.'));
        } catch (e) {reject(e);}
        finally {db.close();}
      };
    });
  }
  const automatic=item=>item?.autoReconnect===true && (item.paused===undefined || item.paused===false);
  function read(attempt) {
    return store((item,table)=>{
      if (!item) return null;
      const key=item.privateKey;
      if (!validID(item.id) || !Number.isSafeInteger(item.expires) || item.expires<=Date.now() ||
          !(key instanceof CryptoKey) || key.type!=='private' || key.extractable!==false ||
          key.algorithm.name!=='ECDSA' || key.algorithm.namedCurve!=='P-256' || !key.usages.includes('sign')) {
        table.delete('current');
        return null;
      }
      if (attempt==='automatic' && !automatic(item)) return null;
      // Reserve one attempt across tabs. Interruption or rejection leaves
      // manual sign-in available. Only a verified session can resume it.
      if (attempt && automatic(item)) table.put({...item,paused:true},'current');
      return item;
    });
  }
  function remove(id) {
    return store((item,table)=>{if (item && item.id===id) table.delete('current');});
  }
  async function pause(paused=true,active=()=>true) {
    const id=linked;
    if (!id) return false;
    return store((item,table)=>{
      if (item?.id!==id || item.autoReconnect!==true || item.expires<=Date.now() || !active()) return false;
      if (!!item.paused!==paused) table.put({...item,paused},'current');
      return true;
    });
  }
  async function request(action,data,csrf) {
    const headers={'X-Printroom':'1','Content-Type':'application/json'};
    if (csrf) headers['X-Printroom-CSRF']=csrf;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
    try {
      const res=await fetch('/api/'+action,{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',credentials:'same-origin',
        cache:'no-store',redirect:'error',headers,body:JSON.stringify(data),signal:controller.signal});
      if (!res.ok || !res.headers.get('content-type')?.startsWith('application/json'))
        throw Object.assign(Error('Could not confirm this device.'),{status:res.status});
      return await res.json();
    } finally {clearTimeout(timer);}
  }
  async function prepare() {
    const turn=++generation;
    prepared=null;
    if (!available()) return null;
    try {
      const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
      const publicKey=encode(await crypto.subtle.exportKey('spki',keys.publicKey));
      if (turn!==generation) return null;
      prepared={privateKey:keys.privateKey,publicKey,until:Date.now()+60000};
      return publicKey;
    } catch {return null;}
  }
  async function remember(csrf,autoReconnect=false) {
    const keys=prepared,turn=generation;
    prepared=null;
    if (!csrf || !keys || Date.now()>=keys.until) return false;
    let id;
    try {
      const result=await request('remember',{publicKey:keys.publicKey},csrf);
      id=result.id;
      if (!validID(id) || !Number.isSafeInteger(result.expires) || result.expires<=Date.now() || turn!==generation) throw Error();
      await store((_,table)=>{
        if (turn!==generation) throw Error();
        table.put({privateKey:keys.privateKey,id,expires:result.expires,...(autoReconnect===true?{autoReconnect:true}:{})},'current');
      });
      if (turn!==generation) throw Error();
      linked=id;
      return true;
    } catch {
      if (validID(id)) {
        await remove(id).catch(()=>{});
        await request('forget',{id},csrf).catch(()=>{});
      }
      return false;
    }
  }
  async function unlock({automatic=false,active=()=>true}={}) {
    const turn=generation;
    const item=await read(automatic?'automatic':'manual');
    if (!item) throw Error('Enter a new code from the host.');
    function check() {
      if (turn!==generation || !active() || item.expires<=Date.now()) throw Error();
    }
    try {
      const {id}=item;
      check();
      const {challenge}=await request('challenge',{id});
      check();
      if (typeof challenge!=='string' || !challenge || challenge.length>1024) throw Error();
      const [purpose,origin,device,nonce]=JSON.parse(challenge);
      if (purpose!=='Print Circuit owner unlock v1' || origin!==location.origin || device!==id ||
          typeof nonce!=='string' || !/^[\w-]{43}$/.test(nonce) ||
          JSON.stringify([purpose,origin,id,nonce])!==challenge) throw Error();
      const signature=encode(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},item.privateKey,
        new TextEncoder().encode(challenge)));
      check();
      const result=await request('unlock',{id,challenge,signature});
      check();
      linked=id;
      return result;
    } catch (error) {
      if (error.status===410 && turn===generation) await remove(item.id).catch(()=>{});
      throw Object.assign(Error('Could not sign in.'),{status:error.status});
    }
  }
  async function forget() {
    ++generation;
    prepared=null;
    const id=linked;
    linked=null;
    await remove(id);
  }
  async function registration() {
    const item=await read();
    return item?(automatic(item)?'automatic':'manual'):null;
  }
  window.CircuitDevice=Object.freeze({available,prepare,remember,unlock,forget,registration,pause,
    known:async()=>!!(await read())});
})();
