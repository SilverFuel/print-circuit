"""Optional local CLI feasibility check. Accept no input files or user profiles.

Only uses a generated cube and Bambu Studio's bundled system presets. All
artifacts are disposable. A successful export says nothing about print safety.
"""
import hashlib
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import tempfile
import zipfile

app = Path('/Applications/BambuStudio.app/Contents')
studio = app / 'MacOS/BambuStudio'
profiles = app / 'Resources/profiles/BBL'


def cube():
    vertices = [(8*x, 8*y, 8*z) for z in range(2) for y in range(2) for x in range(2)]
    data = bytearray(struct.pack('<80sI', b'Print Circuit test cube', 12))
    for a, b, c, d in [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4),
                       (2, 6, 7, 3), (1, 3, 7, 5), (0, 4, 6, 2)]:
        for i, j, k in [(a, b, c), (a, c, d)]:
            data.extend(struct.pack('<12fH', 0, 0, 0, *vertices[i], *vertices[j], *vertices[k], 0))
    return data


def preset(kind, name):
    # The CLI expects full settings. Resolve the stock inheritance/includes
    # for just the two fixtures, without creating or editing any user preset.
    folder = profiles / kind
    path = folder / (name + '.json')
    assert path.resolve().parent == folder.resolve()
    child = json.loads(path.read_bytes())
    result = preset(kind, child.pop('inherits')) if 'inherits' in child else {}
    for part in child.pop('include', []):
        result.update(preset(kind, part))
    result.update(child)
    return result


def probe(folder, source, model):
    folder.mkdir()
    settings = folder / 'config'
    settings.mkdir()
    machine = preset('machine', 'Bambu Lab ' + model + ' 0.4 nozzle')
    process = preset('process', machine['default_print_profile'])
    filament = preset('filament', machine['default_filament_profile'][0])
    machine['printer_settings_id'] = machine['name']
    process['print_settings_id'] = process['name']
    filament['filament_settings_id'] = [filament['name']]
    for name, values in [('machine', machine), ('process', process), ('filament', filament)]:
        (folder / (name + '.json')).write_text(json.dumps(values))

    args = [studio, '--datadir', settings, '--outputdir', folder, '--debug', '3',
            '--load-settings', 'machine.json;process.json', '--load-filaments', 'filament.json',
            '--check-preset', '--arrange', '1', '--slice', '0', '--mstpp', '20',
            '--export-3mf', 'cube.3mf', source]
    run = subprocess.run(args, cwd=folder, capture_output=True, timeout=45,
                         env=dict(HOME=str(folder), CFFIXED_USER_HOME=str(folder),
                                  TMPDIR=str(folder), PATH='/usr/bin:/bin'))
    assert run.returncode == 0, (model, 'Studio exit', run.returncode)
    report = json.loads((folder / 'result.json').read_bytes())
    assert report['return_code'] == 0 and len(report['sliced_plates']) == 1
    plate = report['sliced_plates'][0]
    assert plate['triangle_count'] == 12 and plate['total_predication'] > 0
    with zipfile.ZipFile(folder / 'cube.3mf') as archive:
        assert archive.testzip() is None
        config = json.loads(archive.read('Metadata/project_settings.config'))
        assert config['printer_model'] == 'Bambu Lab ' + model
        assert config['printer_settings_id'] == machine['name']
        assert config['print_settings_id'] == process['name']
        assert config['filament_settings_id'] == [filament['name']]
        assert float(config['layer_height']) == .2
        assert archive.read('Metadata/plate_1.png').startswith(b'\x89PNG\r\n\x1a\n')
        gcode = archive.read('Metadata/plate_1.gcode')
        assert re.search(rb'^G1 X.* E', gcode, re.MULTILINE)
        print(model, len(gcode), 'G-code bytes, thumbnail and target metadata verified')

    # Do not discard errors just because the app returned success.
    errors = [line for line in (run.stdout + run.stderr).splitlines() if b'[error]' in line]
    for line in errors:
        match = re.search(rb'Invalid T command \((T\d+)\)', line)
        assert match and model == 'H2C', (model, 'unexpected CLI diagnostic')
        command = match[1].decode('ascii')
        assert command in ('T1001', 'T65535', 'T65279')
        templates = machine['machine_start_gcode'] + '\n' + machine['machine_end_gcode']
        assert re.search('^' + command + r'\b', templates, re.MULTILINE)
        print(model, 'review required: processor flagged', command, 'from the stock preset')


if __name__ == '__main__':
    print('Bambu Studio', plistlib.loads((app / 'Info.plist').read_bytes())['CFBundleShortVersionString'])
    with tempfile.TemporaryDirectory(prefix='Print Circuit CLI ') as temp:
        root = Path(temp)
        stl = root / 'cube.stl'
        stl.write_bytes(cube())
        before = hashlib.sha256(stl.read_bytes()).digest()
        for target in ('P1S', 'H2C'):
            probe(root / target, stl, target)
            assert hashlib.sha256(stl.read_bytes()).digest() == before
    print('STL unchanged. Temporary exports removed. No printer or AMS tested.')
