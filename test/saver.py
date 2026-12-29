"""Exercise screensaver preview with real browser input, using only the local sample."""
from pathlib import Path

from playwright.sync_api import sync_playwright


PREVIEW = (Path(__file__).resolve().parents[1] / 'public' / 'index.html').as_uri()


def check(browser, touch=False):
    page = browser.new_page(viewport={'width': 1024, 'height': 768}, has_touch=touch)
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.goto(PREVIEW)
    page.locator('[data-do=wall]').click()
    display = page.locator('[data-do=display]')
    preview = page.locator('[data-do=saverTest]')
    saver = page.locator('#saver')
    dialog = page.locator('#modal')
    first_card = page.locator('#fleet .card').first

    def returned():
        saver.wait_for(state='hidden')
        assert first_card.is_visible()
        assert not dialog.is_visible()

    def start():
        if touch:
            display.tap()
            preview.tap()
        else:
            display.click()
            rect = preview.bounding_box()
            x = rect['x'] + rect['width'] / 2
            y = rect['y'] + rect['height'] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.up()
            # A dialog closing under the pointer can immediately generate motion.
            page.mouse.move(x + 1, y - 1)
            page.mouse.move(x + 50, y + 5, steps=4)
            page.mouse.wheel(0, 45)
        page.evaluate("""() => {
            window.dispatchEvent(new Event('focus'));
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
        assert saver.is_visible(), 'Preview vanished without a deliberate dismissal'
        assert page.locator('#floating').is_visible()
        assert not first_card.is_visible()

    # Wake over a real control. A stray click must not reopen settings.
    button = display.bounding_box()
    x = button['x'] + button['width'] / 2
    y = button['y'] + button['height'] / 2
    start()
    if touch:
        page.touchscreen.tap(x, y)
    else:
        page.mouse.move(x, y)
        assert saver.is_visible()
        page.mouse.click(x, y)
    returned()
    start()
    page.keyboard.press('Space')
    returned()
    # A normal settings click must still work after preview listeners disappear.
    display.click()
    assert dialog.is_visible()
    assert not errors, errors
    page.close()


def run():
    with sync_playwright() as api:
        chrome = api.chromium.launch(channel='chrome', headless=True,
                                     args=['--disable-background-networking', '--disable-extensions'])
        check(chrome)
        check(chrome, touch=True)
        chrome.close()
        print('Chrome passed offline preview checks for mouse, touch, keyboard, focus and motion.')
        if Path(api.firefox.executable_path).is_file():
            firefox = api.firefox.launch(headless=True)
            check(firefox)
            firefox.close()
            print('Firefox passed offline preview checks for mouse, keyboard, focus and motion.')
        else:
            print('Playwright Firefox unavailable. Firefox was not tested.')


if __name__ == '__main__':
    run()
