"""Exercise service forms, local history and graphs against the fictional fleet."""
from pathlib import Path

from playwright.sync_api import sync_playwright


PUBLIC = Path(__file__).resolve().parents[1] / 'public'


def main():
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True,
                                    args=['--disable-background-networking', '--disable-extensions'])
        page = browser.new_page(has_touch=True, reduced_motion='reduce')
        page.context.set_offline(True)
        page.set_default_timeout(3500)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto((PUBLIC / 'index.html').as_uri())
        if not page.evaluate('!!window.CircuitRecords'):
            page.add_script_tag(path=str(PUBLIC / 'records.js'))
            page.add_style_tag(path=str(PUBLIC / 'records.css'))
        page.evaluate("""() => {
          const fixture=document.createElement('dialog');
          fixture.className='workshop';
          fixture.style.cssText='width:min(1050px,100% - 24px);padding:14px';
          document.body.append(fixture);
          fixture.showModal();
          const storage=new Map();
          const ctx={devices:sampleFleet().devices, sample:true, esc, message(){},
            read:(key,fallback)=>structuredClone(storage.get(key)??fallback),
            write:(key,data)=>{storage.set(key,structuredClone(data));return true;},
            guides:()=>[{name:'Sample inspection',hours:200,note:'Example only',url:'https://example.org'}]};
          CircuitRecords.observe(ctx);
          window.exerciseRecords=tab=>{
            if(tab==='chart')fixture.innerHTML=CircuitRecords.chart(ctx.devices[0].id,ctx);
            else CircuitRecords.mount(fixture,ctx,tab);
          };
          exerciseRecords('service');
        }""")

        def sizes():
            for width in (320, 390, 768, 1024, 1440):
                page.set_viewport_size({'width': width, 'height': 860})
                bad = page.evaluate("""() => [...document.querySelectorAll(
                  '.workshop,.rc-records,.rc-task,.rc-editor,.rc-meter,.rc-head,.rc-row,.rc-trace,.rc-charts,.rc-place,.rc-failure'
                )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)""")
                assert not bad, (width, bad)

        page.locator('[data-rec=add]').tap()
        page.locator('.rc-editor select[name=guide]').select_option('0')
        sizes()
        page.locator('[name=fromHours]').fill('300')
        page.locator('[data-form=schedule] button.rc-primary').tap()
        page.locator('[data-form=meter] input').fill('455')
        page.locator('[data-form=meter] button').tap()
        assert '45 h left' in page.locator('.rc-task').inner_text()
        page.locator('[data-rec=log]').tap()
        sizes()
        page.locator('[data-form=log] input[name=reading]').fill('456')
        page.locator('[name=alsoMeter]').check()
        page.locator('[data-form=log] button.rc-primary').tap()
        assert '656 h' in page.locator('.rc-task').inner_text()
        assert '456 h' in page.locator('.rc-log').inner_text()
        page.evaluate("exerciseRecords('history')")
        page.locator('[data-rec=all]').tap()
        assert page.locator('.rc-row').count() > 1
        sizes()
        page.evaluate("exerciseRecords('chart')")
        assert page.locator('.rc-trace svg').count() >= 4
        sizes()
        page.evaluate("exerciseRecords('standings')")
        assert page.locator('button.rc-place').count() == 11
        assert page.locator('.rc-failure:not(.rc-labels)').count() > 1
        sizes()
        page.locator('select[name=ranking]').select_option('fewest')
        page.locator('input[name=failureQuery]').press_sequentially('neptune blocked')
        assert page.locator('.rc-failure:not(.rc-labels)').count()==1
        assert 'Camera mount' in page.locator('.rc-failure:not(.rc-labels)').inner_text()
        page.locator('input[name=failureQuery]').fill('')
        page.locator('.rc-place[data-key=example8]').tap()
        assert page.locator('.rc-failure-head select').input_value() == 'example8'
        assert 'Nozzle blocked' in page.locator('.rc-failure:not(.rc-labels)').first.inner_text()
        page.locator('.rc-failure-head select').select_option('example10')
        assert 'Echo' in page.locator('.rc-empty').inner_text()
        # Check the packaged Workshop entry as well as the isolated forms.
        page.evaluate('document.querySelector("dialog[open]").remove()')
        page.locator('[data-do=workshop]').tap()
        page.locator('[data-page=standings]').tap()
        page.locator('button.rc-place[data-key=example8]').tap()
        with page.expect_download() as download:
            page.locator('[data-rec=failures-csv]').tap()
        result = download.value
        assert 'sample-failures' in result.suggested_filename
        data = result.path().read_text(encoding='utf-8-sig')
        assert 'Neptune' in data and 'Nozzle blocked' in data and 'Atlas' not in data
        assert page.evaluate("()=>Object.keys(localStorage).every(k=>!k.startsWith('pc-shop-'))")
        browser.close()
    assert not errors, errors
    print('Service, guides, history, graphs, standings and failure log passed at five viewport widths.')


if __name__ == '__main__':
    main()
