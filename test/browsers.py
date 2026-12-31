"""Offline smoke tests for the shipped sample dashboard. See browsers.md."""
import argparse
import os
from pathlib import Path
import re
import sys

from playwright.sync_api import Error, expect, sync_playwright


PREVIEW = (Path(__file__).resolve().parents[1] / 'public' / 'index.html').as_uri()
CHANNELS = {'chrome': 'chrome', 'edge': 'msedge'}
ENGINES = ('chromium', 'firefox', 'webkit')
WINDOWS_APPS = {
    'brave': 'BraveSoftware/Brave-Browser/Application/brave.exe',
    'vivaldi': 'Vivaldi/Application/vivaldi.exe',
    'opera': 'Opera/opera.exe',
    'opera-gx': 'Opera GX/opera.exe',
    'yandex': 'Yandex/YandexBrowser/Application/browser.exe',
}
TIMEOUT = 6000


def installed(name):
    """Find a browser executable, never a user's browser profile."""
    path = Path(WINDOWS_APPS[name])
    for variable in ('LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)'):
        directory = os.getenv(variable)
        if not directory:
            continue
        for base in (Path(directory), Path(directory) / 'Programs'):
            candidate = base / path
            if candidate.is_file():
                return candidate
            if name in ('opera', 'opera-gx'):
                versions = candidate.parent.glob('[0-9]*/opera.exe')
                newest = max(versions, key=lambda p: p.stat().st_mtime, default=None)
                if newest:
                    return newest
    raise FileNotFoundError(f'{name} was not found. Use --executable LABEL=PATH for a custom install.')


def launch(api, name, executable, *, chromium_args=()):
    if name in ('firefox', 'webkit') and executable is None:
        return getattr(api, name).launch(headless=True)
    options = {}
    if executable is not None:
        options['executable_path'] = executable
    elif name in WINDOWS_APPS:
        options['executable_path'] = installed(name)
    elif name in CHANNELS:
        options['channel'] = CHANNELS[name]
    return api.chromium.launch(
        headless=True, **options,
        args=['--disable-background-networking', '--disable-extensions', '--disable-sync',
              '--disable-component-update', '--no-first-run', '--no-default-browser-check', *chromium_args],
    )


def check_deals(container):
    deals = container.locator('.storeDeals')
    expect(deals).to_be_visible()
    expect(deals.locator('.makerShop')).to_contain_text('From the maker of Print Circuit')
    links = deals.locator('a')
    expect(links).to_have_text(['PLA deals ↗', 'PETG deals ↗', 'Filament price index ↗', 'Chamferworks shop ↗'])
    assert links.evaluate_all('links => links.map(a=>a.href)') == [
        'https://spoolhound.com/best-pla-deals', 'https://spoolhound.com/best-petg-deals',
        'https://spoolhound.com/filament-price-index', 'https://chamferworks.com/shop/',
    ]
    assert links.evaluate_all("""links=>links.every(a=>a.target==='_blank' &&
        a.relList.contains('noopener') && a.relList.contains('noreferrer') &&
        !a.relList.contains('sponsored') && a.referrerPolicy==='no-referrer')""")


def dashboard(page):
    cards = page.locator('#fleet .card')
    expect(cards).to_have_count(11)
    expect(page.locator('#finish .nextJob b')).to_have_text('Orion')
    expect(page.locator('#leaders .rankStat')).to_have_count(10)
    expect(page.locator('#layout [data-do=auto]')).to_have_attribute('aria-pressed', 'true')
    page.locator('#tools [data-do=about]').click()
    check_deals(page.locator('#modal'))
    expect(page.locator('#modal .makerCredit a')).to_have_attribute('href', 'https://chamferworks.com/')
    expect(page.locator('#modal .usageTerms')).to_contain_text('paid license before use')
    expect(page.locator('#modal .usageTerms a[href$="LICENSE.md"]')).to_have_count(1)
    page.locator('#modal [data-do=close]').click()
    page.locator('#leaders [data-do=standings]').click()
    expect(page.locator('.rc-board button.rc-place')).to_have_count(11)
    page.locator('#modal [data-do=close]').click()
    for view in ('list', 'wall', 'grid'):
        button = page.locator(f'[data-do={view}]')
        button.click()
        expect(button).to_have_attribute('aria-pressed', 'true')
        expect(page.locator(f'#fleet.{view} .card')).to_have_count(11)
        expect(page.locator('#projectSupport a[rel~=sponsored]')).to_have_count(0 if view=='wall' else 1)

    for tab, count in [('printing', 5), ('attention', 2), ('finished', 2),
                       ('idle', 1), ('unknown', 0), ('offline', 1), ('all', 11)]:
        button = page.locator(f'[data-filter={tab}]')
        button.click()
        expect(button).to_have_attribute('aria-pressed', 'true')
        expect(cards).to_have_count(count)
        expect(button.locator('span')).to_have_text(str(count))

    search = page.locator('#search')
    search.click()
    search.press_sequentially('done')
    expect(cards.locator('.identity b')).to_have_text(['Carbon', 'Phoenix'])
    expect(page.locator('[data-filter=finished] span')).to_have_text('2')
    page.locator('[data-filter=idle]').click()
    expect(cards).to_have_count(0)
    page.locator('[data-do=allResults]').click()
    expect(cards).to_have_count(2)
    expect(search).to_have_value('done')
    search.fill('NORTH-bench')
    expect(cards.locator('.identity b')).to_have_text(['Atlas', 'Orion'])
    search.fill('altas')
    expect(cards.locator('.identity b')).to_have_text(['Atlas'])
    search.fill('')
    expect(cards).to_have_count(11)


def navigation(page):
    title = page.locator('#detail .detailHead h1')
    page.locator('[data-do=runningOrder]').click()
    expect(page.locator('.runningRow b')).to_have_text(['Orion','Aurora','Vega','Atlas','Nova'])
    page.locator('#modal [data-do=standings]').click()
    expect(page.locator('.rc-board button.rc-place')).to_have_count(11)
    page.locator('#modal [data-do=close]').click()
    expect(page.locator('#modal')).to_be_hidden()
    page.locator('.card').filter(has_text='Atlas').click()
    expect(title).to_have_text('Atlas')
    expect(page.locator('#detail .nozzlePanel')).to_contain_text('In range')
    expect(page.locator('#detail .nozzlePanel')).to_contain_text('PLA · AMS range 200–225°C')
    expect(page.locator('#detail .nozzlePanel .heatScale')).to_be_visible()
    expect(page.locator('#projectSupport a[rel~=sponsored]')).to_have_count(1)
    expect(page.locator('#detail .tray')).to_have_count(9)
    check_deals(page.locator('#detail'))
    page.locator('#detail [data-do=next]').click()
    expect(title).to_have_text('Orion')
    expect(page.locator('#detail .tray')).to_have_count(4)
    page.locator('#detail [data-do=prev]').click()
    expect(title).to_have_text('Atlas')
    page.locator('#detail [data-do=back]').click()
    expect(page.locator('#overview')).to_be_visible()
    page.locator('#finish .nextJob').click()
    expect(title).to_have_text('Orion')
    page.keyboard.press('Escape')
    expect(page.locator('#overview')).to_be_visible()
    page.locator('#topRail .alertTag').click()
    page.locator('#modal .incident').filter(has_text='Neptune').click()
    expect(title).to_have_text('Neptune')
    expect(page.locator('#detail .warning')).to_contain_text('Nozzle blocked')
    expect(page.locator('#detail .learnMore a')).to_have_attribute('href', 'https://bambulab.com/en/support/academy')
    page.locator('#detail [data-do=back]').click()
    expect(page.locator('#overview')).to_be_visible()


def settings(page):
    dialog = page.locator('#modal')
    page.locator('#tools [data-do=desktop]').click()
    expect(dialog.locator('.noticeSettings')).to_be_visible()
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    # Closing a dialog can send pointer motion immediately after the click.
    page.locator('[data-do=display]').click()
    expect(dialog.locator('#delay')).to_be_visible()
    dialog.locator('[data-do=saverTest]').click()
    page.mouse.move(280, 180, steps=4)
    expect(page.locator('#floating')).to_be_visible()
    page.mouse.click(280, 180)
    expect(page.locator('#saver')).to_be_hidden()
    expect(dialog).to_be_hidden()
    expect(page.locator('.card').first).to_be_visible()


def workshop(page):
    page.locator('[data-do=workshop]').click()
    dialog = page.locator('#modal')
    expect(dialog.locator('.scope')).to_have_text('Sample data')
    dialog.locator('[data-page=models]').click()
    expect(dialog.locator('.ml-formats tbody tr')).to_have_count(6)
    expect(dialog.locator('.ml-check')).to_be_hidden()
    for tab, content in [('rolls', '.sp-box'), ('costs', '.sp-box'), ('history', '.rc-row'),
                         ('standings', '.rc-board'), ('service', '.rc-fleet'), ('plan', '.cp-board')]:
        button = dialog.locator(f'[data-page={tab}]')
        button.click()
        expect(button).to_have_attribute('aria-pressed', 'true')
        expect(dialog.locator('#workRoot ' + content).first).to_be_visible()
        expect(dialog.locator('a[rel~=sponsored]')).to_have_count(1)
        if tab == 'rolls':
            store = dialog.locator('.sp-store')
            check_deals(store)
            referral = store.locator('a[rel~=sponsored]')
            expect(referral).to_have_attribute('href', re.compile(r'^https://us\.store\.bambulab\.com/referral/3dprinter\?ref=[A-Z0-9]+&skr=yes$'))
            expect(store).to_contain_text('may earn a Bambu gift card')
            expect(store.locator('a[href$="/collections/pla"]')).to_have_count(1)
            expect(store.locator('.filamentStores a')).to_have_text(['Polymaker ↗','ELEGOO ↗','Bambu Lab ↗'])
            expect(store.locator('a[href$="/rewards"]')).to_have_count(1)
            assert store.locator('a').evaluate_all("""links => links.every(a =>
              a.target==='_blank' && a.relList.contains('noopener') && a.relList.contains('noreferrer') &&
              (a.relList.contains('sponsored') || !a.search))""")
            store.locator('select').select_option('ca')
            check_deals(store)
            expect(referral).to_have_count(0)
            expect(page.locator('#projectSupport a')).to_have_count(0)
            expect(store.locator('a[href^="https://ca.store.bambulab.com/"]')).to_have_count(3)
            store.locator('select').select_option('us')
        if tab == 'service':
            expect(dialog.locator('.learnMore a')).to_have_attribute('href', 'https://bambulab.com/en/support/academy')
    dialog.locator('[data-do=close]').click()
    expect(dialog).to_be_hidden()
    expect(page.locator('#overview')).to_be_visible()


def check(browser):
    # A new, nonpersistent context has no connection to a normal browser profile.
    context = browser.new_context(viewport={'width': 1440, 'height': 900},
                                  service_workers='block', reduced_motion='reduce')
    # WebKit's offline simulator also blocks file:// navigation. Intercept
    # all web requests before opening the file, then switch it offline too.
    webkit = browser.browser_type.name == 'webkit'
    if not webkit:
        context.set_offline(True)
    remote, errors = [], []

    def reject(route):
        remote.append(route.request.resource_type)
        route.abort()

    context.route(re.compile(r'^https?://'), reject)
    page = context.new_page()
    page.set_default_timeout(TIMEOUT)
    page.on('pageerror', lambda exc: errors.append(str(exc)[:180]))
    try:
        page.goto(PREVIEW)
        if webkit:
            context.set_offline(True)
        for step in (dashboard, navigation, settings, workshop):
            try:
                step(page)
            except (Error, AssertionError) as exc:
                raise AssertionError(f'{step.__name__}: {exc}') from exc
        if errors:
            raise AssertionError(f'Uncaught page errors: {errors}')
        if remote:
            raise AssertionError(f'Unexpected remote resources: {remote}')
    finally:
        context.close()


def custom_browser(value):
    label, separator, path = value.partition('=')
    if not separator or not label or not Path(path).is_file():
        raise argparse.ArgumentTypeError('Expected LABEL=PATH to an installed Chromium-based executable.')
    return label, Path(path).resolve()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    names = [*CHANNELS, *ENGINES, *WINDOWS_APPS]
    parser.add_argument('browsers', nargs='*', metavar='BROWSER',
                        help='One or more of ' + ', '.join(names) + ' (default: chrome)')
    parser.add_argument('--executable', metavar='LABEL=PATH', action='append', type=custom_browser,
                        default=[], help='Additional Chromium-based executable. Repeat for more browsers.')
    args = parser.parse_args()
    for name in args.browsers:
        if name not in names:
            parser.error(f'Unsupported browser {name!r}. See --help for choices.')
    targets = [(name, None) for name in args.browsers] + args.executable
    failed = []
    expect.set_options(timeout=TIMEOUT)
    with sync_playwright() as api:
        for name, path in targets or [('chrome', None)]:
            try:
                browser = launch(api, name, path)
                try:
                    check(browser)
                    print(f'PASS {name} {browser.version}', flush=True)
                finally:
                    browser.close()
            except (Error, OSError, AssertionError) as exc:
                failed.append(name)
                print(f'FAIL {name}: {str(exc)[:1200]}', file=sys.stderr, flush=True)
    if failed:
        raise SystemExit('Failed targets: ' + ', '.join(failed))


if __name__ == '__main__':
    main()
