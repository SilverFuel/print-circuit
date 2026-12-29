"""Exercise visible state changes with sample data only, on an offline page."""
from pathlib import Path

from playwright.sync_api import sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1366, 'height': 768})
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(preview)
    page.locator('[data-do=wall]').click()
    page.mouse.move(2, 2)
    page.evaluate("""() => {
        window.read = (i, values) => { Object.assign(demo.devices[i], values); render() };
        window.pulses = el => el.getAnimations().filter(a => a.effect.getTiming().iterations === 2);
    }""")
    cards = page.locator('.card')
    assert cards.count() == 11
    assert cards.evaluate_all('els => els.every(el => !pulses(el).length)')
    printing = cards.locator('.go .flag')
    paused = cards.filter(has_text='Luna')
    failed = cards.filter(has_text='Neptune')
    finished = cards.filter(has=page.locator('.check'))
    assert printing.count() == 5 and finished.count() == 2
    assert cards.locator('.issueEdge').count() == 2
    assert not finished.locator('.issueEdge').count()
    assert not page.locator('.card.flagged:has(.check)').count()
    assert finished.evaluate_all("""els => els.every(el =>
        getComputedStyle(el.querySelector('.flag'), '::after').backgroundImage.includes('repeating-conic-gradient') &&
        getComputedStyle(el.querySelector('.track i')).backgroundImage.includes('repeating-conic-gradient'))""")
    # Verify the actual flag colors and the animated caution badge, not only class names.
    assert printing.evaluate_all("""els => els.every(flag => {
        const [r,g,b] = getComputedStyle(flag,'::after').backgroundColor.match(/[0-9]+/g).map(Number);
        return g>r && g>b;
    })""")
    assert failed.locator('.stop .flag').evaluate("""flag => {
        const [r,g,b] = getComputedStyle(flag,'::after').backgroundColor.match(/[0-9]+/g).map(Number);
        return r>g && r>b;
    }""")
    assert paused.locator('.caution').evaluate("""el => {
        const [r,g,b] = getComputedStyle(el).backgroundColor.match(/[0-9]+/g).map(Number);
        return r>g && g>b && r>180;
    }""")
    assert paused.locator('.paused').evaluate('el=>getComputedStyle(el).animationName') == 'caution'
    assert paused.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'trace'
    assert failed.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'trace'
    for card, color in [(paused, '255 196 46'),(failed, '255 55 76'),(cards.first,'60 231 164')]:
        assert card.evaluate("el=>getComputedStyle(el,'::before').animationName")=='ambient'
        assert card.evaluate("el=>getComputedStyle(el).getPropertyValue('--halo').trim()")==color
        assert 'waveFlag' in card.locator('.flag').evaluate("el=>getComputedStyle(el,'::after').animationName")
    assert paused.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).stroke')=='rgb(255, 213, 102)'
    assert failed.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).stroke')=='rgb(255, 89, 103)'
    assert finished.first.evaluate("el=>getComputedStyle(el,'::before').content")=='none'
    page.evaluate('read(0,{percent:68})')
    bars = cards.first.locator('.miniTrack i,.track i')
    assert bars.count() == 2
    assert bars.evaluate_all("""els => els.every(el => el.style.width === '68%' &&
        el.getAnimations().some(a => a.effect.getTiming().duration === 700))""")
    page.evaluate("read(1,{state:'finished',percent:100,minutes:0})")
    leader = page.locator('#finish')
    assert leader.locator('b').inner_text() == 'Aurora'
    assert leader.evaluate('el=>el.getAnimations().length') == 1
    completed = cards.nth(1)
    assert completed.locator('.check').count() == 1
    assert not completed.locator('.issueEdge').count()
    assert completed.evaluate('el=>pulses(el).length') == 1
    page.evaluate('render();render()')
    assert completed.evaluate('el=>pulses(el).length') == 1
    page.evaluate("read(8,{state:'idle',fault:null,faultDetail:null})")
    assert not failed.locator('.issueEdge').count()
    assert paused.locator('.issueEdge').count() == 1
    assert page.locator('.rail').first.is_visible()
    page.evaluate("read(2,{state:'printing',fault:null})")
    assert not page.locator('.rail').first.is_visible()
    assert not page.locator('.issueEdge').count()
    page.evaluate("read(2,{state:'failed'})")
    assert paused.locator('.stop').is_visible()
    assert paused.locator('.issueEdge').count() == 1
    page.evaluate("read(3,{connection:'disconnected'})")
    page.evaluate("read(3,{connection:'live',state:'finished'})")
    assert cards.nth(3).evaluate('el=>pulses(el).length') == 0
    page.locator('[data-do=grid]').click()
    page.locator('#order').select_option('name')
    assert cards.evaluate_all('els => els.some(el=>el.getAnimations().some(a=>a.effect.getTiming().duration===300))')
    page.emulate_media(reduced_motion='reduce')
    page.evaluate("read(0,{state:'finished',percent:100})")
    assert page.locator('[data-id=example0]').evaluate('el=>pulses(el).length') == 0
    assert page.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'none'
    assert paused.evaluate("el=>getComputedStyle(el,'::before').animationName")=='none'
    assert not errors, errors
    browser.close()
    print('Passed: paired progress, caution, edge, finish pulses, next finish, movement, reconnect and reduced motion.')
