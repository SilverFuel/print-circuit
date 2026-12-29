"""Sample and fake-owner diagnostics. All HTTP requests are intercepted locally."""
from pathlib import Path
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
    run.tap()
    expect(status).to_have_attribute('data-result', 'complete')
    expect(status).to_contain_text('Example')
    expect(status).to_contain_text('1 fixed')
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
    assert not calls
    page.evaluate("()=>{delete window.CircuitLabels}")
    run.click()
    expect(status).to_have_attribute('data-result', 'complete')
    expect(status).to_contain_text('Monitoring is off')
    expect(panel).to_contain_text('Reloaded the missing Workshop tools')
    assert page.evaluate("typeof CircuitLabels.code") == 'function'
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
    state['devices'][0].update(hidden=False, connection='connecting')
    page.evaluate('poll()')
    run.click()
    expect(status).to_contain_text('0 of 1 connected')
    state['devices'][0].update(connection='waiting')
    page.evaluate('poll()')
    expect(status).to_contain_text('1 of 1 connected')
    expect(status).to_contain_text('1 fixed')
    expect(panel).to_contain_text('Waiting for fresh readings')
    expect(panel).not_to_contain_text('Trying to reconnect.')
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
