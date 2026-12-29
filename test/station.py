"""Tap, scan, weigh and undo with fictional rolls and no scale or printer."""
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(has_touch=True, reduced_motion='reduce', offline=True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto((Path(__file__).resolve().parents[1] / 'public/index.html').as_uri())
    page.evaluate("""() => {
      window.shop = CircuitWorkshop.context(sampleFleet().devices, true, esc, () => {});
      window.stock = () => CircuitSupplies.inventory(shop);
    }""")
    original = page.evaluate('stock()')
    page.locator('[data-do=workshop]').tap()
    page.locator('[data-page=rolls]').tap()
    station = page.locator('.station')
    launch = page.locator('[data-supply=station]')
    gross = station.locator('[name=gross]')
    tare = station.locator('[name=tare]')
    scale = station.locator('[name=scale]')
    roll = station.locator('[name=roll]')
    net = station.locator('.st-net')
    hint = station.locator('.st-hint')
    message = station.locator('.st-message')
    save = station.locator('[data-station=save]')
    back = station.locator('[data-station=back]')

    def scan(code):
        reader = station.locator('[name=scan]')
        reader.fill(code)
        reader.press('Enter')

    def refused(reason):
        assert save.is_disabled()
        assert reason in hint.inner_text().lower()
        assert page.evaluate('stock()') == original

    launch.tap()
    assert roll.input_value() == 'example-sky'
    assert float(tare.input_value()) == 185
    assert original[0]['grams'] == 630
    for width, height in [(350, 790), (768, 1024), (1024, 600), (1300, 850)]:
        page.set_viewport_size({'width': width, 'height': height})
        assert station.is_visible()
        for box in (station, page.locator('.workshop')):
            assert box.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
    scale.press('Home')
    assert float(gross.input_value()) == 185
    scale.press('End')
    assert float(gross.input_value()) == 1185
    gross.fill('765')
    assert re.search(r'\b580\b', net.inner_text())
    assert page.evaluate('stock()') == original
    save.tap()
    measured = page.evaluate('stock()')
    assert measured[0]['grams'] == 580 and measured[1:] == original[1:]
    assert message.inner_text().strip()
    station.locator('[data-station=undo]').tap()
    assert page.evaluate('stock()') == original
    for invalid, reason in [('184', 'lighter'), ('1186', 'above')]:
        gross.fill(invalid)
        refused(reason)

    scan(page.evaluate("CircuitLabels.code('example-red')"))
    expect(roll).to_have_value('example-red')
    assert float(tare.input_value()) == 205
    scan('PC-0000000000')
    expect(roll).to_have_value('')
    assert not save.is_visible()
    assert message.inner_text().strip()
    assert page.evaluate('stock()') == original
    roll.select_option('example-sky')
    assert float(tare.input_value()) == 185
    station.locator('[data-tap="example-red"]').tap()
    assert roll.input_value() == 'example-red'
    station.locator('.st-tags summary').tap()
    station.locator('[name=sticker]').fill('A1:23:B4:56')
    station.locator('[name=sticker]').press('Enter')
    expect(message).to_contain_text('Sticker paired')
    assert page.evaluate("""() => !/a1:?23:?b4:?56/i.test(JSON.stringify(localStorage))""")
    roll.select_option('example-sky')
    scan('a123b456')
    expect(roll).to_have_value('example-red')
    station.locator('.st-tags summary').tap()
    station.locator('[data-station=unpair]').tap()
    assert page.evaluate('stock()') == original
    back.tap()

    # A physical reading must not silently consume stock held for another order.
    assert page.evaluate("""() => shop.write('planner',[{
      name:'Sample batch',grams:200,minutes:20,from:'2026-01-01',due:'',rollId:'example-sky',
      items:Array.from({length:3},()=>({state:'queued',printer:'',retries:0}))
    }])""")
    launch.tap()
    gross.fill('765')
    refused('reserv')
    back.tap()
    assert launch.is_visible()
    assert page.evaluate("() => !Object.keys(localStorage).some(k=>k.startsWith('pc-shop-'))")
    assert not errors, errors
    browser.close()
    print('Spool station weighing, undo, scan reset, reservation safety and sample isolation passed.')
