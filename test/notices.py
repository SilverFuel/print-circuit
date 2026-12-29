"""Alert preferences must never hide actual job states or replay a cleared incident."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome',headless=True)
    page=b.new_page(viewport={'width':1366,'height':768},has_touch=True)
    page.context.set_offline(True)
    page.set_default_timeout(3500)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto((Path(__file__).resolve().parents[1]/'public/index.html').as_uri())
    get=page.locator
    def click(selector):
        get(selector).first.tap()
    def toggle(name):
        click('[data-notice='+name+']')
    click('[data-do=wall]')
    click('[data-do=desktop]')
    toggle('failed')
    assert 'Neptune' not in get('#topRail').text_content()
    assert 'Luna' in get('#topRail').text_content()
    assert get('.card .stop').is_visible()
    toggle('top')
    assert not get('#topRail').is_visible() and get('#bottomRail').is_visible()
    toggle('bottom')
    assert not get('#bottomRail').is_visible()
    toggle('enabled')
    page.reload()
    assert get('.card').count()==11 and get('.rail:visible').count()==0
    assert page.title()=='Sample room · Print Circuit'
    click('[data-id=example2]')
    assert get('#detail .status.paused').evaluate('el=>getComputedStyle(el).animationName')=='none'
    click('[data-do=back]')
    page.wait_for_selector('#overview:visible')
    click('[data-do=desktop]')
    toggle('enabled')
    toggle('top')
    toggle('bottom')
    toggle('failed')
    click('#modal [data-do=close]')
    click('#topRail .alertTag')
    click('[data-dismiss=example2]')
    assert get('.incident').count()==1
    assert get('.card .paused').is_visible()
    click('#modal [data-do=close]')
    click('#bottomRail [data-do=dismissAll]')
    assert get('.rail:visible').count()==0 and not get('#modal').is_visible()
    assert get('.issueEdge').count()==0
    page.evaluate("""() => {
        const d=demo.devices[4]; d.fault='Check printer'; d.faultDetail='Printer advisory';render();
    }""")
    assert get('[data-id=example4] .check').is_visible()
    assert get('[data-id=example4] .advice').is_visible()
    assert not get('[data-id=example4] .issueEdge').count()
    assert not get('.rail:visible').count()
    click('[data-do=desktop]')
    toggle('advisory')
    assert get('#topRail.advisories').is_visible()
    click('[data-do=restoreAlerts]')
    page.keyboard.press('Escape')
    assert get('.card.flagged').count()==2
    assert get('.racer').count()==0
    assert get('.track.flow').count()==5
    assert get('.track.flow i').first.evaluate("el=>getComputedStyle(el,'::after').animationName")=='progressPass'
    click('[data-do=desktop]')
    click('.noticeSettings details:first-of-type summary')
    click('[data-allow=example2]')
    assert 'Luna' not in get('#topRail').text_content() and 'Neptune' in get('#topRail').text_content()
    click('[data-allow=example2]')
    click('.noticeSettings details:last-of-type summary')
    toggle('desktop_failed')
    assert page.evaluate("()=>rules().allowed(demo.devices[8])&&!rules().desktop(demo.devices[8])")
    toggle('glow')
    assert get('.card').first.evaluate("el=>getComputedStyle(el,'::before').content")=='none'
    toggle('glow')
    click('#modal [data-do=close]')
    page.evaluate("""() => {
      const d=demo.devices[2];
      rules().dismiss([d]);d.state='printing';d.fault=null;render();
      d.state='paused';d.fault='Filament runout';render();
    }""")
    assert 'Luna' in get('#topRail').text_content()
    assert not errors,errors
    b.close()
    print('Passed: independent strips, category and master switches, dismissal, new alerts, advisory with finished job.')
