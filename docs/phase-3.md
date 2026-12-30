# Print Circuit · Phase 3 — Background slicing

This record describes Phase 3. For current owner access, phone installation and synchronization, see the [Phase 4 guide](phase-4.md). For the later printer and AMS checks and owner-approved file handoff, see [Phase 5](phase-5.md).

**Start in [Workshop → Models](../README.md#slice-a-model-locally) on the computer running Print Circuit.** This phase ends with a local export and layer inspection. A printer connection, Bambu account and third-party subscription are unnecessary for the slicing workflow. Monitoring stays listen-only. Nothing in this workflow sends a job to a printer.

## What you can slice

| Source version | Local workflow |
| --- | --- |
| STL or OBJ | Print Circuit reads the triangles, assumes millimeters and discards material paths and other commands. Check the displayed size before starting. |
| Mesh 3MF | Print Circuit resolves supported build items, internal components, transforms and units into one part. All copies share one filament. Use an export of the intended solid. Project settings, painted colors and material assignments do not carry over. |
| 3MF with sliced plates, G-code or G-code.3MF | Keep the original for inspection and download. Add the unsliced mesh as a new version for a fresh slice. |
| STEP or STP | The library preview can be approximate. Export the solid as a mesh in CAD and add it as a new version. The host never turns a STEP preview into slicing input. |

The 3MF reader implements a subset of the format. It rejects recognized modifiers, non-printable objects, unsupported required extensions, missing builds, singular transforms and multiple Studio plates. An unfamiliar CAD extension may change the intended solid. Verify assemblies and boolean operations in CAD. Exporting a plain mesh is the most predictable option.

Choose the exact version before **Prepare slice**. A previous version can be sliced without restoring it first. Selecting **Slices for v…** shows jobs pinned to that version. Unarchive a model before starting new work. Completed slices retain the original version, filename, content hash and the settings used at the time.

## Presets and profiles

Print Circuit looks for the standard Bambu Studio installation in Applications on the Mac or under Program Files on Windows. It reads the bundled BBL system registry, preset inheritance and machine templates. It never imports a signed-in user's settings, Studio credentials, profile scripts or printer inventory into the slicing service. The Studio installation and its factory files must be trusted. There is no upload field for custom presets or executable paths.

The first suggested target is P1S with a 0.4 mm nozzle when available. Choose the correct printer type and nozzle before selecting the filament and process. The list contains compatible installed presets with usable build plate temperatures. A process may have another family name in its stock identifier. Changing a printer or nozzle loads its corresponding defaults. Changing a process resets layer height, infill, walls and supports. Changing filament can change the eligible plates.

| Setting | Accepted values |
| --- | --- |
| Layer height | Selected nozzle's range, to 0.001 mm |
| Sparse infill | 0–100%, whole percentages |
| Walls and supports | 1–20 wall loops, supports off or automatic normal or tree |
| Placement | X, then Y, then Z rotations in whole degrees from −360° to 360°. The preview camera is independent. |
| Scale and copies | Uniform 1–1000%, up to two decimal places, 1–16 copies |
| Output | One plate, one material, one automatically arranged group per copy |

On small screens, open **Placement** to adjust scale, copies and rotation. The preparation view shows one transformed copy. Studio arranges the requested copies without changing the specified rotation. Bed exclusions, supports and clearance can cause placement to fail even when an individual part fits the displayed build volume. Studio can also reject a combination of overrides.

Choose **Save** beside **Saved profile** to name a reusable setup. Open **Models → Slices → Profiles** to create, rename, update, copy or delete a profile. The limit is 100 profiles with unique names. Edits made in a stale tab are rejected. Updating a profile cannot rewrite a queued or completed slice. **Use settings** on a job opens the setup for review. Only **Start slicing** queues work. If the installed presets change, review the choices before using them again. The free-text preferred setup on a model remains separate.

## Background work and results

- The queue accepts up to eight active jobs and runs one at a time, in order. A matching active job for the same model version and settings is rejected. **Cancel slicing** stops a waiting or running job. You can leave Models or close the browser after the job appears in the queue. Keep the host awake and the application running. Its normal browser idle timeout resumes when the queue drains.
- **Quit Print Circuit** or stopping the source server interrupts unfinished jobs. On the next visit to Slices the service checks for interrupted work under an exclusive local queue lock. There is no automatic replay. Open the affected record, choose **Use settings**, review it and start a new job if appropriate.
- A completed record includes the reported time and filament estimate, an indexed preview of extrusion segments and the stored Studio archive. **Single layer** isolates the selected layer. **Cumulative** shows earlier paths in blue and the selected layer in mint. Drag the slider, enter a layer number or use previous and next. The height comes from the toolpath. Travel, machine routines and some arc details are omitted. The preview cannot establish print safety.
- Very small features can disappear near a pointed tip. If Studio's progress comments count more layers than its final header and verified extrusion paths, the result shows **Review**. Check the last layer against the intended shape. The viewer shows only the layers Studio actually emitted.
- **G-code.3MF** downloads the verified one-plate archive. **G-code** downloads its exact plate member. Downloads contain manufacturing instructions and settings. Store them privately. Inspect warnings, placement and material in Studio before any separate use. Estimates can differ from actual time and material use.

### Processing and safeguards

1. All slicing requests use the existing direct loopback owner boundary, current instance and same-origin JSON requests. Paired displays, forwarded requests and sample mode have no access. The service does not expose a configurable command, output path or generic worker operation.
2. On submission the host checks the current model revision, original hash, stock catalog fingerprint and scalar settings. A separate worker verifies the original again and creates a new binary STL plus three resolved factory configuration files. The original, thumbnail and catalog are untouched. The mesh limit is 64 MiB and the plate limit is 1.5 million triangles including copies.
3. The host invokes the installed Studio executable directly with a fixed argument list, a private temporary home, a clean environment and a dedicated data directory. It uses Studio's [documented CLI](https://github.com/bambulab/BambuStudio/wiki/Command-Line-Usage) and [version-specific options](https://github.com/bambulab/BambuStudio/blob/v02.09.02.65/src/BambuStudio.cpp) for checking presets, placement, slicing and export. CLI time is limited to 180 seconds per plate with a 240-second process timeout. Raw logs are bounded and discarded. These controls isolate files and settings. They do not constitute an operating-system sandbox for Studio.
4. The host checks process status and diagnostics, then verifies the fresh one-plate report, copy and triangle counts, dimensions, settings, estimates, preview PNG container, archive structure, relevant checksums and nonempty extrusion layers. It checks that the requested and reported preset selections agree. It cannot verify physical printer compatibility. The archive and preview geometry are each limited to 64 MiB. Expanded plate G-code is limited to 96 MiB and the layer index to 10,000 nonempty layers. A missing or invalid export fails the job.
5. The service commits the verified result atomically. Stored downloads and preview data are checked against their hashes on read. The job history, settings, archive and generated paths stay in the private library. The existing Workshop inventory, reservations, costs, production plans and print history remain separate.

### H2C and platform limits

The installed Mac version, Bambu Studio 02.09.02.65 with BBL 02.09.00.89, produced real P1S and H2C exports with 0.2, 0.4, 0.6 and 0.8 mm presets. Studio's own processor flagged T1001, T65535 and T65279 in stock H2C routines. Print Circuit retains these diagnostics as **Review** warnings only for the recognized H2C routine entries. An unknown Studio error prevents completion. See the [original investigation](phase-1.md) for context.

The host needs a working desktop graphics session. Locked, logged-out and unattended sessions remain unverified. The Mac workflow was exercised locally. The Windows discovery and packaging paths are included. An actual Windows build and Studio export require a Windows host. Different versions can change the available presets, CLI behavior and output format. Existing records and downloads stay available when Studio is missing. You can still inspect or remove saved profiles. Creating, updating and using a profile requires the matching installed presets.

Phase 3 alone provides no device selection, AMS mapping, multicolor processing, print approval, submission, cloud automation, remote owner access, mobile installation or new network listener in this phase. Existing Cloud, Handy, monitoring and screen pairing settings are unchanged.

## Storage, recovery and rollback

Keep the [whole library folder](phase-2.md#storage-upgrade-and-recovery) private. The original `library.sqlite` stays separate. An explicit profile save or accepted job creates `slices.sqlite` in the same `models.local` folder. An empty `.slices.lock` coordinates ownership and can remain after the application exits. Only one service can manage a queue. Close other running copies if a lock is reported. Never delete a journal to resolve a storage error.

Check free space for saved exports, preview data, temporary Studio files and the SQLite journal. The library's storage summary shows only original bytes. Completed jobs persist, including after model archival. There is no automatic deletion of past results. The databases have no application-level encryption.

Quit the app and stop any source server before copying or restoring the full folder, including hidden files and any journal. Preserve private permissions. Keep a separate copy of the current folder before restoring a backup. Reopen Models, check a known original and open and download a stored slice. Workshop JSON backups exclude this directory. A normal exit or cancellation removes the per-job temporary folder. A power loss or forced process termination can leave private files in an OS temporary directory named `Print Circuit slice …`.

To return to the Phase 2 app, stop the current copy and retain the complete folder. Phase 2 reads its original database and leaves the extra files unused. Keep the current app and backup until you have verified the previous version.

## Verification

Run the [standard checks](../README.md#checks) and [browser workflows](../test/browsers.md). They use generated data and synthetic Studio outputs. On a Mac with compatible stock P1S and H2C presets, run `node test/macos/slicing.mjs` separately in a local graphics session. It uses a disposable loopback owner service, generated STL, OBJ and 3MF blocks, a pointed test part and a genuine Studio subprocess. It checks all eight printer/nozzle combinations, both download formats, stored toolpath geometry and every layer boundary, then compares the originals byte for byte. No real account, printer connection or print is involved.
