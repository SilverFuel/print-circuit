"""Phone approval and host reconciliation with private, synthetic fixtures."""
from hashlib import sha256
import sys

from playwright.sync_api import expect, sync_playwright

from remote import devices, access, connect, host, mobile, SITE, TIMEOUT


def check(browser, phone_browser, origin, proxy):
    desktop = browser.new_page(viewport=dict(width=1340, height=965), reduced_motion='reduce')
    context = mobile(phone_browser, proxy)
    phone = context.new_page()
    errors, requests = [], []

    def record(request):
        if not request.url.startswith((origin + '/', SITE + '/', 'blob:' + SITE, 'blob:' + origin, 'data:')):
            errors.append('Unexpected network access')
        if '/api/models/print-' in request.url:
            assert request.method == 'POST'
            requests.append(request.url)

    for page in [desktop, phone]:
        page.set_default_timeout(TIMEOUT)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', record)
    control = access(desktop, origin)
    connect(desktop, control, phone)
    board = browser.new_page(viewport=dict(width=1250, height=940), reduced_motion='reduce')
    board.set_default_timeout(TIMEOUT)
    board.on('pageerror', lambda e: errors.append(str(e)))
    board.on('request', record)
    board.goto(origin)
    board.locator('[data-do=workshop]').click()
    board.locator('[data-page=models]').click()
    board.locator('[data-ml=jobs]').click()
    expect(board.locator('.sl-empty')).to_be_visible()
    phone.locator('.ml-open').filter(has_text='Stand').tap()
    phone.locator('[data-ml=prepare]').tap()
    phone.locator('[data-sl=start]').tap()
    expect(phone.locator('.sv-number')).to_have_value('3', timeout=TIMEOUT)
    expect(board.locator('[data-sl=job]')).to_contain_text('Completed', timeout=TIMEOUT)
    board.locator('[data-sl=job]').click()
    expect(board.locator('.sl-completed')).to_contain_text('Completed')
    expect(board.locator('.sl-split')).to_have_count(0)
    board.locator('[data-sv=prev]').click()
    expect(board.locator('.sv-number')).to_have_value('2')
    phone.locator('[data-sl=review]').tap()

    def select(page):
        picker = page.locator('[name=printPrinter]')
        expect(picker).to_have_value('')
        expect(page.locator('.pr-number')).to_have_text('01')
        expect(picker).not_to_contain_text('Invisible')
        picker.select_option(index=1)
        slots = page.locator('[data-pr=slot]')
        expect(slots).to_have_count(4)
        expect(slots.nth(2)).to_be_disabled()
        expect(page.locator('[data-pr=slot][aria-pressed=true]')).to_have_count(0)
        slots.nth(1).click()
        expect(page.locator('.pr-decision')).to_contain_text('different from the slice')
        expect(page.locator('.pr-sectors .pr-block')).to_have_count(1)
        expect(page.locator('[data-pr=approve]')).to_have_count(0)
        slots.first.click()
        expect(page.locator('[name=printApproval]')).to_be_visible()
        expect(slots.first).to_have_accessible_name('Color #5CA48E AMS 1 · Slot 1 PLA 73% left')
        expect(page.locator('.pr-destination')).to_contain_text('#5CA48E')
        expect(page.locator('.pr-sectors .pr-block')).to_have_count(0)
        expect(page.locator('.pr-sectors i')).to_have_count(8)

    def approve(page):
        button = page.locator('[data-pr=approve]')
        expect(button).to_be_disabled()
        checks = page.locator('.pr-check input')
        expect(checks).to_have_count(3)
        for item in checks.all():
            item.check()
        expect(button).to_be_disabled()
        page.locator('[name=printApproval]').check()
        expect(button).to_be_enabled()
        button.click()
        expect(page.locator('.pr-decision')).to_contain_text('Handoff approved')

    def release(page):
        expect(page.locator('[data-pr=release]')).to_be_disabled()
        page.locator('[name=printVerified]').check()
        page.locator('[data-pr=release]').click()
        expect(page.locator('.pr-body')).to_contain_text('Handoff released')
        page.locator('[data-pr=refresh]').click()

    select(phone)
    for width, height in [(320, 568), (844, 390), (744, 1024), (390, 844)]:
        phone.set_viewport_size(dict(width=width, height=height))
        for selector in ['#workspace', '.pr', '.pr-body']:
            assert phone.locator(selector).evaluate('el=>el.scrollWidth <= el.clientWidth+1'), (width, selector)
    phone.locator('.pr-check input').first.check()
    phone.locator('[data-pr=refresh]').tap()
    expect(phone.locator('.pr-check input').first).not_to_be_checked()
    approve(phone)
    expect(phone.locator('[data-pr=open],[data-pr=export],[data-pr=release]')).to_have_count(0)
    expect(board.locator('[data-sl=review]')).to_contain_text('Review handoff', timeout=TIMEOUT)
    expect(board.locator('.sv-number')).to_have_value('2')
    board.locator('[data-sl=review]').click()
    expect(board.locator('[data-pr=open]')).to_be_visible()
    expect(board.locator('.pr-receipt')).to_contain_text('Fern')
    # Never queue delivery after losing visibility or connectivity.
    board.evaluate("window.dispatchEvent(new Event('offline'))")
    expect(board.locator('.pr-body')).to_contain_text('Review paused')
    expect(board.locator('[data-pr=open],[data-pr=export]')).to_have_count(0)
    board.locator('[data-pr=refresh]').click()
    expect(board.locator('[data-pr=open]')).to_be_visible()
    approved = board.locator('.pr-plate code').text_content()
    with board.expect_download() as event:
        board.locator('[data-pr=export]').click()
    assert event.value.suggested_filename.startswith('Print-Circuit-approved-')
    assert sha256(event.value.path().read_bytes()).hexdigest() == approved
    expect(board.locator('.pr-decision')).to_contain_text('Download claimed')
    expect(board.locator('[data-pr=open],[data-pr=export]')).to_have_count(0)
    expect(phone.locator('.pr-body')).to_contain_text('Handoff changed', timeout=TIMEOUT)
    phone.locator('[data-pr=refresh]').tap()
    expect(phone.locator('.pr-decision')).to_contain_text('Download claimed')
    release(board)
    select(board)
    approve(board)
    # The isolated host substitutes a file reader for the vendor application.
    board.locator('[data-pr=open]').click()
    expect(board.locator('.pr-decision')).to_contain_text('Studio handoff requested')
    expect(board.locator('.pr-decision')).to_contain_text('cannot confirm')
    expect(board.locator('[data-pr=open],[data-pr=export]')).to_have_count(0)
    release(board)
    select(board)
    approve(board)
    # A same-size, incorrect response must never reach the download shelf.
    def damage(route):
        response = route.fetch()
        data = bytearray(response.body())
        data[-1] ^= 1
        route.fulfill(response=response, body=bytes(data))

    rejected = []
    board.on('download', lambda event: rejected.append(event.suggested_filename))
    board.route('**/api/models/print-export', damage, times=1)
    board.locator('[data-pr=export]').click()
    expect(board.locator('.pr-body')).to_contain_text('did not match')
    board.locator('[data-pr=refresh]').click()
    expect(board.locator('.pr-decision')).to_contain_text('Download claimed')
    assert not rejected
    assert requests.count(SITE + '/api/models/print-approve') == 1
    assert requests.count(origin + '/api/models/print-open') == 1
    assert not [url for url in requests if url.startswith(SITE) and not url.endswith(('review', 'approve'))]
    assert not errors, errors
    board.close()
    context.close()
    desktop.close()


if __name__ == '__main__':
    with sync_playwright() as api:
        for name in sys.argv[1:] or ['chrome']:
            with host(printing=True) as (origin, proxy, pin):
                with devices(api, name, pin) as (browser, phone_browser):
                    check(browser, phone_browser, origin, proxy)
            print('Private print review, one-time approval and simulated Studio handoff passed on', name, flush=True)
