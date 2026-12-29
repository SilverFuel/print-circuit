# Browser smoke tests

Run these commands from the Print Circuit folder. The test opens `public/index.html` in a fresh, headless browser session with Playwright's offline mode enabled. It blocks HTTP requests from the page and fails if the page attempts any. It uses fictional printers and never starts the server, opens a user's browser profile, or contacts a printer.

Playwright clicks through the three board layouts, all six printer filters, a printer's details, next and previous navigation, an alert, notification settings, the screensaver preview, and all six Workshop tabs. Search checks cover `done`, changing filters without losing the query, punctuation in a location, and a transposed letter in a printer name.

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
