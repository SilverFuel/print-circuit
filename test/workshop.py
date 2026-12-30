"""Test the packaged workshop through the real navigation with fictional readings."""
from pathlib import Path
from playwright.sync_api import sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', headless=True)
    page = b.new_page(has_touch=True, reduced_motion='reduce')
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(preview)
    page.locator('[data-do=workshop]').tap()
    for tab, selector in [('plan','.cp-board'),('models','.ml-grid'),('rolls','.sp-box'),('costs','.sp-box'),
                          ('history','.rc-row'),('standings','.rc-board'),('connections','.wu-links'),
                          ('backup','.wu-backup'),('diagnostics','.pc-check'),('service','.rc-fleet')]:
        page.locator('[data-page='+tab+']').tap()
        assert page.locator('#workRoot '+selector).first.is_visible()
        for w,h in [(390,844),(744,1133),(1024,768),(1440,960),(1920,1080)]:
            page.set_viewport_size({'width':w,'height':h})
            page.wait_for_function("()=>document.documentElement.clientWidth===innerWidth")
            assert page.locator('.workshop').evaluate('e=>e.scrollWidth<=e.clientWidth+2'), (tab,w)
    assert page.locator('[data-meter]').count() == 11
    page.locator('[data-meter=example1]').tap()
    assert '431 h' in page.locator('.rc-meter').inner_text()
    page.locator('[data-rec=add]').tap()
    page.locator('select[name=guide]').select_option('0')
    assert page.locator('input[name=every]').input_value() == '30'
    assert page.locator('select[name=kind]').input_value() == 'days'
    page.keyboard.press('Escape')
    page.locator('.card').first.tap()
    assert page.locator('.rc-trace').count() >= 3
    assert page.locator('.rollLabel').first.inner_text() == 'Skyline'
    page.locator('[data-do=service]').tap()
    assert page.locator('[data-meter=example0]').get_attribute('aria-pressed') == 'true'
    page.locator('#modal [data-do=close]').tap()
    page.evaluate("""() => {
      sample=false; actual={owner:false, enabled:true, devices:sampleFleet().devices};render();
    }""")
    assert not page.locator('[data-do=workshop],[data-do=service],.rc-trace,.rollLabel').count()
    assert page.evaluate("()=>Object.keys(localStorage).every(k=>!k.startsWith('pc-shop-'))")
    assert not errors, errors
    b.close()
    print('All ten Workshop tabs, model guides, sample isolation and paired screen privacy passed.')
