"""Sample and fake-owner diagnostics. All HTTP requests are intercepted locally."""
from pathlib import Path
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


public = Path(__file__).resolve().parents[1] / 'public'
with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(has_touch=True, reduced_motion='reduce', offline=True)
    page.set_default_timeout(4500)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto((public / 'index.html').as_uri())
    page.evaluate("""()=>{window.fetch=()=>{window.unexpectedRequest=true;throw Error()}}""")
    page.locator('[data-do=workshop]').tap()
    page.locator('[data-page=diagnostics]').tap()
    run = page.locator('[data-run-check]')
    status = page.locator('.pc-check-status')
    panel = page.locator('.pc-check')
    network = page.locator('.pc-net')
    printers = network.locator('details')
    focus = network.locator('.pc-net-focus')
    choice = lambda key: network.locator(f'[data-net-filter={key}]')
    shown = network.locator('details:visible')
    expect(printers).to_have_count(11)
    expect(focus).to_contain_text('10 of 11 connected')
    expect(focus).to_contain_text('Check power')
    expect(choice('offline')).to_contain_text('Offline 1')
    expect(choice('loss')).to_be_hidden()
    choice('offline').tap()
    expect(shown).to_have_count(1)
    expect(shown).to_contain_text('Echo')
    shown.locator('summary').tap()
    expect(shown).to_contain_text('No address found')
    choice('all').tap()
    expect(shown).to_have_count(11)
    luna = printers.filter(has_text='Luna')
    expect(luna).to_contain_text('Run check')
    expect(luna).to_contain_text('-54 dBm')
    expect(printers.filter(has_text='Orion')).to_contain_text('Wired')
    expect(printers.filter(has_text='Echo')).to_contain_text('No reading')
    run.tap()
    expect(status).to_have_attribute('data-result', 'complete')
    expect(status).to_contain_text('Example')
    expect(status).to_contain_text('10 of 11 connected')
    expect(status).to_contain_text('1 fixed')
    expect(luna).to_contain_text('60% · 3/5 lost')
    expect(network.locator('.pc-net-progress')).to_contain_text('10 tested · 1 with loss')
    luna.locator('summary').tap()
    expect(luna.locator('.pc-net-metric').last.locator('b')).to_have_text('1')
    expect(luna).to_contain_text('Attempt failed')
    expect(luna).to_contain_text('-55 dBm 25s before disconnect')
    choice('loss').tap()
    expect(focus).to_contain_text('unanswered')
    expect(shown).to_have_count(1)
    expect(shown).to_contain_text('Luna')
    expect(luna.locator('ol')).to_be_visible()
    expect(choice('drops')).to_contain_text('Recent drops 1')
    choice('drops').tap()
    expect(focus).to_contain_text('router log')
    expect(luna.locator('ol')).to_be_visible()
    if os.environ.get('PC_SHOTS'):
        page.set_viewport_size({'width': 1400, 'height': 1100})
        network.screenshot(path=str(Path(os.environ['PC_SHOTS']) / 'connections.png'), animations='disabled')
    choice('drops').tap()
    expect(shown).to_have_count(11)
    expect(luna.locator('ol')).to_be_visible()
    page.locator('.pc-check-results summary').tap()
    expect(panel).to_contain_text('No physical scale or reader tested')
    assert not page.evaluate('window.unexpectedRequest')
    assert not page.evaluate("""Object.keys(localStorage).some(k=>k.startsWith('pc-shop-')||k.startsWith('pc-probe-'))""")
    for width in (320, 390, 744, 1024, 1440):
        page.set_viewport_size({'width': width, 'height': 700})
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), width
    # A failed storage probe must never erase existing records or claim a fix.
    page.evaluate("""()=>{
      localStorage.setItem('pc-sample-production','bad records');
      Storage.prototype.setItem=()=>{throw Error('Private error text')};
    }""")
    run.tap()
    expect(status).to_have_attribute('data-result', 'attention')
    expect(panel).to_contain_text('Allow site storage')
    expect(panel).to_contain_text('Some records could not be checked')
    assert 'Private error text' not in panel.inner_text()
    assert page.evaluate("localStorage.getItem('pc-sample-production')") == 'bad records'

    # Exercise the actual first-run button and same-origin script recovery with no server.
    origin = 'http://127.0.0.1:8123'
    calls = []
    state = {'owner': True, 'enabled': False, 'devices': [], 'warning': 'Studio unavailable'}
    labels = ['Local service', 'Bambu Studio', 'Printer certificates', 'Printer settings',
              'Saved addresses', 'Discovery', 'Printer connections']
    result = {'ok': True, 'enabled': False, 'connected': 0, 'total': 0,
              'checks': [{'label': label, 'status': 'info' if i > 3 else 'ok',
                          'detail': 'Monitoring is off.' if i > 3 else 'Ready.'}
                         for i, label in enumerate(labels)],
              'actions': [], 'advice': 'Monitoring is off.'}

    def serve(route):
        req = route.request
        assert req.url.startswith(origin + '/'), req.url
        path = urlsplit(req.url).path
        if path == '/api/state':
            return route.fulfill(json=state)
        if path == '/api/diagnostics':
            calls.append(req.method)
            assert req.headers.get('x-printroom') == '1'
            assert req.post_data == '{}'
            return route.fulfill(json=result)
        assert not path.startswith('/api/'), path
        file = public / (path.lstrip('/') or 'index.html')
        if file.is_file() and public == file.resolve().parent:
            return route.fulfill(path=file)
        return route.fulfill(status=404)

    page.route('**/*', serve)
    page.goto(origin)
    page.locator('.setup [data-do=diagnostics]').click()
    expect(network).not_to_be_visible()
    assert not calls
    page.evaluate("""()=>{
        delete window.CircuitLabels
        delete window.CircuitPrintReview
        delete window.CircuitProduction
        delete window.CircuitProductionInsights
    }""")
    run.click()
    expect(status).to_have_attribute('data-result', 'complete')
    expect(status).to_contain_text('Monitoring is off')
    expect(panel).to_contain_text('Reloaded the missing Workshop tools')
    assert page.evaluate("typeof CircuitLabels.code") == 'function'
    for name in ['CircuitPrintReview', 'CircuitProduction', 'CircuitProductionInsights']:
        assert page.evaluate('key=>typeof window[key].mount', name) == 'function'
    page.locator('#modal [data-do=close]').click()
    page.locator('[data-do=settings]').first.click()
    page.locator('#modal [data-do=diagnostics]').click()
    assert calls == ['POST']
    result['checks'][1].update(status='warning', detail='Open Studio and check the Device tab.')
    run.click()
    expect(status).to_have_attribute('data-result', 'attention')
    expect(panel).to_contain_text('Open Studio and check the Device tab.')
    # A normal poll can confirm a retry. A hidden or different printer must
    # never make an incomplete check appear successful.
    device = page.evaluate('sampleFleet().devices[0]')
    state.update(enabled=True, devices=[dict(device, connection='connecting')])
    page.evaluate('poll()')
    result.update(enabled=True, total=1, advice='Trying to reconnect.')
    result['checks'][1].update(status='ok', detail='Ready.')
    result['checks'][-1].update(status='warning', detail='0 of 1 connected.')
    run.click()
    expect(status).to_contain_text('0 of 1 connected')
    state['devices'][0].update(hidden=True, connection='live')
    page.evaluate('poll()')
    expect(status).to_have_attribute('data-result', 'attention')
    expect(printers).to_have_count(0)
    state['devices'][0].update(hidden=False, connection='connecting')
    page.evaluate('poll()')
    expect(choice('connecting')).to_contain_text('Connecting 1')
    expect(choice('offline')).to_be_hidden()
    run.click()
    expect(status).to_contain_text('0 of 1 connected')
    state['devices'][0].update(connection='waiting')
    page.evaluate('poll()')
    expect(status).to_contain_text('1 of 1 connected')
    expect(status).to_contain_text('1 fixed')
    expect(panel).to_contain_text('Waiting for fresh readings')
    expect(panel).not_to_contain_text('Trying to reconnect.')
    expect(focus).to_contain_text('1 of 1 connected · Job unknown on 1')
    expect(choice('unknown')).to_be_visible()
    expect(choice('offline')).to_be_hidden()
    choice('unknown').click()
    expect(shown).to_have_count(1)
    expect(shown).to_contain_text('Waiting for the first reading')
    now = page.evaluate('Date.now()')
    printer = state['devices'][0]
    printer.update(connection='stale', connectionHistory={'report': now - 150000, 'events': []})
    page.evaluate('poll()')
    expect(shown).to_contain_text('Readings are delayed')
    expect(shown).not_to_contain_text('No report recorded')
    expect(choice('offline')).to_be_hidden()
    printer.update(name='Test <img onerror=alert(1)>', connection='live',
                   connectionHistory={'wifiDbm': -52, 'wifiAt': now - 95000, 'last': now - 5000,
                                      'events': [{'result': 'Connection lost', 'at': now - 60000, 'drop': None}]},
                   packetLoss={'at': now, 'status': 'pending'})
    page.evaluate('poll()')
    expect(network.locator('.pc-net-empty')).to_be_visible()
    expect(choice('unknown')).to_have_attribute('aria-pressed', 'true')
    expect(shown).to_have_count(0)
    choice('all').click()
    expect(shown).to_have_count(1)
    expect(choice('unknown')).to_be_hidden()
    expect(choice('drops')).to_be_hidden()
    expect(network.locator('img')).to_have_count(0)
    expect(printers).to_have_count(1)
    expect(printers).to_contain_text('Last ·')
    expect(printers).to_contain_text('Older events unclassified')
    expect(printers.locator('.pc-net-metric').last.locator('b')).to_have_text('—')
    expect(printers).to_contain_text('Checking…')
    printers.locator('summary').click()
    printer.update(packetLoss={'status': 'complete', 'at': now, 'sent': 5, 'received': 0})
    page.evaluate('poll()')
    expect(printers.locator('ol')).to_be_visible()
    expect(printers).to_contain_text('100% · 5/5 lost')
    expect(printers).to_contain_text('Some networks block pings')
    expect(choice('loss')).to_be_visible()
    expect(choice('offline')).to_be_hidden()
    expect(focus).to_contain_text('1 of 1 connected')
    printer.update(packetLoss={'status': 'unavailable', 'at': now}, connectionHistory={})
    page.evaluate('poll()')
    expect(printers).to_contain_text('Unavailable')
    expect(printers).not_to_contain_text('0%')
    expect(printers).not_to_contain_text('dBm')
    expect(printers.locator('.pc-net-metric').last.locator('b')).to_have_text('—')
    expect(choice('loss')).to_be_hidden()
    printer.update(connection='disconnected', connectionHistory={'next': now + 60000, 'events': [
        {'result': 'Identity check failed', 'at': now, 'drop': False}]})
    page.evaluate('poll()')
    expect(focus).to_contain_text('0 of 1 connected')
    expect(choice('offline')).to_be_visible()
    expect(choice('drops')).to_be_hidden()
    expect(printers).to_contain_text('identity did not match')
    expect(printers).to_contain_text('Next retry')
    expect(network.locator('.pc-net-test-note')).to_be_visible()
    printer['connectionHistory']['next'] = now - 1000
    page.evaluate('poll()')
    expect(printers).not_to_contain_text('Next retry')
    printer.update(connection='lost')
    page.evaluate('poll()')
    expect(focus).to_contain_text('Waiting for the local app')
    expect(printers.locator('.pc-net-name .pc-net-alert')).to_have_count(0)
    expect(network.locator('.pc-net-test-note')).to_be_hidden()
    printer.update(connection='disconnected')
    printer['connectionHistory']['next'] = now + 60000
    state.update(enabled=False)
    page.evaluate('poll()')
    expect(focus).to_contain_text('Monitoring is off')
    expect(network.locator('.pc-net-test-note')).to_be_hidden()
    expect(network.locator('.pc-net-filters')).to_be_hidden()
    expect(printers).not_to_contain_text('Next retry')
    state.update(enabled=True)
    page.evaluate('poll()')
    assert calls == ['POST'] * 4
    result.clear()
    result.update(ok=True, checks=[], advice='Private error text')
    run.click()
    expect(panel).to_contain_text('Printer status is unknown')
    expect(status).to_contain_text('Service check incomplete')
    assert 'Private error text' not in panel.inner_text()
    assert calls == ['POST'] * 5
    assert not errors, errors
    browser.close()
    print('Sample, first-run and Settings diagnostics, tool repair, storage safety and incomplete replies passed.')
