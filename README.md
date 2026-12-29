# Print Circuit

See which Bambu Lab printer finishes next and which one needs a hand. Give each printer a name and a location, then arrange them the way they sit in your room.

## Get started on Windows

You’ll need a Windows PC with [Node.js LTS for Windows (64-bit)](https://nodejs.org/en/download) and [Bambu Studio](https://bambulab.com/en/download/studio). Use the default install folders. Make sure you can see your printers in Studio and the PC is on the same private network as the printers.

1. [Download Print Circuit for Windows](https://github.com/SilverFuel/print-circuit/archive/refs/heads/main.zip) or choose **Code → Download ZIP** above.
2. Right-click the ZIP file and select **Extract All**.
3. Open the extracted folder and double-click **Start Print Circuit.cmd**. It handles setup and opens the board in your default browser.

Use the same file each time, or make a desktop shortcut to it. Keep the folder together. You can leave Bambu Handy connected. Print Circuit only listens to your printers.

**Just looking?** Open `public/index.html` from the extracted folder to try the board with sample data, no server or printers needed. If you already have the board open on your PC, choose **Settings → Sample preview**. Choose **Exit preview** to return to your printers.

![Print Circuit in wall view with sample jobs, a paused printer and the next finish](docs/preview.png)

The preview uses made-up jobs. On your PC, the app uses printer pictures from Bambu Studio when available.

## Make it yours

- **Settings** lets you rename printers, add locations and uncheck printers you don’t want monitored. **Save changes** keeps these preferences in your browser and leaves Studio unchanged.
- **Arrange** lets you drag printers or tap one to pick a numbered position. Select **Done** to finish. **My order** restores your layout after sorting.
- Switch between **Grid view**, **List view** and **Wall view**. Search by name, model, location, job, material or status. Try “done,” “stuck” or “offline.” Search also handles common typos.
- **Next finish** opens that printer. Select the arrow beside it to see the full finish order. Open any printer for progress, temperatures, layers and AMS readings.
- **Leaderboard** shows the highest and lowest recorded success rates. Select it to see how many jobs each score is based on and find the failure log.

Green means printing. Yellow calls out a pause. Red means failure or an active error. When a print finishes, the badge pulses twice and stays checkered. A printer notice stays separate from the job. You can see the job name and the reason it stopped together. The line below the flag shows whether the printer is connected.

## Pick your alerts

1. Select the **bell**. Mute a printer, turn everything off, or choose failures, pauses, errors and other notices. You can hide either scrolling strip and switch off the animated outline.
2. Select **×** on a strip to dismiss the current alerts without a pop-up. To dismiss one, select **Alerts** and then **Dismiss** next to that printer. The card still shows the real job status. A new problem can alert you again.
3. For desktop alerts, choose **Enable desktop alerts** on the PC, pick the types you want and leave the dashboard open. Print Circuit groups new problems, limits repeats and stays quiet for routine finishes.

Try the sample to see the difference. **Luna** is paused, **Neptune** has a blocked nozzle, and **Carbon** has finished.

## Open the Workshop

Select the toolbox on your PC. You can try all six tools with sample data first.

| Tool | What you can do |
| --- | --- |
| Plan | Choose a sliced G-code or 3MF file, set copies and a due date, and see where the jobs fit. Check that the slice matches the printer before starting in Studio. Track pickup, inspect parts, and put rejects back in the plan. |
| Filament | Add rolls or import a Spoolman JSON export. Link a roll to a slot or follow a reported RFID tag across slots with matching material. Record usage or weigh the roll to update stock. |
| Costs | Enter your own rates for material, electricity, machine time, labor, packaging and failed prints. Add a sale price to estimate profit. |
| History | Look back at jobs the board saw and export them to CSV. Open a printer on the board for the last hour of temperature and humidity readings. |
| Leaderboard | Compare success rates and time online. Select a printer to see which jobs failed, when and why. Export results to CSV. Only runs tracked through a finish or failure count toward the score. |
| Service | See total hours and when the meter was last read. Set reminders by date or printing hours, log the work and export a service record. |

These records stay in this browser on this PC. Sample records stay separate. Clearing site data removes your records. Other screens only get the dashboard. The planner reads estimates locally and never uploads a file or starts a print.

### Fix a warning

Open the printer. Each issue has its own help link. When there's no specific repair guide, the link opens Bambu's code lookup or Wiki. On an H2C with a dirty nozzle camera, the link goes to the [cleaning steps on page 168](https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf#page=168).

After doing the work, select **Log care**. You'll get one checkered flag per issue. Use **Undo** for a mistake. Logging care leaves the printer warning and leaderboard score alone. You can review care in **Service**. Want to learn more? Visit [Bambu Lab Academy](https://bambulab.com/en/support/academy).

### Shop for filament

Open **Workshop → Filament** or **Settings** and choose your store region. In the U.S., **Shop PLA** offers [Polymaker](https://shop.polymaker.com/collections/pla-filament), [ELEGOO](https://us.elegoo.com/collections/pla-filament) and [Bambu Lab](https://us.store.bambulab.com/collections/pla). These are direct store links.

Choose **Shopping rewards** to sign in at Bambu. Use the same account and region at checkout. **My referrals** opens Bambu's printer referral page. Print Circuit never asks for your Bambu password or reads your orders.

### Support Print Circuit (optional)

Print Circuit's creator may earn a Bambu gift card if you use this [U.S. printer referral](https://us.store.bambulab.com/referral/3dprinter?ref=UNJY5ULTWGZY&skr=yes) to buy an eligible printer. It gives no extra discount and doesn't apply to filament. You can also [visit the store without a referral](https://us.store.bambulab.com/) or [read Bambu's rules](https://us.store.bambulab.com/policy/pages/referral-policy).

### Do hours still count when the board is closed?

Yes, when your printer sends its own total. Print Circuit saves that number and catches up the next time it arrives. Some printers report it rarely. A dash means the number hasn’t arrived. Check the date next to the reading. You can also enter the total from your printer’s screen. Time spent watching the board is never added to the meter.

For example, if you last serviced a printer at 300 hours and set a 200-hour interval, the next service is at 500 hours. At 455 hours, you have 45 hours left. Updating the meter won’t restart the interval.

Under **Service → Add schedule**, check the guide for your model. Some tasks depend on the calendar, material or a printer prompt. Print Circuit leaves the interval to you when the guide gives no fixed hours. For example, the [H2C manual](https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf#page=158) lists monthly care for the motion system. The optional 30-day reminder approximates a month.

## Put it on a TV or iPad

Sharing starts off. Use a trusted private network because the local HTTP link is unencrypted. Paired screens can see printer names, locations, jobs and status. They can’t control printers or change monitoring settings.

1. On the PC, select **Open on another screen → Start sharing**.
2. Open the displayed address on the other screen and enter the single-use six-digit code within two minutes. Use **New code** for another screen.
3. Choose **Stop sharing** to disconnect all screens.

Unused pairing closes after two minutes. A paired session keeps monitoring alive after you close the PC tab.

**OLED TV?** In **Wall view**, the board shifts one pixel per minute and dims after five quiet minutes. A moving status display starts after 15 minutes by default, even during a print. Input, alerts, job changes and lost connections wake the board. Use the moon icon to preview, adjust or disable the screensaver. Use full screen and keep your TV’s own protection enabled. The board can’t move browser controls or guarantee against burn-in.

## Common questions

**Where’s the start file?**

Open the folder Windows created when you chose **Extract All**. You may need to open one more folder inside it. If Windows hides file extensions, look for **Start Print Circuit**. The first launch builds the app on your PC. If it asks for Node.js, install the Windows x64 LTS version in its default folder and try again.

**Do I need LAN Only mode?**

You can keep Bambu Cloud and Handy enabled if your printer and firmware allow local updates in cloud mode. Print Circuit verifies each printer’s certificate and listens locally. Access codes stay out of the browser. Use Studio or Handy for controls.

**Why does a connected printer say “Job unknown”?**

Some models, including the P1P and A2L, send only changes. Print Circuit never requests a full report, so a print already underway may take time to appear. Missing data doesn’t mean idle.

**Why are some readings blank?**

Print Circuit only shows what the printer sends. A missing AMS weight, tag or sensor is left blank. Fan levels show the reported setting on a 0–15 scale. A roll you assign shows your last recorded weight. The inventory never guesses how much filament a job used.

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
Get-ChildItem test/*.py | ForEach-Object { python -B $_.FullName }
```

Node tests run offline. The browser checks use sample data and require Python, Playwright for Python and installed Chrome. GitHub checks Chrome, Edge, Firefox and WebKit on pushes and pull requests. See [browser checks](test/browsers.md) for other targets and what they cover.

### Project files

| Path | Purpose |
| --- | --- |
| `studio.mjs`, `lan.mjs` | Studio inventory, discovery and verified connections |
| `monitor.mjs`, `telemetry.mjs` | Connection state and printer reports |
| `server.mjs` | Local dashboard and screen pairing |
| `public/` | Dashboard in `app.js`, preview in `sample.js`, plus `order.js`, `alerts.js`, `notices.js`, `oled.js` and `motion.js` |
| `public/` styles | Responsive layout in `style.css`, `board.css` and `motion.css` |
| Workshop | `public/workshop.js` handles navigation and local storage. Planner, supplies, care and records each have a script and stylesheet. `help.js` and `store.js` hold external links. |
| `launcher/`, `test/` | Windows launcher source and verification scripts |

</details>

Print Circuit is an independent project. It has no affiliation with Bambu Lab.
