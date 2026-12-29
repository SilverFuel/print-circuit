"""Exercise visible state changes with sample data only, on an offline page."""
from pathlib import Path

from playwright.sync_api import sync_playwright

preview = (Path(__file__).resolve().parents[1] / 'public/index.html').as_uri()


def check_angles(bars):
    # The slant adds the same horizontal span to the track and its fill at any width.
    assert bars.count()
    assert bars.evaluate_all("""bars => bars.every(bar => {
        const fill = bar.querySelector('i');
        const width = el => parseFloat(getComputedStyle(el).width);
        const slant = el => el.getBoundingClientRect().width - width(el);
        const expected = width(bar) * parseFloat(fill.style.width) / 100;
        return slant(bar) > bar.clientHeight * .3 &&
            Math.abs(slant(bar) - slant(fill)) < .05 &&
            Math.abs(width(fill) - expected) < .05;
    })""")


def check_static_finish(bars):
    assert bars.count()
    assert bars.evaluate_all("""bars => bars.every(bar => {
        const label = getComputedStyle(bar,'::after');
        return label.content === '"FINISHED"' && label.animationName === 'none' &&
            parseFloat(label.height) >= parseFloat(label.fontSize) &&
            parseFloat(label.width) >= 7 * parseFloat(label.fontSize);
    })""")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1366, 'height': 768})
    page.context.set_offline(True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(preview)
    page.locator('[data-do=wall]').click()
    page.mouse.move(2, 2)
    page.evaluate("""() => {
        window.read = (i, values) => { Object.assign(demo.devices[i], values); render() };
        window.pulses = el => el.getAnimations().filter(a => a.effect.getTiming().iterations === 2);
    }""")
    cards = page.locator('.card')
    assert cards.count() == 11
    assert cards.evaluate_all('els => els.every(el => !pulses(el).length)')
    printing = cards.locator('.go .flag')
    paused = cards.filter(has_text='Luna')
    failed = cards.filter(has_text='Neptune')
    finished = cards.filter(has=page.locator('.check'))
    missing = cards.filter(has_text='Echo').locator('.metric strong')
    assert missing.inner_text() == 'No signal'
    assert missing.evaluate("""el => {
        const wave = el.getAnimations({subtree:true}).find(a => a.animationName === 'radioSearch');
        const size = () => getComputedStyle(el,'::after').backgroundSize;
        const start = size();
        wave.currentTime = wave.effect.getTiming().duration / 2;
        return size() !== start;
    }""")
    assert printing.count() == 5 and finished.count() == 2
    assert cards.locator('.issueEdge').count() == 2
    assert not finished.locator('.issueEdge').count()
    assert not page.locator('.card.flagged:has(.check)').count()
    assert finished.evaluate_all("""els => els.every(el =>
        getComputedStyle(el.querySelector('.check')).backgroundImage.includes('linear-gradient') &&
        getComputedStyle(el.querySelector('.flag'), '::after').backgroundImage.includes('repeating-conic-gradient') &&
        getComputedStyle(el.querySelector('.track i')).backgroundImage.includes('repeating-conic-gradient'))""")
    assert finished.first.locator('.track').evaluate("""bar => {
        const sweep = bar.getAnimations({subtree:true}).find(a => a.animationName === 'finishSweep');
        const {duration, iterations} = sweep.effect.getTiming();
        const r = bar.getBoundingClientRect();
        // The label is a pseudo-element of the track. Elsewhere a hit lands on the fill.
        const labelAt = (fraction, x) => {
            sweep.currentTime = fraction * duration;
            return document.elementFromPoint(r.left + x * r.width, r.top + r.height / 2) === bar;
        };
        return duration <= 6000 && iterations === Infinity && labelAt(.84, .2) &&
            !labelAt(.84, .8) && labelAt(1, .5) && labelAt(1.3, .5) && labelAt(1.52, .8);
    }""")
    # Verify the actual flag colors and the animated caution badge, not only class names.
    assert printing.evaluate_all("""els => els.every(flag => {
        const [r,g,b] = getComputedStyle(flag,'::after').backgroundColor.match(/[0-9]+/g).map(Number);
        return g>r && g>b+60;
    })""")
    assert failed.locator('.stop .flag').evaluate("""flag => {
        const [r,g,b] = getComputedStyle(flag,'::after').backgroundColor.match(/[0-9]+/g).map(Number);
        return r>240 && g<60 && b<60;
    }""")
    assert paused.locator('.caution').evaluate("""el => {
        const [r,g,b] = getComputedStyle(el).backgroundColor.match(/[0-9]+/g).map(Number);
        const flag = getComputedStyle(el.querySelector('.flag'),'::after').backgroundColor;
        return r>g && g>220 && b<90 && flag === 'rgb(255, 235, 0)';
    }""")
    assert paused.locator('.paused').evaluate('el=>getComputedStyle(el).animationName') == 'caution'
    assert paused.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'trace'
    assert failed.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'trace'
    # Sample the five-second cycle directly so the test does not depend on wall time.
    assert cards.locator('.track i').evaluate_all("""els => els.every(el =>
        (getComputedStyle(el,'::after').animationName === 'failureFlash') ===
        (el.closest('.card').dataset.state === 'failed'))""")
    assert failed.locator('.track i').evaluate("""el => {
        const flash = el.getAnimations({subtree:true}).find(a => a.animationName === 'failureFlash');
        const {duration, iterations} = flash.effect.getTiming();
        const opacity = ms => {
            flash.currentTime = ms;
            return Number(getComputedStyle(el,'::after').opacity);
        };
        return duration === 5000 && iterations === Infinity &&
            opacity(4000) === 0 && opacity(4550) > .4 && opacity(5000) === 0;
    }""")
    for mode in ('calm', 'quietMotion', 'stillFlags', 'oledSaver', 'previewSaver'):
        assert failed.locator('.track i').evaluate("""(el, mode) => {
            const target = mode === 'calm' ? el.closest('.card') : document.body;
            target.classList.add(mode);
            const style = getComputedStyle(el,'::after');
            const stopped = style.animationName === 'none' || style.animationPlayState === 'paused';
            target.classList.remove(mode);
            return stopped && getComputedStyle(el).backgroundImage.includes('repeating-linear-gradient');
        }""", mode), mode
        if mode != 'calm':
            assert missing.evaluate("""(el, mode) => {
                document.body.classList.add(mode);
                const icon = getComputedStyle(el,'::after');
                const stopped = icon.animationName === 'none' || icon.animationPlayState === 'paused';
                document.body.classList.remove(mode);
                return stopped;
            }""", mode), mode
        if mode in ('stillFlags', 'oledSaver', 'previewSaver'):
            assert finished.first.locator('.track').evaluate("""(bar, mode) => {
                document.body.classList.add(mode);
                const label = getComputedStyle(bar,'::after');
                const stopped = label.animationName === 'none' || label.animationPlayState === 'paused';
                document.body.classList.remove(mode);
                return stopped;
            }""", mode), mode
    for card, color in [(paused, '255 235 0'),(failed, '255 41 41'),(cards.first,'25 220 87')]:
        assert card.evaluate("el=>getComputedStyle(el,'::before').animationName")=='ambient'
        assert card.evaluate("el=>getComputedStyle(el).getPropertyValue('--halo').trim()")==color
        assert 'waveFlag' in card.locator('.flag').evaluate("el=>getComputedStyle(el,'::after').animationName")
    assert paused.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).stroke')=='rgb(255, 235, 0)'
    assert failed.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).stroke')=='rgb(255, 41, 41)'
    assert finished.first.evaluate("el=>getComputedStyle(el,'::before').content")=='none'
    page.evaluate('read(0,{percent:68})')
    bars = cards.first.locator('.miniTrack i,.track i')
    assert bars.count() == 2
    assert bars.evaluate_all("""els => els.every(el => el.style.width === '68%' &&
        el.getAnimations().some(a => a.effect.getTiming().duration === 700))""")
    assert bars.evaluate_all("""els => {
        const colors = els.map(el => {
            const change = el.getAnimations().find(a => a.effect.getTiming().duration === 700);
            return [0, 200, 700].map(ms => {
                change.currentTime = ms;
                return getComputedStyle(el).backgroundColor;
            });
        });
        return new Set(colors[0]).size === 3 && colors[0].every((color,i) => color === colors[1][i]);
    }""")
    page.evaluate("read(1,{state:'finished',percent:100,minutes:0})")
    leader = page.locator('#finish')
    assert leader.locator('b').inner_text() == 'Aurora'
    assert leader.evaluate('el=>el.getAnimations().length') == 1
    completed = cards.nth(1)
    assert completed.locator('.check').count() == 1
    assert not completed.locator('.issueEdge').count()
    assert completed.evaluate('el=>pulses(el).length') == 1
    page.evaluate('render();render()')
    assert completed.evaluate('el=>pulses(el).length') == 1
    page.evaluate("read(8,{state:'idle',fault:null,faultDetail:null})")
    assert not failed.locator('.issueEdge').count()
    assert paused.locator('.issueEdge').count() == 1
    assert page.locator('.rail').first.is_visible()
    page.evaluate("read(2,{state:'printing',fault:null})")
    assert not page.locator('.rail').first.is_visible()
    assert not page.locator('.issueEdge').count()
    page.evaluate("read(2,{state:'failed'})")
    assert paused.locator('.stop').is_visible()
    assert paused.locator('.issueEdge').count() == 1
    page.evaluate("read(3,{connection:'disconnected'})")
    assert cards.nth(3).locator('.metric strong').evaluate("el=>getComputedStyle(el,'::after').animationName")=='radioSearch'
    page.evaluate("read(3,{connection:'live',state:'finished'})")
    assert cards.nth(3).evaluate('el=>pulses(el).length') == 0
    assert cards.nth(3).locator('.metric strong').evaluate("el=>getComputedStyle(el,'::after').content")=='none'
    page.locator('[data-do=grid]').click()
    page.locator('#order').select_option('name')
    assert cards.evaluate_all('els => els.some(el=>el.getAnimations().some(a=>a.effect.getTiming().duration===300))')
    page.emulate_media(reduced_motion='reduce')
    page.evaluate("read(0,{state:'finished',percent:100})")
    assert page.locator('[data-id=example0]').evaluate('el=>pulses(el).length') == 0
    assert page.locator('.issueEdge rect').evaluate('el=>getComputedStyle(el).animationName') == 'none'
    assert paused.evaluate("el=>getComputedStyle(el,'::before').animationName")=='none'
    assert paused.locator('.track i').evaluate("el=>getComputedStyle(el,'::after').animationName")=='none'
    assert missing.evaluate("""el => {
        const icon = getComputedStyle(el,'::after');
        return icon.animationName === 'none' && icon.content !== 'none' && Number(icon.opacity) > 0;
    }""")
    # Both meters should deepen continuously, even when all animation is disabled.
    assert page.evaluate("""() => {
        let previous = Infinity;
        return [1, 25, 50, 75, 99].every(percent => {
            read(7,{percent});
            const card = document.querySelector('[data-id=example7]');
            const fill = selector => getComputedStyle(card.querySelector(selector)).backgroundColor;
            const color = fill('.track i');
            const [r,g,b] = color.match(/[0-9]+/g).map(Number);
            const darker = r+g+b < previous;
            previous = r+g+b;
            return color === fill('.miniTrack i') && darker && g>r && g>b && g>150;
        });
    }""")

    page.reload()
    page.evaluate("""() => {
        demo.devices[0].percent = 1;
        demo.devices[1].percent = 0;
        demo.devices[3].state = 'preparing';
        demo.devices[5].state = 'unknown';
        render();
    }""")
    for layout in ('auto', 'wall', 'list', 'grid'):
        page.locator(f'[data-do={layout}]').click()
        check_angles(cards.locator('.track:not(.off), .miniTrack'))
        check_static_finish(finished.locator('.track'))
    finished.first.click()
    check_static_finish(page.locator('#detail .track'))
    page.keyboard.press('Escape')
    paused.click()
    # At the same x, each angled edge includes the top corner and cuts away the bottom.
    check_angles(page.locator('#detail .track'))
    assert page.locator('#detail .track, #detail .track i').evaluate_all("""els => els.every(el => {
        const r = el.getBoundingClientRect();
        const hits = y => el.contains(document.elementFromPoint(r.right - 2, y));
        return hits(r.top + 2) && !hits(r.bottom - 2);
    })""")
    page.keyboard.press('Escape')
    page.locator('[data-do=workshop]').click()
    page.locator('[data-page=plan]').click()
    page.locator('[data-plan=add]').click()
    page.locator('.cplan [name=title]').fill('Sample order')
    page.locator('.cplan [name=minutes]').fill('30')
    page.locator('.cplan [name=qty]').fill('2')
    page.locator('.cplan [type=submit]').click()
    page.locator('[data-plan=pickup]').first.click()
    page.locator('[data-plan=pass]').first.click()
    check_angles(page.locator('.cp-progress'))
    assert not errors, errors
    browser.close()
    print('Passed: angled progress bars, failed print flash, paired green shading, radio waves, caution, edge, '
          'gold finish sweep and pulses, next finish, movement, reconnect and reduced motion.')
