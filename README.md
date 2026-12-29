# Print Circuit

Which printer finishes first? Is anything paused? Where’s the one that needs filament?

Print Circuit puts your Bambu Lab printers on one screen. Open it in a browser, give each printer a name and a location, and arrange them the way they sit in your room.

## Get started on Windows

You’ll need a Windows PC with [Node.js LTS for Windows (64-bit)](https://nodejs.org/en/download) and [Bambu Studio](https://bambulab.com/en/download/studio). Use the default install folders. Make sure you can see your printers in Studio and the PC is on the same private network as the printers.

1. [Download Print Circuit for Windows](https://github.com/SilverFuel/print-circuit/archive/refs/heads/main.zip) or choose **Code → Download ZIP** above.
2. Right-click the ZIP file and select **Extract All**.
3. Open the extracted folder and double-click **Start Print Circuit.cmd**. It handles setup and opens the board in your default browser.

Use the same file each time, or make a desktop shortcut to it. Keep the folder together. You can leave Bambu Handy connected. Print Circuit only listens to your printers.

**Just looking?** Open `public/index.html` from the extracted folder to try the board with sample data, no server or printers needed.

![Print Circuit in wall view with sample jobs, a paused printer and the next finish](docs/preview.png)

The preview uses sample printers. On your PC, the app uses model pictures from your Bambu Studio installation when available.

## Make it yours

- **Settings** lets you rename printers, add locations and uncheck printers you don’t want monitored. **Save changes** keeps these preferences in your browser and leaves Studio unchanged.
- **Arrange** lets you drag printers or tap one to pick a numbered position. Select **Done** to finish. **My order** restores your layout after sorting.
- Switch between **Grid view**, **List view** and **Wall view**. Search by printer, model, location or job.
- Select **Next finish** for the earliest current estimate, or open any printer for progress, temperatures, layers and AMS readings.

Green means printing. The line under **Printing** matches the progress bar below. Yellow means preparing or paused. A paused print pulses slowly, and a red line moves around any printer that needs attention. Red means failed. When a print finishes, the badge pulses twice and stays checkered.

Red strips scroll alerts at the top and bottom. Pause them to read a message or choose **Attention** to see affected printers. For desktop notifications, select the bell on the PC, choose **Enable alerts** and keep a tab open. Print Circuit groups new pauses, failures and blocking errors, limits repeats and stays quiet for routine finishes.

## Put it on a TV or iPad

Sharing starts off. Use a trusted private network because the local HTTP link is unencrypted. Paired screens can see printer names, locations, jobs and status. They can’t control printers or change monitoring settings.

1. On the PC, select **Open on another screen → Start sharing**.
2. Open the displayed address on the other screen and enter the single-use six-digit code within two minutes. Use **New code** for another screen.
3. Choose **Stop sharing** to disconnect all screens.

Unused pairing closes after two minutes. A paired session keeps monitoring alive after you close the PC tab.

**OLED TV?** In **Wall view**, the board shifts one pixel per minute and dims after five quiet minutes. A moving status display starts after 15 minutes by default, even during a print. Input, alerts, job changes and lost connections wake the board. **TV and OLED settings** lets you preview, adjust or disable the screensaver. Keep your TV’s own protection enabled.

## Common questions

**Where’s the start file?**

Open the folder Windows created when you chose **Extract All**. You may need to open one more folder inside it. If Windows hides file extensions, look for **Start Print Circuit**. The first launch builds the app on your PC. If it asks for Node.js, install the Windows x64 LTS version in its default folder and try again.

**Do I need LAN Only mode?**

You can keep Bambu Cloud and Handy enabled if your printer and firmware allow local updates in cloud mode. Print Circuit verifies each printer’s certificate and listens locally. Access codes stay out of the browser. Use Studio or Handy for controls.

**Why does a connected printer say “Job unknown”?**

Some models, including the P1P and A2L, send only changes. Print Circuit never requests a full report, so a print already underway may take time to appear. Missing data doesn’t mean idle.

**What if a printer is missing?**

Check power and network access. Restart Print Circuit after adding printers in Studio. For **Not found**, try **Settings → Local IP**. A generic printer picture just means Studio’s model artwork was unavailable.

**How do I stop monitoring?**

**Settings → Stop** stops listening and disconnects shared screens immediately. Without sharing, the launcher closes about a minute after the last PC tab closes.

<details>
<summary>Developer setup, checks and project files</summary>

### Run from source

The Windows launcher uses the 64-bit .NET Framework 4.x C# compiler and Node.js 24 or newer. Run `node launcher/build.mjs` to build `Printroom.exe` and copy available model images from Studio. Add `--rebuild` to replace the launcher. No npm install is needed.

The launcher waits for the first local browser tab to apply saved printer preferences before discovery.

1. For manual startup, run `node server.mjs`, open [the local board](http://127.0.0.1:49731/) and select **Start monitoring**. Use `node server.mjs --monitor` for immediate discovery before browser preferences load.
2. Press Ctrl+C to stop the server.

### Checks

```powershell
node --test test/*.test.mjs
python -B test/layout.py
python -B test/motion.py
```

Node tests run offline. The optional layout check uses sample data and requires Python, Playwright for Python and installed Chrome.

### Project files

| Path | Purpose |
| --- | --- |
| `studio.mjs`, `lan.mjs` | Studio inventory, discovery and verified connections |
| `monitor.mjs`, `telemetry.mjs` | Connection state and printer reports |
| `server.mjs` | Local dashboard and screen pairing |
| `public/` | Dashboard in `app.js`, preview in `sample.js`, plus `order.js`, `alerts.js`, `oled.js` and `motion.js` |
| `public/` styles | Responsive layout in `style.css`, `board.css` and `motion.css` |
| `launcher/`, `test/` | Windows launcher source and verification scripts |

</details>
