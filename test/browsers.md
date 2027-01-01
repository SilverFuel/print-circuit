# Browser smoke tests

Run these commands from the Print Circuit folder. The test opens `public/index.html` in a fresh, headless browser session with Playwright's offline mode enabled. It blocks HTTP requests from the page and fails if the page attempts any. It uses fictional printers and never starts the server, opens a user's browser profile, or contacts a printer.

Playwright clicks through the three board layouts, all seven standard printer filters, a printer's details, next and previous navigation, an alert, notification settings, the screensaver preview, and the main Workshop tools including Models. Search checks cover `done`, changing filters without losing the query, punctuation in a location, and a transposed letter in a printer name. The separate `workshop.py` test opens all ten Workshop tools.

Run `python -B test/printer-status.py chrome firefox webkit` to check six connected printers with missing job details, separate offline and startup counts, current readings, and screen reconnection across all four views. The check uses only sample data and blocks HTTP requests.

### Models and phone navigation

Run `python -B test/models.py` with Node.js 24 or newer on the path. This integration test starts a temporary loopback server with an empty printer list and no printer transport. It exercises a real disposable SQLite library and two browser profiles. Coverage includes uploads, drag and drop, invalid files, duplicates, thumbnails, 3D controls and focus, expanded STEP warnings, search, bulk edits across pages, conflicting edits, restore, archive, byte-exact downloads, queue delays and recovery. It also checks touch targets, More and Escape, and that sample mode stays isolated. Only the temporary server can receive browser requests. The test folder is removed on exit. Use `python -B test/models.py chrome firefox webkit` to exercise all three engines after the installs below.

Run `python -B test/library.py` for the local dashboard and the private phone app in two temporary browser profiles. This checks all three views from 320 to 1280 pixels wide, long names, dimensions, touch targets, quick edits, nested folder picking, mixed move previews, explicit Unfiled moves, tag removal and slice reuse without a new job. It uses the same isolated HTTPS setup as the phone tests below.

### Slicing and saved profiles

Run `python -B test/slicing.py` or `python -B test/slicing.py chrome firefox webkit`. This uses a disposable owner service, synthetic system presets and a test runner that produces a small fixture archive. It checks profile and printer changes, touch and keyboard controls, cancellation, navigation while work is active, reopening results, both downloads, responsive layouts, unavailable Studio and missing preview data. The test allows requests only to its own loopback server. The [optional real export check](../docs/phase-3.md#verification) is separate.

### Private HTTPS and mobile installation

Run `python -B test/remote.py` for Chrome or `python -B test/remote.py chrome firefox webkit` for all three. Use Node 24 or newer and OpenSSL. The test can also find OpenSSL in Git for Windows. OpenSSL is a test tool. The app needs no extra package.

This test starts a direct host on loopback and a disposable HTTPS proxy that accepts a single fictional name. It creates its own short-lived certificate, library and printer reports. Chromium trusts just the temporary key for worker loading. The other engines use their per-context certificate override only with this private test proxy. No certificate enters a system trust store. No Tailscale process, Studio, account or printer is used.

The test checks host consent, enrollment, remembered-device unlock, the mobile layout, uploads, conflicting edits, profiles, a synthetic slice and layer preview, reconnect, sign-out, revocation and stop. Chrome also verifies the service worker and offline navigation. A browser test cannot verify a physical installation, tailnet policy or a live Serve route. See the [manual checks](../docs/phase-4.md#verify-the-connection) for those.

The same test opens a link from a simulated chat page, then repeats it with the service worker active and with the referring address hidden. The first page must stay a 403 with no scripts, cookies or API calls. Only a deliberate tap on **Open Print Circuit** can open the normal sign-in page. The chat page exists only inside the test browser.

Run `python -B test/reconnect.py chrome firefox webkit` for automatic sign-in. It uses the same isolated HTTPS setup. Chrome also runs with Android phone emulation. Checks cover the two optional pairing choices, a fresh device challenge, expiry, interrupted sign-in and uploads, manual fallback, sign-out, revocation and host restart. No existing device or browser profile is needed.

On a Mac, run `python -B test/restore-access.py chrome firefox webkit` to test the host’s separate restore option. The disposable host quits and reopens with the same local data and a fresh transport. The test covers consent, expired sessions, automatic sign-in with a new challenge and permanent stop. `node --test test/host-restore.test.mjs test/owner-grant-restore.test.mjs` also checks unsafe files, revocation, account changes and occupied ports. The file checks require POSIX permissions.

### Review and handoff

Run `python -B test/printing.py` for Chrome or `python -B test/printing.py chrome firefox webkit` for all three. This uses the disposable HTTPS setup above, fictional printers, an isolated library and a file reader in place of the Studio opener. It checks a mismatched slot, physical confirmations, mobile layouts, a single owner approval, cross-device refresh, offline invalidation, byte-verified downloads, changed responses and host-only reconciliation. No real printer, private route or vendor sign-in is used. The [optional Mac check](../docs/phase-5.md#verification-without-a-printer) uses the installed slicer separately.

### Production and shared Workshop

The booking checks cover repeat counts and filters before and after inspection and release, comparing recorded and planned costs, unpriced rolls, short stock, an explicit switch to a different roll and replacement holds. The diagnostics checks in `test/diagnostics.py` cover live filters, delayed job reports, missed pings on connected printers, hidden entries and monitoring off. Filtering must make no diagnostic requests.

Use `python -B test/production.py chrome firefox webkit` and `python -B test/production-workshop.py chrome firefox webkit`. Both use the private fixtures above. The first enrolls a phone, creates a ten-piece booking from a library version, checks the printed roll code, approves and hands off to a file reader, inspects six accepted pieces and records a fix. It then reslices four, confirms fresh approval and verifies ten credited across two inspections. The second keeps two host tabs open through a conflicting price edit, both backup paths, comparison, plate replacement, cancellation and a manually handled H2C plate. Both also run with Chrome alone when no argument is given.

The production browser test also checks **Models → Repeat job** on both screens, including a pending handoff, the **Can repeat** filter, a fresh booking, and the need for new approval. Run `node --test test/production*.test.mjs` for independent reservation, accounting, reporting, storage and handoff checks. The [production guide](../docs/phase-6.md#verification) maps the ten acceptance cases. The Mac package test uses native WebKit and a private temporary home to confirm opt-in, an empty schedule and empty insights.

## Run locally

With Python, Playwright, and Google Chrome installed, run the default test.

```powershell
python -B test/browsers.py
```

Choose one or more installed browsers by name. Each requested browser runs separately. The command exits with a failure if any requested browser is missing, fails to launch, or fails a check.

```powershell
python -B test/browsers.py chrome edge
python -B test/browsers.py brave vivaldi opera opera-gx yandex
```

The first command uses Playwright's Chrome and Edge channels. The second looks for Windows executables in the usual per-user and Program Files locations. For a nonstandard installation or another Chromium-based browser, pass the path to its browser executable. Use a browser you trust. Only the first command is needed to test Chrome and Edge.

```powershell
python -B test/browsers.py --executable "custom=D:\Browsers\Example\Application\browser.exe"
```

Replace the example path with the actual installation path. You can repeat `--executable` or combine it with named targets. Chromium-based browsers vary in their support for headless Playwright control. A launch failure means the dashboard tests did not run for that target.

## Run the Playwright engines in CI

On a Windows runner, use the same Python environment for setup and testing. The setup commands need internet access. The smoke test itself runs offline and installs nothing.

```powershell
python -m pip install playwright==1.61.0
python -m playwright install chromium firefox webkit
python -B test/browsers.py chromium firefox webkit
```

In a CI matrix, install and pass just the engine selected for each job. On Linux, use `python -m playwright install --with-deps chromium firefox webkit` for runners that need the system libraries.

`chromium`, `firefox`, and `webkit` select the browser builds provided by Playwright. The Firefox target requires Playwright's Firefox build. WebKit provides engine coverage, while testing on an actual iPad or Mac is still needed to verify Safari and native touch behavior. The test reports the browser version for each passing target.
