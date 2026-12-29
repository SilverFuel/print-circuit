"""Offline Workshop recovery, compatibility, and storage-failure checks."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright


with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True)
    context = browser.new_context(accept_downloads=True)
    context.set_offline(True)
    page = context.new_page()
    page.set_default_timeout(4500)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((Path(__file__).resolve().parents[1] / 'public/index.html').as_uri())
    # Old records use individual keys. Restore must work without migrating those first.
    page.evaluate("""()=>{
      const ctx=window.shop=CircuitWorkshop.context(sampleFleet().devices,true,esc,()=>{});
      const rolls=CircuitSupplies.inventory(ctx);
      localStorage.setItem('pc-sample-rolls',JSON.stringify(rolls));
      localStorage.setItem('pc-shop-care','private-live-data');
      localStorage.setItem('pc-sample-readings-example0','private-chart');
      localStorage.setItem('pc-sample-password','should-not-export');
      localStorage.setItem('pc-sample-planner',JSON.stringify([{name:'Test',minutes:19,grams:200,
        from:'2026-03-01',due:'',rollId:rolls[0].id,items:[{state:'queued',retries:0,printer:''}]}]));
      ctx.write('projects',[{id:'demo',name:'Case',currency:'USD',watts:10,energy:1,machine:1,labor:1,
        minutes:3,items:[{name:'Top',qty:1,grams:40,minutes:35,hardware:1,rollId:rolls[0].id}]}]);
      ctx.write('passports',[CircuitPassports.outcome(ctx,{id:'demo',name:'Test',printer:'example0',
        actual:24,estimated:200,result:'failed',reason:'Slip',roll:rolls[0]})]);
      ctx.write('calibrations',[{id:'demo',printer:'example0',printerName:'Test',rollId:rolls[0].id,
        rollName:'Roll',nozzle:'0.4',kind:'flow',value:1,passed:true,notes:'OK',at:Date.now()}]);
      ctx.write('service',{meters:{example0:{reading:52,source:'Manual',timestamp:Date.now()}},
        tasks:[{device:'example0',key:'demo',name:'Feed',kind:'days',every:30,from:'2026-01-01'}],
        log:[{name:'Feed',device:'example0',reading:52,date:'2026-01-01',note:'Note'}]});
      ctx.write('care',{next:2,prior:0,rows:[{device:'example0',number:1,label:'Feed',title:'Feed',source:'fault',open:true,at:Date.now()}]});
      ctx.write('storeRegion','eu');
      ctx.write('costPresets',[{name:'Example',currency:'USD',kg:20,watts:100,energy:0.15,machine:0,labor:0,failure:0,pack:0,profit:0}]);
    }""")
    page.locator('[data-do=workshop]').click()
    page.locator('[data-page=connections]').click()
    assert page.locator('.wu-fleet details').count() == 11
    page.locator('.wu-fleet summary').nth(1).click()
    assert 'Address changed' in page.locator('.wu-fleet details[open]').inner_text()
    page.locator('[data-page=backup]').click()
    with page.expect_download() as capture:
        page.locator('.wu-save').click()
    raw = capture.value.path().read_text('utf-8')
    assert 'should-not-export' not in raw and 'private-' not in raw
    snapshot = json.loads(raw)
    assert snapshot['records']['passports'][0]['actual'] == 24
    assert page.evaluate("shop.write('projects',[])")

    def select(data):
        page.locator('.wu-backup input').set_input_files({
            'name': 'check.json', 'mimeType': 'application/json',
            'buffer': json.dumps(data).encode()})
        page.wait_for_function("!document.querySelector('.wu-backup input').disabled")

    for invalid in [{'scope': 'owner'}, {'version': 2}, {'records': {}},
                    {'records': dict(snapshot['records'], rolls=[])},
                    {'records': dict(snapshot['records'], service={'meters': {'__proto__': {}}})},
                    {'records': dict(snapshot['records'], planner=[dict(snapshot['records']['planner'][0], grams=700)])}]:
        select(dict(snapshot, **invalid))
        assert not page.locator('.wu-restore').count()
        assert page.evaluate("shop.read('projects',null)") == []
    select(snapshot)
    page.locator('.wu-cancel').click()
    assert page.evaluate("shop.read('projects',null)") == []
    select(snapshot)
    page.evaluate("""()=>{
      window.originalSet=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){
        if(k==='pc-sample-active'||k==='pc-sample-production')throw Error('Quota');
        return originalSet.call(this,k,v);
      };
      if(shop.commit({planner:[],rolls:[],passports:[]}))throw Error('Unexpected commit');
    }""")
    page.locator('.wu-restore').click()
    assert 'unchanged' in page.locator('.wu-message').inner_text()
    assert page.evaluate("shop.read('planner',null)") == snapshot['records']['planner']
    assert page.evaluate("shop.read('projects',null)") == []
    page.evaluate("()=>{Storage.prototype.setItem=originalSet;}")
    for _ in range(2):
        select(snapshot)
        page.locator('.wu-restore').click()
        assert 'restored' in page.locator('.wu-message').inner_text()
        assert page.evaluate("shop.exportData()") == snapshot['records']
        assert page.evaluate("localStorage.getItem('pc-shop-care')") == 'private-live-data'
        assert page.evaluate("localStorage.getItem('pc-sample-readings-example0')") == 'private-chart'
        assert page.evaluate("!shop.commit({planner:[]},{rolls:[]})")
    page.reload()
    assert page.evaluate("""()=>CircuitWorkshop.context([],true,esc,()=>{}).exportData()""") == snapshot['records']
    assert not errors, errors
    context.close()
    browser.close()
    print('Backup review, complete round-trip, quota rollback, stock checks and isolation passed.')
