"""Check the discovery fallback with a local sample and a fake Settings API."""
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
            sampleFleet().devices.slice(0,6).map((d,i)=>({...d, original:d.name, foundName:'North desk',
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
    rows.nth(5).locator('input').nth(1).fill('Keep this edit')
    rows.nth(1).locator('input').last.fill('10.0.0.8')
    rows.nth(3).locator('input').first.uncheck()
    page.locator('[data-do=fillIps]').tap()
    expect(page.locator('#ipHint')).to_contain_text('Filled 2 addresses')
    expected = ['10.0.0.2', '10.0.0.8', '10.0.0.9', '', '', '10.0.0.7']
    assert rows.evaluate_all("rs=>rs.map(r=>r.querySelector('input:last-child').value)") == expected
    assert page.evaluate("()=>!window.saved && !localStorage.getItem('pr-printers')")
    page.locator('#modal [data-do=save]').tap()
    expect(page.locator('#modal')).not_to_be_visible()
    prefs = page.evaluate("()=>JSON.parse(localStorage.getItem('pr-printers'))")
    assert prefs == page.evaluate("()=>window.saved")
    assert [d['manual'] for d in prefs] == expected and prefs[3]['hidden']
    assert [d['alias'] for d in prefs] == ['North desk', '', '', '', '', 'Keep this edit']
    assert not errors, errors
    browser.close()
    print('Settings filled only blank IPs for selected printers and saved on request.')
