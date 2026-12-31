"""Only synthetic dashboard snapshots. No printer, dashboard service or network requests."""
import re
import sys
from playwright.sync_api import expect, sync_playwright
from browsers import launch, PREVIEW
from layout import settle


def check(browser):
    errors, requests = [], []
    context = browser.new_context(viewport={'width': 1440, 'height': 900},
                                  reduced_motion='reduce', service_workers='block')

    def block(route):
        requests.append(route.request.resource_type)
        route.abort()

    context.route(re.compile('^https?://'), block)
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(PREVIEW)
    context.set_offline(True)
    page.evaluate("""() => {
      sample=false;
      actual={enabled:true,owner:false,devices:sampleFleet().devices.map((d,i)=>{
        const base={id:d.id,name:d.name,model:d.model,connection:'live',age:3000,state:'unknown'};
        if(i===0)return {...base,nozzle:{current:47}};
        if(i===1)return {...base,connection:'waiting',age:null};
        if(i===2)return {...base,connection:'stale',age:130000,state:'printing',job:'Old job',percent:88};
        if(i===3)return {...base,layer:12,percent:32,job:'New details'};
        if(i===4||i===5)return base;
        if(i===10)return {...base,state:'idle'};
        return d;
      })};
      render();
    }""")
    get = page.locator
    expect(get('#signal')).to_contain_text('11 / 11 connected')
    expect(get('[data-filter=unknown] span')).to_have_text('6')
    expect(get('[data-filter=offline] span')).to_have_text('0')
    expect(get('#filters')).not_to_contain_text('Incomplete')
    expect(get('.card .uncertain')).to_have_count(6)
    expect(get('#fleet')).not_to_contain_text('Old job')
    expect(get('#fleet')).not_to_contain_text('88%')
    expect(get('#fleet')).to_contain_text('47°')
    expect(get('#fleet')).to_contain_text('32%')
    expect(get('#floating')).to_contain_text('6 waiting for job details')
    for layout in ('grid', 'list', 'wall', 'auto'):
        page.set_viewport_size(dict(width=1440, height=900))
        get('[data-do='+layout+']').click()
        for w, h in [(1440, 900), (1280, 600), (1024, 768), (744, 1133), (390, 844), (320, 568)]:
            page.set_viewport_size(dict(width=w, height=h))
            settle(page)
            assert get('.card .uncertain').evaluate_all("""items => items.length===6 && items.every(el=>{
              const box=el.closest('.card').getBoundingClientRect();
              const name=el.closest('.card').querySelector('.identity b').getBoundingClientRect();
              return el.textContent==='Connected — Job Unknown' &&
                el.getAttribute('aria-label')===el.textContent &&
                ['.status','.connection'].every(selector=>{
                  const part=el.querySelector(selector), rect=part.getBoundingClientRect();
                  return rect.width && rect.height && rect.right<=box.right+1 && rect.left>=box.left-1 &&
                    rect.bottom<=box.bottom+1 && rect.top>=box.top-1 && part.scrollWidth<=part.clientWidth+1 &&
                    (rect.left>=name.right-1 || rect.top>=name.bottom-1 || rect.bottom<=name.top+1);
                });
            })"""), (layout,w,h)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), (layout,w,h)
    page.set_viewport_size(dict(width=1440, height=900))
    get('[data-filter=unknown]').click()
    expect(get('.card')).to_have_count(6)
    get('.card .identity').first.click()
    expect(get('#detail .statuses')).to_have_text('Connected — Job Unknown')
    expect(get('#detail .nojob')).to_contain_text('The printer is connected')
    expect(get('#detail .nojob')).not_to_contain_text('Wi-Fi')
    get('[data-do=back]').click()
    get('.card').filter(has_text='Luna').locator('.identity').click()
    expect(get('#detail')).to_contain_text('too old')
    expect(get('#detail')).not_to_contain_text('Old job')
    get('[data-do=back]').click()
    get('.card').filter(has_text='Nova').locator('.identity').click()
    expect(get('#detail .partialNote')).to_contain_text('The printer is connected')
    expect(get('#detail .bigPct')).to_contain_text('32%')
    get('[data-do=back]').click()
    # The same card can move between groups without a reload or any control action.
    page.evaluate("""() => {
      actual.devices[0].connection='disconnected';
      actual.devices[1].connection='unseen';
      actual.devices[2].connection='searching';
      actual.devices[3].connection='connecting';
      render();
    }""")
    expect(get('.card')).to_have_count(2)
    expect(get('#signal')).to_contain_text('7 / 11 connected')
    expect(get('[data-filter=connecting] span')).to_have_text('2')
    expect(get('[data-filter=offline] span')).to_have_text('2')
    get('[data-filter=offline]').click()
    expect(get('.card .status')).to_have_text(['Offline', 'Offline'])
    expect(get('#fleet')).not_to_contain_text('Job Unknown')
    expect(get('#fleet')).not_to_contain_text('47°')
    get('.card .identity').first.click()
    expect(get('#detail .status')).to_have_text('Offline')
    expect(get('#detail .nojob')).to_contain_text('can’t reach this printer')
    get('[data-do=back]').click()
    get('[data-filter=all]').click()
    get('#search').fill('connected — job unknown')
    expect(get('.card')).to_have_count(2)
    get('#search').fill('offline')
    expect(get('.card')).to_have_count(2)
    get('#search').fill('')
    page.evaluate('() => {lost=true; render()}')
    expect(get('#signal')).to_contain_text('Reconnecting')
    expect(get('.card .status')).to_have_text(['Reconnecting'] * 11)
    expect(get('[data-filter=offline] span')).to_have_text('0')
    expect(get('[data-filter=unknown] span')).to_have_text('0')
    page.evaluate("""() => {
      lost=false; actual.enabled=false;
      for(const d of actual.devices)d.connection='saved';
      render();
    }""")
    expect(get('.card .status')).to_have_text(['Monitoring off'] * 11)
    expect(get('[data-filter=offline] span')).to_have_text('0')
    expect(get('[data-filter=unknown] span')).to_have_text('0')
    assert not requests, requests
    assert not errors, errors
    context.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        for name in sys.argv[1:] or ['chrome']:
            b = launch(p, name, None)
            check(b)
            b.close()
            print('Connected, job unknown, offline and recovery checks passed in', name, flush=True)
