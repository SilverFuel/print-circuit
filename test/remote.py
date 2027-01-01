"""End-to-end owner access via a disposable HTTPS fixture, never a real tailnet."""
from base64 import b64encode
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright
from browsers import launch

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://workshop.example.ts.net:8444'
TIMEOUT = 10000


@contextmanager
def host(printing=False, *, restartable=False):
    if restartable and (printing or os.name != 'posix'):
        raise ValueError('The restore fixture needs a private POSIX folder and no printing fixture.')
    with tempfile.TemporaryDirectory(prefix='Print Circuit HTTPS ') as folder:
        # A new cert lives only inside this disposable test directory. The test
        # client accepts it in a fresh browser context behind a loopback proxy.
        openssl = shutil.which('openssl')
        if not openssl and os.name == 'nt':
            git = Path(shutil.which('git') or 'git').resolve()
            candidate = git.parent.parent / 'usr/bin/openssl.exe'
            if candidate.is_file():
                openssl = str(candidate)
        if not openssl:
            raise RuntimeError('The disposable HTTPS test needs OpenSSL, also included in Git for Windows.')
        Path(folder, 'test.cnf').write_text('[req]\ndistinguished_name=dn\n[dn]\nCN=Fixture\n')
        subprocess.run([openssl, 'req', '-config', 'test.cnf', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-keyout', 'test.key', '-out', 'test.pem', '-subj', '/CN=workshop.example.ts.net'],
                       cwd=folder, check=True, capture_output=True, timeout=30)
        # Chrome fetches worker scripts outside the page's TLS override.
        # Trust exactly the temporary test public key in that one process.
        key = subprocess.check_output([openssl, 'pkey', '-in', 'test.key', '-pubout', '-outform', 'DER'], cwd=folder)
        pin = b64encode(sha256(key).digest()).decode('ascii')
        command = ['node', 'test/remote-host.mjs', folder]
        if printing:
            command.append('print-fixture')
        elif restartable:
            command.append('restore-fixture')
        with subprocess.Popen(command, cwd=ROOT,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
            try:
                desktop, proxy = map(int, process.stdout.readline().split())
                endpoints = f'http://127.0.0.1:{desktop}', f'http://127.0.0.1:{proxy}', pin
                if restartable:
                    def restart(*, interrupted=False):
                        import select
                        if interrupted:
                            from uuid import uuid4
                            saved = Path(folder, 'access.local')
                            saved.mkdir(mode=0o700)
                            (saved / f'{uuid4()}.tmp').touch(mode=0o600)
                        process.stdin.write('restart\n')
                        process.stdin.flush()
                        if not select.select([process.stdout], [], [], 12)[0]:
                            raise TimeoutError('Private host did not restart')
                        assert process.stdout.readline().strip() == str(desktop)
                    yield (*endpoints, restart)
                else:
                    yield endpoints
            finally:
                process.stdin.close()
                assert process.wait(timeout=12) == 0


def access(page, origin):
    page.goto(origin)
    page.locator('[data-do=remote]').first.click()
    control = lambda action: page.locator(f'[data-private="{action}"]')
    control('inspect').click()
    expect(page.locator('.ra-facts')).to_contain_text(SITE)
    expect(page.locator('#ra-port')).to_have_value('8444')
    expect(control('start')).to_be_disabled()
    page.locator('#ra-consent').check()
    control('start').click()
    expect(page.locator('.ra-status')).to_contain_text('Private access is on')
    expect(page.locator('.ra-qr svg')).to_be_visible()
    return control


def connect(desktop, control, phone, remember=True):
    phone.goto(SITE + '/')
    expect(phone.locator('#code')).to_be_visible()
    assert phone.evaluate('isSecureContext')
    expect(phone.locator('link[rel=manifest]')).to_have_attribute('href', '/mobile.webmanifest')
    expect(phone.locator('#workspace')).to_be_hidden()
    if remember:
        phone.locator('#remember').check()
    control('code').click()
    code = desktop.locator('.ra-code strong').inner_text()
    assert len(code.replace(' ', '')) == 12
    phone.locator('#code').fill(code)
    phone.locator('#enroll button').tap()
    expect(phone.locator('.ml-open')).to_have_count(1 if remember else 2)
    expect(desktop.locator('.ra-code strong')).to_have_count(0, timeout=TIMEOUT)
    expect(desktop.locator('.ra-counts')).to_contain_text('1 active session')
    if remember:
        expect(desktop.locator('.ra-counts')).to_contain_text('1 remembered device', timeout=TIMEOUT)


@contextmanager
def devices(api, name, pin):
    desktop = launch(api, name, None, chromium_args=['--ignore-certificate-errors-spki-list=' + pin])
    phone = desktop
    try:
        # Windows WebKit shares proxy settings between contexts. A new
        # desktop page would reset the phone's private fixture route.
        if sys.platform == 'win32' and name == 'webkit':
            phone = launch(api, name, None)
        yield desktop, phone
    finally:
        if phone is not desktop:
            phone.close()
        desktop.close()


def mobile(browser, proxy):
    return browser.new_context(proxy={'server': proxy},
                               ignore_https_errors=browser.browser_type.name != 'chromium', has_touch=True,
                               viewport=dict(width=390, height=844), reduced_motion='reduce')


def worker_activated(page):
    # Chrome can resolve ready while the worker is still activating.
    # Require the actual library worker to finish within the same five seconds.
    assert page.evaluate("""() => Promise.race([
        navigator.serviceWorker.ready.then(async reg => {
            const worker = reg.active;
            if (worker?.state === 'activating') {
                await new Promise(done => worker.addEventListener('statechange', done, {once: true}));
            }
            return reg.scope === location.origin + '/' && reg.active === worker &&
                   worker?.scriptURL === location.origin + '/mobile-sw.js' &&
                   worker.state === 'activated';
        }),
        new Promise(done => setTimeout(() => done(false), 5000))
    ])""")


def external_link(browser, proxy):
    # A genuine top-level link click from a synthetic chat page. No outside
    # site is contacted, and the browser supplies its own navigation headers.
    source = 'https://messages.example.invalid/'
    ctx = mobile(browser, proxy)
    try:
        page = ctx.new_page()
        page.set_default_timeout(TIMEOUT)
        page.route(source, lambda route: route.fulfill(
            status=200, content_type='text/html', body=(
                f'<a href="{SITE}/">Library</a>'
                f'<a href="{SITE}/" rel="noreferrer noopener">Private link</a>')))
        requests = []
        page.on('request', lambda req: requests.append((req.method, req.url)))
        for attempt, label in enumerate(('Library', 'Library', 'Private link')):
            # Check a cold visit, then two more in the same profile after the
            # worker activates. Chat apps often omit the referring address.
            page.goto(source)
            requests.clear()
            with page.expect_response(SITE + '/') as first:
                page.get_by_role('link', name=label, exact=True).tap()
            assert first.value.status == 403 and first.value.headers['content-type'].startswith('text/html')
            link = page.get_by_role('link', name='Open Print Circuit', exact=True)
            expect(link).to_be_visible()
            expect(link).to_have_attribute('href', '/')
            expect(page.locator('body')).to_contain_text('Copy address')
            expect(page.locator('script,form,input,iframe,#workspace,#gate')).to_have_count(0)
            assert not ctx.cookies(SITE)
            for width in (320, 390, 1280):
                page.set_viewport_size(dict(width=width, height=640))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert link.bounding_box()['height'] >= 44
            assert requests == [('GET', SITE + '/')], requests
            page.set_viewport_size(dict(width=390, height=844))
            with page.expect_response(SITE + '/') as second:
                link.tap()
            assert second.value.status == 200 and 'referer' not in second.value.request.headers
            expect(page.locator('#code')).to_be_visible()
            expect(page.locator('#workspace')).to_be_hidden()
            assert not any(method != 'GET' or '/api/' in url for method, url in requests)
            assert not ctx.cookies(SITE)
            if attempt == 0:
                worker_activated(page)
    finally:
        ctx.close()


def check(browser, phone_browser, origin, proxy, name):
    errors, calls = [], []
    desktop = browser.new_page(viewport=dict(width=1280, height=940), reduced_motion='reduce')
    ctx = mobile(phone_browser, proxy)
    phone = ctx.new_page()
    for p in (desktop, phone):
        p.set_default_timeout(TIMEOUT)
        p.on('pageerror', lambda e: errors.append(str(e)))

    def record(req):
        if not req.url.startswith((SITE + '/', 'blob:' + SITE + '/', 'data:')):
            errors.append('Unexpected outside request')
        if '/api/' in req.url:
            if '?' in req.url:
                errors.append('Unexpected API query string')
            calls.append(req.url[len(SITE):])

    phone.on('request', record)
    control = access(desktop, origin)
    connect(desktop, control, phone)
    assert phone.evaluate('!localStorage.length && !sessionStorage.length')
    assert phone.evaluate("!document.cookie.includes('PrintCircuitOwner')")
    expect(phone.locator('.ml-open canvas[data-ready=true]')).to_have_count(1)
    if name in ('chrome', 'chromium', 'edge'):
        worker_activated(phone)
        assert phone.evaluate('async()=>!(await caches.keys()).length')
    assert '/api/remember' in calls
    # A fresh window must prove device ownership again. Do not reuse a
    # JavaScript object from the enrollment page or a token in memory.
    phone.close()
    phone = ctx.new_page()
    phone.set_default_timeout(TIMEOUT)
    phone.on('pageerror', lambda e: errors.append(str(e)))
    phone.on('request', record)
    assert phone.goto(SITE + '/').status == 200
    assert phone.evaluate('document.readyState') == 'complete'
    expect(phone.locator('#unlock')).to_be_visible()
    expect(phone.locator('#code')).to_have_count(0)
    phone.locator('#unlock').tap()
    expect(phone.locator('.ml-open')).to_have_count(1)
    assert '/api/unlock' in calls
    tab = lambda key: phone.locator(f'[data-tab="{key}"]')
    ml = lambda key: phone.locator(f'[data-ml="{key}"]').first
    sl = lambda key: phone.locator(f'[data-sl="{key}"]').first
    tab('fleet').tap()
    expect(phone.locator('.printers')).to_contain_text('Atlas')
    expect(phone.locator('.printers')).to_contain_text('42%')
    expect(phone.locator('.printers')).to_contain_text('3 min ago')
    expect(phone.locator('.printer.stale .state')).to_have_text('Connected — Job Unknown')
    expect(phone.locator('.printer.stale progress')).to_have_count(0)
    expect(phone.locator('.printer.unknown .state')).to_have_text('Connected — Job Unknown')
    expect(phone.locator('.printer.unknown')).to_contain_text('39°C')
    expect(phone.locator('.printer.disconnected .state')).to_have_text('Offline')
    expect(phone.locator('.printer.disconnected')).not_to_contain_text('Job Unknown')
    expect(phone.locator('.printers progress')).to_have_count(1)
    expect(phone.locator('.counts')).to_contain_text('3 of 4 connected · 1 printing · 2 waiting for job details · 1 offline')
    for width in (320, 390, 744):
        phone.set_viewport_size(dict(width=width, height=720))
        assert phone.locator('.printer.stale').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    expect(phone.locator('.printers')).not_to_contain_text('sensitive')
    expect(phone.locator('.printers button')).to_have_count(0)
    tab('models').tap()
    expect(phone.locator('.ml-open')).to_have_count(1)
    for w, h in [(320, 568), (844, 390), (744, 1024), (390, 844)]:
        phone.set_viewport_size(dict(width=w, height=h))
        assert phone.locator('#workspace').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        assert phone.locator('nav button').evaluate_all("""a=>a.length===4 && a.every(b=>{
          const box=b.getBoundingClientRect();
          return box.height>=44 && box.width>=44 && box.bottom<=innerHeight+1;
        })""")
    ml('filters').tap()
    expect(phone.locator('.ml-sheet')).to_be_visible()
    ml('done').tap()
    # Two independent contexts share the host, each with its own credentials.
    board = browser.new_page(viewport=dict(width=1200, height=850), reduced_motion='reduce')
    board.on('pageerror', lambda e: errors.append(str(e)))
    board.goto(origin)
    board.locator('[data-do=workshop]').click()
    board.locator('[data-page=models]').click()
    expect(board.locator('.ml-open')).to_have_count(1)
    obj = b'v 0 0 0\nv 10 0 0\nv 0 18 0\nv 0 0 8\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n'
    with phone.expect_file_chooser() as chooser:
        ml('pick').tap()
    chooser.value.set_files(dict(name='Phone part.obj', mimeType='application/octet-stream', buffer=obj))
    phone.locator('.ml-form [type=submit]').tap()
    expect(phone.locator('.ml-detail')).to_contain_text('10 × 18 × 8 mm')
    expect(board.locator('.ml-open')).to_have_count(2, timeout=TIMEOUT)
    phone.locator('[data-camera=plus]').tap()
    expect(phone.locator('.mv-scale')).to_have_text('124%')
    board.locator('.ml-open').filter(has_text='Phone part').click()
    # A new immutable version may arrive while the phone is inspecting an
    # older one. Keep the selected geometry, viewing angle and zoom in place.
    board.locator('[data-ml=new]').click()
    board.locator('.ml-input').set_input_files(
        dict(name='Wider.obj', mimeType='application/octet-stream', buffer=obj.replace(b'10', b'17')))
    board.locator('.ml-form [type=submit]').click()
    expect(board.locator('.ml-history button')).to_have_count(2)
    expect(phone.locator('.ml-history button')).to_have_count(2, timeout=TIMEOUT)
    expect(phone.locator('[data-version="1"]')).to_have_attribute('aria-pressed', 'true')
    expect(phone.locator('.ml-version-head')).to_contain_text('Previous')
    expect(phone.locator('.mv-scale')).to_have_text('124%')
    expect(phone.locator('.ml-detail')).to_contain_text('10 × 18 × 8 mm')
    phone.locator('[data-version="2"]').tap()
    expect(phone.locator('.ml-detail')).to_contain_text('17 × 18 × 8 mm')
    ml('edit').tap()
    phone.locator('[name=title]').fill('Mobile draft')
    board.locator('[data-ml=edit]').click()
    board.locator('[name=title]').fill('Desktop edit')
    board.locator('.ml-form [type=submit]').click()
    expect(board.locator('.ml-detail')).to_contain_text('Desktop edit')
    expect(phone.locator('.ml-stale')).to_contain_text('changed', timeout=TIMEOUT)
    expect(phone.locator('[name=title]')).to_have_value('Mobile draft')
    phone.locator('.ml-form [type=submit]').tap()
    expect(phone.locator('.ml-notice')).to_contain_text('changed in another window')
    ml('refresh').tap()
    expect(phone.locator('.ml-detail')).to_contain_text('Desktop edit')
    ml('prepare').tap()
    sl('editor').tap()
    phone.locator('.sl [name=profileName]').fill('From phone')
    sl('save').tap()
    expect(phone.locator('.ml-notice')).to_contain_text('From phone')
    board.locator('[data-ml=prepare]').click()
    expect(board.locator('.sl [name=profile]')).to_contain_text('From phone')
    sl('start').tap()
    expect(phone.locator('.sl-stats')).to_contain_text('5.25 g', timeout=TIMEOUT)
    expect(phone.locator('.sv-number')).to_have_value('3')
    phone.locator('[data-sv=prev]').tap()
    expect(phone.locator('.sv-number')).to_have_value('2')
    board.locator('[data-sl=version-jobs]').click()
    expect(board.locator('[data-sl=job]').first).to_contain_text('Completed', timeout=TIMEOUT)
    assert calls.count('/api/models/slice-queue') == 1 and calls.count('/api/models/import') == 1
    # Network loss locks content and never submits a second import or slice.
    phone.evaluate("window.dispatchEvent(new Event('offline'))")
    expect(phone.locator('#workspace')).to_be_hidden()
    expect(phone.locator('#gate')).to_contain_text('Connection lost')
    phone.evaluate("window.dispatchEvent(new Event('online'))")
    expect(phone.locator('.sl-stats')).to_be_visible()
    assert calls.count('/api/models/slice-queue') == 1 and calls.count('/api/models/import') == 1
    tab('account').tap()
    phone.locator('#logout').tap()
    expect(phone.locator('#gate')).to_contain_text('Signed out.')
    expect(desktop.locator('.ra-counts')).to_contain_text('0 remembered devices', timeout=TIMEOUT)
    connect(desktop, control, phone, remember=False)
    control('revoke').click()
    control('yes-revoke').click()
    expect(desktop.locator('.ra-counts')).to_contain_text('0 active sessions')
    phone.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(phone.locator('#workspace')).to_be_hidden()
    expect(phone.locator('#code')).to_be_visible()
    control('stop').click()
    control('yes-stop').click()
    expect(desktop.locator('.ra-status')).to_contain_text('Phone access is off')
    if name in ('chrome', 'chromium', 'edge'):
        assert phone.evaluate('async()=>!(await caches.keys()).length')
        ctx.set_offline(True)
        phone.reload()
        expect(phone.locator('body')).to_contain_text('Print Circuit is offline')
        expect(phone.locator('body')).not_to_contain_text('Desktop edit')
        expect(phone.locator('body')).not_to_contain_text('Atlas')
    assert not errors, errors
    board.close()
    ctx.close()
    desktop.close()


if __name__ == '__main__':
    with sync_playwright() as api:
        for name in sys.argv[1:] or ['chrome']:
            with host() as (origin, proxy, pin):
                with devices(api, name, pin) as (browser, phone_browser):
                    check(browser, phone_browser, origin, proxy, name)
            print('Private HTTPS owner workflow passed on', name, 'with synthetic identities, TLS and slices.', flush=True)
            # A separate fixture ensures the link check starts without a
            # cookie, service worker, or credentials from the workflow above.
            with host() as (origin, proxy, pin):
                with devices(api, name, pin) as (browser, phone_browser):
                    desktop = browser.new_page(viewport=dict(width=1280, height=940), reduced_motion='reduce')
                    access(desktop, origin)
                    external_link(phone_browser, proxy)
                    expect(desktop.locator('.ra-counts')).to_contain_text('0 active sessions')
                    expect(desktop.locator('.ra-code strong')).to_have_count(0)
                    desktop.close()
            print('Direct and repeated external navigations passed on', name, flush=True)
