# Print Circuit

See which Bambu Lab printer finishes next and which one needs a hand. Give each printer a name and a location, then arrange them the way they sit in your room.

**Free for personal, noncommercial use.** Businesses and organizations need a paid license before use. [Request a quote from Chamferworks](https://chamferworks.com/#faq) or [read the short license](LICENSE.md). Keep your paid invoice. There are no activation keys or license check-ins.

## Get started

Node.js is included on Mac and Windows. The dashboard opens in your default browser.

### Mac · Apple Silicon and Intel

1. [Download Print Circuit for Mac](https://github.com/SilverFuel/print-circuit/releases/latest/download/PrintCircuit-Mac.zip). Both chip types use the same file. You need macOS 13.5 or newer.
2. Double-click the ZIP if your browser hasn't unpacked it. Double-click **Print Circuit**. You can keep the app in Applications.
3. If macOS asks for **Local Network** access, allow it so Print Circuit can find your printers.

**First launch** — This build has a local signature only. It has no Apple Developer ID or notarization, so macOS may block it. If you trust the source, verified the download and macOS says it can't verify the developer, try opening the app once. Then go to **System Settings → Privacy & Security → Open Anyway** and confirm. Stop if macOS reports damage or malware. See [Apple’s guide to opening downloaded apps](https://support.apple.com/en-us/102445).

Click the Dock icon to open the board again. **Quit Print Circuit** disconnects shared screens and closes the private address. If you selected **Restore private access when Print Circuit opens**, the Mac will check the same account and address when you open the app again. **Stop private access** turns off restore and forgets trusted devices.

To open the Mac app for the library without starting printer monitoring, quit the app and run `open "/Applications/Print Circuit.app" --args --library-only`. This applies to that launch only. Opening the app normally keeps the usual monitoring behavior.

### Windows · 64-bit

1. [Download PrintCircuit.exe](https://github.com/SilverFuel/print-circuit/releases/latest/download/PrintCircuit.exe).
2. Double-click **PrintCircuit.exe**. The board opens in your default browser.

Keep the file wherever you like and double-click it again next time.

### Connect your printers

Use a Mac or Windows PC on the same private network as your printers. Print Circuit reads the printers saved in [Bambu Studio](https://bambulab.com/en/download/studio) on that computer. On Mac, keep Bambu Studio in Applications. If the list is empty, open each printer in Studio’s **Device** tab and select **Check again** in Print Circuit. You can leave Bambu Handy connected.

**Leave Bambu Studio open and Local IP blank.** Print Circuit tries saved addresses first. If any printers are missing, it asks nearby Bambu printers to identify themselves. They can reply directly even when Studio has the usual port. Print Circuit also listens for printers that announce themselves. Once it connects, it saves the verified address on this computer.

The search sends no printer IDs or access codes. Print Circuit connects only to printers on your Studio list. It never sends print commands or asks for a full status report.

**Just looking?** Choose **Try the sample room** on the welcome screen or **Settings → Sample preview** on the board. **Exit preview** takes you back to your printers.

![Print Circuit in wall view with sample jobs, a paused printer and the next finish](docs/preview.png)

The preview uses made-up jobs. The live board uses printer pictures from Bambu Studio when available.

## Make it yours

- **Settings** lets you rename printers, add locations and uncheck printers you don’t want monitored. Choose **Save changes**. Print Circuit remembers which printers to hide on this computer, even if you switch browsers. Names, locations and fixed addresses stay in your browser. Studio stays unchanged.
- **Arrange** lets you drag printers or tap one to pick a numbered position. Select **Done** to finish. **My order** restores your layout after sorting.
- **Auto** fits the printers to your screen. On short screens, it trades photos for compact rows. Choose **Grid**, **List** or **Wall** for a different view. Tap **All printers** to fit the board again.
- **On a tablet**, use the blue menu to filter printers. Tap the trophy for the leaderboard or the arrow beside **Next finish** for the full list. On shared screens, shop records stay on the main computer.
- Search by name, model, location, job, material or status. Try “done,” “stuck,” “job unknown” or “offline.” Search also handles common typos.
- **Next finish** highlights the first printer due to finish in green. Select any name in the finish order to see the job, or use the arrow to see all estimates.
- **Leaderboard** shows up to ten printers ranked by success rate. Select the row for the full standings, job counts and failure log. A printer gets its first score after the board sees a job run and finish or fail.

Green means printing. Yellow means paused. A failed job has a red bar that flashes briefly every five seconds. A gold, checkered bar marks a finished print. A printer notice stays separate from the job. Tap the warning for Bambu help, or tap the rest of the card for job details and connection status.

**How hot is the nozzle?** Open a printing card to compare its temperature with the printer’s target and the range reported for the active AMS slot. The dot shows the measured temperature, the green band shows the range and the white line marks the target. With no range, the board compares only to the target. “Near target” means within 3°C. These are display cues. The app never changes the temperature.

The average uses distinct readings seen in this tab over the last five minutes of printing with the same job, tool, filament and target. It needs at least two readings. A reading more than 90 seconds old is marked as old. The live board checks the local monitor about every three seconds. Charts save points at least 30 seconds apart.

## Pick your alerts

1. Select the **bell**. Mute a printer, turn everything off, or choose failures, pauses, errors and other notices. You can hide either scrolling strip and switch off the animated outline.
2. Select **×** on a strip to dismiss the current alerts without a pop-up. To dismiss one, select **Alerts** and then **Dismiss** next to that printer. The card still shows the real job status. A new problem can alert you again.
3. For desktop alerts, choose **Enable desktop alerts** on your computer, pick the types you want and leave the dashboard open. Print Circuit groups new problems, limits repeats and stays quiet for routine finishes.

Try the sample to see the difference. **Luna** is paused, **Neptune** has a blocked nozzle, and **Carbon** has finished.

## Open the Workshop

Select **Workshop** on your computer. You can try all ten tools with sample data first. On a small screen, the bottom bar puts Plan, Models, Filament and Costs within reach. Select **More** for the other six tools. Paired displays still get only the dashboard.

| Tool | What you can do |
| --- | --- |
| Plan | Choose a sliced file, set quantities and a deadline, reserve a roll and see what fits. **Open production** links verified library slices to the shared schedule. |
| Models | Import, organize and restore designs. Save slicing profiles, run Bambu Studio locally and inspect the exported layers. The sample library stays separate. |
| Filament | Add rolls or import Spoolman JSON. Link a roll to a slot or a reported RFID tag. Weigh it, check reservations or print a QR label. Scan or paste the short code into Find rolls in the same inventory. |
| Costs | Price a single job or save a multi-part project with quantities, hardware, labor, machine time and electricity. Projects recheck shortages and prices when opened. Missing or mixed-currency roll prices leave the total pending. |
| History | Export observed prints to CSV. Keep a print passport, revisit a production run and mark a fix confirmed when it works. |
| Leaderboard | Compare success rates and time online. Select a printer to see which jobs failed, when and why. Export results to CSV. Only runs tracked through a finish or failure count toward the score. |
| Service | Check the meter and its date, schedule and log maintenance, or record calibrations by printer, nozzle and roll. |
| Connections | Expand a printer for recent connections, retries, reports and confirmed address changes. A discovery reply alone cannot confirm a move. |
| Backup | Protect browser records, download a portable copy or find the folder for a complete production backup. |
| Diagnostics | Run one check, see what was fixed and review anything that still needs you. |

### Build your model library

1. Open **Workshop → Models** on the computer running Print Circuit. You can do this before connecting a printer. Choose **Create library** once. In the sample room you can explore eight fictional designs without opening the real library.
2. Choose **Import** or drop up to 50 files onto the library. Review the selection, enter an optional folder such as `Tools/Jigs`, then confirm. Each file can be up to 64 MiB. If an identical original already exists, the result links to its saved version.
3. Open a card. Drag to orbit, pinch or scroll to zoom, and use two fingers or Shift-drag to pan. Choose a view angle, fit the model or expand the preview. If the file includes several supported plates, pick one to inspect its paths and any estimates recorded by the slicer.
4. Choose the pencil to edit a model and go straight back to your results. Add a category, tags, a folder, notes or a preferred setup. Use the star for favorites. **Select → Organize** lets you add or remove tags, change a category or update favorites for up to 100 models across pages.
5. Choose **New version** to keep a changed file with the same model. Select an earlier entry in **Version history** to preview or download its exact original. **Restore as new version** adds a copy to the history. **Archive model** moves all versions out of the active library. **Unarchive** brings them back.

Supported formats are STL, 3MF, STEP or STP, OBJ, G-code and G-code.3MF. STL and OBJ previews assume millimeters. **STEP previews are approximate** and may show only edges or reference points for complex parts. G-code previews are approximate paths. They never execute a machine instruction. Review the source in your CAD program or slicer before relying on dimensions or estimates.

### Find a model or repeat a job

Open **Workshop → Models** on the computer or **Models** on an enrolled phone.

- Use the three view buttons beside search. **Grid** shows thumbnails and sizes. **List** fits more models on screen. **Large previews** shows full names, original filenames, folders and tags. Check the version number before choosing a file.
- **Folders** shows the number of models in each folder, including subfolders. Search checks older filenames and version notes too. Choose **Filters** on a computer or **Sort & filter** on a phone to find models missing a preview, category or tags. Tap a filter above the results to remove it.
- To move models, choose **Select**, pick the models and choose **Move**. Browse the folders, type a new path or select **Unfiled**. Review the destination and the number that will move before confirming. **Open folder** goes to the result. Originals, versions and jobs stay together. Models already there keep their existing modification dates. If someone edited a selected model in the meantime, refresh and select again.
- For a missing preview, open the model on the host computer and choose **Build preview** or **Rebuild preview**. This keeps the original file and version history.
- With shared production enabled, **Can repeat** shows models with an eligible passed plate. **Needs a step** explains what to check on the others. Counts include every page of your current search and exclude archived models. Select the same filter again to clear it.
- Choose **Repeat job** to review a plate. Check the model, quantity, roll, printer, time and rates. **Review booking** checks the cost and schedule on the host. Only confirming **Reserve run** holds stock and time. Every P1S repeat needs fresh owner approval and final confirmation in Studio. H2C stays manual.
- If the button is missing, open **View job** or **Job history**. Check for a newer slice, pending handoff or rejected parts. Earlier jobs stay with their original version. For a saved slice without a job, use **View slice → Use settings** to prepare another slice.

### Slice a model locally

Use a build that includes [Phase 3](docs/phase-3.md) on the computer with Bambu Studio installed. The public release links may point to an earlier build. Leave the computer awake with a signed-in desktop session.

1. In the local owner dashboard, open **Workshop → Models** and select a version of an STL, OBJ or unsliced mesh 3MF. Choose **Prepare slice**. For STEP or an already sliced file, add a mesh exported from CAD as a new version.
2. Choose an installed printer preset, nozzle, filament, build plate and process. Set layer height, infill, walls, supports, rotation, scale and copies. Use **Save** beside **Saved profile** to reuse the setup. The preset selects a machine type for slicing. It never connects to a device.
3. Choose **Start slicing**. You can close the browser while the queue runs. Keep Print Circuit open. Return to **Models → Slices** for progress, cancellation, profiles and completed results.
4. Open a completed slice. Move the layer slider or enter a layer number. Choose **Single layer** or **Cumulative**. Check the warnings, time and filament estimates. Download **G-code.3MF** or **G-code** for local review. Verify the export in Studio before use.

Each job produces one plate with a single filament. Studio gets a new mesh and factory presets. Colors and embedded project settings are excluded. H2C exports can carry tool-selection warnings. The sample room never opens Studio or the real queue.

### Review a plate for printing

In a [Phase 5 build](docs/phase-5.md), open **Workshop → Models → Slices** or **Slices** on your enrolled phone. A gold checkered **Completed** badge means slicing finished. When the previous slice is comparable, the result also shows the difference in estimated time and filament.

1. Choose **Review for print**. Pick the actual printer and AMS slot. The host checks the plate, nozzle, status, alerts and roll. Verify the physical setup and read each confirmation. **Approve handoff** authorizes one file action.
2. On the host, open the same result and select **Review handoff** within five minutes. Choose **Open in Bambu Studio** on a supported Mac or **Download approved plate**. Recheck the actual device and AMS mapping in Studio. **Only you can start the print in Studio.**
3. If a transfer is interrupted, check Studio, downloads and the printer queue before [releasing the duplicate hold](docs/phase-5.md#duplicate-prevention-and-recovery). There is no automatic retry.

The reviewed path requires a compatible single-material P1S slice and fresh reports from a standard AMS. H2C, unresolved tools and warning cases stay on manual export. Ordinary G-code and G-code.3MF downloads carry no approval or duplicate protection. Print Circuit stays listen-only.

### Plan and inspect production

Use a [Phase 6 build](docs/phase-6.md) on the computer with your models. Sharing production is optional. The sample room and paired displays cannot access your records.

1. In the owner browser with your existing Workshop, save a **Backup** and create the model library if needed. Open **Workshop → Plan → Open production → Review browser records**. Check the counts and rolls. **Enable shared production** copies orders, rolls, passports, calibrations, projects and rate presets to this host. It preserves the original browser copy.
2. Open a completed slice and choose **Plan production**. Pick the matching roll and printer, check the prep and turnaround times, add a material allowance, then review the price and reserve. An enrolled phone can do this under **Slices**. A reservation holds stock and time. It never starts a printer.
3. For a single-material P1S plate, [review the handoff](#review-a-plate-for-printing) for this run and confirm the print in Studio. **H2C stays manual in Studio.** Choose **Record start** only after checking the physical printer.
4. After cooling and unloading, enter accepted and rejected quantities, actual grams and minutes. Explain any rejects. **Save inspection** deducts usage once, releases the hold and adds a passport. A completion report alone never credits parts.
5. Open **Production → Insights** to compare yield, waste, time and costs. Reconcile the handoff on the host before repeating. A partial result offers a new slice for the rejected quantity. Every P1S repeat needs fresh approval.

### Check stock and price before booking

- **Stock** shows what is free after other reservations, how much this booking needs and how many complete plates fit at the selected allowance. A short roll shows the missing grams. If another matching roll can cover the plate, check its brand and color before choosing it. Print Circuit keeps the current roll until you switch. It never combines remnants.
- **Plate estimate** and **Per piece** use the slice, selected roll price and cost rates. The extra stock stays on hold and adds no cost. Zero rates exclude the related expense. If filament pricing is missing or in a different currency, the total stays **Unpriced** and the subtotal excludes filament.
- **Repeat job** compares the estimate with the recorded cost of the same passed plate. For a retry, the combined estimate includes the last attempt and the new plate for rejected pieces. It is a two-attempt estimate. **Production → Insights** shows recorded results for the entire batch.

### Protect your models

Open **Storage and backup → Check storage** to test a temporary write and read. The test leaves no sample file. It checks the storage path without validating every design. Another local browser on this computer can see the same saved library.

The library lives in `models.local` inside the [Print Circuit data folder](#where-are-the-addresses-saved). It includes original models, saved profiles, completed slices, any outstanding handoffs and, after opt-in, the shared Workshop and production history. Reconcile outstanding handoffs and close their Studio documents before backup or restore. Keep the entire `handoffs` folder with the library. Storage totals cover only the original files. **Workshop → Backup** still protects this browser’s records separately. To back up the library, quit Print Circuit and copy the whole `models.local` folder to private storage. For a restore, keep a separate copy of the current folder, put the saved folder back while the app is stopped, then reopen Models and check the totals.

Files chosen in Plan stay separate. Models is available on the local owner dashboard and, if you opt in, on your [private phone app](#use-print-circuit-on-your-phone). Shared displays have no library access. Print submission remains disabled. See the [model library guide](docs/phase-2.md) for file limits, recovery, version behavior and privacy, and the [Phase 1 notes](docs/phase-1.md) for the original architecture and feasibility checks.

### Check Print Circuit

1. On the computer running Print Circuit, choose **Diagnostics** from Workshop, Settings or the first printer setup screen.
2. Select **Run check**. Print Circuit checks the browser, saved Workshop records, spool calculations, local service, Studio files, stored addresses, discovery and connections. You can leave Bambu Studio open.
3. Read the summary. **Fixed** means a check recovered. Leave the panel open while printers reconnect and it will confirm when the whole group is back. For other issues, follow the first highlighted step and choose **Run again**.
4. In **Printer network**, use **Offline**, **Connecting** or **Job unknown** to see what needs attention. **Job unknown** means the connection works and the job state is missing or delayed. **Recent drops** and **Ping loss** can overlap. These filters read the existing results and start no tests.
5. Select a printer to see its last report, a scheduled retry if available and up to 16 connection events, newest first. Failed attempts and older events that cannot be classified don’t count as disconnects. A drop can show the last Wi-Fi reading from that connection if it arrived within 90 seconds.

Signal strength comes from normal printer reports. A value closer to zero is stronger. **Last** marks an older reading or a previous connection. Wired printers and printers without a reading have no signal score.

Only **Run check** starts a packet test. It sends five ordinary pings to each visible printer whose address this session has verified, up to four printers at once. Tests run at most once every 30 seconds while monitoring is on. Results show the time of the test and stay in memory. A printer can ignore pings and still report normally. Compare repeated loss with disconnect times and your router’s log. The network details stay on the owner dashboard.

The browser draws the dashboard and keeps local records. The host reads Studio’s printer list, listens for printer reports and stores shared production after opt-in. Shared edits require the running host. A printer can connect before its first full reading arrives.

The check can reload missing Workshop tools, pick up newly available Studio files, retry pending address or connection-history saves, and retry interrupted connections. It leaves monitoring off if you stopped it. It never resets Workshop data, changes network settings or sends print commands. In the sample room, the browser checks run for real and the service, printers and repairs are examples.

### Try the spool station

1. Open **Workshop → Filament → Spool station**. In the sample room, tap a roll and move the slider. Sample changes stay separate from your inventory.
2. For your own inventory, choose a roll or enter its printed PC- label. A scanner that types the code and presses Enter also works. You can pair a sticker’s tag ID locally to look up a roll again.
3. Enter the scale reading and empty spool weight in grams. Use 0 for the empty spool only when the scale already subtracts it. A 765 g reading with a 185 g spool leaves 580 g of filament.
4. Choose **Save weight** to correct stock, then **Undo** if needed. The station protects reservations and keeps the AMS estimate separate from your measurement.

The station works without extra hardware. It does not connect directly to a SpoolBuddy, read or write NFC tags, or read a scale over USB.

### Reserve a roll and record usage

1. In **Plan → New order**, choose a single-roll job and enter the weight per copy. An optional G-code or 3MF file can fill in estimates. A 350 g roll with 200 g reserved has 150 g available. For a 180 g job, **Find another roll** offers only matching material with enough free stock. Verify the grade, color and slice yourself. Leave multi-material jobs unassigned and track each roll separately.
2. Start the job in your slicer. Plan keeps its selected file in the browser. Print Circuit never starts a print or changes printer settings. The planner can match the same file and plate using a local fingerprint for files up to 64 MiB when supported. A name match alone is a hint.
3. Record each copy’s result in Plan. Enter actual grams only if known. For a failed 200 g job that used 24 g, enter 24. Leaving usage blank releases the reservation without deducting weight. Weigh the roll later in Filament to correct unknown usage. Reprinting requires stock for a new attempt. Avoid entering the same usage again in Filament.

### Move or protect Workshop records

1. Before you clear site data or change browsers, choose **Backup → Download backup**. Keep the JSON file private. It includes job names, notes and costs. Sample records stay separate.
2. In the destination browser, close other Print Circuit tabs and download a backup of any existing work. Choose the saved file in **Backup** and check the counts.
3. Choose **Replace Workshop records** to replace that browser’s records. Printer access codes, addresses, connection history and recent sensor charts are excluded. The original slice files stay on your computer.

After opt-in, **Download portable Workshop copy** includes the latest six shared sections and this browser’s other records. A portable copy omits production runs and their reservations. **Replace Workshop records** still affects only the browser. Use the [complete folder backup](docs/phase-6.md#backup-and-recovery) for shared recovery.

### Fix a warning

Open the printer. Each issue has its own help link. When there's no specific repair guide, the link opens Bambu's code lookup or Wiki. On an H2C with a dirty nozzle camera, the link goes to the [cleaning steps on page 168](https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf#page=168).

After doing the work, select **Log care**. You'll get one checkered flag per issue. Use **Undo** for a mistake. Logging care leaves the printer warning and leaderboard score alone. You can review care in **Service**. Want to learn more? Visit [Bambu Lab Academy](https://bambulab.com/en/support/academy).

### Shop for filament

When you add a roll, enter the price you paid. **Filament** compares repeat buys of the same brand, material and color by price per kilo. Beat your lowest price and a checkered flag marks your personal best. Tap the total to see the math.

Savings use the first matching price on file. Higher prices reduce the total. Each currency stays separate. Rolls with no price, brand or currency are skipped. Editing or removing a roll updates the comparison. This uses your records only. Print Circuit can't see purchases made in a store.

**PLA deals** and **PETG deals** open SpoolHound in a new tab. Use the [price index](https://spoolhound.com/filament-price-index) to see typical prices. The [Chamferworks shop](https://chamferworks.com/shop/) is separate. These links don't earn Print Circuit a commission.

Open **Workshop → Filament** or **Settings** and choose your store region. In the U.S., **Shop PLA** offers [Polymaker](https://shop.polymaker.com/collections/pla-filament), [ELEGOO](https://us.elegoo.com/collections/pla-filament) and [Bambu Lab](https://us.store.bambulab.com/collections/pla). These are direct store links.

Choose **Shopping rewards** to sign in at Bambu. Use the same account and region at checkout. **My referrals** opens Bambu's printer referral page. Print Circuit never asks for your Bambu password or reads your orders.

### Support Print Circuit (optional)

Print Circuit's creator may earn a Bambu gift card if you use this [U.S. printer referral](https://us.store.bambulab.com/referral/3dprinter?ref=UNJY5ULTWGZY&skr=yes) to buy an eligible printer. It gives no extra discount and doesn't apply to filament. You can also [visit the store without a referral](https://us.store.bambulab.com/) or [read Bambu's rules](https://us.store.bambulab.com/policy/pages/referral-policy).

### Do hours still count when the board is closed?

Yes, when your printer sends its own total. Print Circuit saves that number and catches up the next time it arrives. Some printers report it rarely. A dash means the number hasn’t arrived. Check the date next to the reading. You can also enter the total from your printer’s screen. Time spent watching the board is never added to the meter.

For example, if you last serviced a printer at 300 hours and set a 200-hour interval, the next service is at 500 hours. At 455 hours, you have 45 hours left. Updating the meter won’t restart the interval.

Under **Service → Add schedule**, check the guide for your model. Some tasks depend on the calendar, material or a printer prompt. Print Circuit leaves the interval to you when the guide gives no fixed hours. For example, the [H2C manual](https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf#page=158) lists monthly care for the motion system. The optional 30-day reminder approximates a month.

## Use Print Circuit on your phone

Private access starts **off**. Keep Print Circuit running on the computer with your models and Bambu Studio. Use the same personal Tailscale account on that computer and your phone. Shared screens use a separate pairing process.

1. On the host, choose **Settings → Private access → Check Tailscale**. The first printer setup screen also has a **Private access** button. Check the account, address and free HTTPS port.
2. Before starting, restrict that TCP port on this host to your account in Tailscale. Check for any broader ACLs or grants. Print Circuit cannot check your policy. Review the [privacy and HTTPS requirements](docs/phase-4.md#before-you-start) and confirm the restriction. On a Mac, you can also choose **Restore private access when Print Circuit opens** for up to 30 days. Then choose **Start private access**.
3. With Tailscale connected, scan the address on the host. If a link opens a page with **Open Print Circuit**, tap that button. You can also use **Copy address** on the host and paste it into your browser’s address bar. In Safari on iPhone, use **Share → Add to Home Screen**. In Chrome on Android, use **⋮ → Add to Home screen → Install**. Open the installed app before pairing.
4. On the host, choose **Create code**. Enter the single-use code in the app within five minutes. Use a separate code for each phone or computer.
5. On a personal device, you can select **Remember this device** to sign in again without a code. Also select **Reconnect automatically** if you want the app to sign in when you open it. Anyone who can open that browser could access your library. Leave both boxes clear on a shared device.

Open **Models** for the same private originals, versions, favorites, folders and tags. **Slices** shows the host’s profiles, queue and results. You can [review a plate and approve its handoff](#review-a-plate-for-printing) on your phone. Opening, downloading the approved copy and releasing it stay on the host. After setup on the host, **Slices → Production** opens the shared schedule, run history and insights. You can reserve, inspect and plan repeats on the phone. **Fleet** shows read-only printer reports. Automatic observations and display preferences stay in the originating browser.

Closing a browser tab keeps private access running. **Revoke all** signs out and forgets every device while leaving the address available. **Stop private access** also closes the address and turns off restore. The [phone guide](docs/phase-4.md) covers reconnection, recovery and limits.

## Put it on a TV or iPad

Sharing starts off. Use a trusted private network because the local HTTP link is unencrypted. Paired screens can see printer names, locations, jobs and status. They can’t control printers or change monitoring settings.

1. On your Mac or PC, select **Open on another screen → Start sharing**.
2. Open the displayed address on the other screen and enter the single-use six-digit code within two minutes. Use **New code** for another screen.
3. Choose **Stop sharing** to disconnect all screens.

Unused pairing closes after two minutes. A paired session keeps monitoring alive after you close the main tab.

**OLED TV?** In **Auto** and **Wall**, the board shifts one pixel per minute and dims after five quiet minutes. A moving status display starts after 15 minutes by default, even during a print. Input, alerts, job changes and lost connections wake the board. Use the moon icon to preview, adjust or disable the screensaver. Use full screen and keep your TV’s own protection enabled. The board can’t move browser controls or guarantee against burn-in.

## Common questions

**I downloaded a ZIP. Where's the app?**

Open **PrintCircuit-Mac.zip** on Mac or **PrintCircuit.exe** on Windows. If you see folders called `public` and `launcher`, you downloaded the source code. [Choose the app for your computer](#get-started).

**Why does Windows say “Unknown publisher”?**

The app is unsigned. Download it from the [official releases](https://github.com/SilverFuel/print-circuit/releases) and check the SHA-256 there if you want to verify your copy. If your PC requires signed apps, ask your administrator.

**How do I update it?**

Stop private access and screen sharing. Wait for any slices to finish. On Mac, quit Print Circuit from the Dock. On Windows, close all board tabs and wait a minute for the old copy to finish. Download and open the new file. Use the same computer and browser profile to keep your local records. The runtime and licenses are inside the Mac app or under `%LOCALAPPDATA%\Print Circuit` on Windows.

**Do I need LAN Only mode?**

You can keep Bambu Cloud and Handy enabled if your printer and firmware allow local updates in cloud mode. Print Circuit verifies each printer’s certificate and listens locally. Access codes stay out of the browser. Use Studio or Handy for controls.

**What’s the difference between “Connected — Job Unknown” and “Offline”?**

- **Connected — Job Unknown** means Print Circuit is connected to the printer and is waiting for current job details. The printer may already be printing. Some models send only changes, so each computer may learn about the same job at a different time.
- **Offline** means Print Circuit can’t reach the printer. Check the printer’s power and network connection.
- **Reconnecting** means the screen lost touch with Print Circuit. It will try again automatically.

Choose **Job unknown** or **Offline** to see only those printers. The dashboard listens for updates and never asks a printer for a full report.

**Why are some readings blank?**

Print Circuit only shows what the printer sends. A missing AMS weight, tag or sensor is left blank. Fan levels show the reported setting on a 0–15 scale. A roll you assign shows your last recorded weight. The inventory never guesses how much filament a job used.

**What if a printer is missing?**

Restart Print Circuit after adding printers in Studio. A generic printer picture just means Studio’s model artwork was unavailable.

**I see “Offline” or a busy port.**

Click the **connected count** at the top of the board or open **Settings → Connection check**. Leave Studio running. The check updates while you watch and lists missing printers first.

The line under the connected count shows how the current connections were made. **Saved IPs** used an address Print Circuit remembered. **Rediscovered** used a direct network reply or a printer announcement. Click the count for a breakdown of **other** connections, including Bambu Studio and fixed addresses. Each connected printer counts once, even if it replies many times. Hidden, disconnected and still-connecting printers don’t count toward these totals.

- **No address yet** means Print Circuit hasn’t found a usable address. Zero direct replies means no valid direct answers reached the app. Some printers only send announcements.
- **Printer unreachable** or **Connection timed out** means the app tried an address. Check the network and any fixed address in Settings.
- **Identity check failed** means the printer’s certificate could not be verified. **Access refused** means the printer rejected the login. Check the printer in Studio.
- **Connected** means the printer accepted the connection. A job name or temperature can arrive later.

Choose **Copy report** to share the results. It includes models, connection states and message counts since monitoring started. Repeat replies count separately. It leaves out printer names, addresses, serial numbers, access codes and job details. Nothing is uploaded. Paired screens don’t have this option.

**How do I check the network?**

1. Leave Studio open. Check that the printer has power and shares this computer’s network. Print Circuit retries automatically.
2. If access is denied on Mac, check [System Settings → Privacy & Security → Local Network](https://support.apple.com/guide/mac-help/mchla4f49138/mac). Allow Print Circuit if listed.
3. Check that your Wi-Fi lets devices talk to each other. Guest networks can block discovery. Some printers only announce themselves. If those announcements can’t get through and Studio has no saved address, Print Circuit can’t find that printer yet.

### Where are the addresses saved?

Print Circuit remembers the last verified automatic address and printer name in `addresses.local.json` under `~/Library/Application Support/Print Circuit` on Mac or `%LOCALAPPDATA%\Print Circuit` on Windows. This file stays on the computer and contains no access codes. Hiding a printer removes its automatic address. Uncheck returned printers under **Settings → Save changes**.

The same folder holds `visibility.local.json`. It contains only printer ID hashes and show or hide choices. When upgrading, open Print Circuit in your usual browser once to import hidden printers. To bring one back, check its box in **Settings** and choose **Save changes**. A printer that stops responding stays visible until you choose to hide it.

`connections.local.json` keeps up to 16 connection events per printer under the same hashed IDs. It stores timestamps, retry counts, sources and standard descriptions. It excludes IP addresses, printer names, raw errors and job data. Live report times are periodically saved, so a sudden shutdown may lose the latest few minutes of those timestamps.

Fixed addresses take priority. Otherwise Print Circuit tries the last address it verified, then Studio’s saved address if available. It checks the printer’s certificate before sending its access code and waits for a successful connection before remembering the address. It never edits Studio’s files.

**Local IP** shows automatic addresses in faint text. Typing an address fixes it in that browser. If you used **Use found IPs** in 0.2.1, your fixed addresses still work. To let Print Circuit follow a changed address, clear that field and save.

If the card says **Connected — Job Unknown**, leave the address as it is. The printer is connected.

**How do I stop monitoring?**

**Settings → Stop** stops searching, stops listening and disconnects shared screens immediately. Phone access has a separate stop button in **Settings → Private access**. Once both types of sharing are off and slicing has finished, the launcher closes about a minute after the last local tab closes.

<details>
<summary>Developer setup, checks and project files</summary>

### Run from source

On Windows, extract the source ZIP, install [Node.js LTS for Windows x64](https://nodejs.org/en/download) in the default folder and double-click **Start Print Circuit.cmd**. Open `public/index.html` directly to try the sample without Node.js.

The Windows launcher uses the 64-bit .NET Framework 4.x C# compiler and Node.js 24 or newer. Run `node launcher/build.mjs` to build `Printroom.exe` and copy available model images from Studio. Add `--rebuild` to replace the launcher. No npm install is needed.

The launcher waits for the first local browser tab to apply saved printer preferences before discovery.

1. For manual startup, run `node server.mjs`, open [the local board](http://127.0.0.1:49731/) and select **Start monitoring**. Use `node server.mjs --monitor` for immediate discovery before browser preferences load.
2. Press Ctrl+C to stop the server.

### Build the Mac download

On a Mac with Xcode command line tools, run `bash launcher/macos/build.sh`. It checks both [official Node.js archives](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt), builds a universal Swift launcher and packages the shared files listed in `launcher/files.txt`. The output is `dist/PrintCircuit-Mac.zip`. Its ad hoc signature checks the bundle's integrity only.

Run `python3 test/macos/package.py "$(uname -m)"` to test the ZIP with an isolated home folder and native WebKit. GitHub tests the very same ZIP on Apple Silicon and Intel. To run from source on a Mac with Node.js 24, run `node server.mjs` in the project directory and open the local address it prints. Keep private exclusions for the packaged Mac app in `~/Library/Application Support/Print Circuit/retired.json`.

### Build the Windows download

Run `./launcher/package.ps1` in PowerShell on Windows. It verifies the [official Node.js archive](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt), then embeds the x64 runtime, its notices, the app license and an explicit list of dashboard files in `dist/PrintCircuit.exe`. Studio data and artwork stay out of the download. To build offline, pass `-Archive` with the path to the same official ZIP.

Run `./test/package.ps1` to check startup and cache repair with a temporary profile, no system Node path and no printer connections. If you maintain a local `retired.json` exclusion list, copy it into `%LOCALAPPDATA%\Print Circuit` before switching from source to the Windows app. Keep that file private.

### Checks

```powershell
node --test test/*.test.mjs
Get-ChildItem test/*.py | ForEach-Object { python -B $_.FullName }
```

Node tests run offline. The browser checks use sample data and require Python, Playwright for Python and installed Chrome. The Models, slicing and phone tests use isolated Node servers on loopback. The phone, print review and cross-device production tests use OpenSSL for ephemeral certificates, simulated printer reports and isolated owner sessions. These fixtures need no Studio or Tailscale installation. The [optional Studio check](docs/phase-3.md#verification) exercises the actual local slicer. GitHub checks Chrome, Edge, Firefox and WebKit on pushes and pull requests. See [browser checks](test/browsers.md) for other targets and what they cover.

### Project files

| Path | Purpose |
| --- | --- |
| `studio.mjs`, `lan.mjs`, `addresses.mjs` | Studio inventory, discovery, verified connections and remembered addresses |
| `monitor.mjs`, `connections.mjs`, `ping.mjs`, `telemetry.mjs` | Connection history, local packet checks and printer reports |
| `server.mjs` | Local dashboard, screen pairing and host lifetime |
| `remote-access.mjs`, `tailscale.mjs`, `serve-parent.mjs` | Local owner setup, private HTTPS preflight and foreground process supervision |
| `mobile-gateway.mjs`, `owner-auth.mjs`, `owner-devices.mjs`, `owner-restore.mjs` | Private access, sessions, device enrollment, revocation and optional Mac restart |
| `public/remote.*`, `public/access-qr.js`, `public/mobile*`, `public/owner-device.js`, `public/model-sync.js` | Host controls, offline QR rendering, installable owner app and cross-device refresh |
| `models.mjs`, `catalog.mjs`, `model-service.mjs`, `model-worker.mjs`, `model-activity.mjs` | Private SQLite originals, catalog, owner checks, background work and read-only job summaries |
| `model-import.mjs`, `model-geometry.mjs`, `model-3mf.mjs`, `model-step.mjs`, `model-gcode.mjs` | File readers, preview geometry and thumbnail generation |
| `slice-*.mjs`, `model-queue.mjs` | Local presets, mesh preparation, bounded background workers, Studio subprocess, result checks and private slicing store |
| `public/slicing.*`, `public/slice-viewer.*` | Profile controls, queue, results and interactive layer inspection |
| `print-archive.mjs`, `print-checks.mjs`, `print-service.mjs` | Plate verification, compatibility and one-use owner approval |
| `print-ledger.mjs`, `print-handoff.mjs`, `public/print-review.*` | Duplicate holds, interactive Studio handoff and owner review |
| `production-*.mjs` | Shared Workshop validation and storage, run transitions, scheduling, stock, cost and approval links |
| `public/production.*`, `public/production-insights.*` | Booking, inspection, history, repeat runs and analytics on desktop and phone |
| `public/models.js`, `public/models.css`, `public/model-*.js` | Library UI, search, interactive viewer and isolated sample collection |
| `public/` | Dashboard in `app.js`, preview in `sample.js`, plus `order.js`, `alerts.js`, `notices.js`, `oled.js` and `motion.js` |
| `public/` styles | Responsive layout in `style.css`, `board.css` and `motion.css` |
| Workshop | `public/workshop.js` handles navigation, local storage and the shared owner view. Planner, supplies, care and records each have a script and stylesheet. `help.js` and `store.js` hold external links. |
| `launcher/`, `test/` | Mac and Windows launchers, build tools and checks |

</details>

Print Circuit is made by [Chamferworks](https://chamferworks.com/). It is an independent project with no affiliation with Bambu Lab.
