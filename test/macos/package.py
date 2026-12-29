"""Exercise the exact universal download on each native Mac runner."""
from pathlib import Path
import os
import platform
import plistlib
import select
import socket
import subprocess
import sys
import tempfile
import time

root = Path(__file__).resolve().parents[2]
os.chdir(root)
arch = platform.machine()
assert arch == sys.argv[1], (arch, sys.argv[1])
print("Testing macOS", platform.mac_ver()[0], arch, flush=True)


def run(*args, **kwargs):
    subprocess.run(args, check=True, timeout=150, **kwargs)


def stopped():
    for _ in range(50):
        with socket.socket() as sock:
            sock.settimeout(0.3)
            if sock.connect_ex(('127.0.0.1', 49731)) != 0:
                return
        time.sleep(0.1)
    raise RuntimeError('Local port still occupied')


with tempfile.TemporaryDirectory(prefix="Print Circuit – Mac ") as temp:
    folder = Path(temp)
    run('ditto', '-x', '-k', 'dist/PrintCircuit-Mac.zip', folder)
    app = folder / 'Print Circuit.app'
    contents = app / 'Contents'
    info = plistlib.loads((contents / 'Info.plist').read_bytes())
    assert info['NSLocalNetworkUsageDescription'] and info['LSMinimumSystemVersion'] == '13.5'
    run('codesign', '--verify', '--deep', '--strict', '--all-architectures', app)
    node = contents / 'MacOS/node'
    launcher = contents / 'MacOS' / info['CFBundleExecutable']
    for executable in (node, launcher):
        run('lipo', executable, '-verify_arch', 'arm64', 'x86_64')
        assert os.access(executable, os.X_OK)
    resources = contents / 'Resources'
    assert (resources / info['CFBundleIconFile']).stat().st_size > 1000
    assert 'Node.js' in (resources / 'NODE-LICENSE.txt').read_text()
    files = set(Path('launcher/files.txt').read_text().splitlines())
    payload = resources / 'app'
    assert {str(f.relative_to(payload)) for f in payload.rglob('*') if f.is_file()} == files
    for name in files:
        assert (payload / name).read_bytes() == Path(name).read_bytes(), name

    # Hide Homebrew, setup-node and the actual user's home.
    env = dict(HOME=temp, TMPDIR=temp, PATH='/usr/bin:/bin:/usr/sbin:/sbin')
    actual = subprocess.check_output([node, '-p', 'process.arch+" "+process.version'], env=env, text=True).strip()
    assert actual == ('arm64' if arch == 'arm64' else 'x64') + ' v24.24.0', actual
    print("Bundled Node", actual, flush=True)
    run(node, '--test', '--test-reporter=spec', *sorted(Path('test').glob('*.test.mjs')), env=env)
    stopped()
    for launch in range(2):
        with subprocess.Popen([launcher, '--self-test'], cwd=folder, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
            try:
                assert select.select([process.stdout], [], [], 40)[0], 'Launcher timeout'
                assert process.stdout.readline() == b'READY\n', 'No startup signal'
                if launch == 0:
                    run('xcrun', 'swift', 'test/mac-browser.swift')
            finally:
                process.stdin.close()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    raise
            assert process.returncode == 0, process.returncode
        stopped()
    # Neither startup nor shutdown may change the signed app bundle.
    run('codesign', '--verify', '--deep', '--strict', '--all-architectures', app)
    print('First start, WebKit, Quit and relaunch passed on', arch)
