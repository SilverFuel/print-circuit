"""Exercise Arrange on the offline sample with motion enabled."""
from pathlib import Path
from playwright.sync_api import sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()


def center(locator):
    rect = locator.bounding_box()
    return {'x': rect['x'] + rect['width'] / 2, 'y': rect['y'] + rect['height'] / 2}


def check(page):
    page.goto(preview)
    cards = page.locator('#fleet .card')
    cards.first.wait_for()

    def ids():
        return cards.evaluate_all('items => items.map(el => el.dataset.id)')

    def action(name):
        page.locator('[data-do=' + name + ']').tap()

    def settle():
        page.wait_for_function("""() => [...document.querySelectorAll('#fleet .card')].every(card =>
            card.getAnimations().every(a => !a.effect.getKeyframes().some(k => k.transform)))""")

    cdp = page.context.new_cdp_session(page)
    expected = ids()
    for layout in ['grid', 'list', 'wall']:
        action(layout)
        page.locator('#order').select_option('soon')
        page.locator('[data-filter=printing]').tap()
        page.locator('#search').fill('A2L')
        assert 0 < len(ids()) < len(expected)
        action('arrange')
        settle()
        assert ids() == expected and page.locator('#order').input_value() == 'default'
        assert page.locator('#search').input_value() == ''

        cards.first.tap()
        page.locator('[data-slot="8"]').tap()
        expected.insert(7, expected.pop(0))
        settle()
        assert ids() == expected
        start = center(cards.first.locator('.dragHandle'))
        end = center(cards.nth(1))
        for kind, points in [('touchStart', [start]), ('touchMove', [end]), ('touchEnd', [])]:
            cdp.send('Input.dispatchTouchEvent', {'type':kind, 'touchPoints':points})
        expected.insert(1, expected.pop(0))
        settle()
        assert ids() == expected and not page.locator('#modal').is_visible(), layout
        action('doneArrange')
        page.reload()
        page.wait_for_selector('#fleet.' + layout + ' .card')
        assert ids() == expected
    cdp.detach()

    action('list')
    page.set_viewport_size({'width':390, 'height':844})
    action('arrange')
    cards.first.focus()
    for key, slot in [('End', -1), ('Home', 0)]:
        page.keyboard.press(key)
        settle()
        assert ids()[slot] == expected[0]
        page.wait_for_function("""() => {
          const card = document.activeElement.getBoundingClientRect();
          return card.top >= document.querySelector('#arrangeBar').getBoundingClientRect().bottom &&
            card.bottom <= innerHeight - document.querySelector('#bottomRail').getBoundingClientRect().height;
        }""")

    start = center(cards.first)
    page.mouse.move(start['x'], start['y'])
    page.mouse.down()
    page.mouse.move(start['x'] + 25, start['y'], steps=3)
    assert page.locator('.dragging').count() == 1
    page.keyboard.press('Escape')
    page.mouse.up()
    assert not page.locator('#modal').is_visible() and ids() == expected
    cards.first.click()
    assert page.locator('#modal .positions').is_visible()


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True,
        args=['--disable-background-networking', '--disable-extensions'])
    page = browser.new_page(viewport={'width':1024, 'height':980}, has_touch=True,
        is_mobile=True, reduced_motion='no-preference')
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    check(page)
    assert not errors, errors
    browser.close()
    print('Arrange passed with motion, filters, numbered moves, touch drag, keyboard and cancellation.')
