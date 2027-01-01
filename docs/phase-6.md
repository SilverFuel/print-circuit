# Production management

Use **Workshop → Plan → Open production** on the host or **Slices → Production** on an enrolled phone. One run is one verified, single-material plate from the [model library](phase-2.md). If the plate has ten copies, make one booking for ten pieces. The existing **New order** tool still works for independent jobs. Entering the same work in both tools would reserve twice.

## Windows handoff

Use **Download approved plate** on the Windows host after the fresh owner review for that P1S run. Open the verified plate in Bambu Studio, check the printer and slot, and confirm there. The one-click document opener is Mac-only. H2C stays manual. Keep one production host for a given inventory. Separate Windows and Mac hosts do not synchronize reservations.

## First setup

1. On the host, use the owner browser that has your Workshop records. Close other Workshop tabs. Download a [browser backup](../README.md#move-or-protect-workshop-records) from each browser you used and keep the files private. Choose one copy as the starting point.
2. In **Models**, create or recover the library. Open **Plan → Open production → Review browser records**. Check the six counts, example rolls and total grams. A comparison leaves storage unchanged.
3. Choose **Enable shared production** only after checking that copy. If you have no earlier work, you can start with six empty sections. The host validates the records and the comparison expires after five minutes. Reload and review again if anything changes.
4. Compare the results in **Filament**, **Plan** and **History**. **Production → Compare browser copy** identifies sections that differ from the host even when the row counts agree. Another browser cannot import over an existing Workshop. Keep divergent backups and reconcile differences explicitly.

| Where records live | Contents |
| --- | --- |
| Shared after setup | Orders, rolls, print passports, calibrations, projects and cost presets. A single host revision covers all six sections and the production runs. |
| In the original browser | The previous copy of those sections, automatic observations, recent charts, maintenance records, preferences and other local data. Local backups remain separate. |
| Owner phone | The schedule, run history, insights, available rolls, prices, rates and printer status needed for booking and inspection. Setup, bulk Workshop editing and private backup operations stay on the host. |
| Sample room and paired screens | The sample stays separate. A display pairing grants no owner access. |

Use one running host. The phone uses the existing [private HTTPS and enrollment controls](phase-4.md). Enabling production creates no remote route, account, background service or printer connection. A stale write is refused. A changed form stays visible for comparison until you refresh or leave it. Reconnecting never resubmits a booking or a print approval.

## Book a plate

1. From a model version, choose **Prepare slice**. Check the exact profile, nozzle, build plate, orientation and copy count. Review the [completed result and layers](phase-3.md). Choose **Plan production**. A model’s **Production** link filters the schedule and history to that version.
2. Match the physical roll by its **PC-** label, grade and color. An unassigned booking holds material only. Assign the intended printer before handoff. The host checks the slice, model version and original bytes again. Open **Plate and file details** for the two SHA-256 fingerprints.
3. Set the local prep start, prep minutes, cooling and plate clearance time. Check the device’s time zone. The booked interval includes prep, Studio’s estimated duration and turnaround. **Use next opening** can move the draft to the first full gap at or after the requested time. Another printer can use the same interval. A late physical start shifts expected availability. Active prints must be inspected before another handoff on the printer.
4. Set extra grams to cover startup, purging and any material absent from Studio’s total. Review supports and brim in Studio. The host holds the full estimate rounded up to a hundredth of a gram plus the allowance. Existing open Workshop orders and runs draw on the same free balance. Changing a held roll’s material, color, brand or capacity is blocked.
5. Choose a saved rate preset or enter rates. **Review booking** previews the time, cost and hold without changing stock. Confirm **Reserve run** to save the booking. The server repeats the checks at commit. A failed replacement leaves the previous booking intact.

The schedule’s numbered oval and four segments show progress through reservation, Studio, printing and inspection. The next action, time estimate and low-stock notices use text as well as color. Visible runs refresh passive feedback about every ten seconds. This reads the monitor’s existing reports. It never polls a printer for a dump. A disconnected printer shows unknown status. A scheduled start, elapsed estimate, file handoff or reported finish cannot create a physical result.

## Approval and inspection

**P1S** requires a fresh [owner review and one-use handoff](phase-5.md) for every run. Select the printer and AMS slot explicitly. Confirm the physical setup and the booked roll, including the extra grams. Check for unresolved warnings, another job running or awaiting pickup, and any earlier handoff. If several bookings use one slice, open the exact run. The owner review lasts two minutes. Approval lasts five minutes. Only the host can open the supported Studio app or claim the approved file. Map the printer and AMS in Studio, verify the plate, then decide whether to print there. A Studio cloud print may transmit the plate to Bambu.

**H2C** is manual only. Review and export the result, check the physical setup and routing yourself, and use Studio directly. There is no H2C approval ticket, automatic transfer or direct submission. Other unmanaged file exports also carry no duplicate protection.

- Use **Record start** only after verifying that this exact plate physically started. A current report from the assigned printer is required. This action records your confirmation. It sends no printer command.
- If the booking never started, reconcile any approval or handoff on the host, then **Cancel reservation**. This releases material and time without a deduction or passport. It cannot stop a machine.
- If it started, check the physical plate, wait for cooling, clear the bed and count every piece once. Enter accepted and rejected counts, measured total grams and actual print minutes. Include unfinished pieces among rejects and explain any rejection. All usage on a fully failed plate counts as waste. For a partial plate, enter known waste or leave it unknown.
- **Save inspection** credits accepted pieces only. The stock change, hold release, run outcome and one Workshop passport commit together. Retrying a completed action cannot deduct twice. If actual usage would consume another hold, reconcile stock or move the other work first.
- The **History** passport preserves the inspection. You can add a correction to the process and mark a fix resolved. For partial runs the failure log keeps the rejection actionable while the production run retains the exact counts.
- Before another P1S handoff, close the Studio document, account for downloads, check the printer queue and release the hold on the host. A started run keeps its handoff until inspection, including during a disconnect. An uncertain transfer needs [manual reconciliation](phase-5.md#duplicate-prevention-and-recovery).

## Costs, history and repeats

### Repeat from Models

1. Open **Workshop → Models** or the **Models** tab on a paired owner phone. Choose **Filters** or **Sort & filter**, then **Can repeat**. **Last job passed** also shows successful jobs that need a handoff check or have since been resliced.
2. Select **Repeat job**. The shortcut checks the exact file, version and latest slice against the last fully accepted job. It stays hidden for archived models, active bookings, pending handoffs and new versions, including copies restored from history. Open the model and select the earlier version to see its job.
3. Check the preview and piece count, then review today's stock, printer, time and rates. **Review booking** shows the new estimate. Confirm **Reserve run** to make a new booking. The previous inspection, charges and approval stay with the previous run. Follow the normal P1S review and Studio confirmation steps. H2C remains manual.

If another screen edits the model or reslices that version while your repeat is open, return to **Models** to check the changes. The host checks the version and latest slice before it quotes or reserves a library repeat.

If a job was partial, choose **View job** to prepare only the rejected pieces. If you have only a saved slice, **View slice → Use settings** opens its setup for review. Neither shortcut starts a print.

### Read the costs and history

The booking stores its own plate, roll price and capacity, currency, power, electricity rate, machine rate, labor minutes and rate, and extras. Filament costs the fraction of the roll used. Machine time costs hours times the hourly rate. Energy costs hours times average watts divided by 1,000 times the electricity rate. Labor uses the saved minutes and hourly rate. These are cost assumptions, separate from sales markup. The extra stock allowance is a hold. The usage forecast uses Studio’s grams.

The final cost uses measured grams and print time with those same rates. Editing a roll price or preset affects new quotes only. Missing or zero roll prices and currency mismatches leave totals unpriced. Insights separates currencies and counts missing costs. Failure waste is included once in actual consumption.

- **History** includes inspected and cancelled runs. Search by name, printer, roll code, material, outcome, reason or run number. A run links to the model version, slice evidence and any replacement.
- **Revise slice and recheck booking** prepares a new slice of the same original version. Queueing a slice retires unused approval for that version. Check the new estimates before replacing the previous hold. A delivered file retains its duplicate guard.
- **Repeat run** reuses the verified slice of a successful plate in a fresh booking. Check the roll, current prices, printer, timing and settings. Failed plates can be adjusted and resliced. A retry of a partial result requires a new plate containing only the rejected quantity. Each recorded retry belongs to the original order. One replacement at a time prevents double credit.
- **Insights** compares accepted pieces, attempts, waste, recorded costs, time and grams. Filter by finish date, model, printer or result. **Finished pieces** groups inspected output by model version, material and color. The cost per accepted piece includes recorded failures in that group and selection. It is a cumulative count of accepted production. There is no shipping or sales ledger.
- For six good and four rejected, order credit is 6/10. After four good on a linked retry, credit becomes 10/10. Piece yield remains 10/14 or 71.4%. One of the two runs fully passed. The original order count includes its linked inspections across dates, while usage and yield follow the active filters.

## Backup and recovery

| Backup | What to do |
| --- | --- |
| Original browser | In **Workshop → Backup**, choose **Download backup**. Restoring this JSON changes the browser copy only. |
| Portable Workshop | **Download portable Workshop copy** combines the six shared sections with the browser’s other portable records. It omits active production reservations, the run ledger, models and handoffs. |
| Complete host | Reconcile outstanding handoffs and active work, stop private access, quit Print Circuit and copy the entire private `models.local` folder. Include all subfolders and SQLite side files. Keep this folder private and preserve its permissions. |

The first confirmed setup adds `models.local/production.sqlite`. Existing model, slice and browser storage formats stay intact. Production keeps the latest two private revisions with validated records and checksums, a fingerprint of the starting copy and one revision number for shared changes. Each revision allows up to 10 MiB of Workshop records and 10 MiB of run history. The host reserves space for inspections before admitting new bookings. Back up before approaching capacity. Unreadable storage stops changes. Keep it intact for recovery.

For recovery, stop the host and keep the current folder separately. Restore the complete saved folder into the [host data directory](../README.md#where-are-the-addresses-saved). Start one host, verify Models and the shared records, and compare actual stock, reservations, Studio documents and the physical queue before resuming. Restoring an older snapshot cannot undo a real print. Never delete a guard or a single database to reset a run.

Before using an older app, resolve active work and handoffs, save both the portable copy and the complete host folder, then quit. Phase 5 cannot enforce production reservations and will see the earlier browser data. Keep the newer folder separate and reconcile changes before returning to Phase 6.

## Verification

Run `node --test test/*.test.mjs` and all [browser checks](../test/browsers.md#production-and-shared-workshop). To run just the ten owner scenarios use `node --test --test-name-pattern='P6-[0-9]+' test/production.test.mjs`. They use the normal host, worker and SQLite paths with isolated plate fixtures, printer reports and a file reader standing in for Studio’s document opener.

| Case | Expected result |
| --- | --- |
| P6-01 · Competing reservations | Only one writer receives the remaining stock. |
| P6-02 · Reslice | Unused approval expires and revised grams, time and money are checked before an atomic replacement. |
| P6-03 · Cancellation | No consumption or passport, and the hold is released. |
| P6-04 · Failure partway through | Actual waste and time remain in the outcome. |
| P6-05 · Six of ten | Six accepted, four outstanding, with only a fresh four-piece retry allowed. |
| P6-06 · Duplicate inspection | One stock deduction and one passport. |
| P6-07 · Disconnect | Unknown device status, an open run and a preserved hold. |
| P6-08 · Price change | Earlier costs remain unchanged. |
| P6-09 · Repeat | New booking, fresh owner review, new receipt and explicit Studio confirmation. |
| P6-10 · H2C | Manual record only, with no approval ticket or automatic handoff. |

The [Mac integration check](phase-5.md#verification-without-a-printer) additionally quotes, reserves and cancels each real local Studio export against temporary roll data. No test requires a printer or a Bambu account. The tests establish neither physical print success nor authorization for direct submission.
