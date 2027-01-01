"""Fresh-launch owner sign-in against the disposable HTTPS host in remote.py."""
import sys
from contextlib import contextmanager

from playwright.sync_api import expect, sync_playwright
from remote import SITE, TIMEOUT, access, devices, host


@contextmanager
def fixture(api, name, phone=False, inject=False):
    with host() as (origin, proxy, pin), devices(api, name, pin) as (browser, client):
        board = browser.new_page(viewport=dict(width=1280, height=940), reduced_motion='reduce')
        board.set_default_timeout(TIMEOUT)
        control = access(board, origin)
        options = api.devices['Pixel 7'].copy() if phone else dict(viewport=dict(width=1240, height=800))
        options.pop('default_browser_type', None)
        # Keep the real worker for normal launches. When injecting HTTP
        # errors, the browser must send every request to the test route.
        ctx = client.new_context(proxy={'server': proxy}, reduced_motion='reduce',
                                 service_workers='block' if inject else 'allow',
                                 ignore_https_errors=client.browser_type.name != 'chromium', **options)
        ctx.set_default_timeout(TIMEOUT)
        calls, errors = [], []

        def record(req):
            if not req.url.startswith((SITE + '/', 'blob:' + SITE + '/', 'data:')):
                errors.append('Unexpected outside request')
            if '/api/' in req.url:
                assert '?' not in req.url
                calls.append(req.url.split('/api/')[1])

        ctx.on('request', record)
        ctx.on('weberror', lambda e: errors.append(str(e.error)))

        def pair(page, mode):
            expect(page.locator('#code')).to_be_visible()
            expect(page.locator('#remember')).not_to_be_checked()
            expect(page.locator('#autoReconnect')).to_be_hidden()
            if mode != 'once':
                page.locator('#remember').check()
                expect(page.locator('#autoReconnect')).not_to_be_checked()
                page.locator('#autoReconnect').check()
                page.locator('#remember').uncheck()
                expect(page.locator('#autoReconnect')).to_be_disabled()
                page.locator('#remember').check()
                expect(page.locator('#autoReconnect')).not_to_be_checked()
                if mode == 'auto':
                    page.locator('#autoReconnect').check()
                assert page.locator('#gate').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            control('code').click()
            code = board.locator('.ra-code strong')
            page.locator('#code').fill(code.inner_text())
            page.locator('#enroll button').click()
            expect(page.locator('.ml-open')).to_have_count(1)
            expect(code).to_have_count(0, timeout=TIMEOUT)
            assert page.evaluate('!localStorage.length && !sessionStorage.length && !document.cookie')

        try:
            yield ctx, calls, pair, board, control
            assert not errors, errors
        finally:
            ctx.close()
            board.close()


def fresh(ctx, init=None):
    page = ctx.new_page()
    if init:
        page.add_init_script(init)
    assert page.goto(SITE + '/').status == 200
    return page


def auth(calls):
    return [op for op in calls if op in ('enroll', 'remember', 'challenge', 'unlock', 'active', 'logout')]


# Only inspect the shape and expiry, never return key material, codes or tokens.
def registration(page, action='inspect'):
    return page.evaluate("""action=>new Promise((resolve,reject)=>{
      const open=indexedDB.open('PrintCircuitOwner',1);
      open.onerror=()=>reject(Error('No device store'));
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction('enrollment','readwrite'),store=tx.objectStore('enrollment');
        const get=store.get('current');
        let summary=null;
        get.onsuccess=()=>{
          const entry=get.result;
          if (!entry) return;
          summary={keys:Object.keys(entry).sort(),expires:entry.expires,automatic:entry.autoReconnect===true,
            paused:entry.paused===true,protected:entry.privateKey.type==='private' && !entry.privateKey.extractable,
            bounded:entry.expires>Date.now() && entry.expires<=Date.now()+30*86400000};
          if (action==='expire') store.put({...entry,expires:Date.now()-1},'current');
          if (action==='wrong-type') store.put({...entry,autoReconnect:'true'},'current');
        };
        tx.oncomplete=()=>resolve(summary);
        tx.onabort=()=>reject(Error('Device store transaction failed'));
        db.close();
      };
    })""", action)


def lock_events(page):
    page.evaluate("""()=>{
      dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      dispatchEvent(new Event('online'));
    }""")
    expect(page.locator('#workspace')).to_be_hidden()


def logout(page):
    page.locator('[data-tab=account]').click()
    page.locator('#logout').click()
    expect(page.locator('#gate')).to_contain_text('Signed out.')
    expect(page.locator('#code')).to_be_visible()
    assert registration(page) is None


def choices(api, name, phone):
    with fixture(api, name, phone) as (ctx, calls, pair, board, control):
        page = fresh(ctx)
        pair(page, 'once')
        assert auth(calls) == ['enroll'] and registration(page) is None
        # A cookie alone cannot reopen Models in a new document. Open a
        # separate tab so the old document and its memory cannot be reused.
        page.close()
        page = fresh(ctx)
        expect(page.locator('#code')).to_be_visible()
        lock_events(page)
        assert auth(calls) == ['enroll']
        pair(page, 'manual')
        assert registration(page)['keys'] == ['expires', 'id', 'privateKey']
        page.close()
        page = fresh(ctx)
        expect(page.locator('#unlock')).to_be_visible()
        assert 'challenge' not in calls
        page.locator('#unlock').click()
        expect(page.locator('.ml-open')).to_have_count(1)
        assert auth(calls)[-2:] == ['challenge', 'unlock']
        logout(page)
        pair(page, 'auto')
        before = registration(page)
        assert before['keys'] == ['autoReconnect', 'expires', 'id', 'privateKey']
        assert before['automatic'] and before['protected'] and before['bounded']
        page.close()
        ctx.clear_cookies()
        calls.clear()
        page = fresh(ctx, "Object.defineProperty(document,'hidden',{configurable:true,value:true})")
        expect(page.locator('#workspace')).to_be_hidden()
        assert not calls
        page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('.ml-open')).to_have_count(1)
        assert calls[:2] == ['challenge', 'unlock'] and auth(calls) == ['challenge', 'unlock']
        after = registration(page)
        assert after['expires'] == before['expires'] and not after['paused']
        assert after['keys'] == sorted(before['keys'] + ['paused'])
        assert page.evaluate('!localStorage.length && !sessionStorage.length && !document.cookie')
        page.locator('[data-tab=account]').click()
        expect(page.locator('.access')).to_contain_text('reconnects')
        # A history restore must never behave like a new foreground launch.
        page.evaluate("""()=>{
          dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
          dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
        }""")
        expect(page.locator('#unlock')).to_be_visible()
        lock_events(page)
        assert auth(calls) == ['challenge', 'unlock']
        page.locator('#unlock').click()
        expect(page.locator('.ml-open')).to_have_count(1)
        logout(page)
        calls.clear()
        page.close()  # Discard the launch-only hidden-page test hook.
        page = fresh(ctx)
        expect(page.locator('#code')).to_be_visible()
        assert not auth(calls)
        pair(page, 'auto')
        registration(page, 'wrong-type')
        calls.clear()
        page.close()
        page = fresh(ctx)
        expect(page.locator('#unlock')).to_be_visible()
        registration(page, 'expire')
        page.close()
        page = fresh(ctx)
        expect(page.locator('#code')).to_be_visible()
        assert not auth(calls) and registration(page) is None
        no_store = fresh(ctx, "Object.defineProperty(window,'indexedDB',{value:null})")
        expect(no_store.locator('#code')).to_be_visible()
        expect(no_store.locator('#remember')).to_have_count(0)
        assert not auth(calls)


def failures(api, name):
    with fixture(api, name, inject=True) as (ctx, calls, pair, board, control):
        page = fresh(ctx)
        pair(page, 'auto')
        # Keep interception enabled across these reloads. Removing the last
        # route during navigation can stall Firefox. Each error still fires once.
        pending = {}

        def route_failure(route):
            endpoint = route.request.url.removeprefix(SITE + '/api/')
            response = pending.pop(endpoint, None)
            if response is None:
                route.continue_()
            else:
                response(route)

        page.route(SITE + '/api/*', route_failure)
        # A rejected handshake must leave the library locked, even through
        # another reload. Only the user's explicit sign-in clears the pause.
        for endpoint, status, message in [('challenge', 401, 'session ended'), ('unlock', 403, 'owner'),
                                          ('challenge', 429, 'Wait a few minutes'), ('challenge', 0, 'Check Tailscale')]:
            calls.clear()
            injected = []

            def reject(route):
                injected.append(status)
                if status:
                    route.fulfill(status=status, json={})
                else:
                    route.abort()

            assert not pending
            pending[endpoint] = reject
            page.reload()
            expect(page.locator('#unlock'), f'{endpoint} {status} must require manual sign-in').to_be_visible()
            assert injected == [status]
            expect(page.locator('.feedback')).to_contain_text(message)
            assert registration(page)['paused']
            lock_events(page)
            page.reload()
            expect(page.locator('#unlock')).to_be_visible()
            attempts = ['challenge', 'unlock'] if endpoint == 'unlock' else ['challenge']
            assert auth(calls) == attempts and 'models' not in calls
            page.locator('#unlock').click()
            expect(page.locator('.ml-open')).to_have_count(1)
            assert auth(calls) == attempts + ['challenge', 'unlock']
            assert not registration(page)['paused']
        # Move only this document past the 30-minute idle deadline. The
        # host's original registration must stay valid for manual unlock.
        calls.clear()
        page.evaluate("""()=>{
          const now=Date.now();
          Date.now=()=>now+31*60000;
          dispatchEvent(new Event('focus'));
        }""")
        expect(page.locator('#unlock')).to_be_visible()
        expect(page.locator('.feedback')).to_contain_text('session ended')
        lock_events(page)
        page.reload()
        expect(page.locator('#unlock')).to_be_visible()
        assert not auth(calls)
        page.locator('#unlock').click()
        expect(page.locator('.ml-open')).to_have_count(1)
        calls.clear()
        pending['session'] = lambda r: r.fulfill(status=403, json={})
        page.evaluate("dispatchEvent(new Event('focus'))")
        expect(page.locator('#unlock')).to_be_visible()
        expect(page.locator('.feedback')).to_contain_text('owner')
        lock_events(page)
        assert not auth(calls) and registration(page)['paused']
        page.locator('#unlock').click()
        expect(page.locator('.ml-open')).to_have_count(1)
        # Even a lost logout response must remove the local device key.
        assert not pending
        pending['logout'] = lambda r: r.abort()
        page.locator('[data-tab=account]').click()
        page.locator('#logout').click()
        expect(page.locator('.feedback')).to_contain_text('Revoke all devices')
        assert registration(page) is None
        assert not pending
        page.reload()
        expect(page.locator('#code')).to_be_visible()
        assert auth(calls) == ['challenge', 'unlock', 'logout']


def interrupted(api, name):
    with fixture(api, name, inject=True) as (ctx, calls, pair, board, control):
        page = fresh(ctx)
        pair(page, 'auto')
        page.close()
        calls.clear()
        # Hold a real challenge in this tab before the app can sign it.
        # A second launch must not issue a competing challenge for the key.
        page = fresh(ctx, """{
          const send=window.fetch;
          window.fetch=async (...args)=>{
            const response=await send(...args);
            if (args[0]!=='/api/challenge') return response;
            window.fetch=send;
            return new Promise(resolve=>{
              window.releaseChallenge=()=>resolve(response);
              document.documentElement.dataset.challengeReady='true';
            });
          };
        }""")
        expect(page.locator('html')).to_have_attribute('data-challenge-ready', 'true')
        other = fresh(ctx)
        expect(other.locator('#unlock')).to_be_visible()
        other.close()
        page.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
          window.releaseChallenge();
        }""")
        expect(page.locator('#unlock')).to_be_visible()
        page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        lock_events(page)
        assert auth(calls) == ['challenge'] and registration(page)['paused']
        page.locator('#unlock').click()
        expect(page.locator('.ml-open')).to_have_count(1)
        page.close()
        calls.clear()
        page = fresh(ctx)
        expect(page.locator('.ml-open')).to_have_count(1)
        assert auth(calls) == ['challenge', 'unlock']
        # Interrupt a write after automatic sign-in. Recovery checks the
        # current session and reads the catalog without resending the file.
        page.route('**/api/models/import', lambda route: route.abort(), times=1)
        with page.expect_file_chooser() as chooser:
            page.locator('[data-ml=pick]').first.click()
        chooser.value.set_files(dict(name='Local.obj', mimeType='application/octet-stream',
                                     buffer=b'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'))
        page.locator('.ml-form [type=submit]').click()
        expect(page.locator('#gate')).to_contain_text('Connection lost')
        page.evaluate("dispatchEvent(new Event('online'))")
        expect(page.locator('#workspace')).to_be_visible()
        assert calls.count('models/import') == 1 and auth(calls) == ['challenge', 'unlock']
        page.close()
        control('revoke').click()
        control('yes-revoke').click()
        expect(board.locator('.ra-counts')).to_contain_text('0 remembered devices')
        calls.clear()
        page = fresh(ctx)
        expect(page.locator('#code')).to_be_visible()
        expect(page.locator('.feedback')).to_contain_text('new code')
        assert auth(calls) == ['challenge'] and registration(page) is None
        pair(page, 'auto')
        control('stop').click()
        control('yes-stop').click()
        expect(board.locator('.ra-status')).to_contain_text('Phone access is off')
        calls.clear()
        page.evaluate("dispatchEvent(new Event('focus'))")
        expect(page.locator('#workspace')).to_be_hidden()
        lock_events(page)
        assert not auth(calls)
        # Restart the fixture with a new in-memory trust registry.
        access(board, board.url)
        page.reload()
        expect(page.locator('#unlock')).to_be_visible()
        assert not auth(calls)
        page.locator('#unlock').click()
        expect(page.locator('#code')).to_be_visible()
        assert auth(calls) == ['challenge'] and registration(page) is None


if __name__ == '__main__':
    with sync_playwright() as api:
        for name in sys.argv[1:] or ['chrome']:
            for phone in ([False, True] if name in ('chrome', 'chromium') else [False]):
                choices(api, name, phone)
                print('PASS pairing, fresh launch, history, sign out and expiry on', name,
                      'Android emulation' if phone else 'desktop', flush=True)
            failures(api, name)
            print('PASS 401, 403, 429, offline fallback, idle lock and interrupted sign-out on', name, flush=True)
            interrupted(api, name)
            print('PASS interrupted launch, no repeated writes, revocation and host restart on', name, flush=True)
