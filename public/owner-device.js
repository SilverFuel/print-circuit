// This trust is optional. The non-exportable signing key stays in this
// HTTPS origin's IndexedDB. No code, session token or design is stored here.
(() => {
  'use strict';
  let prepared, generation=0;
  const validID=value=>typeof value==='string' && /^[\w-]{22}$/.test(value);
  const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  function available() {
    try {return !!(isSecureContext && location.protocol==='https:' && window.indexedDB && crypto.subtle);}
    catch {return false;}
  }
  function store(action,value) {
    return new Promise((resolve,reject)=>{
      if (!available()) return reject(Error('Device storage is unavailable.'));
      const request=indexedDB.open('PrintCircuitOwner',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('enrollment');
      request.onerror=request.onblocked=()=>reject(Error('Device storage is unavailable.'));
      request.onsuccess=()=>{
        const db=request.result;
        try {
          const tx=db.transaction('enrollment',action==='get'?'readonly':'readwrite');
          const table=tx.objectStore('enrollment');
          const operation=action==='put'?table.put(value,'current'):table[action]('current');
          tx.oncomplete=()=>resolve(operation.result);
          tx.onabort=()=>reject(Error('Device storage is unavailable.'));
        } catch (e) {reject(e);}
        finally {db.close();}
      };
    });
  }
  async function read() {
    const item=await store('get');
    if (!item) return null;
    if (!validID(item.id) || !Number.isSafeInteger(item.expires) || item.expires<=Date.now() ||
        item.privateKey?.type!=='private' || item.privateKey.extractable!==false) {
      await store('delete');
      return null;
    }
    return item;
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
  async function remember(csrf) {
    const keys=prepared,turn=generation;
    prepared=null;
    if (!csrf || !keys || Date.now()>=keys.until) return false;
    let id;
    try {
      const result=await request('remember',{publicKey:keys.publicKey},csrf);
      id=result.id;
      if (!validID(id) || !Number.isSafeInteger(result.expires) || turn!==generation) throw Error();
      await store('put',{privateKey:keys.privateKey,id,expires:result.expires});
      if (turn!==generation) throw Error();
      return true;
    } catch {
      if (validID(id)) await request('forget',{id},csrf).catch(()=>{});
      return false;
    }
  }
  async function unlock() {
    const item=await read(),turn=generation;
    if (!item) throw Error('Enter a new code from the host.');
    try {
      const {id}=item;
      const {challenge}=await request('challenge',{id});
      if (typeof challenge!=='string' || !challenge || challenge.length>1024) throw Error();
      const [purpose,origin,device,nonce]=JSON.parse(challenge);
      if (purpose!=='Print Circuit owner unlock v1' || origin!==location.origin || device!==id ||
          typeof nonce!=='string' || !/^[\w-]{43}$/.test(nonce) ||
          JSON.stringify([purpose,origin,id,nonce])!==challenge) throw Error();
      const signature=encode(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},item.privateKey,
        new TextEncoder().encode(challenge)));
      if (turn!==generation) throw Error();
      return await request('unlock',{id,challenge,signature});
    } catch (error) {
      if (error.status===410 && turn===generation) {
        await store('delete').catch(()=>{});
        throw Error('This device needs a new code from the host.');
      }
      throw Error(error.status===429?'Wait a few minutes before signing in again.':
        'Could not sign in. Check your private connection or use a new code.');
    }
  }
  async function forget() {
    ++generation;
    prepared=null;
    await store('delete');
  }
  window.CircuitDevice=Object.freeze({available,prepare,remember,unlock,forget,
    known:async()=>!!(await read())});
})();
