# Print Circuit · Phase 5 — Printing integration

**Print Circuit can approve one file handoff. Only you can start the print in Bambu Studio.** Approval works on the owner dashboard or an [enrolled phone](phase-4.md). Opening or downloading the approved file requires another action on the host computer. Keep Cloud and Handy connected. Leave the printer in its usual mode.

## Review a plate

1. Open **Workshop → Models → Slices** on the host, or **Slices** on the phone. Select a completed [local slice](phase-3.md). Check the title, version, copies, size, settings, preview, warnings and estimated time and weight. Inspect critical layers in Studio too. The preview omits travel, machine routines and some arcs.
2. Choose **Review for print**. Pick the printer by name, then select its actual AMS unit and slot. Neither is selected for you. Open the passed checks for details. Resolve any warning and select the right slot or choose **Refresh**. Refreshing clears your confirmations.
3. Verify the installed nozzle and build plate, clearance, exact roll, color, temperature limits and amount. Leave a margin beyond the estimate. If you cannot see the machine or otherwise confirm its physical setup, stop here. An idle report cannot prove the bed is clear.
4. Tick each physical check, then the separate consent box. Select **Approve handoff** within two minutes of a valid review. The overview identifies the approved version, printer and slot. The five-minute approval lets the host request the file once. It does not queue a print.
5. On the host, return to this result and choose **Review handoff**. Choose **Open in Bambu Studio** on a supported Mac or **Download approved plate** for manual opening. Wait for the result. If something interrupts delivery, check the current handoff before taking another action.
6. In Studio, check the actual opened document against the result. **Select the intended printer and AMS slot again.** Print Circuit cannot set or verify those choices inside Studio. Check the plate, placement, toolpath, nozzle, filament and final device warnings. Only use Studio’s print control if you intend to print and have verified the setup.

An approval for a file never authorizes a background send. There is no automatic print, fallback, retry or resubmission. Closing the browser does not cancel an action already taken in Studio.

### Reading the timing display

A gold checkered **Completed** badge means the slicer finished without a reported warning. In **Fleet**, a gold **Finished** badge requires a recent finished report from the printer. These are separate events. Approval, opening and downloading never mark a print finished.

When you change settings and slice again, the result can show how Studio’s estimates differ from the previous completed slice of that version. Both must be warning-free, with the same source, Studio and preset edition, printer and nozzle, filament, plate, scale and copy count. The comparison disappears when settings or both estimates are identical. A shorter estimate or lower weight can come at a cost to strength or quality. These figures do not measure real usage, award points or change Workshop records.

## When the reviewed handoff is available

| Check | What the host requires |
| --- | --- |
| Source and result | An unarchived, exact source version and its completed local single-plate, single-material Studio result. The host checks the original and archive hashes, saved layers and preview geometry, plate settings, G-code metadata, filament and tool sequence, bounds and installed stock presets again. Changed or unavailable records block delivery. |
| Printer | A visible, uniquely named P1S matching the profile. Supported nominal nozzle sizes are 0.2, 0.4, 0.6 and 0.8 mm. Incompatible tools, stale or contradictory nozzle reports, and nozzle or bed temperatures outside the [P1S limits](https://cdn1.bambulab.com/documentation/quick-start-59b0cefdc0fc4/P1S/English%20version-Quick%20Start%20Guide%20for%20P1S.pdf#page=13) block the handoff. |
| Reports | Monitoring must be enabled. An explicit idle state, zero print error and empty HMS alert list must each be at most 90 seconds old. A temperature update cannot refresh an older state. The host ignores retained reports and never requests a status dump. |
| AMS | One loaded slot on a conventional four-slot unit. The host checks presence masks when supplied, slot identity, material, reported profile, duplicate roll identifiers, first and subsequent layer temperatures, and any reported percentage. A reported empty, zero, invalid, conflicting or stale reading blocks review. |
| Filament | Selected Bambu PLA Basic, PETG Basic, ABS and ASA presets and their ordinary Generic counterparts. Specialty blends, support, flexible and reinforced materials require separate review in Studio. Follow the [AMS guide](https://cdn1.bambulab.com/documentation/quick-start-0fa3c8ddd3d3f/AMS/English%20version-Quick%20Start%20Guide%20for%20AMS.pdf#page=2) and the specific roll’s restrictions. |

Some printers omit nozzle diameter. Some rolls omit both temperature limits or a remaining amount. When a value is unreported, the review calls for physical confirmation. A reported mismatch cannot be dismissed with a checkbox. A percentage alone does not establish the grams left on a roll. Older firmware or sparse reports can prevent approval even when the physical setup looks correct.

**H2C stays on manual review.** Studio produced H2C slices, but its stock routines flagged T1001, T65535 and T65279. Print Circuit cannot establish the [Vortek hotend changes](https://blog.bambulab.com/bambu-lab-h2c-where-multi-material-vortek-system-meets-engineering-precision/) and AMS routing from those results. Other printers, external spools, multiple materials, ambiguous mappings, warnings and incomplete layer counts are also outside the reviewed path.

**G-code.3MF** and **G-code** on the result remain the ordinary inspection downloads. They carry no approval and no duplicate protection. Imported G-code and sliced 3MF files never qualify directly. Start from an eligible mesh version for a new local slice. Never send an export whose setup or safety you cannot verify.

## Duplicate prevention and recovery

The host binds a review to the owner session, exact slice, original version and revision, presets, printer connection, reports, slot and confirmations. It consumes the ticket before checking the plate again. Changes, expiry or loss of the original owner session can prevent an unused approval from being delivered. A hidden, suspended or offline review needs refreshing. No background worker stores owner decisions for replay.

An approval in memory temporarily holds the matching job, file, G-code content, source with equivalent settings, and printer. The host commits the duplicate record to disk **before** delivering bytes or requesting an open. A repeat slice with new ZIP timestamps cannot by itself bypass the hold. A hold on another job links to the earlier result.

| Review status | What you know | What to do |
| --- | --- | --- |
| Handoff approved | One file action is available for up to five minutes, subject to rechecking the setup. | On the host, choose one action, wait for expiry or use **Revoke approval**. A restart discards unused approvals. |
| Download claimed | The host committed the download. The browser might have interrupted or rejected it. | Check Downloads. The browser checks the file size and SHA-256 before offering to save it. |
| Studio handoff requested | macOS accepted an open request. Studio has provided no print receipt. | Check the document inside Studio. Do not infer a successful import or a running job. |
| Handoff unconfirmed | An open may have been interrupted, including during staging, launch or shutdown. | Check Studio and the actual printer queue. Never assume the action failed. |

**To release a hold**, open the original slice on the host, choose **Review handoff**, check Studio, the printer queue and all file copies, and wait until the plate is neither pending nor active. Close any staged document in Studio. Confirm the reconciliation and select **Release handoff**. Release removes only the verified private handoff copy and the outstanding record. It never deletes the original, removes a download or cancels a print. A new handoff always needs a new review.

If the private copy changed, keep it safe. Move that file to a separate private location on the host before trying to release it again. If the record is unreadable, keep the entire library intact, check storage and reconcile with Studio before restoring a backup. Do not delete the guard to get past a warning. The guard cannot detect a separate Studio or Handy action, an exported copy used elsewhere, a restored older database or a second independent library.

## Authorization and privacy

[Bambu’s cloud guidance](https://forum.bambulab.com/t/a-postmortem-on-this-weeks-cloud-traffic-anomaly/262567) directs third-party print control through Bambu Connect. Its [integration overview](https://blog.bambulab.com/firmware-update-introducing-new-authorization-control-system-2/) describes transferring a sliced file into that application. Connect was absent from the standard app locations on the development Mac. Neither the installed Studio CLI nor its [documented options](https://github.com/bambulab/BambuStudio/wiki/Command-Line-Usage) established an authorized unattended operation that binds an exact plate, target, AMS mapping and verifiable submission receipt. An installed, signed-in copy of Studio alone does not grant that interface. A [partner integration](https://blog.bambulab.com/updates-and-third-party-integration-with-bambu-connect/) would need explicit vendor authorization and separate verification.

Print Circuit uses a local document handoff. On macOS it checks the standard Studio bundle path, signature, identifier and developer team before passing one verified, read-only copy to the system document opener. If verification fails, check your installation or use the approved download after checking the current status. Windows offers the approved download. No shell, custom URI, printer command, Studio UI scripting, credentials or cloud API are used for handoff. If you later send from Studio, [Bambu’s cloud processing](https://cdn1.bambulab.com/trust-center/file/bambulab-security-whitepaper-en.pdf#page=13) may involve uploading the plate. No MakerWorld publication is required.

The existing monitoring connection remains listen-only. The mobile gateway permits **review and approval only** for these new actions. It checks the private connection, active owner session, origin and anti-forgery token. It receives a limited choice of printer names, models and slot readings. Serial numbers, device addresses, raw tags, installation paths and connection secrets stay out of the review. The desktop owner alone can deliver, revoke or release a handoff. Paired screens and sample mode have no access.

## Linked production runs

In [Phase 6](phase-6.md), select the reservation in Production to review the intended run. The review adds the booked roll’s Workshop code and quantity to the physical checks. A fresh approval applies to that run only. A new slice of the same model version invalidates unused approvals. An outstanding file handoff survives reslicing and still needs host reconciliation.

Record a physical start only after confirming it in Studio. Inspect a started run in Production before releasing its handoff. These controls preserve the single-material P1S limit and manual H2C workflow. They never send a printer command.

## Storage and rollback

The first delivery creates `models.local/handoffs/guard.sqlite`. The host stores only outstanding holds there. Mac staging uses a private `Plate-<receipt>.gcode.3mf` in that folder. Preserve the directory, SQLite side files and original library together. Storage must be private and writable. No changes to the original model or slicing database schemas are required.

Before backing up or changing versions, reconcile pending handoffs, close Studio documents and stop Print Circuit. Copy the entire `models.local` to private storage. Keep the current copy separately when restoring an older one, then check Studio and the queue again. The Phase 4 app leaves this directory unused and cannot enforce or release its holds. [Workshop backups](../README.md#protect-your-models) remain separate.

## Verification without a printer

Run the [project checks](../README.md#checks) and [browser tests](../test/browsers.md#review-and-handoff). On a Mac with the tested Studio presets and a graphics session, `node test/macos/slicing.mjs` also exercises real local slicing, generated models, signature verification, matched and blocked setups and exact staged bytes. Printer reports and the final document opener are fixtures. These checks do not verify your firmware, your AMS, account authorization or a physical print.
