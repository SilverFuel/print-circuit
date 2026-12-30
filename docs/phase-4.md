# Print Circuit · Phase 4 — Private phone access

Use the computer with your model library as the host. An enrolled phone, tablet or second computer can open that same library and its slicing queue through private HTTPS. The host runs Bambu Studio and keeps the originals. The phone app also shows recent printer reports.

**Private access starts off.** Normal local use, the sample room and paired displays do not require Tailscale. Print Circuit never submits a print, changes printer modes, extracts account credentials or sends a printer command. Leave Bambu Cloud and Handy connected.

## Before you start

- Use a private, trusted Mac or Windows host. Keep its operating system account and local dashboard out of other people's hands. Other programs on this computer can reach the local dashboard. Avoid using shared computers for owner access.
- In **Workshop → Models**, create the library if needed. Back up the whole `models.local` folder with the app stopped. [Existing browser records](../README.md#move-or-protect-workshop-records) have a separate backup.
- Connect [Tailscale](https://tailscale.com/download) on the host and on the phone. Use the same personal login on both. A tagged machine does not supply the personal owner identity this feature needs. Keep the host awake. Use the standard Tailscale app location on Mac or the standard Program Files installation on Windows.
- The tailnet needs MagicDNS, HTTPS certificates and permission to use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). Review [certificate transparency](https://tailscale.com/docs/how-to/set-up-https-certificates) before proceeding. A public log can contain the computer’s full DNS name, even though the application is private.
- Confirm that only the owner can connect to the chosen TCP port on this host. Check [grants](https://tailscale.com/docs/features/access-control/grants) and existing ACLs, including wildcard and group access. A narrow grant does not cancel a broader grant. Have the tailnet administrator check the effective policy if needed. Print Circuit can check the identity and Serve configuration on the host. It cannot audit or change network policy.
- Keep Funnel disabled and leave the router alone. Never point Serve or another proxy at dashboard port `49731`, a paired screen or the model directory. Do not share the host node or its private address publicly.

## Pair a device

1. On the host’s local dashboard, choose **Settings → Private access**. Before the first printer is connected, **Private access** is also on the setup screen.
2. Choose **Check Tailscale**. This reads the local node and Serve status. Confirm the personal login and HTTPS name. The host offers unused ports between `8444` and `8453`. Pick the port covered by your owner restriction. Reuse the same address and port on later starts so the installed app and browser storage still match.
3. Once the policy is restricted, check the confirmation box and choose **Start private access**. Wait for **Private access is on**. Only this action starts a foreground Serve route. Existing routes stay in place.
4. While connected to Tailscale, scan the QR or use **Copy address**. Check that the address matches the host. A QR contains the address alone. Never bypass an HTTPS warning.
5. Install before entering a code if you want the home-screen app. You can also use a normal browser.
   - On [iPhone](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) or iPad, use Safari’s **Share → Add to Home Screen**. Turn on **Open as Web App** if it appears, then tap **Add**.
   - On [Android](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en), use **Install app** if offered. In Chrome’s menu look for **Add to Home screen** or **Install and create shortcut**, then **Install**.
   - Open the new icon. An installed app may have storage separate from the original browser. Use a separate code for each browser or device.
6. On the host choose **Create code**. Enter the 12 characters on the phone within five minutes. A code works once. **Replace code** retires the previous code. Five wrong attempts retire a code. The host issues up to five codes per five minutes.
7. Only select **Remember this device** on a device you control. Otherwise use a fresh code after a full reload or new launch. With a remembered device, choose **Sign in on this device** to start a new session. Lock your phone when it is unattended.

## What follows you

| Area | Shared through the host | Behavior |
| --- | --- | --- |
| Models | Originals, thumbnails, versions, favorites, folders, categories, tags, notes and archives | Import up to 50 files at a time, 64 MiB each. Search, filter, edit, organize and restore versions. Use the list or thumbnail grid. |
| Slices | Installed stock presets, saved profiles, jobs, estimates, layer previews and completed downloads | Prepare a specific version and start slicing explicitly. The host keeps working after the phone disconnects. No automatic print handoff. |
| [Print review](phase-5.md) | Completed plate, printer choices, AMS readings and handoff status | Enrolled owners can review and approve one file handoff. Delivery, revocation and reconciliation remain host-only. |
| Fleet | Visible printer names, models, connection state, recent activity, progress, layers, time remaining and temperatures | Read-only. Local monitoring must be on. Missing and stale reports stay distinct. The phone receives no address, serial field, file name, access code or raw report. |
| Account | The current session’s expiry and sign-out controls | Each enrolled browser keeps its own authorization. |

The phone and local dashboard use one database on the host. Open views check for changes roughly every four seconds. Fleet checks roughly every three seconds. Switching back to the app checks the session again. Background reads do not extend an idle session. An open older version stays selected when a new version arrives. Unsaved edits and selections retain their original revisions. If another browser has saved a change, check the new version before applying your edits.

Enabling private access leaves all existing Workshop data in its original browser. [Phase 6 production](phase-6.md) offers a separate, explicit host setup for six Workshop sections. Only enrolled owners can use the mobile production view after setup. Automatic observations, service logs and display preferences remain in their original browser. Sample content never enters the owner library. A paired display’s six-digit code grants no owner access. Printer configuration, diagnostics, other screen pairing, device approvals, storage creation, indexing and recovery stay on the host.

[Model limits](phase-2.md) and [slicing safeguards](phase-3.md) still apply. Complex STEP previews are approximate. Slicing uses a derived mesh and stock presets. Review estimates, omitted travel and tool-change warnings in Studio. [Phase 5](phase-5.md) adds checks for a proposed AMS slot and an explicit file approval. The final device, AMS mapping and any print start stay in Studio.

## If the connection drops

The phone hides its workspace. Reconnect Tailscale and check that the host is awake. The app can recheck an existing session on reconnect. **Check connection** does this manually. A form may survive in memory in that window until its session expires. Closing or reloading can lose drafts.

A request might have finished before the connection dropped. Inspect the library or queue first. An interrupted import batch stops at the uncertain file. Remaining files are left unsent. The phone never automatically retries a write or submits a second job. The service worker only supplies an offline explanation for the home page. It has no model cache, offline queue or background upload. Explicit downloads remain on the device after sign-out.

## End or replace access

- **Account → Sign out & forget** revokes the current device’s registration and associated sessions on the host and removes the local signing key. An unremembered session shows **Sign out**. If the device is lost or sign-out cannot be confirmed, use the host controls.
- On the host, **Revoke all** invalidates every session, unspent code and remembered device while keeping the private address on. Create fresh codes for the devices you still use.
- **Stop private access → Stop and forget** ends the route and clears all grants. Saved models, profiles and completed results are unchanged. Queued slices can still finish. Closing a browser tab alone leaves active private access running.
- **Settings → Stop** controls local printer monitoring and shared displays separately. To upgrade, stop private access and screen sharing, and wait for slicing to finish. On Mac, quit the app from the Dock. On Windows, reopen the launcher if needed, stop access, close all dashboard tabs and allow about a minute for exit. A full quit interrupts unfinished jobs and forgets all mobile grants. No authorization survives a restart of the host.
- If the host says access is blocked during shutdown, the listener is rejecting requests while the app checks whether forwarding ended. Inspect **Tailscale Serve status** on the host. Keep any other route intact. Do not reset Serve. If the app was forcibly terminated, check that the dedicated route has disappeared before reusing it.

## Verify the connection

After you have authorized and started the route on your own tailnet, verify these steps using an unimportant test model.

1. Compare `tailscale serve status` before and after. Only the chosen private HTTPS port should be added. Check the host’s owner restriction and confirm there is no public endpoint.
2. With the phone on cellular data and Tailscale connected, open the installed app and sign in. With Tailscale disconnected, a new navigation should show an offline or connection error. Reconnect to continue.
3. Favorite the test model on the phone. Keep Models open on the desktop and verify that the favorite appears. Edit a tag on the host and confirm the phone updates. Try a second save from an older open form and verify that it requires review.
4. If Studio is installed, prepare a test version, queue a slice and inspect its layers from the other device. Do not send it to a printer.
5. Choose **Revoke all** on the host and check that the phone locks on the next request. Stop private access and confirm that the original Serve routes are unchanged. The local dashboard should still work.

## Implementation and recovery

The host uses the installed [Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve) on demand. A dedicated temporary listener binds to `127.0.0.1`. Its allowed mobile assets and APIs are independent of the desktop handler. A short-lived local review ticket binds the chosen node, identity and port. Before returning the private address, the host rechecks the node and verifies the exact foreground HTTPS proxy. It checks again about every 30 seconds, refuses stale verification and withdraws access on failed checks. It does not run a background Serve command, reset Serve or enable Funnel.

Every mobile request requires the expected host and [Serve identity header](https://tailscale.com/docs/features/tailscale-serve#identity-headers). A private operation also requires an active owner session. The secure, HTTP-only, strict same-site cookie is paired with a separate in-memory token on reads and writes. A cookie alone cannot retrieve a session. Writes require the exact HTTPS origin. The desktop’s direct route and paired displays cannot use the phone cookie.

A session expires after 30 minutes of inactivity or 12 hours total. Up to eight sessions and eight remembered registrations are held in memory. An optional [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/generateKey) signing key is non-exportable and kept in the enrolling browser’s IndexedDB. It signs a one-use challenge for this exact origin. Only its public key and a random identifier are registered on the host, for up to 30 days while access stays on. Treat an unlocked remembered device as having owner access.

If the name or port changes, open the new address, reinstall the icon and enroll again. If storage reports an interrupted save or needs setup, use **Workshop → Models** on the host. Stop the host before restoring the entire model folder. Phase 4 adds no database migration. To roll back, stop access, quit and open the earlier build using the same private data folder. Run only one host against the folder.

The phone library takes design cues from [Printventory](https://github.com/TechJeeper/Printventory), including thumbnail browsing, compact list view and touch-friendly filters. Print Circuit retains its own catalog, viewer, data formats and authentication. The reference checkout is separate from the application and both launcher payloads.

For local development, run the [project checks](../README.md#checks) and [browser tests](../test/browsers.md#private-https-and-mobile-installation). The test host uses synthetic identities and a disposable HTTPS proxy confined to loopback. It never starts Tailscale, contacts printers or changes network policy.
