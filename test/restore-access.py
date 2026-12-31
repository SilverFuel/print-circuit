"""Host opt-in and a new signed client session after an orderly fixture restart."""
import os
import sys

from playwright.sync_api import expect, sync_playwright
from reconnect import auth, fresh, registration
from remote import SITE, TIMEOUT, devices, host, mobile


def check(browser, client, origin, proxy, restart):
    desktop = browser.new_context(viewport=dict(width=1280, height=900), reduced_motion='reduce')
    ctx = mobile(client, proxy)
    errors, calls = [], []
    for profile in (desktop, ctx):
        profile.set_default_timeout(TIMEOUT)
        profile.on('weberror', lambda e: errors.append(str(e.error)))

    def record(req):
        if not req.url.startswith((SITE + '/', 'blob:' + SITE + '/', 'data:')):
            errors.append('Unexpected outside request')
        if '/api/' in req.url:
            calls.append(req.url.split('/api/')[1])

    ctx.on('request', record)

    def panel(reopen=False):
        if reopen:
            board.close()
            restart()
        page = desktop.new_page()
        page.goto(origin)
        page.locator('[data-do=remote]').first.click()
        return page

    def control(action):
        return board.locator(f'[data-private="{action}"]')

    def review():
        expect(board.locator('.ra-status')).to_contain_text('Phone access is off')
        control('inspect').click()
        expect(board.locator('.ra-facts')).to_contain_text(SITE)
        expect(board.locator('#ra-restore')).to_be_visible()
        expect(board.locator('#ra-restore')).not_to_be_checked()
        expect(board.locator('#ra-consent')).not_to_be_checked()
        expect(control('start')).to_be_disabled()

    def start(restore=False):
        if restore:
            board.locator('#ra-restore').check()
            expect(control('start')).to_be_disabled()
        board.locator('#ra-consent').check()
        with board.expect_request('**/api/remote/start') as sent:
            control('start').click()
        payload = sent.value.post_data_json
        assert payload['restricted'] is True
        assert set(payload) == ({'ticket', 'restricted', 'restore'} if restore else {'ticket', 'restricted'})
        assert payload.get('restore', False) is restore
        expect(board.locator('.ra-status')).to_contain_text('Private access is on')
        if restore:
            expect(board.locator('.ra-status')).to_contain_text('Restore is on')
        else:
            expect(board.locator('.ra-status')).not_to_contain_text('Restore is on')

    def restored(devices):
        expect(board.locator('.ra-status')).to_contain_text('Restore is on', timeout=TIMEOUT)
        expect(board.locator('.ra-url')).to_have_text(SITE)
        expect(board.locator('.ra-counts')).to_contain_text(f'0 active sessions · {devices} remembered device')
        expect(board.locator('.ra-code strong')).to_have_count(0)
        expect(control('code')).to_have_text('Create code')

    try:
        restart(interrupted=True)
        board = panel()
        expect(board.locator('.ra-status')).to_contain_text('Private access needs a reset')
        expect(control('inspect')).to_have_count(0)
        control('discard').click()
        control('dismiss').click()
        expect(control('yes-discard')).to_be_hidden()
        control('discard').click()
        with board.expect_request('**/api/remote/discard') as sent:
            control('yes-discard').click()
        assert sent.value.post_data_json == {'confirmed': True}
        expect(board.locator('.ra-message')).to_contain_text('Saved access reset')
        review()
        start()
        board = panel(reopen=True)
        review()
        # Changing the reviewed port invalidates both choices.
        for port in ('8445', '8444'):
            board.locator('#ra-restore').check()
            board.locator('#ra-consent').check()
            board.locator('#ra-port').select_option(port)
            expect(board.locator('.ra-facts')).to_contain_text(SITE.rsplit(':', 1)[0] + ':' + port)
            expect(board.locator('#ra-restore')).not_to_be_checked()
            expect(board.locator('#ra-consent')).not_to_be_checked()
            expect(control('start')).to_be_disabled()
        start(restore=True)
        # The approved address can return even before a device is enrolled.
        control('code').click()
        expect(board.locator('.ra-code strong')).to_be_visible()
        board = panel(reopen=True)
        restored(0)
        phone = fresh(ctx)
        expect(phone.locator('#code')).to_be_visible()
        phone.locator('#remember').check()
        phone.locator('#autoReconnect').check()
        control('code').click()
        phone.locator('#code').fill(board.locator('.ra-code strong').inner_text())
        phone.locator('#enroll button').tap()
        expect(phone.locator('.ml-open')).to_have_count(1)
        assert auth(calls) == ['enroll', 'remember']
        before = registration(phone)
        assert before['automatic'] and before['bounded'] and before['protected']
        phone.close()
        ctx.clear_cookies()
        board = panel(reopen=True)
        restored(1)
        calls.clear()
        phone = fresh(ctx)
        expect(phone.locator('.ml-open')).to_have_count(1)
        assert calls[:2] == ['challenge', 'unlock'] and auth(calls) == ['challenge', 'unlock']
        assert registration(phone)['expires'] == before['expires']
        expect(board.locator('.ra-counts')).to_have_text('1 active session · 1 remembered device', timeout=TIMEOUT)
        phone.close()
        control('stop').click()
        expect(board.locator('.ra-confirm')).to_contain_text('turn off restore')
        control('yes-stop').click()
        expect(board.locator('.ra-status')).to_contain_text('Phone access is off')
        board = panel(reopen=True)
        review()
        # Even a later manual start on the same address cannot revive the key.
        start()
        calls.clear()
        phone = fresh(ctx)
        expect(phone.locator('#code')).to_be_visible()
        assert auth(calls) == ['challenge'] and registration(phone) is None
        assert not errors, errors
    finally:
        ctx.close()
        desktop.close()


if __name__ == '__main__':
    if os.name != 'posix':
        print('Skipping Mac host restore checks. The private store requires POSIX permissions.')
        sys.exit(0)
    with sync_playwright() as api:
        for name in sys.argv[1:] or ['chrome']:
            with host(restartable=True) as (origin, proxy, pin, restart):
                with devices(api, name, pin) as (browser, client):
                    check(browser, client, origin, proxy, restart)
            print('PASS host opt-in, clean restart, fresh device proof and Stop on', name, flush=True)
