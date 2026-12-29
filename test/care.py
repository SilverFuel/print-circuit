"""Exercise care recognition through the offline sample's real controls."""
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


PREVIEW = (Path(__file__).resolve().parents[1] / 'public' / 'index.html').as_uri()


def check(page, reduced):
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    page.goto(PREVIEW)
    card = page.locator('.card').filter(has_text='Neptune')
    guide = 'https://wiki.bambulab.com/en/a2l/troubleshooting/clogging'
    # Confirm the real browser opens a separate tab without contacting the Wiki.
    page.context.route('https://wiki.bambulab.com/**', lambda route: route.fulfill(
        status=200, content_type='text/html', body='<title>Offline guide</title>'))
    for view in ['grid', 'list', 'wall', 'auto']:
        page.locator('[data-do='+view+']').click()
        link = card.locator('a.reason')
        expect(link).to_have_attribute('href', guide)
        assert link.evaluate("""el=>!el.closest('button') && el.target==='_blank' &&
            el.relList.contains('noopener') && el.relList.contains('noreferrer') &&
            el.referrerPolicy==='no-referrer'""")
        with page.context.expect_page(timeout=4000) as tab:
            if view == 'list':
                link.press('Enter')
            else:
                link.locator('span').click()
        expect(tab.value).to_have_url(guide)
        tab.value.close()
        expect(page.locator('#detail')).to_be_hidden()
    link.focus()
    page.evaluate("() => {demo.devices[8].nozzle.current++;render()}")
    expect(link).to_be_focused()
    page.locator('[data-do=arrange]').click()
    expect(card.locator('a')).to_have_count(0)
    card.locator('.reason').click()
    expect(page.locator('#modal .positions')).to_be_visible()
    page.keyboard.press('Escape')
    page.locator('[data-do=doneArrange]').click()
    card.locator('.identity').click()
    alert = page.locator('#detail .warning')
    expect(alert).to_contain_text('Nozzle blocked')
    expect(alert.locator('.fixLinks a')).to_have_attribute('href', guide)
    page.keyboard.press('Escape')
    expect(card.locator('.identity')).to_be_focused()
    card.locator('.metric strong').click()
    expect(alert).to_contain_text('Nozzle blocked')
    alert.locator('[data-care=log]').click()
    expect(alert.locator('.careSaved')).to_have_text('Care logged')
    shared = alert.locator('.careFlag')
    assert 'repeating-conic-gradient' in shared.evaluate('e=>getComputedStyle(e).backgroundImage')
    assert shared.evaluate('e=>getComputedStyle(e).animationName') == ('none' if reduced else 'careLap')
    # An entry does not acknowledge the fault or stop the alert strip.
    expect(alert).to_contain_text('Nozzle blocked')
    expect(page.locator('#topRail .viewport')).to_have_attribute('aria-label', re.compile('Neptune'))
    page.reload()
    expect(alert.locator('.careSaved')).to_have_text('Care logged')
    page.locator('#detail [data-do=service]').click()
    log = page.locator('#workRoot .careSummary')
    log.locator('summary').click()
    expect(log.locator('li')).to_have_count(1)
    expect(log).to_contain_text('Neptune')
    log.locator('[data-care=undo]').click()
    expect(log).to_contain_text('0 care entries')
    page.locator('#modal [data-do=close]').click()
    expect(alert.locator('[data-care=log]')).to_be_visible()

    # Two simultaneous reports have separate controls, even on a narrow screen.
    page.evaluate("""() => {
        const d=demo.devices.find(item=>item.name==='Neptune');
        d.issues=[{label:'HMS 42',detail:'Check fan'},{label:'Print error 7',detail:'Check feed'}];
        render();
    }""")
    items = alert.locator('.warningItem')
    expect(items).to_have_count(2)
    items.filter(has_text='Check fan').locator('[data-care=log]').click()
    expect(items.filter(has_text='Check feed').locator('[data-care=log]')).to_be_visible()
    items.filter(has_text='Check feed').locator('[data-care=log]').click()
    expect(alert.locator('.careSaved')).to_have_count(2)
    assert alert.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    items.filter(has_text='Check fan').locator('[data-care=undo]').click()
    expect(alert.locator('.careSaved')).to_have_count(1)
    page.evaluate("""() => {
        const d=demo.devices.find(item=>item.name==='Neptune');
        d.model='H2C';
        d.issues=[{label:'HMS 0C00-0100-0002-0017',detail:'Nozzle camera lens is dirty'},
                  {label:'HMS 1234-ABCD-0001-0002',detail:'Unfamiliar code'},
                  {label:'Print error 07008011',detail:'Print error'}];
        render();
    }""")
    expect(items).to_have_count(3)
    expect(items.first.locator('a[href$="#page=168"]')).to_have_count(1)
    expect(items.nth(1).locator('a')).to_have_attribute('href','https://e.bambulab.com/?e=1234ABCD00010002')
    expect(items.last.locator('a')).to_have_attribute('href','https://wiki.bambulab.com/en/hms/error-code')
    assert alert.locator('a').evaluate_all("""links => links.every(a => a.target==='_blank' &&
        a.relList.contains('noopener') && a.relList.contains('noreferrer') && a.referrerPolicy==='no-referrer')""")
    assert page.evaluate("() => !!localStorage.getItem('pc-sample-care') && !localStorage.getItem('pc-shop-care')")
    assert not errors, errors


with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    for width, reduced in [(1366, False), (390, True)]:
        page = browser.new_page(viewport={'width': width, 'height': 844},
                                reduced_motion='reduce' if reduced else 'no-preference')
        check(page, reduced)
        page.close()
    browser.close()
    print('Offline Wiki links, care logging, persistent alerts, separate issues, undo and reduced motion passed.')
