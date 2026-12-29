"""Offline integration for single-roll plans, closed attempts and repeat setups."""
from pathlib import Path
from playwright.sync_api import sync_playwright


with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(reduced_motion='reduce')
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((Path(__file__).resolve().parents[1] / 'public/index.html').as_uri())
    page.evaluate("""() => {
      const ctx=window.shop=CircuitWorkshop.context(sampleFleet().devices,true,esc,()=>{});
      const [base]=CircuitSupplies.inventory(ctx);
      ctx.write('rolls',[{...base,grams:350,id:'first'},{...base,grams:170,id:'short'},
        {...base,material:'PETG',id:'wrong'},{...base,grams:180,id:'match',location:'Rack 2'}]);
    }""")
    page.locator('[data-do=workshop]').click()
    page.locator('[data-page=plan]').click()

    def click(action):
        page.locator('[data-plan="'+action+'"]').first.click()

    def field(name):
        return page.locator('.cplan [name="'+name+'"]').first

    def snapshot():
        return page.evaluate("""() => {
          const orders=shop.read('planner',[]);
          return [shop.read('rolls',[])[0].grams,CircuitStock.reserved(orders,'first'),
                  shop.read('passports',[]).map(r=>[r.result,r.estimated,r.actual])];
        }""")

    def submit():
        page.locator('.cp-form button[type=submit]').click()

    model = {'name': 'Bracket.gcode', 'mimeType': 'text/plain',
             'buffer': b';TIME:600\n; filament used [g] = 200\nG1 X999\n'}
    click('add')
    field('source').set_input_files(model)
    page.wait_for_function("document.querySelector('.cplan [name=minutes]').value==='10'")
    field('printer').select_option('example6')
    field('roll').select_option('first')
    field('profile').fill('Fast')
    field('nozzle').fill('0.4')
    submit()
    assert snapshot() == [350, 200, []]
    click('add')
    field('title').fill('Stand')
    field('minutes').fill('20')
    field('grams').fill('90')
    field('qty').fill('2')
    field('roll').select_option('first')
    assert '30 g short' in page.locator('.cp-stock').inner_text()
    submit()
    assert '30 g short' in page.locator('.cp-error').inner_text()
    assert snapshot() == [350, 200, []]
    click('alternatives')
    matches = page.locator('.cp-matches button')
    assert matches.count() == 1 and 'Rack 2' in matches.inner_text()
    matches.click()
    submit()
    assert page.evaluate("CircuitStock.reserved(shop.read('planner',[]),'match')") == 180
    page.locator('.cp-orders details[open] [data-plan=remove]').click()
    click('confirm')
    assert page.evaluate("CircuitStock.reserved(shop.read('planner',[]),'match')") == 0

    page.locator('.cp-orders summary').click()
    click('edit')
    field('grams').fill('100')
    field('qty').fill('2')
    submit()
    assert snapshot() == [350, 200, []]
    click('edit')
    field('grams').fill('200')
    field('qty').fill('1')
    submit()
    click('pickup')
    click('edit')
    assert field('roll').is_disabled() and field('source').is_disabled()
    assert 'quality checks' in page.locator('.cp-stock').inner_text()
    assert not page.locator('[data-plan=alternatives]').count()
    click('cancel')
    assert field('actual').input_value() == ''
    field('actual').fill('24')
    field('reason').fill('Slip')
    # Simulate a second open tab attempting to close the same copy.
    page.evaluate("""() => {
      const stale=document.createElement('div');
      CircuitPlanner.mount(stale,shop);
      window.submitStale=()=>stale.querySelector('[data-plan=pass]').click();
    }""")
    click('fail')
    failed = ['failed', 200, 24]
    assert snapshot() == [326, 0, [failed]]
    page.evaluate("submitStale()")
    assert snapshot() == [326, 0, [failed]]
    click('retry')
    assert snapshot() == [326, 200, [failed]]
    click('pickup')
    assert field('actual').input_value() == ''
    for width in (320, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 800})
        assert page.locator('.cp-copy').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    click('pass')
    assert snapshot() == [326, 0, [['passed', 200, None], failed]]
    assert page.evaluate("shop.read('passports',[]).every(p=>p.digest.length===64 && p.plate===1 && p.rollId==='first')")
    click('add')
    field('source').set_input_files(model)
    page.wait_for_function("document.querySelector('.cp-repeat').textContent.includes('Same file')")
    assert 'Fast' in page.locator('.cp-repeat').inner_text()
    assert 'Slip' in page.locator('.cp-repeat').inner_text()
    assert not page.evaluate("JSON.stringify(localStorage).includes('G1 X999')")
    click('cancel')
    click('undo')
    field('actual').fill('180')
    click('retry')
    assert 'Not enough stock' in page.locator('.cp-error').inner_text()
    assert snapshot() == [326, 200, [failed]]
    click('cancel-copy')
    assert snapshot() == [146, 0, [['cancelled', 200, 180], failed]]
    click('retry')
    assert '54 g short' in page.locator('.cp-error').inner_text()
    assert snapshot() == [146, 0, [['cancelled', 200, 180], failed]]
    click('add')
    field('roll').select_option('match')
    field('source').set_input_files({**model, 'buffer': b';TIME:600\n; filament used [g] = 12, 4\n'})
    page.wait_for_function("document.querySelector('.cplan [name=roll]').disabled")
    assert field('roll').input_value() == ''
    assert 'Multiple filaments' in page.locator('.cp-stock').inner_text()
    assert not errors, errors
    browser.close()
    print('Stock checks, substitutions, atomic outcomes, stale-tab protection and repeat tips passed offline.')
