"""Offline planner flow and viewport checks using synthetic files and device status."""
from pathlib import Path

from playwright.sync_api import sync_playwright


PUBLIC = Path(__file__).resolve().parents[1] / 'public'


def main():
    with sync_playwright() as api:
        browser = api.chromium.launch(channel='chrome', headless=True,
                                      args=['--disable-background-networking', '--disable-extensions'])
        page = browser.new_page(has_touch=True, reduced_motion='reduce')
        page.context.set_offline(True)
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto((PUBLIC / 'index.html').as_uri())
        if not page.evaluate('!!window.CircuitPlanner'):
            page.add_script_tag(path=str(PUBLIC / 'planner.js'))
            page.add_style_tag(path=str(PUBLIC / 'planner.css'))
        page.evaluate("""() => {
          const dialog=document.createElement('dialog');
          dialog.className='workshop';
          dialog.style.width='min(1050px,100% - 24px)';
          dialog.style.padding='14px';
          document.body.append(dialog);
          dialog.innerHTML='<div id="test-plan"></div>';
          dialog.showModal();
          window.store={};
          window.showPlanner=()=>CircuitPlanner.mount(dialog.firstChild,{
            sample:true, devices:sampleFleet().devices, esc, message:()=>{},
            read:(k,defaultValue)=>window.store[k]||defaultValue,
            commit:changes=>{Object.assign(window.store,changes);return true;}
          });
          window.refreshPlanner=showPlanner();
        }""")

        def click(name):
            page.locator('[data-plan="'+name+'"]').first.tap()

        def check_sizes():
            for width, height in [(320, 568), (390, 844), (768, 1024), (1024, 768), (1920, 1080)]:
                page.set_viewport_size({'width': width, 'height': height})
                bad = page.evaluate("""() => [...document.querySelectorAll(
                  '.workshop,.cplan,.cp-entry,.cp-form,.cp-days,.cp-board,.cp-copy,.cp-info,.cplan details'
                )].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)""")
                assert not bad, (width, bad)

        assert page.locator('.cp-track').count() == 11
        click('add')
        check_sizes()
        page.locator('.cplan input[type=file]').set_input_files({
            'name': 'Tray.gcode', 'mimeType': 'text/plain',
            'buffer': b'; TIME:600\n; filament used [g] = 10.2, 2.3\nG1 X999\n',
        })
        page.wait_for_function("document.querySelector('.cplan input[name=minutes]').value==='10'")
        assert page.locator('.cplan input[name=grams]').input_value() == '12.5'
        page.locator('.cplan input[name=qty]').fill('3')
        page.locator('.cplan button[type=submit]').tap()
        assert page.locator('.cp-copy').count() == 3
        assert not page.evaluate("JSON.stringify(window.store).includes('G1 X999')")
        check_sizes()
        page.locator('.cp-copy select').first.select_option('example2')
        assert 'Waiting' in page.locator('.cp-copy').first.inner_text()
        click('link')
        assert 'Linked' in page.locator('.cp-copy').first.inner_text()
        click('undo')
        page.locator('.cp-copy select').first.select_option('example6')
        click('pickup')
        click('retry')
        assert '1 reprint' in page.locator('.cp-info').inner_text()
        click('pickup')
        click('pass')
        assert '1 of 3' in page.locator('.cp-count').inner_text()
        assert page.evaluate("store.passports.map(p=>[p.result,p.actual,p.rollId])") == [
            ['passed', None, ''], ['failed', None, '']]
        page.evaluate('() => {window.refreshPlanner=showPlanner()}')
        assert '1 of 3' in page.locator('.cp-count').inner_text()
        click('next')
        click('prev')
        click('today')
        assert page.locator('[data-plan=today]').get_attribute('aria-pressed') == 'true'
        click('hours')
        assert page.locator('[data-plan=hours]').get_attribute('aria-pressed') == 'true'
        page.locator('.cplan summary').first.tap()
        click('edit')
        page.locator('.cplan input[name=title]').fill('<b>Updated title</b>')
        page.locator('.cplan button[type=submit]').tap()
        assert page.locator('.cplan summary b').inner_text() == '<b>Updated title</b>'
        click('remove')
        click('confirm')
        assert not page.locator('.cp-copy').count()
        assert not errors, errors
        browser.close()
    print('Planner import, placement, pickup, reprint, quality, persistence and responsive views passed offline.')


if __name__ == '__main__':
    main()
