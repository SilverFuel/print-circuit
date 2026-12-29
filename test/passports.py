"""Offline checks for observed run notes, calibration history and record isolation."""
from pathlib import Path
from playwright.sync_api import sync_playwright


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True,
                                    args=['--disable-background-networking', '--disable-extensions'])
        page = browser.new_page(has_touch=True)
        page.context.set_offline(True)
        page.set_default_timeout(3500)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        public = Path(__file__).resolve().parents[1] / 'public'
        page.goto((public / 'index.html').as_uri())
        page.evaluate("""()=>{
          const dialog=document.createElement('dialog');
          document.body.append(dialog);
          window.ctx=CircuitWorkshop.context(sampleFleet().devices,true,esc,()=>{});
          CircuitRecords.observe(ctx);
          window.original=JSON.stringify(ctx.read('print-history',[]));
          CircuitWorkshop.show('standings',ctx,dialog,'');
        }""")
        panel = page.locator('.pp-panel')

        def sizes():
            for width in (320, 768, 1300):
                page.set_viewport_size({'width': width, 'height': 860})
                bad = page.evaluate("""() => [...document.querySelectorAll(
                  '.workshop,.pp-panel,.pp-row,.pp-editor,.pp-results,.rc-head,.rc-row,.rc-failure'
                )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)""")
                assert not bad, (width, bad)

        page.locator('[name=failureQuery]').fill('neptune blocked')
        page.locator('[data-rec=annotate]').tap()
        assert 'Nozzle blocked' in panel.locator('[name=reason]').input_value()
        sizes()
        panel.locator('[name=resolved]').check()
        panel.locator('.rc-primary').tap()
        assert 'Describe' in panel.locator('[role=alert]').inner_text()
        panel.locator('[name=fix]').fill('Cleaned <tip>')
        panel.locator('[name=roll]').select_option('example-sky')
        panel.locator('[name=nozzle]').fill('0.4')
        panel.locator('.rc-primary').tap()
        assert 'Cleaned <tip>' in panel.inner_text()
        assert panel.locator('tip').count() == 0
        page.locator('[name=failureQuery]').fill('cleaned')
        assert 'Neptune' in page.locator('.rc-failure:not(.rc-labels)').inner_text()
        page.locator('[data-page=history]').tap()
        panel.locator('[data-pp=toggle]').tap()
        panel.locator('[name=ppFilter]').select_option('resolved')
        panel.locator('[name=ppSearch]').fill('mount tip')
        assert 'Cleaned <tip>' in panel.inner_text()
        sizes()
        panel.locator('[data-pp=edit]').tap()
        panel.locator('[name=fix]').fill('New tip')
        panel.locator('.rc-primary').tap()
        assert page.evaluate("ctx.read('passports').length === 1")
        assert page.evaluate("ctx.read('passports')[0].fix === 'New tip'")
        assert page.evaluate("JSON.stringify(ctx.read('print-history'))===original")
        panel.locator('[data-pp=new]').tap()
        panel.locator('[name=job]').fill('Bracket')
        panel.locator('[name=result]').select_option('passed')
        panel.locator('[name=device]').select_option('example0')
        panel.locator('[name=profile]').fill('Strong')
        # A stale editor cannot discard a newer record from another tab.
        page.evaluate("""() => {
          const saved=ctx.read('passports');
          ctx.write('passports',[{...saved[0],id:'other',name:'Another run'},...saved]);
        }""")
        panel.locator('.rc-primary').tap()
        assert 'Could not save' in panel.locator('[role=alert]').inner_text()
        panel.locator('[data-pp=cancel]').tap()
        assert 'Another run' in panel.inner_text()
        panel.locator('[data-pp=new]').tap()
        panel.locator('[name=job]').fill('Bracket')
        panel.locator('[name=result]').select_option('passed')
        panel.locator('[name=device]').select_option('example0')
        panel.locator('[name=profile]').fill('Strong')
        panel.locator('.rc-primary').tap()
        assert 'Strong' in panel.inner_text()
        page.locator('[data-page=service]').tap()
        panel.locator('[data-pp=new]').tap()
        panel.locator('[name=roll]').select_option('example-sky')
        panel.locator('[name=nozzle]').fill('0.4')
        panel.locator('[name=value]').fill('0.97')
        panel.locator('[name=passed]').select_option('yes')
        sizes()
        panel.locator('.rc-primary').tap()
        assert 'Flow ratio 0.97' in panel.inner_text()
        assert page.evaluate("""() => CircuitPassports.repeat(ctx,
            {printer:ctx.devices[0].id,rollId:'example-sky',nozzle:'0.40'}).includes('Flow ratio 0.97')""")
        assert page.evaluate("CircuitSupplies.inventory(ctx)[0].grams===630")
        page.locator('[data-page=plan]').tap()
        page.locator('[data-plan=add]').tap()
        page.locator('.cp-form [name=title]').fill('Bracket')
        page.locator('.cp-form [name=printer]').select_option('example0')
        page.locator('.cp-form [name=roll]').select_option('example-sky')
        page.locator('.cp-form [name=nozzle]').fill('0.40')
        tips = page.locator('.cp-repeat').inner_text()
        assert 'Name match only' in tips and 'Strong' in tips and 'Flow ratio 0.97' in tips, tips
        assert page.evaluate("CircuitWorkshop.context([],false,esc,()=>{}).read('passports',[]).length===0")
        assert not errors, errors
        browser.close()
        print('Observed notes, resolution, search, calibration and sample isolation passed offline.')


if __name__ == '__main__':
    main()
