"""Local browser regression. This fixture never starts Studio or a printer."""
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

from playwright.sync_api import expect, sync_playwright
from browsers import launch

root = Path(__file__).resolve().parents[1]
server = """
import {join} from 'node:path';
import {createApp} from './server.mjs';
import {Monitor} from './monitor.mjs';
import {modelStatus} from './models.mjs';
import {catalogOperation} from './catalog.mjs';
import {fixtureInstallation,fixtureRun,tetra,code} from './test/slice-fixture.mjs';
const folder=process.argv[1], dir=join(folder,'models.local');
const installation=fixtureInstallation(folder);
modelStatus(dir,true);
catalogOperation(dir,'import',{name:'Stand.obj'},tetra);
catalogOperation(dir,'import',{name:'Plate.gcode'},code);
const room={rows:[],ca:'',warning:'No printers'};
const app=createApp(new Monitor(room,{}),0,false,()=>room,dir,{installation,run:fixtureRun});
console.log(await app.listen());
process.stdin.once('end',()=>app.close());
process.stdin.resume();
"""


def check(browser, origin):
    errors, calls = [], []

    def local(route):
        url = route.request.url
        if not url.startswith(origin + '/'):
            errors.append('Unexpected outside request')
            return route.abort()
        if url == origin + '/api/models/changes':
            assert route.request.method == 'GET'
        elif '/api/models/' in url:
            calls.append(url.split('/')[-1])
            assert route.request.method == 'POST' and '?' not in url
        route.continue_()

    page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True,
                            service_workers='block', reduced_motion='reduce')
    page.set_default_timeout(6500)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', local)
    page.goto(origin)
    ml = lambda key: page.locator('[data-ml="' + key + '"]').first
    sl = lambda key: page.locator('[data-sl="' + key + '"]').first
    field = lambda key: page.locator('.sl [name="' + key + '"]')
    tabs = page.locator('[data-page=models]')
    notice = page.locator('.ml-notice')

    def responsive():
        for width, height in [(320, 568), (844, 390), (760, 940), (1280, 845), (390, 844)]:
            page.set_viewport_size(dict(width=width, height=height))
            assert page.locator('dialog.workshop').evaluate('el=>el.scrollWidth <= el.clientWidth + 1'), width
            assert page.locator('.ml').evaluate('el=>el.scrollWidth <= el.clientWidth + 1'), width

    page.locator('[data-do=workshop]').tap()
    tabs.tap()
    page.locator('.ml-open').filter(has_text='Plate').tap()
    expect(ml('prepare')).to_have_count(0)
    expect(page.locator('.ml-slice-tools')).to_contain_text('already contains toolpaths')
    ml('back').tap()
    ml('jobs').tap()
    expect(page.locator('.sl-empty')).to_contain_text('No slices yet')
    assert 'slice-config' not in calls
    sl('back').tap()
    page.locator('.ml-open').filter(has_text='Stand').tap()
    ml('prepare').tap()
    expect(sl('start')).to_be_enabled()
    expect(page.locator('.sl-measure')).to_contain_text('24 × 12 × 8')
    responsive()
    expect(sl('placement')).to_contain_text('1 copy')
    sl('placement').tap()
    field('scale').fill('150')
    field('rotateX').fill('90')
    expect(page.locator('.sl-measure')).to_contain_text('36 × 12 × 18')
    field('scale').fill('')
    expect(page.locator('.sl-measure')).to_contain_text('Check scale')
    field('scale').fill('150')
    expect(page.locator('.sl-measure')).to_contain_text('36 × 12 × 18')
    expect(page.locator('.sl-profile label>span')).to_contain_text('Edited')
    sl('version-jobs').tap()
    expect(page.locator('.sl-empty')).to_be_visible()
    sl('back').tap()
    expect(field('scale')).to_have_value('150')
    expect(sl('start')).to_be_enabled()
    field('machine').select_option('Bambu Lab P1S 0.6 nozzle')
    expect(field('process').locator('option')).to_have_count(1)
    field('printer').select_option('Bambu Lab H2C')
    expect(field('machine')).to_have_value('Bambu Lab H2C 0.4 nozzle')
    field('printer').select_option('Bambu Lab P1S')
    expect(field('process').locator('option')).to_have_count(2)
    field('filament').select_option(label='Sample PETG')
    expect(field('plate')).to_have_value('High Temp Plate')
    field('process').select_option('0.12mm Fine')
    expect(field('walls')).to_have_value('3')
    field('infill').fill('25')
    field('infill').press('Enter')
    field('copies').fill('2')
    field('support').select_option('tree')
    sl('editor').tap()
    expect(field('profileName')).to_be_focused()
    label = 'PLA <tag> & "Mould"'
    field('profileName').fill(label)
    sl('save').tap()
    expect(notice).to_contain_text(label)
    assert not page.locator('.sl tag').count()
    sl('editor').tap()
    field('profileName').fill('Smooth shell')
    sl('start').tap()
    expect(notice).to_contain_text('profile editor')
    assert calls.count('slice-save') == 1 and 'slice-queue' not in calls
    sl('update').tap()
    expect(notice).to_contain_text('Smooth shell')
    field('profile').select_option('')
    expect(field('scale')).to_have_value('100')
    field('profile').select_option(label='Smooth shell')
    expect(field('scale')).to_have_value('150')
    expect(field('support')).to_have_value('tree')
    expect(field('plate')).to_have_value('High Temp Plate')
    sl('start').tap()
    expect(sl('cancel')).to_be_visible()
    sl('cancel').tap()
    expect(page.locator('.sl-state')).to_have_text('Cancelled')
    expect(sl('project')).to_have_count(0)
    sl('reuse').tap()
    expect(field('copies')).to_have_value('2')
    expect(sl('start')).to_be_enabled()
    sl('start').tap()
    expect(sl('cancel')).to_be_visible()
    page.locator('#modal [data-do=close]').tap()
    page.locator('[data-do=workshop]').tap()
    tabs.tap()
    ml('jobs').tap()
    expect(page.locator('.sl-row')).to_have_count(2)
    expect(sl('job')).to_contain_text('Completed', timeout=10000)
    responsive()
    sl('job').tap()
    expect(page.locator('.sl-stats')).to_contain_text('7 min 20 s')
    expect(page.locator('.sl-stats')).to_contain_text('5.25 g')
    expect(page.locator('.sl-spec')).to_contain_text('25%')
    expect(page.locator('.sv-number')).to_have_value('3')
    responsive()
    page.locator('[data-sv=prev]').tap()
    expect(page.locator('.sv-number')).to_have_value('2')
    page.locator('[data-sv=single]').tap()
    expect(page.locator('[data-sv=single]')).to_have_attribute('aria-pressed', 'true')
    page.locator('[data-camera=expand]').tap()
    expect(page.locator('.mv-full')).to_be_visible()
    assert page.locator('.mv-window').bounding_box()['height'] > 440
    page.keyboard.press('Escape')
    expect(page.locator('.mv-full')).to_have_count(0)
    expect(page.locator('.sv-number')).to_have_value('2')
    paths = {}
    for mode in ['project', 'gcode']:
        with page.expect_download() as event:
            sl(mode).tap()
        assert event.value.suggested_filename.startswith('Print-Circuit-v1-')
        paths[mode] = event.value.path()
    with zipfile.ZipFile(paths['project']) as archive:
        assert archive.read('Metadata/plate_1.gcode') == paths['gcode'].read_bytes()
    sl('back').tap()
    sl('manage').tap()
    sl('profile').tap()
    expect(field('infill')).to_have_value('25')
    sl('editor').tap()
    sl('remove').tap()
    sl('delete').tap()
    expect(notice).to_contain_text('Profile deleted')
    assert page.evaluate("location.hash === '' && !JSON.stringify(localStorage).includes('Smooth shell')")
    sl('back').tap()
    sl('job').tap()
    expect(page.locator('.sl-spec')).to_contain_text('25%')
    expect(page.locator('.sv-number')).to_have_value('3')
    sl('source').tap()
    expect(ml('prepare')).to_be_visible()
    page.route('**/api/models/preview', lambda r: r.fulfill(status=404, json={'error': 'Missing preview'}), times=1)
    ml('prepare').tap()
    expect(sl('start')).to_be_disabled()
    expect(page.locator('.ml-stage')).to_contain_text('Rebuild')
    sl('back').tap()
    def small_bed(route):
        response = route.fetch()
        config = response.json()
        config['selected']['size'] = [20, 20, 20]
        route.fulfill(response=response, json=config)

    page.route('**/api/models/slice-config', small_bed, times=1)
    ml('prepare').tap()
    expect(page.locator('.sl-measure')).to_contain_text('Check size')
    sl('start').tap()
    expect(field('scale')).to_be_visible()
    field('scale').fill('75')
    expect(page.locator('.sl-measure')).to_contain_text('18 × 9 × 6')
    sl('editor').tap()
    field('profileName').fill('Small block')
    sl('save').tap()
    expect(notice).to_contain_text('Small block')
    sl('back').tap()

    def missing_studio(route):
        response = route.fetch()
        route.fulfill(json={'available': False, 'message': 'Install Bambu Studio locally',
                            'profiles': response.json()['profiles']})

    page.route('**/api/models/slice-config', missing_studio, times=1)
    ml('prepare').tap()
    expect(page.locator('.sl-empty')).to_contain_text('Install Bambu Studio')
    expect(sl('start')).to_have_count(0)
    page.locator('.sl-offline summary').tap()
    expect(page.locator('.sl-offline')).to_contain_text('Small block')
    expect(page.locator('.sl-offline')).to_contain_text('75%')
    sl('offline-remove').tap()
    sl('offline-keep').tap()
    sl('offline-remove').tap()
    sl('offline-delete').tap()
    expect(notice).to_contain_text('Profile deleted')
    assert not errors, errors
    assert calls.count('slice-queue') == 2
    page.close()


with sync_playwright() as api:
    for name in sys.argv[1:] or ['chrome']:
        with tempfile.TemporaryDirectory(prefix='Print Circuit slicing ') as temp:
            with subprocess.Popen(['node', '--input-type=module', '-e', server, temp],
                                  cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                try:
                    port = int(process.stdout.readline())
                    browser = launch(api, name, None)
                    try:
                        check(browser, 'http://127.0.0.1:' + str(port))
                    finally:
                        browser.close()
                finally:
                    process.stdin.close()
                    process.wait(timeout=12)
                assert process.returncode == 0
        print('Background slicing passed on', name, 'with isolated, synthetic Studio results.')
