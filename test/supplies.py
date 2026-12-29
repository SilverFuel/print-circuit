"""Offline inventory and estimate checks against sample data only."""
from pathlib import Path
from playwright.sync_api import sync_playwright

public = Path(__file__).resolve().parents[1] / 'public'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True,
        args=['--disable-background-networking', '--disable-extensions'])
    p = browser.new_page(viewport={'width': 350, 'height': 780}, locale='en-US',offline=True)
    errors = []
    p.on('pageerror', lambda e: errors.append(e))
    p.set_default_timeout(2000)
    p.goto((public / 'index.html').as_uri())
    if not p.evaluate('!!window.CircuitSupplies'):
        p.add_script_tag(path=str(public / 'supplies.js'))
        p.add_style_tag(path=str(public / 'supplies.css'))
    p.evaluate("""() => {
      document.body.innerHTML = '<div id="test"></div>';
      const bank = {};
      const ctx = {sample:true,devices:sampleFleet().devices,esc:v=>String(v),
        message:()=>{},read:(k,d)=>bank[k]??d,write:(k,v)=>{bank[k]=v;return true}};
      window.draw = tab => CircuitSupplies.mount(document.querySelector('#test'),ctx,tab);
      window.stock = () => bank.rolls || [];
      draw('rolls');
    }""")

    def click(name):
        p.get_by_role('button', name=name, exact=True).first.click()

    def fits():
        assert p.evaluate("document.body.scrollWidth <= innerWidth")
        assert not errors, errors

    fits()
    assert '$4.00 saved' in p.locator('.sp-savings summary').inner_text()
    store = p.locator('.sp-store')
    store.locator('select').select_option('eu')
    p.evaluate("draw('rolls')")
    assert store.locator('select').input_value() == 'eu'
    assert not store.locator('.storeInvite').count()
    store.locator('select').select_option('us')
    # Use a private clipboard stub even in a temporary browser.
    p.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.invite=value},configurable:true})")
    click('Copy invite')
    invite = p.evaluate('window.invite')
    assert 'gift card' in invite and invite.endswith(store.locator('a[rel~=sponsored]').get_attribute('href'))
    p.evaluate("Object.defineProperty(navigator,'clipboard',{value:null,configurable:true})")
    click('Copy invite')
    assert store.locator('textarea').input_value() == invite
    fits()
    click('+ Add roll')
    fits()
    p.locator('[name=brand]').fill('Kite')
    p.locator('[name=capacity]').fill('500')
    p.locator('[name=price]').fill('12')
    p.locator('[name=slot]').select_option('1')
    click('Save roll')
    assert p.evaluate('stock()[0].grams') == 500
    click('Use / weigh')
    p.locator('[name=amount]').fill('456')
    click('Save weight')
    assert p.evaluate('stock()[0].grams') == 44
    assert 'Low' in p.locator('.sp-row').first.inner_text()
    click('Use / weigh')
    p.locator('[name=kind]').select_option('reset')
    click('Save weight')
    assert p.evaluate('stock()[0].grams') == 500
    p.evaluate("draw('costs')")
    fits()
    p.locator('[name=roll]').select_option('0')
    assert p.locator('[name=kg]').input_value() == '24'
    p.locator('[name=currency]').select_option('EUR')
    assert 'priced in USD' in p.locator('output').inner_text()
    p.locator('[name=currency]').select_option('USD')
    assert 'Price' in p.locator('output').inner_text()
    p.locator('[name=title]').fill('Workshop')
    click('Save rates')
    p.set_viewport_size({'width': 920, 'height': 760})
    p.evaluate("draw('costs')")
    p.locator('[name=preset]').select_option('0')
    assert p.locator('[name=kg]').input_value() == '24'
    assert p.evaluate('stock()[0].grams') == 500
    assert 'Price' in p.locator('output').inner_text()
    fits()
    p.evaluate("draw('rolls')")
    click('+ Add roll')
    p.locator('[name=brand]').fill('Kite')
    p.locator('[name=price]').fill('18')
    assert p.locator('[name=paidIn]').input_value() == 'USD'
    click('Save roll')
    assert p.locator('.sp-record').count() == 1
    panel=p.locator('.sp-savings')
    assert 'Personal best' in panel.inner_text()
    assert '$10.00 saved' in panel.inner_text()  # $4 sample + $6 for Kite
    panel.locator('summary').click()
    assert 'First rate $24.00/kg' in panel.inner_text() and '$6.00 less' in panel.inner_text()
    p.set_viewport_size({'width':350,'height':780})
    fits()
    p.evaluate("draw('rolls')")
    assert '$10.00 saved' in panel.inner_text() and not p.locator('.sp-record').count()
    click('Edit')
    p.locator('[name=price]').fill('30')
    click('Save roll')
    assert '$2.00 more spent' in panel.inner_text()  # $4 sample minus $6 over the original rate
    assert 'Personal best' not in panel.inner_text()
    fits()
    # Use a fresh sample with real Workshop storage and no printer/network access.
    p = browser.new_page(viewport={'width': 350, 'height': 780}, locale='en-US', offline=True)
    p.on('pageerror', lambda e: errors.append(e))
    p.set_default_timeout(2500)
    p.goto((public / 'index.html').as_uri())
    p.locator('[data-do=workshop]').click()
    p.locator('[data-page=rolls]').click()
    code = p.locator('.sp-code').first.inner_text()
    click('QR label')
    assert code in p.locator('.sp-label svg').text_content()
    assert not p.locator('.sp-label svg a,.sp-label svg image').count()
    with p.expect_download() as dl:
        click('Download SVG')
    assert dl.value.suggested_filename == code+'.svg'
    # Inspect the print document with the native print dialog stubbed.
    p.evaluate("""() => {
      const open = window.open;
      window.open = (...args) => {
        const sheet = open(...args);
        sheet.print = () => window.printed = sheet.document.body.textContent;
        return sheet;
      };
    }""")
    with p.expect_popup() as sheet:
        click('Print label')
    assert code in p.evaluate('window.printed')
    sheet.value.close()
    click('Back to Filament')
    p.get_by_label('Find rolls').fill(code.lower())
    assert p.locator('.sp-row:visible').count() == 1
    assert 'Skyline' in p.locator('.sp-row:visible').inner_text()
    p.locator('[data-page=costs]').click()
    click('Multi-part projects')
    p.locator('[name=project]').fill('Twin bracket')
    p.locator('[name=part]').fill('Left')
    p.locator('[name=roll]').select_option('example-sky')
    p.locator('[name=qty]').fill('2')
    p.locator('[name=grams]').fill('300')
    p.locator('[name=hardware]').fill('1.50')
    p.locator('[name=minutes]').fill('15')
    p.locator('[name=labor]').fill('20')
    p.locator('[name=energy]').fill('0.2')
    click('+ Add part')
    p.locator('[name=part]').last.fill('Right')
    p.locator('[name=roll]').last.select_option('example-sky')
    p.locator('[name=grams]').last.fill('40')
    total = p.locator('.sp-project-total')
    assert '$20.86' in total.inner_text(), total.inner_text()
    assert '10 g short' in p.locator('.sp-demand').inner_text()
    p.locator('[name=currency]').select_option('EUR')
    assert 'Pending' in total.inner_text() and 'Priced in USD' in p.locator('output.sp-project').inner_text()
    p.locator('[name=currency]').select_option('USD')
    for width in (350, 740, 1200):
        p.set_viewport_size({'width':width, 'height':800})
        assert p.locator('.workshop').evaluate('e=>e.scrollWidth<=e.clientWidth+2'), width
        fits()
    click('Save project')
    assert p.get_by_label('Saved projects').input_value() == '0', p.locator('.sp-box').inner_text()
    p.reload()
    p.locator('[data-do=workshop]').click()
    p.locator('[data-page=costs]').click()
    click('Multi-part projects')
    p.get_by_label('Saved projects').select_option('0')
    assert '$20.86' in total.inner_text()
    click('Remove part')
    assert p.locator('.sp-part').count() == 1 and p.locator('[name=part]').input_value() == 'Right'
    p.once('dialog', lambda dialog: dialog.accept())
    click('Delete project')
    assert p.get_by_label('Saved projects').locator('option').count() == 1
    click('Single print')
    assert 'Estimate a print' in p.locator('.sp-box').inner_text()
    p.locator('[data-page=rolls]').click()
    assert '630 g' in p.locator('.sp-row').first.inner_text()
    fits()
    browser.close()
    print('Inventory and cost checks passed')
