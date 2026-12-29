"""The owner can check connections and copy a safe report without losing edits."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    for width, height in [(1440, 900), (744, 1133)]:
        page = browser.new_page(viewport={'width': width, 'height': height},
                                has_touch=True, reduced_motion='reduce')
        page.context.set_offline(True)
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(preview)
        signal = page.locator('#signal [data-do=connections]')
        check = page.locator('details#connectionCheck')
        body = page.locator('#connectionBody')
        copy = page.locator('[data-do=copyCheck]')

        # Even an owner preview or paired screen given a report must not show it.
        page.evaluate("""() => {
            Object.defineProperty(navigator, 'clipboard', {
                value: {writeText: async text => { window.copied = text; }}
            });
            actual = {owner:true, enabled:true, connectionCheck:{
                title:'6 of 11 connected', advice:'Keep Studio open.',
                lines:['UDP 2021 busy','5 searches'],
                rows:[{label:'H2C', state:'No address yet', detail:'No reply', connected:false},
                      {label:'P1P', state:'Connected', detail:'UDP 1990', connected:true}]
            }, devices:sampleFleet().devices.map((d,i)=>({...d,
                connection:i<5?'unseen':'live', hidden:false, manual:'', alias:'',
                name:'Private bench', original:'Private bench', foundIP:'10.0.0.42'
            }))};
        }""")
        for mode in ('sample=true; actual.owner=true', 'sample=false; actual.owner=false'):
            page.evaluate('() => {' + mode + '; render(); }')
            for element in (signal, check, body, copy):
                expect(element).to_have_count(0)
            expect(page.locator('body')).not_to_contain_text('Keep Studio open.')

        page.evaluate('() => { actual.owner=true; render(); }')
        signal.tap()
        expect(check).to_have_js_property('open', True)
        expect(check).to_contain_text('6 of 11 connected')
        for text in ('Keep Studio open.', 'UDP 2021 busy', '5 searches',
                     'H2C', 'No address yet', 'No reply', 'P1P', 'Connected', 'UDP 1990'):
            expect(body).to_contain_text(text)
        assert body.evaluate('e => e.scrollWidth <= e.clientWidth + 2'), width

        alias = page.locator('#edits [data-row]').first.locator('input').nth(1)
        alias.fill('Unsaved edit')
        page.evaluate("() => { actual.connectionCheck.lines[1]='6 searches'; render(); }")
        expect(body).to_be_visible()
        expect(body).to_contain_text('6 searches')
        expect(alias).to_have_value('Unsaved edit')
        copy.tap()
        page.wait_for_function('() => typeof window.copied === "string"')
        report = page.evaluate('window.copied')
        for text in ('6 of 11 connected', 'Keep Studio open.', 'UDP 2021 busy',
                     '6 searches', 'H2C', 'No reply', 'P1P', 'UDP 1990'):
            assert text in report, text
        for private in ('Private bench', '10.0.0.42', 'example0', 'Unsaved edit', '5 searches'):
            assert private not in report, private
        expect(alias).to_have_value('Unsaved edit')

        page.locator('#modal [data-do=close]').tap()
        page.locator('#tools [data-do=settings]').tap()
        expect(check).to_have_js_property('open', False)
        check.locator('summary').tap()
        expect(body).to_be_visible()
        expect(body).to_contain_text('6 searches')
        assert not errors, errors
        page.close()
    browser.close()
    print('Connection checks update safely on desktop and tablet, only for the owner.')
