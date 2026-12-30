# Print Circuit · Phase 2 — Model library

This record describes Phase 2. For current owner access, phone installation and synchronization, see the [Phase 4 guide](phase-4.md).

This is the Phase 2 snapshot. [Phase 3](phase-3.md) adds local background slicing, saved profiles and results alongside this library.

Open **Workshop → Models** on the computer running Print Circuit. The [quick start](../README.md#build-your-model-library) walks through import and organization. An empty library is created only after the owner chooses **Create library**. A printer connection is optional. The sample collection uses generated geometry in memory. Its eight examples and nine illustrative files disappear when the view closes.

## Library behavior

- Choose or drop up to 50 files, review the names and destination, then confirm. The browser sends one original at a time to the local host. Each file succeeds or fails independently. An unreadable or unsupported file leaves no partial model. A repeated SHA-256 resolves to the existing model and version, including in Archive.
- Use **New version** on a model for a revised file. Matching names alone never merge files. Each entry records its source filename, timestamp, byte count, digest, optional change note, derived geometry and available file metadata. Selecting a previous entry changes the preview and download. Restoring it appends a new entry pointing to those same immutable bytes. No previous version is deleted.
- Model name, folder, category, tags, description, preferred setup, favorite and archive state apply to the model as a whole. The preferred setup is searchable text for reference. A file can still have its own embedded slicer settings. Archive is reversible and does not reclaim disk space.
- Folders are library labels with up to six levels separated by `/`. The folder filter includes children. Each model can have up to 16 tags. In **Select → Organize**, change the folder, category or favorites, or merge tags on up to 100 selected models. A conflict in any row cancels the whole edit.
- Search matches all terms across the name, folder, tags, category, notes, preferred setup, current format, previous filenames, version notes and recognized printer, material and profile text from imported slices. It ignores accents and case. Search the archive separately. Results use 24 cards per page, ordered by recent changes, name, date added or original size.
- Open the library again to see edits from a different local browser. A stale edit is rejected. Reopen the model and review the latest version before saving again.

## Preview fidelity

Print Circuit reads supported geometry or movements locally and creates a 384 × 272 PNG from the first available view. The thumbnail and interactive viewer use illustrative colors. Embedded artwork, material downloads and external resources are never opened. This viewer does not check printability, collisions or machine compatibility.

| Original | What the viewer shows |
| --- | --- |
| STL | Binary and ASCII triangle surfaces. Coordinates are assumed to be in millimeters. |
| OBJ | Polygon faces, including negative indices. Millimeters assumed. Material, texture and script references are ignored. |
| 3MF | Build items, transformed mesh components, supported internal model references and declared units. A project can also include sliced plates. The reader implements a subset of the [3MF core specification](https://github.com/3MFConsortium/spec_core/blob/master/3MF%20Core%20Specification.md) and [production extension](https://github.com/3MFConsortium/spec_production/blob/master/3MF%20Production%20Extension.md). |
| STEP and STP | Always labeled approximate. The reader uses embedded triangulation or simple planar loops when available. Complex surfaces and holes may show only boundary curves, control lines or reference points. Assembly placement, trims and dimensions can differ from CAD. See the [STEP topology reference](https://steptools.com/stds/smrl/data/resource_docs/geometric_and_topological_representation/sys/5_schema.htm). |
| G-code | Approximate paths from supported movement and extrusion words. A motion-only file gets an explicit warning. Some routines, travel moves and arcs can be absent. |
| G-code.3MF | An individual view for each supported `Metadata/plate_N.gcode`. Choose the plate in the preview header. Estimates and path bounds follow the selected plate. |

Time, filament mass, printer, nozzle, profile, layer height, material and file cost appear when recognized in the source. A file cost has no assumed currency. Plate totals take precedence over G-code estimates. Complete per-filament weights can fill in missing totals. Missing amounts stay unknown. Print Circuit never sends these instructions to a printer or generates a new slice.

Use a drag to orbit, Shift-drag or two fingers to pan, and the wheel or a pinch to zoom. When the canvas has focus, use the arrows to orbit, Shift and arrows to pan, plus or minus to zoom, 0 to fit and Home to reset. Escape leaves the expanded view. Dense scenes can use WebGL 2. A software renderer covers unavailable graphics acceleration and context loss. A **Reduced** indicator means the software renderer reached its work limit.

## Local service and privacy

The existing dashboard remains listen-only. No model data enters a printer snapshot, screen pairing flow, diagnostic report or Workshop JSON backup. The launchers ship the same code and static UI through `launcher/files.txt`. No database, design, build artifact, Studio profile, additional package or cloud service is needed to run the library.

- Only the direct loopback owner listener handles Models. Requests require the exact local host, a peer at `127.0.0.1`, the application header and the current server instance. The service rejects shared-screen keys, forwarded and Tailscale headers. All catalog calls require the local origin. This assumes a trusted workstation. Other local processes can reach the listener. There is no remote owner sign-in.
- `GET /api/models` returns aggregate storage counts and the last check. `POST /api/models/check` sets up or checks the store. `recover` can reopen an existing store for recovery only. Other POST operations are `list`, `detail`, `import`, `edit`, `organize`, `restore`, `index`, `thumbnail`, `preview` and `download`. Filenames, IDs and queries stay out of URLs. Responses use no-store. The viewer receives geometry, never executable source. Original downloads use a verified binary attachment.
- A single on-demand worker performs byte verification, parsing, thumbnail drawing and SQLite operations off the dashboard loop. It allows one upload at a time, up to 32 waiting operations, a 30-second limit per active operation and a 384 MiB V8 old-generation limit. Buffers and SQLite also use memory. The worker is a resource and scheduling boundary within the same process. It has no printer transport and receives no Studio profile.
- A file must have a supported name and usable geometry or movement. The size limit is 1 byte to 64 MiB per original. The browser never asks for a server path. Complex inputs can exceed preview limits even within the size cap. Mesh output is limited to 1.5 million triangles per view. STEP supports up to 650,000 entities. For 3MF the limits include 2,048 archive entries, 256 MiB declared expansion, 160 MiB read, 100 total views and 64 MiB of combined geometry. The reader checks entry names and ranges, limits decompression, validates the data it uses and never extracts an archive to disk.
- The browser uses short-lived thumbnail data for up to two pages. Closing Models discards the view and cancels its outstanding requests. If an import is interrupted, reopen the library and verify what was saved. Some files or an in-progress transaction may already have committed. No automatic retry is made.

## Storage, upgrade and recovery

The application stores private data under `models.local/library.sqlite` in the [existing data folder](../README.md#where-are-the-addresses-saved). The location follows the host's `PRINT_CIRCUIT_DATA` override when provided. A model stores original bytes, thumbnails, derived geometry and metadata. Allow space for all of these plus the SQLite journal. The storage summary counts only distinct original files and their bytes. The database has no application-level encryption. Protect the folder and its backups.

During initial setup the worker creates an empty database under a private temporary name and commits its schema before making it available at `library.sqlite`. This requires a local filesystem that supports hard links, such as APFS or NTFS. An interrupted setup is safe to retry with **Create library**. The app never reinitializes an unknown file at the final name.

1. Quit Print Circuit or stop the source server. Copy the entire `models.local` folder, including any journal, to private storage. Preserve permissions. Back up other Workshop records separately in each original browser.
2. To restore a backup, first keep a separate copy of the current folder. Put the saved folder back while the app is stopped. Reopen Models, check totals and try **Check storage**. Open and download a known file if you want to verify the bytes. A storage check exercises a temporary object and rolls it back.
3. After an interrupted write, the app may offer **Recover and check storage**. Close other copies, preserve the complete folder and journal, then use that action. It lets SQLite roll back the interrupted write and performs the storage check. If the database remains unavailable, keep the files intact and check the folder permissions and free space. Do not remove journal files or overwrite an unfamiliar database.
4. A Phase 1 library remains readable without a conversion on open. Use **Build preview** for old originals that have no derived geometry. The first catalog write adds separately versioned tables within a transaction. The original application ID, base schema version and original bytes stay intact. Older Phase 1 builds can still see original files and storage totals. They do not expose catalog metadata. Reopening the current build recognizes additional unlinked originals. Unknown catalog versions, extra tables, unexpected columns, views and triggers block changes.
5. **Rebuild preview** replaces only derivative data from the verified original and preserves its file history. A damaged original that fails verification is never returned as a valid download.

The library persists when the browser or launcher closes. The service lifetime still follows the [Phase 1 design](phase-1.md). This phase adds no login item, production migration, billing, new slicing service, remote listener, mobile installation, printer controls or print approval workflow.

## Verification

Run the [project tests](../README.md#checks) and the [browser checks](../test/browsers.md). The model tests generate all their own inputs and run on temporary stores. They cover the six file families, malformed and oversized input, isolation from displays, stale edits, identical originals, interrupted setup and writes, version integrity, backup copies, image generation and interactive controls. The native package check uses an isolated launcher and WebKit. No real printer, user file, Studio installation or account is required.
