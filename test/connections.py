"""The owner can check connections and copy a safe report without losing edits."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    for width, height in [(1440, 900), (744, 1133), (390, 844), (320, 568)]:
        page = browser.new_page(viewport={'width': width, 'height': height},
                                has_touch=True, reduced_motion='reduce')
        page.context.set_offline(True)
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(preview)
        signal = page.locator('#signal [data-do=connections]')
        check = page.locator('details#connectionCheck')
        summary = page.locator('#connectionSources')
        body = page.locator('#connectionBody')
        copy = page.locator('[data-do=copyCheck]')

        # Even an owner preview or paired screen given a report must not show it.
        page.evaluate("""() => {
            Object.defineProperty(navigator, 'clipboard', {
                value: {writeText: async text => { window.copied = text; }}
            });
            actual = {owner:true, enabled:true, connectionCheck:{
                title:'6 of 11 connected', advice:'Keep Studio open.',
                counts:{saved:4, rediscovered:2, studio:0, fixed:0, other:0},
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
            expect(page.locator('body')).not_to_contain_text('rediscovered')

        page.evaluate('() => { actual.owner=true; render(); }')
        expect(signal).to_contain_text('4 saved IPs · 2 rediscovered')
        expect(signal.locator('small')).to_be_in_viewport()
        assert signal.locator('small').evaluate('el => el.getBoundingClientRect().height < 22'), width
        signal.tap()
        expect(check).to_have_js_property('open', True)
        expect(check).to_contain_text('6 of 11 connected')
        expect(summary).to_have_text('4 saved IPs · 2 rediscovered')
        for text in ('Keep Studio open.', 'UDP 2021 busy', '5 searches',
                     'H2C', 'No address yet', 'No reply', 'P1P', 'Connected', 'UDP 1990'):
            expect(body).to_contain_text(text)
        assert body.evaluate('e => e.scrollWidth <= e.clientWidth + 2'), width

        alias = page.locator('#edits [data-row]').first.locator('input').nth(1)
        alias.fill('Unsaved edit')
        page.evaluate("""() => {
            actual.connectionCheck.lines[1]='6 searches';
            actual.connectionCheck.counts={saved:1,rediscovered:3,studio:1,fixed:1,other:0};
            render();
        }""")
        updated = '1 saved IP · 3 rediscovered · 1 from Studio · 1 fixed IP'
        expect(summary).to_have_text(updated)
        expect(signal).to_contain_text('1 saved IP · 3 rediscovered · 2 other')
        expect(body).to_be_visible()
        expect(body).to_contain_text('6 searches')
        expect(alias).to_have_value('Unsaved edit')
        copy.tap()
        page.wait_for_function('() => typeof window.copied === "string"')
        report = page.evaluate('window.copied')
        assert report.splitlines()[1] == updated
        for text in ('6 of 11 connected', 'Keep Studio open.', 'UDP 2021 busy',
                     '6 searches', 'H2C', 'No reply', 'P1P', 'UDP 1990'):
            assert text in report, text
        for private in ('Private bench', '10.0.0.42', 'example0', 'Unsaved edit', '5 searches'):
            assert private not in report, private
        expect(alias).to_have_value('Unsaved edit')

        page.locator('#modal [data-do=close]').tap()
        page.locator('#tools [data-do=settings]').tap()
        expect(check).to_have_js_property('open', False)
        expect(summary).to_be_visible()
        check.locator('summary').tap()
        expect(body).to_be_visible()
        expect(body).to_contain_text('6 searches')
        assert not errors, errors
        page.close()
    browser.close()
    print('Connection totals update on the board, in Settings and in copied reports on desktop, tablet and phone, only for the owner.')
