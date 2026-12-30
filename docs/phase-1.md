# Print Circuit · Phase 1

This record describes Phase 1. For current owner access, phone installation and synchronization, see the [Phase 4 guide](phase-4.md).

This document describes the foundation at the end of Phase 1. See [Phase 2](phase-2.md) for library and preview behavior and [Phase 3](phase-3.md) for background slicing.

**Decision, December 2026.** Keep one local Print Circuit service. Give Models its own private storage behind the existing owner interface. Bambu Studio can produce a local slice on the test Mac. Reliable phone-approved submission through its signed-in session remains unverified. There is no printer control, cloud client, remote owner listener or background worker in this build.

## What stays in place

The starting point was [v0.2.9](https://github.com/SilverFuel/print-circuit/tree/cfb7e6f7c1281f1c9a85a23edd98e4f26de5b3ed). The history matters for upgrades. The launchers first bundled Node, later releases made discovery and hidden-printer choices durable, and the last two releases linked production records and added the spool station and diagnostics.

| Existing boundary | Reuse and constraints |
| --- | --- |
| `studio.mjs`, `lan.mjs`, `monitor.mjs`, `telemetry.mjs` | Keep Studio inventory, discovery, TLS verification and report subscriptions. Discovery sends a generic search. The dashboard never requests a status dump or publishes printer commands. H2C and P1S are already recognized. Use observed AMS and tool data as hints, with unknown or stale readings kept distinct from available stock. |
| `addresses.mjs`, `connections.mjs` | Verified addresses, hidden devices and connection history have host files already. Models uses the same data root, a separate directory and no printer credentials. |
| `server.mjs`, `public/app.js` | Keep the local owner at `127.0.0.1:49731`, browser preference handshake, three-second dashboard polling and opt-in private LAN screen pairing. Paired clients get a reduced snapshot. No library data is added to either dashboard snapshot. |
| `public/workshop.js`, `public/utilities.js` | Keep the owner-only tools, legacy storage keys, stock/reservation transactions and validated two-slot backup restore. Plan reads estimates locally. Its file selection never puts a design on the server. |
| `launcher/files.txt` | Same explicit payload list for Mac and Windows. Only code and static UI are added. The database, test artifacts, Studio profiles and images from the local installation stay outside the payload. |

## The new storage boundary

1. **Workshop → Models** requests a summary on demand. With no database the page offers **Create library**. Viewing it alone creates nothing. The sample room uses fictional counters, including when the browser is connected to an owner server. Phone-sized Workshop views have four primary destinations and a More menu. The same page modules serve both layouts.
2. **Create library** or **Check storage** exercises the original-file write and verified read path with a generated object inside a SQLite savepoint. It rolls the object back, checks its absence, saves the check time, closes the connection and reads the summary again. This tests storage access. It does not check the integrity of every stored design.
3. **Other local owner browsers** see the same database on reopening Models. The per-app launcher idle timeout is unchanged. Closing a browser never removes data. Running `node server.mjs` from source keeps the loopback service alive until stopped, even with no browser open. No login item or always-on service is installed. Separate computers running separate copies have their own data.

`GET /api/models` returns readiness, last check time, counts and byte totals for each format. `POST /api/models/check` accepts only an empty JSON object and requires the exact local origin. Both require the owner listener, a loopback peer, the normal application header and the current instance value. Screen keys and forwarded or Tailscale headers are rejected. The instance value protects against stale tabs. **Local processes can also reach this listener.** The existing trust boundary is a private workstation, with no per-user remote sign-in.

The backend loads [Node’s built-in SQLite module](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html) on demand. No package install, separate database server, paid service or Studio login is needed for Models. A library failure returns a generic error and leaves monitoring available.

| Storage property | Phase 1 implementation |
| --- | --- |
| Location | `models.local/library.sqlite` under `~/Library/Application Support/Print Circuit` on macOS or `%LOCALAPPDATA%\\Print Circuit` on Windows. Launchers and isolated tests can override the data root with `PRINT_CIRCUIT_DATA`. |
| Files | One SQLite database with an application ID and schema version 1. New directories use 0700 and files 0600 on macOS. Windows relies on the user profile’s ACLs. Keep the folder and backups private. There is no application-level encryption. |
| Originals | A generated ID, display name, normalized extension, size, SHA-256, save time and unchanged bytes share one atomic insert. Reads verify length and hash. An identical file resolves to its existing ID without replacing the name or bytes. Unknown schemas, unsafe paths, symlinks at the library folder or file, and orphaned SQLite recovery files block setup. |
| Limits | The internal API accepts 1 byte through 64 MiB, matching the planner’s fingerprint ceiling. It distinguishes STL, 3MF, STEP, OBJ, G-code and compound G-code.3MF by extension. This does not inspect geometry, expand archives or imply printability. No HTTP upload, download, file path, model name or hash is exposed. |

### Reversal and recovery

Quit the app or stop the source server before copying the **entire** `models.local` directory. Keep a private copy of the current directory before restoring a previous one. Preserve file permissions, reopen Models, check counts and run **Check storage**. If storage is unreadable, preserve the folder for recovery. Do not automatically replace an unfamiliar or damaged database. Returning to the prior app leaves this directory unused. Existing browser records, backups, IP preferences and Studio settings require no conversion.

### Future Workshop migration

- Keep version 1 Workshop JSON as the portable source. Export from each original owner browser, with other tabs closed. Preserve an untouched copy. Never ingest the sample namespace, printer access data, addresses, raw telemetry, logs or arbitrary browser storage.
- After authenticated owner access exists, offer explicit import with a dry-run comparison. Validate the complete snapshot on the server as well as in the browser. Check schema, record IDs, roll references, held quantities, currency and backup scope. Flag diverging edits for a decision. Do not merge by filename, printer label or most recent timestamp alone.
- Stage a new revision, retain the previous one and switch in a transaction. Bind repeated imports to a source fingerprint. Require an expected revision on subsequent writes so simultaneous tabs cannot double-book a roll. Keep linked orders, rolls, passports, calibrations and projects together. Move high-rate observations separately and avoid double-counting the same job in two browsers.
- Compare totals and sample records, rehearse restoration to a separate location and retain the original browser data until the owner confirms the transition. This phase performs no migration.

## Slicing evidence

The installed universal Bambu Studio **02.09.02.65** advertises information, placement, scaling, settings, slice, progress pipe and export options. Its stock resources include 0.2, 0.4, 0.6 and 0.8 mm machine profiles for both targets. The [official CLI guide](https://github.com/bambulab/BambuStudio/wiki/Command-Line-Usage) requires complete configurations. Individual resource files can inherit settings or include separate templates.

Run the optional `python3 -B test/macos/studio_probe.py` only on a Mac with Studio in Applications and graphics available. It accepts no user designs. It builds a fresh 8 mm cube, resolves the two stock preset chains, checks preset compatibility and uses temporary homes, settings and output folders. It verifies the source hash, exit status, single plate, archive, G-code, thumbnail, layer height, printer and filament metadata. The outputs are discarded. No Studio account, printer, device mode change or cloud call is required by the test.

| 0.4 mm nozzle, 0.20 mm layer, PLA Basic | Local observations on the test Mac |
| --- | --- |
| P1S | Valid archive and plate thumbnail, 105,835 G-code bytes. Studio selected the X1C-named standard process specified by the P1S machine preset. No tool-command error was logged. |
| H2C | Valid archive and plate thumbnail, 133,080 G-code bytes. The processor flagged `T1001`, `T65535` and `T65279` from the stock start/end templates despite a successful exit. Review before any print integration. |

Bambu's [processor](https://github.com/bambulab/BambuStudio/blob/v02.09.02.65/src/libslic3r/GCode/GCodeProcessor.cpp#L5519-L5538) and [test checker](https://github.com/bambulab/BambuStudio/blob/v02.09.02.65/bbs_test_tools/bbs_gcode_checker/GCodeChecker.cpp#L303-L312) handle those three values differently. Preserve the stock output for review. Neither a zero exit nor an intact archive establishes firmware safety, AMS mapping or reliable multi-tool operation. The [H2C hotend changer](https://blog.bambulab.com/bambu-lab-h2c-where-multi-material-vortek-system-meets-engineering-precision/) needs validation beyond the P1S single-nozzle case.

In the restricted test environment Studio stopped during graphics initialization. An early run left a success field without the requested archive. Export worked in a normal Mac graphics session. A later slicing worker must verify a fresh artifact as well as process status, test locked and logged-out sessions, isolate untrusted inputs and profiles, bound resources and work only on copies. No unattended daemon reliability is assumed.

## Can the phone submit a print through the signed-in Mac?

**Do not promise unattended submission.** [Bambu’s cloud guidance](https://forum.bambulab.com/t/a-postmortem-on-this-weeks-cloud-traffic-anomaly/262567) separates monitoring from operations such as print initiation. The existing listener remains independent. No app account was accessed and no printer received a request during this investigation.

| Candidate | Finding and decision |
| --- | --- |
| Bambu Studio | Neither installed CLI help nor the [documented commands](https://github.com/bambulab/BambuStudio/wiki/Command-Line-Usage) established a supported way to submit through the user’s session, choose a device and AMS map, or obtain a durable job receipt. Local slicing and export are viable. |
| Bambu Connect | Bambu describes [handoff of sliced files and a URL scheme](https://blog.bambulab.com/firmware-update-introducing-new-authorization-control-system-2/). Connect was absent from the standard Mac application folders. Treat this as an interactive handoff candidate. The exact macOS version, account flow, confirmations, printer compatibility and result reporting still need validation. |
| Official developer integration | [Bambu’s partner route](https://blog.bambulab.com/updates-and-third-party-integration-with-bambu-connect/) is the appropriate way to clarify approved scopes, terms and cloud compatibility. No public, authorized unattended submission contract was established. No partner request was sent. |
| macOS automation | Studio registers document types and an open URL scheme. The installed app bundle had no scripting dictionary or visible app-intent extension for print submission. [NSWorkspace](https://developer.apple.com/documentation/AppKit/NSWorkspace) can open a document for review. [UI scripting](https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/AutomatetheUserInterface.html) requires accessibility permission and depends on mutable dialogs and focus. It cannot reliably establish target identity or exactly-once acceptance. Do not automate confirmation clicks. |
| Separate submission service | A Mac process can queue, validate and export work. It cannot confer Bambu authorization. Keep any future adapter separate from monitoring, disabled by default and subject to separate approval. Bind each approval to the exact artifact hash, target, plate, tools and AMS mapping. Record an idempotency key and vendor receipt. An ambiguous timeout requires reconciliation before any retry. |

[SlicePilot’s App Store listing](https://apps.apple.com/us/app/slicepilot/id6844750901) advertises Bambu Cloud/LAN and both targets. Its [site](https://slicepilot.eu/) describes native on-device slicing and preview, while its [privacy page](https://slicepilot.eu/privacy) describes the Elegoo cloud flow. These sources do not establish a reusable Bambu authorization method for Print Circuit.

**Fallback for later phases** — retain the private original, settings and slice, present a preview, then offer explicit export or an authorized interactive handoff for the owner to review in Studio or Connect. Keep Cloud and Handy available. No MakerWorld upload, subscription, LAN Only, Developer Mode, session extraction or client impersonation is needed for local storage or export. A later Bambu Cloud print can transmit the prepared file to Bambu as described in its [security white paper](https://cdn1.bambulab.com/trust-center/file/bambulab-security-whitepaper-en.pdf#page=13). Disclose that separately before approval.

## Private remote access design

No Serve routes, certificates, firewall rules or ports are changed. **Never point Serve at the current owner listener or the paired-screen port.** The existing desktop service has settings, diagnostics and pairing powers. The LAN display link remains deliberately read-only and unencrypted.

For Phase 4, give [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) a separate loopback-only listener with its own exact HTTPS origin and an explicit list of mobile assets and operations. Preserve existing Serve routes and select an unused HTTPS port. Require restrictive [tailnet grants](https://tailscale.com/docs/features/access-control/grants) and an exact owner match. Serve supplies identity headers for authenticated users, including shared-device visitors. Tagged devices may lack a user identity. Reject missing, ambiguous or unexpected identity. Local programs can forge headers, so also require an owner-enrolled [app session](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) with Secure, HttpOnly and SameSite cookies, expiration, revocation and [CSRF protection](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html). Keep paired display keys out of this flow.

[Certificate transparency](https://tailscale.com/docs/how-to/set-up-https-certificates) can expose a machine's DNS name even though the application stays private. Verify private access from an enrolled phone and denial from other users and outside the tailnet before enabling it. Never use Funnel, router forwarding or a public listener. Installation as a phone web app belongs to that authenticated HTTPS origin.

## Phase 2 entry point

Use the internal `withModelLibrary` repository in `models.mjs` for a bounded, explicitly chosen original. It is synchronous. Do bulk work in a worker before accepting uploads so monitoring stays responsive. Add [file-content validation and archive limits](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), decide how to handle larger CAD files, separate logical models and versions from immutable bytes, and generate thumbnails and previews as replaceable derivatives. Reuse the planner’s bounded metadata logic where appropriate. Keep parsing, rendering and printer control out of the HTTP storage check.

For verification, run the [project checks](../README.md#checks) and [browser checks](../test/browsers.md). The tests use disposable databases and synthetic devices. The Studio probe is separate from CI and never shipped.
