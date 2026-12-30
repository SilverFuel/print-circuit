"""Exercise the real loopback Models API with an empty, synthetic room."""
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unicodedata

from playwright.sync_api import expect, sync_playwright
from browsers import launch

root = Path(__file__).resolve().parents[1]
server = """
import {createApp} from './server.mjs';
import {Monitor} from './monitor.mjs';
const room={rows:[],ca:'',warning:'No sample printers'};
const app=createApp(new Monitor(room,{}),0,false,()=>room,process.argv[1]);
console.log(await app.listen());
process.stdin.once('end',()=>app.close());
process.stdin.resume();
"""


def file(name, data):
    return dict(name=name, mimeType='application/octet-stream', buffer=data)


def library(page, other, requests):
    action = lambda name: page.locator('[data-ml="'+name+'"]').first
    submit = page.locator('.ml-form [type=submit]')
    chooser = page.locator('.ml-input')
    detail = page.locator('.ml-detail')
    # Four faces, one negative index, a non-ASCII name, and inert material data.
    obj = b'mtllib ignored.mtl\nv 0 0 0\nv 24 0 0\nv 0 12 0\nv 0 0 8\nf 1 2 3\nf 1 4 2\nf 2 4 3\nf -4 -2 -1\n'
    name = 'Moteur – pièce.obj'
    title = 'Fixture <img src=x> & "A"'
    page.locator('[data-do=workshop]').tap()
    page.locator('[data-page=models]').tap()
    with page.expect_file_chooser() as selection:
        action('pick').tap()
    selection.value.set_files(file(name, obj))
    expect(page.locator('.ml-files')).to_contain_text(name)
    page.locator('[name=folder]').fill('Tools / Motion')
    assert not any(path.endswith('/import') for _, path in requests)
    submit.tap()
    expect(detail).to_contain_text('24 × 12 × 8 mm')
    expect(detail).to_contain_text('Tools/Motion')
    expect(page.locator('.mv-scale')).to_have_text('100%')
    canvas = page.locator('.ml-stage canvas')
    original = canvas.evaluate("c=>c.toDataURL()")
    assert len(original) > 3000
    canvas.focus()
    page.keyboard.press('ArrowLeft')
    expect(page.locator('[aria-label="View angle"]')).to_have_value('free')
    page.wait_for_function("data=>document.querySelector('.ml-stage canvas').toDataURL()!==data", arg=original)
    box = canvas.bounding_box()
    page.mouse.move(box['x']+box['width']*.45, box['y']+box['height']*.45)
    page.mouse.down()
    page.mouse.move(box['x']+box['width']*.6, box['y']+box['height']*.6, steps=6)
    page.mouse.up()
    page.locator('[data-camera=plus]').tap()
    expect(page.locator('.mv-scale')).to_have_text('124%')
    page.locator('[data-camera=wire]').tap()
    expect(page.locator('[data-camera=wire]')).to_have_attribute('aria-pressed','true')
    page.locator('[data-camera=fit]').tap()
    expect(page.locator('.mv-scale')).to_have_text('100%')
    page.locator('[data-camera=expand]').tap()
    expect(page.locator('.mv-full')).to_be_visible()
    page.locator('[data-camera=fit]').focus()
    for key in ['Tab', 'Shift+Tab']:
        page.keyboard.press(key)
        assert page.evaluate("()=>document.querySelector('.mv-full').contains(document.activeElement)")
    page.keyboard.press('Escape')
    expect(page.locator('.mv-full')).to_have_count(0)
    expect(page.locator('[data-camera=expand]')).to_be_focused()
    expect(detail).to_be_visible()
    page.locator('[aria-label="View angle"]').select_option('top')
    expect(page.locator('[aria-label="View angle"]')).to_have_value('top')
    with page.expect_download() as downloaded:
        action('download').tap()
    # macOS WebKit may represent an accented letter as a base and combining mark.
    assert unicodedata.normalize('NFC', downloaded.value.suggested_filename) == name
    assert downloaded.value.path().read_bytes() == obj
    # A different browser can see the durable bytes, but cannot overwrite
    # an intervening revision from an open form.
    other.locator('[data-page=models]').tap()
    expect(other.locator('.ml-open canvas[data-ready=true]')).to_have_count(1)
    other.locator('.ml-open').tap()
    other.locator('[data-ml=edit]').tap()
    other.locator('[name=title]').fill('Stale')
    action('edit').tap()
    page.locator('[name=title]').fill(title)
    page.locator('[name=tags]').fill('machine, teal')
    page.locator('[name=category]').fill('Jigs')
    page.locator('[name=description]').fill('Fit check </textarea>\nPrototype')
    page.locator('[name=setup]').fill('PLA · 0.20 mm')
    submit.tap()
    expect(detail).to_contain_text(title)
    expect(detail.locator('img')).to_have_count(0)
    other.locator('.ml-form [type=submit]').tap()
    expect(other.locator('.ml-notice')).to_contain_text('changed in another window')
    other.locator('#modal [data-do=close]').tap()
    action('favorite').tap()
    expect(action('favorite')).to_have_attribute('aria-pressed', 'true')
    action('back').tap()
    expect(page.locator('.ml-open canvas[data-ready=true]')).to_have_count(1)
    page.locator('[data-section=favorites]').tap()
    expect(page.locator('.ml-open')).to_have_count(1)
    action('filters').tap()
    for key, selected in [('folder','Tools'),('tag','teal'),('format','obj'),('category','Jigs')]:
        page.locator('[data-choice='+key+']').select_option(selected)
    search = page.locator('.ml-search input')
    search.fill('missing')
    expect(page.locator('.ml-empty')).to_contain_text('No models found')
    search.fill('piece machine prototype PLA')
    expect(page.locator('.ml-open')).to_contain_text(title)
    page.locator('.ml-open').tap()
    action('new').tap()
    # A rejected version never gets a download or changes the current file.
    chooser.set_input_files(file('wrong.obj', b'not an OBJ'))
    submit.tap()
    expect(page.locator('.ml-notice.ml-bad')).to_be_visible()
    page.locator('[name=note]').fill('Wider clearance')
    chooser.set_input_files(file('larger.obj', obj.replace(b'24', b'28')))
    submit.tap()
    expect(page.locator('.ml-history button')).to_have_count(2)
    expect(detail).to_contain_text('28 × 12 × 8 mm')
    page.locator('[data-version="1"]').tap()
    expect(detail).to_contain_text('24 × 12 × 8 mm')
    action('restore').tap()
    action('confirm-restore').tap()
    expect(page.locator('.ml-history button')).to_have_count(3)
    expect(page.locator('.ml-history')).to_contain_text('Restored from v1')
    with page.expect_download() as old:
        action('download').tap()
    assert old.value.path().read_bytes() == obj
    action('archive').tap()
    action('confirm-archive').tap()
    expect(page.locator('.ml-empty')).to_be_visible()
    page.locator('[data-section=archive]').tap()
    page.locator('.ml-open').tap()
    action('unarchive').tap()
    expect(page.locator('.ml-notice')).to_contain_text('Moved back')
    action('back').tap()
    page.locator('[data-section=all]').tap()
    expect(page.locator('.ml-card')).to_have_count(1)
    gcode = b'; TIME:150\n; filament used [g] = 17\nG90\nM83\nG1 X11 Y12 Z1 E1\nG1 X50 E1\nG1 Y50 E1\nG1 X11 E1\n'
    chooser.set_input_files([file('copy.obj',obj),file('plate.gcode',gcode),file('wrong.stl',b'unreadable')])
    submit.tap()
    expect(page.locator('.ml-form-wrap')).to_contain_text('1 of 3 imported')
    expect(page.locator('.ml-files')).to_contain_text('Already saved')
    page.locator('[data-ml=matched]').last.tap()
    expect(detail).to_contain_text('Est. filament')
    expect(detail).to_contain_text('17 g')
    expect(detail).to_contain_text('3 min')
    action('back').tap()
    expect(page.locator('.ml-card canvas[data-ready=true]')).to_have_count(2)
    action('select').tap()
    action('select-page').tap()
    expect(page.locator('.ml-selection')).to_contain_text('2 selected')
    action('organize').tap()
    page.locator('[name=folder]').fill('Batch / Parts')
    submit.tap()
    expect(page.locator('.ml-notice')).to_contain_text('2 models updated')
    expect(page.locator('.ml-caption span span')).to_have_text(['Parts', 'Parts'])
    step = (b"ISO-10303-21;HEADER;ENDSEC;DATA;#1=CARTESIAN_POINT('',(0.,0.,0.));"
            b"#2=CARTESIAN_POINT('',(20.,5.,12.));ENDSEC;END-ISO-10303-21;")
    chooser.set_input_files(file('frame.stp', step))
    submit.tap()
    expect(page.locator('.mv-hint')).to_contain_text('STEP approximation')
    expect(page.locator('.ml-spec')).to_contain_text('Approx. bounds')
    expect(action('prepare')).to_have_count(0)
    expect(page.locator('.ml-slice-tools')).to_contain_text('STEP is preview only')
    page.locator('[data-camera=expand]').tap()
    expect(page.locator('.mv-full .mv-hint')).to_contain_text('reference points only')
    page.keyboard.press('Escape')
    action('back').tap()
    expect(page.locator('.ml-badge').filter(has_text='STEP · Approx.')).to_have_count(1)
    assert not page.evaluate("()=>JSON.stringify(localStorage).includes('Moteur')")
    assert all('?' not in path and 'fixture' not in path.lower() for _,path in requests)
    assert all(method=='POST' or path=='/api/models' for method,path in requests)


def batch(page, requests):
    # A real browser DataTransfer, across the 24-card page boundary.
    page.set_viewport_size({'width': 1200, 'height': 850})
    action = lambda name: page.locator('[data-ml="'+name+'"]').first
    drop = r"""
    (target,n)=>{
      const data=new DataTransfer();
      for(let i=1;i<=n;i++) {
        const body='v 0 0 0\nv '+i+' 0 0\nv 0 11 0\nf 1 2 3\n';
        data.items.add(new File([body],'Washer '+i+'.obj'));
      }
      for(const type of ['dragover','drop'])
        target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data}));
    }
    """
    submitted = lambda: requests.count(('POST', '/api/models/import'))
    before = submitted()
    page.locator('.ml').evaluate(drop, 51)
    expect(page.locator('.ml-notice')).to_contain_text('up to 50 files')
    page.locator('.ml').evaluate(drop, 25)
    expect(page.locator('.ml-files li')).to_have_count(25)
    assert submitted() == before
    submit = page.locator('.ml-form [type=submit]')
    submit.tap()
    expect(page.locator('.ml-form-wrap')).to_contain_text('25 of 25 imported', timeout=20000)
    assert submitted() == before + 25
    action('back').tap()
    page.locator('.ml-search input').fill('washer')
    expect(page.locator('.ml-count')).to_contain_text('25 models')
    action('select').tap()
    action('select-page').tap()
    expect(page.locator('.ml-selection')).to_contain_text('24 selected')
    action('next').tap()
    expect(page.locator('.ml-open')).to_have_count(1)
    page.locator('.ml-open').tap()
    expect(page.locator('.ml-selection')).to_contain_text('25 selected')
    action('organize').tap()
    page.locator('[name=operation]').select_option('tags')
    page.locator('[name=tags]').fill('hardware, batch')
    submit.tap()
    expect(page.locator('.ml-notice')).to_contain_text('25 models updated')
    action('filters').tap()
    page.locator('[data-choice=tag]').select_option('hardware')
    expect(page.locator('.ml-count')).to_contain_text('25 models')
    action('next').tap()
    expect(page.locator('.ml-card canvas[data-ready=true]')).to_have_count(1)
    action('prev').tap()
    expect(page.locator('.ml-card canvas[data-ready=true]')).to_have_count(24)


def check(browser, origin, storage):
    requests, errors, checks = [], [], []

    def local(route):
        url = route.request.url
        if not url.startswith(origin + '/'):
            errors.append('Unexpected outside request')
            return route.abort()
        if url == origin + '/api/models/changes':
            assert route.request.method == 'GET'
            checks.append(url)
        elif '/api/models' in url:
            requests.append((route.request.method, url.removeprefix(origin)))
        route.continue_()

    def open_page():
        page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True,
                                service_workers='block', reduced_motion='reduce')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(5000)
        page.route('**/*', local)
        page.goto(origin)
        page.locator('[data-do=workshop]').wait_for()
        return page

    page = open_page()
    page.evaluate("localStorage.setItem('pc-shop-production',JSON.stringify({projects:[]}))")
    page.locator('[data-do=workshop]').tap()
    page.locator('[data-page=models] svg').tap()
    expect(page.locator('.scope')).to_have_text('On this computer')
    action = page.locator('.ml-check')
    expect(action).to_have_text('Create library')
    assert requests == [('GET', '/api/models')] and not storage.exists()
    for width, height in [(320, 568), (390, 844), (844, 390), (744, 1133), (1280, 750), (390, 844)]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.locator('.workshop').evaluate('e=>e.scrollWidth <= e.clientWidth + 1'), width
        assert page.locator('.ml').evaluate('e=>e.scrollWidth <= e.clientWidth + 1'), width
        if width in (320, 390, 844):
            assert page.locator('nav > button').evaluate_all("""buttons=>buttons.every(b=>{
              const r=b.getBoundingClientRect();
              return r.width>=44 && r.height>=44 && r.bottom<=innerHeight &&
                b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            })"""), width
    action.tap()
    expect(page.locator('.ml-result')).to_contain_text('Storage check passed')
    assert requests[-2:] == [('POST', '/api/models/check'), ('POST', '/api/models/list')] and storage.is_file()
    expect(action).to_have_text('Check storage')
    expect(page.locator('.ml tbody td:first-of-type')).to_have_text(['0'] * 6)
    assert page.evaluate("localStorage.getItem('pc-shop-production')") == '{"projects":[]}'
    page.locator('.ml summary').tap()
    expect(page.locator('.ml details')).to_contain_text('models.local')
    more = page.locator('.shopMore')
    more.tap()
    expect(page.locator('#shopExtra')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#shopExtra')).to_be_hidden()
    expect(page.locator('.workshop')).to_be_visible()
    for tool in ['history', 'standings', 'service', 'connections', 'backup', 'diagnostics']:
        more.tap()
        page.locator(f'[data-page={tool}]').tap()
        expect(page.locator('#shopExtra')).to_be_hidden()
        expect(page.locator(f'[data-page={tool}]')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('.scope')).to_have_text('Saved in this browser')
    page.locator('#modal [data-do=close]').tap()
    page.close()

    # A clean, unrelated browser profile sees the same host database. Sample
    # data never requests it, even with an owner service behind the preview.
    other = open_page()
    before = list(requests)
    prior_checks = len(checks)
    assert prior_checks > 0
    other.locator('[data-do=preview]').tap()
    other.locator('[data-do=workshop]').tap()
    other.locator('[data-page=models]').tap()
    expect(other.locator('.ml-description')).to_contain_text('8 models · 9 example files')
    expect(other.locator('.ml-check')).to_be_hidden()
    expect(other.locator('.ml-card canvas[data-ready=true]')).to_have_count(8)
    expect(other.locator('.ml-input')).to_have_count(0)
    expect(other.locator('[data-ml=jobs]')).to_have_count(0)
    other.locator('.ml-open').first.tap()
    expect(other.locator('.ml-history button')).to_have_count(2)
    other.locator('[data-version="1"]').tap()
    expect(other.locator('.ml-version-head')).to_contain_text('Previous')
    expect(other.locator('[data-ml=download]')).to_have_count(0)
    expect(other.locator('.ml-slice-tools')).to_have_count(0)
    assert requests == before and len(checks) == prior_checks
    other.locator('#modal [data-do=close]').tap()
    other.locator('[data-do=real]').tap()
    other.locator('[data-do=workshop]').tap()
    other.locator('[data-page=models]').tap()
    expect(other.locator('.ml-result')).to_contain_text('Last checked')
    assert requests == before + [('GET', '/api/models'), ('POST', '/api/models/list')]
    assert other.evaluate("localStorage.getItem('pc-shop-production')") is None

    # Never interpolate private error messages or let retry create a library.
    other.route('**/api/models', lambda r: r.fulfill(status=503, json={'error': 'Private details'}), times=1)
    other.locator('[data-page=models]').tap()
    expect(other.locator('.ml-check')).to_have_text('Try again')
    expect(other.locator('.ml')).not_to_contain_text('Private details')
    other.locator('.ml-check').tap()
    expect(other.locator('.ml-result')).to_contain_text('Last checked')
    assert requests[-2:] == [('GET', '/api/models'), ('POST', '/api/models/list')]
    # A saturated queue is distinct from bad storage. Another tab's
    # import can exceed the regular five-second dashboard polling timeout.
    other.route('**/api/models', lambda r: r.fulfill(status=429, json={}), times=1)
    other.locator('[data-page=models]').tap()
    expect(other.locator('.ml')).to_contain_text('Library busy')

    def slow_status(route):
        time.sleep(5.4)
        route.continue_()

    other.route('**/api/models', slow_status, times=1)
    other.locator('.ml-check').tap(timeout=10000)
    expect(other.locator('.ml-result')).to_contain_text('Last checked', timeout=10000)
    expect(other.locator('.ml')).not_to_contain_text('Library unavailable')
    # A hot SQLite journal gets a specific write-enabled recovery button.
    # The generic unavailable response above never provisions a new library.
    other.route('**/api/models', lambda r: r.fulfill(status=503, json={'needsRecovery': True}), times=1)
    other.locator('[data-page=models]').tap()
    recover = other.locator('[data-ml=recover]')
    expect(recover).to_be_visible()
    recover.tap()
    expect(other.locator('.ml-result')).to_contain_text('Storage check passed')
    assert requests[-2:] == [('POST', '/api/models/recover'), ('POST', '/api/models/list')]
    runner = open_page()
    library(runner, other, requests)
    batch(runner, requests)
    runner.close()
    assert not errors, errors
    other.close()


with sync_playwright() as api:
    for name in sys.argv[1:] or ['chrome']:
        with tempfile.TemporaryDirectory(prefix='Print Circuit Models ') as temp:
            directory = Path(temp) / 'models.local'
            with subprocess.Popen(['node', '--input-type=module', '-e', server, str(directory)],
                                  cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                try:
                    port = int(process.stdout.readline())
                    browser = launch(api, name, None)
                    try:
                        check(browser, 'http://127.0.0.1:' + str(port), directory / 'library.sqlite')
                    finally:
                        browser.close()
                finally:
                    process.stdin.close()
                    process.wait(timeout=10)
                assert process.returncode == 0
        print('Models passed on', name, 'with import, preview, organization, versions, downloads, recovery and isolation.')
