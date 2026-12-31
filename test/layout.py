"""Offline browser regression tests for the fictional fleet and responsive timing board."""
from pathlib import Path

from playwright.sync_api import sync_playwright


PREVIEW = (Path(__file__).resolve().parents[1] / 'public' / 'index.html').as_uri()
SCREENS = [
    (320, 568), (360, 740), (390, 844), (428, 900), (560, 780), (672, 900),
    (768, 1024), (900, 900), (960, 800), (1024, 768), (1180, 740),
    (1280, 720), (1366, 768), (1440, 900), (1920, 1080), (2560, 1440),
    (3440, 1440), (3840, 1600), (3840, 2160), (5120, 1440),
]
IPAD = [
    (744, 1133), (768, 1024), (810, 1080), (820, 1180),
    (834, 1112), (834, 1194), (1024, 1366), (1032, 1376),
]
TABLETS = IPAD + [(h, w) for w, h in IPAD]

# Measure visible text, not padded wrappers that intentionally share a grid cell.
# A few fractional pixels of overlap between line boxes can be normal at high zoom.
MEASURE = """() => {
  const bad = new Set();
  const rect = e => e.getBoundingClientRect();
  const widthChecks = '.foot,.card,.temperatures,.heat,.heats,.panel,.tray,.hot,.warm,' +
    '.bigPct,.title,.status,.bar,.detailHead,.numbers,.metric .part,.nextJob,.connection,.statuses,.actions';
  for (const el of document.querySelectorAll(widthChecks)) {
    if (el.clientHeight && el.scrollWidth > el.clientWidth + 2) bad.add('Overflow in ' + el.className);
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.add('Horizontal scrollbar');
  if ([...document.images].some(i=>!i.complete || !i.naturalWidth)) bad.add('Image failed');
  const [fleet, top, bottom] = ['fleet','topRail','bottomRail'].map(id=>rect(document.getElementById(id)));
  if (!top.height || !bottom.height || top.top > 1 || bottom.bottom < innerHeight - 1)
    bad.add('Alert rails do not cover both screen edges');
  if (innerWidth >= 744 && document.body.classList.contains('wallmode')) {
    if (fleet.top < top.bottom - 1 || fleet.bottom > bottom.top + 1)
      bad.add('Wall clipped behind a ticker by ' + Math.ceil(Math.max(top.bottom-fleet.top,fleet.bottom-bottom.top)) + 'px');
  }
  const parts = ['.place', '.status', '.connection', '.metric strong', '.identity b',
    '.identity>span', '.metric .part', '.job', '.placeName', '.track', '.foot'];
  for (const card of document.querySelectorAll('.card')) {
    if (!card.clientHeight) continue;
    const outer = rect(card);
    const boxes = parts.flatMap(s=>[...card.querySelectorAll(s)]
      .filter(el=>el.clientHeight).map(el=>({name:s, rect:rect(el)})));
    boxes.forEach(({name,rect:a}, i)=>{
      if (a.bottom > outer.bottom+1 || a.top < outer.top-1 || a.left < outer.left-1 || a.right > outer.right+1)
        bad.add(name+' clipped by card');
      for (const {name:other,rect:b} of boxes.slice(i+1)) {
        const x = Math.min(a.right,b.right)-Math.max(a.left,b.left);
        const y = Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
        if (x>4 && y>3) bad.add(name+' overlaps '+other+' by '+Math.round(y)+'px');
      }
    });
  }
  return [...bad];
}"""


def action(page, name):
    return page.locator('[data-do="'+name+'"]')


def settle(page):
    page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
    page.wait_for_function('() => [...document.images].every(i=>i.complete)')


def navigate(page):
    models = page.locator('.card .identity > span').all_text_contents()
    assert len(models) == 11
    assert models.count('Bambu Lab A2L') == 4
    assert 'Bambu Lab A1' not in models
    missing = page.locator('.card').filter(has_text='Offline')
    assert missing.count() == 1 and missing.locator('.identity > span').inner_text() == 'Bambu Lab P1P'
    assert missing.locator('.status').inner_text().strip() == 'Offline'
    assert 'unknown' not in missing.inner_text().lower()
    assert missing.locator('.connection').inner_text() == 'No reply'
    assert page.locator('.card .connection').count() == 11
    assert page.locator('#finish .nextJob b').inner_text() == 'Orion'
    # A fresh checkout can lack all of Studio's local printer pictures.
    picture = page.locator('img.machine').first
    picture.evaluate("img=>img.src='images/missing-fixture.png'")
    page.wait_for_function("""() => {
      const img = document.querySelector('img.machine');
      return img.getAttribute('src')==='printer.svg' && img.complete && img.naturalWidth>0;
    }""")
    page.locator('[data-filter="attention"]').click()
    assert set(page.locator('.card .identity b').all_text_contents()) == {'Luna', 'Neptune'}
    for name, state, reason in [('Luna', 'Paused', 'Filament runout'), ('Neptune', 'Failed', 'Print failed')]:
        card = page.locator('.card').filter(has_text=name)
        assert card.locator('.status').inner_text() == state
        assert card.locator('.job').inner_text()==('Filament guide' if name=='Luna' else 'Camera mount')
        assert card.locator('.reason').inner_text()==('Filament runout' if name=='Luna' else 'Nozzle blocked')
        card.click()
        warning = page.locator('#detail .warning')
        assert warning.count() == 1 and warning.locator('b').inner_text() == reason
        if name == 'Neptune':
            assert 'Nozzle blocked' in warning.locator('p').inner_text()
        page.keyboard.press('Escape')
        page.wait_for_selector('#overview')
    page.locator('[data-filter="idle"]').click()
    assert page.locator('.card .identity b').all_text_contents() == ['Comet']
    page.locator('[data-filter="all"]').click()
    page.locator('#search').fill('h3c')
    assert page.locator('.card').count() == 1
    page.locator('#search').fill('North bench')
    assert page.locator('.card').count() == 2
    page.locator('#search').fill('not present')
    action(page,'reset').click()
    page.locator('#order').select_option('soon')
    assert page.locator('.card').first.locator('.identity b').inner_text() == 'Orion'
    page.locator('#order').select_option('default')


def layouts(page, sizes, failures):
    for view in ['wall', 'list', 'grid', 'detail']:
        if view == 'detail':
            page.locator('.card').first.click()
        else:
            action(page,view).click()
        for w,h in sizes:
            page.set_viewport_size({'width':w, 'height':h})
            page.evaluate('scrollTo(0,0)')
            settle(page)
            issues = page.evaluate(MEASURE)
            if issues:
                failures.append((view,w,h,issues))
        if view == 'detail':
            continue
        page.locator('#arrange').click()
        for w,h in sizes:
            page.set_viewport_size({'width':w, 'height':h})
            page.evaluate('scrollTo(0,0)')
            settle(page)
            issues = page.evaluate(MEASURE)
            # A transparent element covering the grip can make a swipe navigate back.
            if not page.locator('.dragHandle').first.evaluate("""handle => {
                const r=handle.getBoundingClientRect();
                const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                return handle.contains(target) && getComputedStyle(handle).touchAction==='none';
            }"""):
                issues.append('Drag handle unreachable')
            if issues:
                failures.append(('arrange '+view,w,h,issues))
        action(page,'doneArrange').click()
    page.set_viewport_size({'width':1440, 'height':900})
    assert page.locator('.tray').count() == 9
    page.keyboard.press('ArrowRight')
    assert page.locator('.tray').count() == 4
    page.keyboard.press('ArrowLeft')
    assert page.locator('.tray').count() == 9
    action(page,'back').click()
    page.wait_for_selector('#overview')


def arrange(page, touch):
    page.set_viewport_size({'width':1024, 'height':768})
    action(page,'wall').click()
    page.locator('#arrange').click()
    cards = page.locator('.card')
    assert page.locator('.dragHandle').count() == 11
    origin = cards.first.locator('.dragHandle').bounding_box()
    target = cards.nth(2).bounding_box()
    x,y = origin['x'] + origin['width']/2, origin['y'] + origin['height']/2
    tx,ty = target['x'] + target['width']/2, target['y'] + target['height']/2
    if touch:
        cdp = page.context.new_cdp_session(page)
        for kind, points in [('touchStart',[{'x':x,'y':y}]),('touchMove',[{'x':tx,'y':ty}]),('touchEnd',[])]:
            cdp.send('Input.dispatchTouchEvent',{'type':kind, 'touchPoints':points})
        cdp.detach()
    else:
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(tx,ty,steps=6)
        page.mouse.up()
    settle(page)
    assert cards.nth(2).locator('.identity b').inner_text() == 'Atlas'
    assert not page.locator('#modal').is_visible()
    cards.nth(2).focus()
    page.keyboard.press('ArrowLeft')
    assert cards.nth(1).locator('.identity b').inner_text() == 'Atlas'
    if touch:
        cards.nth(1).tap()
    else:
        cards.nth(1).click()
    page.locator('[data-slot="4"]').click()
    action(page,'doneArrange').click()
    page.reload()
    page.wait_for_selector('#fleet.wall .card')
    assert cards.nth(3).locator('.identity b').inner_text() == 'Atlas'
    assert page.locator('#finish .nextJob b').inner_text() == 'Orion'
    page.locator('#arrange').click()
    action(page,'restoreOrder').click()
    action(page,'doneArrange').click()
    assert cards.first.locator('.identity b').inner_text() == 'Atlas'


def screensaver(page, touch):
    action(page,'display').click()
    action(page,'saverTest').click()
    page.wait_for_selector('#saver')
    assert page.locator('#floating').is_visible()
    assert not page.locator('.card').first.is_visible()
    assert page.evaluate("""() => {
      const box=document.querySelector('#floating').getBoundingClientRect();
      return box.left>=0 && box.top>=0 && box.right<=innerWidth && box.bottom<=innerHeight;
    }""")
    if touch:
        page.touchscreen.tap(200,200)
    else:
        page.keyboard.press('Space')
    page.wait_for_selector('#saver',state='hidden')
    assert not page.locator('#modal').is_visible()
    assert page.locator('.card').first.is_visible()


def ticker(page):
    rails = page.locator('.rail .runner')
    assert rails.count() == 2
    assert rails.evaluate_all("list=>list.every(e=>getComputedStyle(e).animationName==='none')")
    assert page.evaluate("() => document.getAnimations().every(a=>a.playState!=='running')")
    assert not action(page,'ticker').first.is_visible()
    page.emulate_media(reduced_motion='no-preference')
    settle(page)
    def states():
        return rails.evaluate_all("list=>list.map(e=>getComputedStyle(e).animationPlayState)")
    assert states() == ['running','running']
    page.locator('#topRail [data-do=ticker]').click()
    assert states() == ['paused','paused']
    page.locator('#bottomRail [data-do=ticker]').click()
    assert states() == ['running','running']
    page.locator('#topRail .alertTag').click()
    incidents = page.locator('.incident')
    assert incidents.count() == 2
    assert 'Filament runout' in incidents.filter(has_text='Luna').inner_text()
    failed = incidents.filter(has_text='Neptune')
    assert 'Nozzle blocked' in failed.inner_text()
    failed.click()
    assert 'Nozzle blocked' in page.locator('#detail .warning').inner_text()
    action(page,'back').click()
    page.wait_for_selector('#overview')


def run():
    failures, errors = [], []
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(channel='chrome',headless=True,
            args=['--disable-background-networking','--disable-extensions'])
        for touch,sizes in [(False, SCREENS),(True, TABLETS)]:
            page=browser.new_page(viewport={'width':1440,'height':990}, reduced_motion='reduce',
                                  has_touch=touch, is_mobile=touch)
            page.context.set_offline(True)
            page.set_default_timeout(4000)
            page.on('pageerror',lambda e: errors.append(str(e)[:80]))
            page.goto(PREVIEW)
            page.wait_for_selector('.card')
            navigate(page)
            layouts(page, sizes, failures)
            arrange(page, touch)
            screensaver(page, touch)
            ticker(page)
            page.close()
        browser.close()
    assert not errors,errors
    assert not failures,failures
    print((len(SCREENS)+len(TABLETS))*7, 'layout checks passed. Filters, sorting, search, AMS, keyboard, '
          'drag, touch, layout persistence, screensaver, reduced motion and alert tickers passed offline.')


if __name__ == '__main__':
    run()
