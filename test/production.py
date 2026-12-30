"""Cross-device production with a private synthetic host and disposable records."""
from pathlib import Path
import os
import sys

from playwright.sync_api import expect, sync_playwright
from remote import devices, access, connect, host, mobile, SITE, TIMEOUT


def check(browser, phone_browser, origin, proxy):
    desktop = browser.new_page(viewport=dict(width=1340, height=965), reduced_motion='reduce')
    context = mobile(phone_browser, proxy)
    phone = context.new_page()
    board = browser.new_page(viewport=dict(width=1400, height=1050), reduced_motion='reduce')
    errors, requests = [], []

    def record(req):
        if not req.url.startswith((origin + '/', SITE + '/', 'blob:' + SITE, 'blob:' + origin, 'data:')):
            errors.append('Unexpected network request')
        if '/api/models/production-' in req.url or '/api/models/print-' in req.url:
            assert req.method == 'POST' and '?' not in req.url
            requests.append(req.url)

    def watch(page):
        page.set_default_timeout(TIMEOUT)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('request', record)

    for page in [desktop, phone, board]:
        watch(page)

    def shot(page, stem):
        if os.environ.get('PC_SHOTS'):
            page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
            page.screenshot(path=str(Path(os.environ['PC_SHOTS']) / (stem + '.png')), animations='disabled')

    def fits(page):
        for width, height in [(320, 568), (390, 844), (844, 390), (744, 1024), (390, 844)]:
            page.set_viewport_size(dict(width=width, height=height))
            for selector in ['#workspace', '.ml', '.prod']:
                ok = page.locator(selector).evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                if not ok:
                    shot(page, 'overflow')
                    candidates = page.locator('.prod *').evaluate_all("""items=>items.filter(e=>e.scrollWidth>
                        e.clientWidth+1 && e.clientWidth>0).map(e=>[e.tagName,e.className,e.name,e.clientWidth,e.scrollWidth])""")
                    raise AssertionError((width, selector, candidates[:25]))
            assert page.locator('.prod button:visible').evaluate_all(
                'items=>items.every(b=>b.offsetHeight>=44 && b.offsetWidth>=44)'), width

    control = access(desktop, origin)
    connect(desktop, control, phone)
    tab = lambda name: board.locator('[data-page=' + name + ']').click()
    action = lambda name: board.locator('[data-pd=' + name + ']').first.click()
    tap = lambda name: phone.locator('[data-pd=' + name + ']').first.tap()
    flow = lambda page, name: page.locator('[data-flow=' + name + ']')

    def submit(page, name):
        form = flow(page, name)
        form.locator('[name=confirmed]').check()
        form.locator('[type=submit]').click()

    def open_approved_plate():
        # The approval replaces the decision card and moves keyboard focus.
        # Wait for an unlocked host receipt, then verify one actual request.
        expect(board.locator('.pr-decision')).to_contain_text('Handoff approved')
        expect(board.locator('.pr-receipt')).to_contain_text('Run ')
        opener = board.locator('.pr-body:not([inert]) [data-pr=open]')
        expect(opener).to_be_enabled()
        expected = origin + '/api/models/print-open'
        before = requests.count(expected)
        with board.expect_response(lambda response: response.url == expected) as delivery:
            opener.click()
        assert delivery.value.status == 200
        expect(board.locator('.pr-decision')).to_contain_text('Studio handoff requested')
        expect(board.locator('[data-pr=open],[data-pr=export]')).to_have_count(0)
        assert requests.count(expected) == before + 1

    board.goto(origin)
    board.locator('[data-do=workshop]').click()
    tab('rolls')
    board.locator('[data-supply=add]').click()
    for key, value in [('brand', 'Speedway'), ('grams', '124'), ('price', '22'), ('color', '#5ca48e')]:
        board.locator('.sp-page [name=' + key + ']').fill(value)
    board.locator('.sp-page [type=submit]').click()
    expect(board.locator('.sp-amount')).to_contain_text('124 g')
    code = board.locator('.sp-code').inner_text()
    assert code.startswith('PC-')
    tab('costs')
    for key, value in [('title', 'Shop rates'), ('machine', '1.5'), ('labor', '18'), ('energy', '0.16')]:
        board.locator('.sp-page [name=' + key + ']').fill(value)
    board.locator('.sp-page [type=submit]').click()
    expect(board.locator('.sp-page select[name=preset]')).to_have_value('0')
    legacy = board.evaluate("localStorage.getItem('pc-shop-production')")
    assert 'Speedway' in legacy
    phone.locator('[data-tab=slices]').tap()
    phone.locator('[data-sl=production]').tap()
    expect(phone.locator('.pd-setup')).to_contain_text('host computer')
    expect(phone.locator('[data-pd=compare]')).to_have_count(0)
    board.locator('[data-shop-production]').click()
    action('compare')
    expect(board.locator('.pd-compare')).to_contain_text('124 g')
    assert not any(url.endswith('production-enable') for url in requests)
    shot(board, 'compare')
    submit(board, 'enable')
    expect(board.locator('.pd-empty')).to_be_visible()
    expect(phone.locator('.pd-empty')).to_be_visible(timeout=TIMEOUT)

    phone.locator('[data-tab=models]').tap()
    phone.locator('.ml-open').filter(has_text='Stand').tap()
    expect(phone.locator('[data-ml=production]')).to_be_visible()
    phone.locator('[data-ml=prepare]').tap()
    phone.locator('[data-sl=placement]').tap()
    phone.locator('.sl [name=copies]').fill('10')
    phone.locator('[data-sl=start]').tap()
    expect(phone.locator('.sv-number')).to_have_value('3', timeout=TIMEOUT)
    phone.locator('[data-sl=plan]').tap()
    form = flow(phone, 'quote')
    expect(form).to_be_visible()
    form.locator('[name=printer]').select_option(index=1)
    form.locator('[name=rollId]').select_option(index=1)
    expect(form.locator('[name=rollId] option:checked')).to_contain_text(code)
    form.locator('.pd-price-editor summary').tap()
    form.locator('[name=preset]').select_option('0')
    expect(form.locator('[name=machine]')).to_have_value('1.5')
    form.locator('[name=minutes]').fill('4')
    form.locator('.pd-price-editor summary').tap()
    fits(phone)
    if os.environ.get('PC_SHOTS'):
        form.evaluate("el=>el.scrollIntoView({block:'center'})")
    shot(phone, 'booking')
    form.locator('[type=submit]').tap()
    expect(flow(phone, 'reserve')).to_be_visible()
    expect(phone.locator('.pd-main')).to_contain_text('7.25 g')
    fits(phone)
    assert not any(url.endswith('production-reserve') for url in requests)
    shot(phone, 'quote')
    submit(phone, 'reserve')
    expect(phone.locator('.pd-next')).to_contain_text('Review for Studio')
    expect(board.locator('.pd-row')).to_have_count(1, timeout=TIMEOUT)
    expect(board.locator('.pd-row')).to_contain_text('10 pieces')
    expect(board.locator('.pd-row canvas')).to_have_attribute('data-ready', 'true')
    shot(board, 'schedule')
    tab('rolls')
    expect(board.locator('.sp-row')).to_contain_text('7.25 g reserved · 116.75 g free')
    tab('costs')
    board.locator('.sp-page [name=roll]').select_option('0')
    expect(board.locator('.sp-page output')).to_contain_text('116.75')
    tab('plan')
    board.locator('[data-shop-production]').click()
    board.locator('.pd-row').click()
    expect(board.locator('.pd-next')).to_contain_text('Review for Studio')
    tap('review')
    phone.locator('[name=printPrinter]').select_option(index=1)
    phone.locator('[data-pr=slot]').first.tap()
    checks = phone.locator('.pr-check input')
    expect(checks).to_have_count(4)
    expect(phone.locator('.pr-decision')).to_contain_text('Speedway')
    expect(phone.locator('.pr-decision')).to_contain_text(code)
    for item in checks.all():
        item.check()
    phone.locator('[name=printApproval]').check()
    phone.locator('[data-pr=approve]').tap()
    expect(phone.locator('.pr-decision')).to_contain_text('Handoff approved')
    expect(board.locator('.pd-next')).to_contain_text('Awaiting host handoff', timeout=TIMEOUT)
    action('review')
    open_approved_plate()
    board.locator('[data-sl=back]').click()
    expect(flow(board, 'start')).to_be_visible()
    shot(board, 'confirm')
    consent = flow(board, 'start').locator('[name=confirmed]')
    consent.check()
    board.evaluate("window.dispatchEvent(new Event('offline'))")
    expect(consent).not_to_be_checked()
    submit(board, 'start')
    expect(flow(board, 'finish')).to_be_visible()
    phone.locator('[data-sl=back]').tap()
    finish = flow(phone, 'finish')
    expect(finish).to_be_visible()
    for k, v in [('good', '6'), ('rejected', '4'), ('grams', '5.1'), ('minutes', '8.5'),
                 ('waste', '1.8'), ('reason', 'Four rough top surfaces\nCheck cooling')]:
        finish.locator('[name=' + k + ']').fill(v)
    finish.locator('[name=confirmed]').check()
    finish.locator('[name=minutes]').fill('8.6')
    expect(finish.locator('[name=confirmed]')).not_to_be_checked()
    fits(phone)
    if os.environ.get('PC_SHOTS'):
        finish.evaluate("el=>el.scrollIntoView({block:'center'})")
    shot(phone, 'inspect')
    submit(phone, 'finish')
    expect(phone.locator('.pd-next')).to_contain_text('6 of 10 accepted')
    expect(board.locator('.pd-next')).to_contain_text('6 of 10 accepted', timeout=TIMEOUT)
    shot(board, 'partial')
    tab('rolls')
    expect(board.locator('.sp-amount')).to_contain_text('118.9 g')
    expect(board.locator('.sp-row')).not_to_contain_text('reserved')
    tab('history')
    board.locator('[data-pp=toggle]').click()
    expect(board.locator('.pp-row')).to_contain_text('6 passed · 4 rejected')
    board.locator('[data-pp=edit]').click()
    expect(board.locator('.pp-editor [name=reason]')).not_to_be_editable()
    board.locator('.pp-editor [name=fix]').fill('Adjusted the cooling profile')
    board.locator('.pp-editor [name=resolved]').check()
    board.locator('.pp-editor .rc-primary').click()
    expect(board.locator('.pp-row')).to_contain_text('Resolved')
    expect(board.locator('.pp-row')).to_contain_text('Adjusted the cooling profile')
    expect(board.locator('.pp-row')).to_contain_text('Four rough top surfaces Check cooling')
    board.locator('[data-pp=run]').click()
    action('review')
    board.locator('[name=printVerified]').check()
    board.locator('[data-pr=release]').click()
    expect(board.locator('.pr-body')).to_contain_text('Handoff released')
    board.locator('[data-sl=back]').click()
    action('back')
    action('insights')
    expect(board.locator('.pci-panel')).to_contain_text('6 / 10')
    expect(board.locator('.pci-panel')).to_contain_text('1.8 g')
    shot(board, 'insights')
    expect(phone.locator('[data-pd=retry]')).to_be_visible(timeout=TIMEOUT)
    tap('retry')
    expect(phone.locator('.sl [name=copies]')).to_have_value('4')
    assert requests.count(SITE + '/api/models/print-approve') == 1
    assert requests.count(origin + '/api/models/print-open') == 1
    phone.locator('[data-sl=start]').tap()
    expect(phone.locator('[data-sl=plan]')).to_contain_text('Review retry')
    phone.locator('[data-sl=plan]').tap()
    expect(form).to_contain_text('4 pieces')
    expect(form.locator('[name=machine]')).to_have_value('1.5')
    form.locator('[type=submit]').tap()
    submit(phone, 'reserve')
    expect(phone.locator('.pd-next')).to_contain_text('Review for Studio')
    expect(flow(phone, 'start')).to_have_count(0)
    shot(phone, 'retry')
    action('schedule')
    expect(board.locator('.pd-row')).to_contain_text('4 pieces', timeout=TIMEOUT)
    board.locator('.pd-row').click()
    action('review')
    expect(board.locator('[data-pr=open]')).to_have_count(0)
    board.locator('[name=printPrinter]').select_option(index=1)
    board.locator('[data-pr=slot]').first.click()
    checks = board.locator('.pr-check input')
    expect(checks).to_have_count(4)
    for item in checks.all():
        expect(item).not_to_be_checked()
        item.check()
    board.locator('[name=printApproval]').check()
    board.locator('[data-pr=approve]').click()
    open_approved_plate()
    board.locator('[data-sl=back]').click()
    submit(board, 'start')
    expect(finish).to_be_visible(timeout=TIMEOUT)
    for k, v in [('good', '4'), ('rejected', '0'), ('grams', '4.5'), ('minutes', '8')]:
        finish.locator('[name=' + k + ']').fill(v)
    submit(phone, 'finish')
    expect(phone.locator('.pd-next')).to_contain_text('4 of 4 accepted')
    expect(board.locator('.pd-next')).to_contain_text('4 of 4 accepted', timeout=TIMEOUT)
    shot(board, 'passed')
    action('back')
    action('insights')
    expect(board.locator('.pci-panel')).to_contain_text('10 / 10')
    expect(board.locator('.pci-panel')).to_contain_text('0 outstanding')
    expect(board.locator('.pci-panel')).to_contain_text('10 good · 4 rejected')
    shot(board, 'complete')
    board.locator('.pci-output summary').click()
    expect(board.locator('[data-pci-batch]')).to_have_count(1)
    expect(board.locator('[data-pci-batch]')).to_contain_text('10 accepted')
    expect(board.locator('[data-pci-batch]')).to_contain_text('4 rejected')
    expect(board.locator('[data-pci-batch]')).to_contain_text('Per good piece')
    board.locator('.pci-output').evaluate("el=>el.scrollIntoView({block:'center'})")
    shot(board, 'output')
    tap('back')
    tap('insights')
    phone.locator('.pci-output summary').tap()
    expect(phone.locator('[data-pci-batch]')).to_contain_text('10 accepted')
    fits(phone)
    tab('rolls')
    expect(board.locator('.sp-amount')).to_contain_text('114.4 g')
    expect(board.locator('.sp-row')).not_to_contain_text('reserved')
    assert requests.count(origin + '/api/models/print-approve') == 1
    assert requests.count(origin + '/api/models/print-open') == 2
    assert requests.count(SITE + '/api/models/production-reserve') == 2
    assert requests.count(SITE + '/api/models/production-change') == 2
    assert not any(url.startswith(SITE) and url.endswith(('print-open', 'print-export', 'print-release',
                   'production-enable', 'production-update', 'production-workshop', 'production-preview')) for url in requests)
    assert board.evaluate("localStorage.getItem('pc-shop-production')") == legacy
    assert phone.evaluate("!JSON.stringify(localStorage).includes('Speedway') && location.hash === ''")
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
            print('Workshop and phone production through inspection and retry passed on', name, flush=True)
