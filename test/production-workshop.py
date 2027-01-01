"""Exercise shared Workshop edits and conflicts from two real browser tabs."""
import json
import sys
from playwright.sync_api import expect, sync_playwright
from browsers import launch
from remote import host, TIMEOUT


def check(browser, origin):
    errors, requests = [], []
    context = browser.new_context(viewport=dict(width=1320, height=920), reduced_motion='reduce')
    # Speed up only the passive production feed. Its controls must not
    # multiply or reset between replies, including while an editor is open.
    context.add_init_script("""const interval=window.setInterval;
        window.setInterval=(fn,ms,...args)=>interval(fn,fn.name==='passive'&&ms===10000?350:ms,...args);""")
    a, b = context.new_page(), context.new_page()

    def record(req):
        if not req.url.startswith((origin + '/', 'blob:' + origin + '/', 'data:')):
            errors.append('Outside request')
        if '/api/models/' in req.url:
            requests.append(req.url.rsplit('/', 1)[-1])

    for page in [a, b]:
        page.set_default_timeout(TIMEOUT)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', record)
        page.goto(origin)
        page.locator('[data-do=workshop]').wait_for()

    records = {'rolls': [dict(id='track', brand='Garage', material='PLA', color='#5ca48e',
        location='Shelf', capacity=1000, grams=150, low=25, price=24, paidIn='USD',
        tare=120, used=0, slot='', tag='')],
        'planner': [dict(name='Legacy order', minutes=25, grams=30, rollId='track',
            due='', items=[dict(printer='', retries=0, state='queued')], **{'from': '2026-01-01'})]}
    legacy = json.dumps(records)
    a.evaluate("data=>localStorage.setItem('pc-shop-production',data)", legacy)
    tab = lambda page, name: page.locator('[data-page=' + name + ']').click()
    act = lambda page, name: page.locator('[data-pd=' + name + ']').first.click()
    flow = lambda page, name: page.locator('[data-flow=' + name + ']')
    bridge = lambda page: page.locator('[data-shop-production]').click()

    def submit(page, name):
        form = flow(page, name)
        form.locator('[name=confirmed]').check()
        form.locator('[type=submit]').click()

    a.locator('[data-do=workshop]').click()
    bridge(a)
    act(a, 'compare')
    submit(a, 'enable')
    expect(a.locator('.pd-empty')).to_be_visible()
    b.reload()
    b.locator('[data-do=workshop]').click()
    expect(b.locator('.scope')).to_have_text('Shared on host')
    expect(b.locator('.cp-orders')).to_contain_text('Legacy order')
    tab(b, 'rolls')
    expect(b.locator('.sp-row')).to_contain_text('30 g reserved')
    b.locator('[data-supply=edit-0]').click()
    b.locator('.sp-page input[name=price]').fill('99')

    def choose(page, count=1, manual=False):
        tab(page, 'models')
        page.locator('.ml-open').first.click()
        page.locator('[data-ml=prepare]').click()
        if manual:
            page.locator('.sl [name=printer]').select_option(label='Bambu Lab H2C')
            expect(page.locator('.sl [name=machine]')).to_have_value('Bambu Lab H2C 0.4 nozzle')
        if count > 1:
            page.locator('[data-sl=placement]').click()
            page.locator('.sl [name=copies]').fill(str(count))
        page.locator('[data-sl=start]').click()
        page.locator('[data-sl=plan]').click()
        form = flow(page, 'quote')
        form.locator('[name=rollId]').select_option('track')
        expect(form.locator('[data-stock]')).to_contain_text('120 g free')
        if manual:
            # The other roll has enough, but the local preview must not
            # add the balances together or switch without confirmation.
            count_before = requests.count('production-quote')
            form.locator('[name=margin]').fill('120')
            expect(form.locator('[data-stock]')).to_contain_text('5.25 g short')
            expect(form.locator('[data-stock]')).to_contain_text('Different color. Different brand.')
            expect(form.locator('[name=rollId]')).to_have_value('track')
            expect(form.locator('[data-pd=choose-roll]')).to_contain_text('Backup')
            act(page, 'choose-roll')
            expect(form.locator('[name=rollId] option:checked')).to_contain_text('Backup')
            expect(form.locator('[data-stock]')).to_contain_text('74.75 g left free')
            expect(form.locator('[data-pd=choose-roll]')).to_have_count(0)
            assert requests.count('production-quote') == count_before
            form.locator('[name=margin]').fill('2')
            form.locator('[name=rollId]').select_option('track')
        form.locator('[name=printer]').select_option(index=1)
        form.locator('[type=submit]').click()
        submit(page, 'reserve')

    choose(a)
    expect(a.locator('.pd-next')).to_contain_text('Review for Studio')
    for _ in range(3):
        a.wait_for_event('response', predicate=lambda r: r.url.endswith('production-feedback'))
    expect(flow(a, 'move')).to_have_count(1)
    expect(flow(a, 'cancel')).to_have_count(1)
    expect(a.locator('[data-pd=reslice]')).to_have_count(1)
    b.locator('.sp-page [type=submit]').click()
    expect(b.locator('.sp-box [role=alert]')).to_be_visible()
    tab(b, 'rolls')
    expect(b.locator('.sp-row')).to_contain_text('37.25 g reserved · 112.75 g free')
    b.locator('[data-supply=edit-0]').click()
    expect(b.locator('.sp-page input[name=price]')).to_have_value('24')
    b.locator('.sp-page input[name=price]').fill('36')
    b.locator('.sp-page [type=submit]').click()
    expect(b.locator('.sp-row')).to_be_visible()
    tab(b, 'backup')
    with b.expect_download() as result:
        b.locator('.wu-portable').click()
    portable = json.loads(result.value.path().read_text())
    assert portable['records']['rolls'][0]['price'] == 36
    assert len(portable['records']['planner']) == 1
    with b.expect_download() as result:
        b.locator('.wu-save').click()
    assert json.loads(result.value.path().read_text())['records']['rolls'][0]['price'] == 24
    assert b.evaluate("localStorage.getItem('pc-shop-production')") == legacy

    # Compare the live shared copy against the local source even when the
    # total number of rows has not changed.
    act(a, 'reload')
    act(a, 'back')
    act(a, 'compare')
    expect(a.locator('.pd-counts .pd-warn')).to_have_count(1)
    expect(a.locator('.pd-counts .pd-warn')).to_have_text('Changed')
    expect(a.locator('.pd-compare')).to_contain_text('original import')
    expect(flow(a, 'enable')).to_have_count(0)
    act(a, 'home')
    a.locator('.pd-row').click()

    # Revising the plate preserves the prior stock until the owner confirms
    # the replacement, then links both sides of the change in the history.
    act(a, 'reslice')
    expect(a.locator('.sl [name=copies]')).to_have_value('1')
    a.locator('.sl [name=copies]').fill('2')
    a.locator('[data-sl=start]').click()
    a.locator('[data-sl=plan]').click()
    replacement = flow(a, 'quote')
    expect(replacement).to_contain_text('Replace pending booking')
    expect(replacement.locator('[name=rollId]')).to_have_value('track')
    expect(replacement.locator('[data-stock]')).to_contain_text('120 g free')
    expect(replacement.locator('[data-stock]')).to_contain_text('112.75 g left free')
    # Choosing a time in the past offers a new slot without submitting.
    replacement.locator('[name=start]').fill('2020-01-02T08:30')
    expect(replacement.locator('.pd-opening')).to_contain_text('Next opening')
    act(a, 'opening')
    expect(replacement.locator('.pd-opening')).to_contain_text('Clear by')
    replacement.locator('[type=submit]').click()
    expect(flow(a, 'reserve')).to_contain_text('Replace booking')
    assert requests.count('production-reserve') == 1
    submit(a, 'reserve')
    expect(a.locator('.pd-next')).to_contain_text('Review for Studio')
    act(a, 'back')
    expect(a.locator('.pd-row')).to_have_count(1)
    expect(a.locator('.pd-row')).to_contain_text('2 pieces')
    act(a, 'history')
    a.locator('.pd-row').click()
    expect(a.locator('.pd-next')).to_contain_text('Reservation replaced')
    a.locator('.pd-next [data-pd=run]').click()
    expect(a.locator('.pd-next')).to_contain_text('Review for Studio')

    # Keep an unfinished move visible on the second tab. Once the other
    # owner cancels, Back must use the pending snapshot with no extra write.
    bridge(b)
    b.locator('.pd-row').click()
    b.get_by_text('Move or assign printer', exact=True).click()
    flow(b, 'move').locator('[name=printer]').select_option('')
    act(a, 'reload')
    a.locator('summary').filter(has_text='Cancel reservation').click()
    submit(a, 'cancel')
    expect(a.locator('.pd-next')).to_contain_text('Reservation cancelled')
    expect(b.locator('.pd-stale')).to_contain_text('Records changed', timeout=TIMEOUT)
    expect(flow(b, 'move').locator('[name=printer]')).to_have_value('')
    act(b, 'back')
    expect(b.locator('.pd-empty')).to_contain_text('No runs scheduled')
    tab(b, 'rolls')
    expect(b.locator('.sp-row')).to_contain_text('30 g reserved · 120 g free')
    tab(a, 'rolls')
    a.locator('[data-supply=add]').click()
    for key, value in [('brand', 'Backup'), ('grams', '200'), ('price', '22'), ('color', '#3377aa')]:
        a.locator('.sp-page [name=' + key + ']').fill(value)
    a.locator('.sp-page [type=submit]').click()
    expect(a.locator('.sp-row')).to_have_count(2)
    choose(a, manual=True)
    expect(a.locator('.pd-next')).to_contain_text('H2C is manual only')
    expect(a.locator('[data-pd=review],[data-pr=approve]')).to_have_count(0)
    expect(flow(a, 'start')).to_be_hidden()  # deliberately stale H2C fixture
    assert requests.count('production-enable') == 1
    assert requests.count('production-reserve') == 3
    assert requests.count('production-change') == 1
    assert not any(r.startswith('print-') for r in requests)
    assert not errors, errors
    context.close()


if __name__ == '__main__':
    with sync_playwright() as api:
        for name in sys.argv[1:] or ['chrome']:
            with host(printing=True) as (origin, _, __):
                browser = launch(api, name, None)
                try:
                    check(browser, origin)
                finally:
                    browser.close()
            print('Two-tab shared Workshop, stale edit, backup and manual H2C passed on', name, flush=True)
