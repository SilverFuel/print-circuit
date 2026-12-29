"""Offline checks for automatic screen fit and the two live header rows."""
from playwright.sync_api import sync_playwright

from layout import MEASURE, PREVIEW, action, settle


DESKTOP = [(1280, 600), (1366, 650), (1440, 900), (3840, 2160), (1920, 1080)]
TOUCH = [(320, 568), (375, 667), (390, 844), (812, 375), (844, 390), (744, 1133), (1133, 744), (768, 1024),
         (1024, 768), (820, 1180), (1180, 820), (1024, 1366), (1366, 1024),
         (744, 1028), (1133, 639), (768, 906), (1024, 672), (820, 1080), (1180, 720), (1366, 924)]

# Measure before any interaction can scroll a clipped card into view.
FIT = r"""() => {
  const issues = [];
  const tab = name => getComputedStyle(document.querySelector('#filters [data-filter="'+name+'"]'));
  const all = tab('all'), printing = tab('printing');
  if (!all.boxShadow.includes('rgb(112, 181, 255)') ||
      all.getPropertyValue('--tone') === printing.getPropertyValue('--tone'))
    issues.push('All printers needs a distinct blue accent');
  const doc = document.scrollingElement;
  if (scrollX || scrollY || doc.scrollHeight > doc.clientHeight + 1 || doc.scrollWidth > doc.clientWidth + 1)
    issues.push('Page scrolls: ' + doc.scrollWidth + 'x' + doc.scrollHeight);
  const rect = el => el.getBoundingClientRect();
  const top = rect(document.querySelector('#topRail')).bottom;
  const bottom = rect(document.querySelector('#bottomRail')).top;
  function check(el, label) {
    const r = rect(el);
    if (!r.width || !r.height || r.top < top - 1 || r.bottom > bottom + 1 ||
        r.left < -1 || r.right > innerWidth + 1 ||
        !el.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2)))
      issues.push(label + ' hidden, covered or clipped');
  }
  const cards = [...document.querySelectorAll('#fleet .card')];
  if (cards.length !== 11 || new Set(cards.map(c => c.dataset.id)).size !== 11)
    issues.push('Expected 11 distinct printers');
  for (const card of cards) {
    check(card, card.dataset.id);
    const name = card.querySelector('.identity b');
    if (!rect(name).width || !rect(name).height) issues.push('Missing name for ' + card.dataset.id);
    const status = card.querySelector('.status');
    if (!rect(status).width || !rect(status).height) issues.push('Missing state for ' + card.dataset.id);
    const reason = card.querySelector('.reason');
    if (reason && (!rect(reason).width || !rect(reason).height)) issues.push('Missing warning for ' + card.dataset.id);
  }
  const next = document.querySelector('#finish .nextJob[data-open]');
  check(next, 'Next finish');
  if (next.querySelector('b').textContent !== 'Orion') issues.push('Wrong next finish');
  const visible = selector => [...document.querySelectorAll(selector)].filter(e => rect(e).height);
  const chasers = visible('#finish .chaser');
  if (innerWidth <= 390 && chasers.length) issues.push('Extra finish estimates on phone');
  const folded = innerWidth < 1200 || (matchMedia('(pointer:coarse)').matches && innerWidth <= 1380);
  if (folded) {
    if (chasers.length || visible('#leaders .rankStat').length) issues.push('Secondary rows not folded');
    check(document.querySelector('#tools [data-do=standings]'), 'Leaderboard shortcut');
    check(document.querySelector('#finish .orderLink'), 'All estimates');
    if (innerWidth >= 741) {
      for (const name of ['#statusFilter','#search','#arrange','#order','#layout [data-do=auto]'])
        check(document.querySelector(name), name);
      if (visible('#filters .filter').length) issues.push('Duplicate filter controls');
    }
  }
  if (innerWidth >= 1280 && !folded) {
    const style = getComputedStyle(next);
    const colors = (style.backgroundImage + ' ' + style.backgroundColor).match(/rgba?\([^)]+\)/g);
    if (!colors.some(color => {
      const [r,g,b,alpha=1] = color.match(/[\d.]+/g).map(Number);
      return alpha > 0 && g > r + 20 && g > b;
    }))
      issues.push('Next finish missing green highlight');
    const ranks = visible('#leaders .rankStat');
    if (ranks.length < (innerWidth >= 1920 ? 10 : 5) || ranks.length > 10)
      issues.push('Visible ranks: ' + ranks.length);
    for (const rank of ranks) {
      check(rank, rank.textContent);
      if (!rect(rank.querySelector('b')).width || !rect(rank.querySelector('strong')).width)
        issues.push('Hidden name or percentage in ' + rank.textContent);
    }
    if (chasers.length < (innerWidth >= 1920 ? 4 : 1)) issues.push('Following jobs: ' + chasers.length);
    chasers.forEach((el, i) => {
      check(el, el.textContent);
      if (!el.dataset.open || el.querySelector('strong').textContent !== ['Aurora','Vega','Atlas','Nova'][i])
        issues.push('Wrong finish order at ' + (i+2));
    });
  }
  for (const swatch of visible('.card .filaments i')) {
    if (getComputedStyle(swatch).clipPath === 'none' || rect(swatch).width < 6)
      issues.push('Missing or uncut filament swatch');
  }
  return issues;
}"""


def check(page, failures):
    settle(page)
    issues = page.evaluate(MEASURE) + page.evaluate(FIT)
    if issues:
        failures.append((page.viewport_size, issues))


def run():
    failures, errors = [], []
    with sync_playwright() as api:
        browser = api.chromium.launch(channel='chrome', headless=True,
            args=['--disable-background-networking', '--disable-extensions'])
        for touch, screens in [(True, TOUCH), (False, DESKTOP)]:
            width, height = screens[0]
            page = browser.new_page(offline=True, reduced_motion='reduce', is_mobile=touch,
                                    has_touch=touch, viewport={'width': width, 'height': height})
            page.set_default_timeout(3500)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(PREVIEW)
            assert action(page, 'auto').get_attribute('aria-pressed') == 'true'
            check(page, failures)
            for width, height in screens[1:]:
                page.set_viewport_size({'width': width, 'height': height})
                check(page, failures)
            if touch:
                page.locator('#tools [data-do=standings]').tap()
                assert page.locator('.rc-board button.rc-place').count() == 11
                page.locator('#modal [data-do=close]').tap()
                page.locator('#finish .orderLink').tap()
                assert page.locator('#modal .runningRow').count() == 5
                page.locator('#modal [data-do=close]').tap()
                page.locator('#statusFilter').select_option('attention')
                assert page.locator('#fleet .card').count() == 2
                page.set_viewport_size({'width':744,'height':1028})
                assert page.locator('#statusFilter').input_value() == 'attention'
                page.locator('#statusFilter').select_option('all')
                check(page, failures)
                assert page.locator('#fleet .filaments:visible').count() > 0
            else:
                page.locator('#finish .chaser:visible').first.click()
                assert page.locator('#detail h1').inner_text() == 'Aurora'
                action(page, 'back').click()
                page.wait_for_selector('#overview')
                for view in ('grid', 'list', 'wall'):
                    action(page, view).click()
                    assert action(page, view).get_attribute('aria-pressed') == 'true'
                    assert action(page, 'auto').get_attribute('aria-pressed') == 'false'
                    page.locator('[data-filter=all]').click()
                    assert action(page, 'auto').get_attribute('aria-pressed') == 'true'
                    check(page, failures)
                action(page, 'list').click()
                action(page, 'auto').click()
                check(page, failures)
            page.close()
        browser.close()
    assert not errors, errors
    assert not failures, failures
    print(f'Automatic fit passed at {len(DESKTOP) + len(TOUCH)} sizes, including finish order and rankings.')


if __name__ == '__main__':
    run()
