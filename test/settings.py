"""Automatic hints never become fixed addresses when saving other settings."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(has_touch=True, reduced_motion='reduce')
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(preview)
    page.evaluate("""() => {
        sample=false;
        actual={owner:true, enabled:true, warning:'UDP 2021 is busy.', devices:
            sampleFleet().devices.slice(0,6).map((d,i)=>({...d, original:i?'Printer':'North desk',
              hidden:false, alias:'', manual:i===2?'10.0.0.9':'',
              foundIP:[0,1,3,5].includes(i)?'10.0.0.'+(i+2):undefined}))};
        window.fetch=async (url,opts)=>{
            if(url!=='/api/settings') throw Error('Unexpected request');
            window.saved=JSON.parse(opts.body).devices;
            return new Response('{}');
        };
        render();
    }""")
    page.locator('#tools [data-do=settings]').tap()
    rows = page.locator('#edits [data-row]')
    expect(rows).to_have_count(6)
    expect(page.locator('#ipHint')).to_contain_text('automatically')
    expect(page.locator('#ipHint')).to_contain_text('Leave Local IP blank')
    expect(page.locator('#ipHint')).to_contain_text('with Studio open')
    assert not page.locator('[data-do=fillIps]').count()
    expect(rows.first.locator('input').last).to_have_attribute('placeholder','10.0.0.2')
    expect(rows.first.locator('input').nth(1)).to_have_attribute('placeholder','North desk')
    expect(rows.nth(4).locator('input').last).to_have_attribute('placeholder','Auto')
    rows.nth(5).locator('input').nth(1).fill('Keep this edit')
    rows.nth(1).locator('input').last.fill('10.0.0.8')
    rows.nth(3).locator('input').first.uncheck()
    expected = ['', '10.0.0.8', '10.0.0.9', '', '', '']
    assert rows.evaluate_all("rs=>rs.map(r=>r.querySelector('input:last-child').value)") == expected
    assert page.evaluate("()=>!window.saved && !localStorage.getItem('pr-printers')")
    page.locator('#modal [data-do=save]').tap()
    expect(page.locator('#modal')).not_to_be_visible()
    prefs = page.evaluate("()=>JSON.parse(localStorage.getItem('pr-printers'))")
    assert prefs == page.evaluate("()=>window.saved")
    assert [d['manual'] for d in prefs] == expected and prefs[3]['hidden']
    assert [d['alias'] for d in prefs] == ['', '', '', '', '', 'Keep this edit']
    assert all('foundIP' not in d for d in prefs)
    # An app storage error must leave the user's choices open for retry.
    page.locator('#tools [data-do=settings]').tap()
    rows.first.locator('input').first.uncheck()
    page.evaluate("""() => {
      window.okSave=window.fetch;
      window.fetch=async ()=>new Response('{}',{status:503});
    }""")
    page.locator('#modal [data-do=save]').tap()
    expect(page.locator('#dialogError')).to_contain_text('not saved')
    expect(rows.first.locator('input').first).not_to_be_checked()
    assert page.evaluate("()=>JSON.parse(localStorage.getItem('pr-printers'))") == prefs
    # Saving the visibility choice still succeeds when browser storage is full.
    page.evaluate("""() => {
      window.fetch=window.okSave;
      Storage.prototype.setItem=()=>{throw Error('Storage full')};
    }""")
    page.locator('#modal [data-do=save]').tap()
    expect(page.locator('#toast')).to_contain_text('Visibility saved on this computer')
    assert page.evaluate('()=>window.saved[0].hidden')
    assert not errors, errors
    browser.close()
    print('Automatic addresses stay automatic after saving names, fixed IPs and hidden printers.')
