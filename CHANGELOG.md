# Changelog

All notable changes to this project will be documented in this file.

## [v0.8.5] - 2026-12-16

### Fixed

* **Restored the 5 s settle delay between default-chain payloads.** v0.8.4
  replaced the fixed delay with a TCP connect probe to elfldr. That probe
  succeeds as soon as elfldr's listening socket accepts the connection into
  its backlog, even while the payload just spawned is still initializing, so
  kstuff-ng, ShadowMountPlus, etaHEN and Payload Manager were launched almost
  back-to-back and the console crashed every time payload loading began. The
  fixed `DEFAULT_CHAIN_DELAY_MS` (5000 ms) spacing is back; resolved
  `sys_dynlib_process_needed_and_relocate`, elfldr v0.28, the launcher retries
  and the availability wait on failed hand-offs remain in place.
* Bumped the embedded unified autoloader version to 0.1.6.

## [v0.8.4] - 2026-12-15

### Updated loader

* **ps5-elfldr updated to v0.28 (`8e1af35`).** The vendored sources and
  pinned release asset moved from v0.26 (`bb1e117`) to v0.28. The loader now
  enables the debug/security flags needed for ptrace itself and uses
  breakpoint helpers to stop just after `sys_dynlib_process_needed_and_relocate`
  and just before `main()`, using firmware-specific offsets (58 on older
  firmware, 63 on 14.00+) instead of repeatedly issuing the relocation syscall.

### Reliability and timing

* **Longer, adaptive wait windows before declaring a stage dead.**
  * `payloads/autoload.js` keeps connecting to elfldr for ~17.5 s with
    exponential backoff (100 ms doubling to a 1 s cap) instead of 50 fixed
    100 ms polls (~5 s), and retries failed chunk writes up to four times with
    250/500/1000 ms delays while catching syscall errors.
  * `payloads/elfldr-check.js` probes the loader six times over ~2.5 s with
    growing delays (200/300/450/650/900 ms) instead of two fixed 300 ms retries,
    so a slow-starting loader is still caught before the kernel exploit; the
    Relapse network preflight re-checks for ~6.5 s (was five checks 400 ms
    apart).
  * The native launcher polls elfldr for up to 28 s with a 100 ms→1 s 1.5×
    backoff, and the prefetch in `frontend/autoloader/app.js` reads the
    cached ELF up to five times with 500/1000/2000/3000 ms delays (~6.5 s).
* **Real delivery retries in the native launcher.** `launch_elf_from_file`
  and `launch_elf_from_memory` now make three real attempts on fresh
  sockets, rewinding files to byte zero, retrying interrupted `send()` calls,
  ignoring `SIGPIPE`, and logging the actual error. The existing 30 s send
  timeout closes a stalled socket so elfldr discards the truncated stream before
  the next attempt.
* **Default chain waits for availability instead of a fixed 5 s sleep.** After
  each payload the autoloader waits until elfldr accepts connections again
  (bounded at 5 s), and a failed hand-off is retried after waiting for the
  loader. This removes the blind ~15 s spacing while still bounding a busy or
  wedged loader.
* **A failed ELF prefetch now recovers through the pre-kernel retry budget.**
  Nothing has touched the kernel when the cached ELF cannot be read, so after
  all five attempts the page schedules the normal pre-kernel automatic reload
  with its visible countdown instead of stopping at a terminal error. Exhausting
  the five pre-kernel retries still asks for a manual relaunch, and the boot is
  still refused before the WebKit stage.
* **Prefetched ELF memory is released after hand-off.** `payloads/autoload.js`
  clears `window.WAMP_PAYLOAD_BYTES` and `window.WAMP_PAYLOAD_NAME` in
  its cleanup path (success or failure) after the transfer finishes, lowering
  peak WebProcess memory during the session.

### Tests

* Updated the ELF-hand-off, loader-check and retry-orchestrator suites for the
  adaptive schedules, write retries, prefetched-memory release and pre-kernel
  prefetch retry behavior.

## [v0.8.3] - 2026-12-11

### Default payload chain

* kstuff-ng v1.04 remains the latest official release (checked 2026-12-11);
  the vendored `payloads/default/kstuff.elf` is unchanged. ShadowMountPlus,
  Payload Manager and the vendored etaHEN are also unchanged.

### Reliability

* **Relapse enables the vendored loader's ROP-worker synchronisation gates.**
  Backported from upstream `ps5-webkit-remote-loader` `a7c1ef7` + `19d35df`
  (made opt-in as in `dcdcf71`): before arming a chain the loader waits for the
  worker to be parked at its saved libkernel wait fingerprint, restores the real
  return address after the chain completes instead of leaving the `pop rsp` hook
  installed while idle, and rejects a syscall whose return slot still holds the
  poison marker because the staged chain never ran. Poops stays on the older
  fire-and-forget path, where the extra polling perturbs its timing.
* **Pre-kernel page reloads no longer consume the kernel retry budget.** WebKit
  heap-placement stalls, the 90 s pre-kernel watchdog and pre-kernel queue
  failures now use a separate 5-attempt session counter. The 3 kernel-phase
  retries remain available for a run that actually reached the kernel, instead
  of being exhausted by two early WebKit reloads.

## [v0.8.2] - 2026-12-07

### Default payload chain

* **kstuff-ng updated to v1.04.** `payloads/default/kstuff.elf` now pins the
  official v1.04 release asset (1,987,896 bytes, sha256 `e026e08c…`);
  `tools/download_deps.sh` verifies the new SHA-256 before staging it. See
  `payloads/default/kstuff-VENDOR.md` for provenance. The 1.04 release makes
  startup and FPKG patch installation faster, fixes a kernel panic that could
  occur when launching a kstuff, improves stability during rest mode, game
  loading and ShellUI patching, fixes occasional `app.db` patch failures,
  hardens SELF, RIF and legacy EEKPFS handling with additional bounds checks,
  and removes unused debugger code.
* **Payload Manager updated to v0.6.6** (was v0.6.5), pinned by tag in
  `tools/download_deps.sh` and verified against the release digest at build
  time. v0.6.6 removes the web server health check introduced in v0.6.4
  (which could restart the server and repeat "Service Restored" notifications)
  and fixes DNS lookups staying broken after one failure when the secondary
  DNS is `127.0.0.2` (common with NanoDNS).
* ShadowMountPlus (latest at build time) and the vendored etaHEN (2.6B, ahead
  of the last public release 2.5B) remain unchanged.

## [v0.8.1] - 2026-12-04

### Default payload chain

* **kstuff-ng updated to v1.03.** `payloads/default/kstuff.elf` now pins the
  official v1.03 release asset (2,020,776 bytes, sha256 `f1401010…`);
  `tools/download_deps.sh` verifies the new SHA-256 before staging it. See
  `payloads/default/kstuff-VENDOR.md` for provenance. The 1.03 release
  improves FPKG installation reliability with cross-lane bootstrap retries and
  a full retry cycle, uses the GET_BACKTRACE dispatch table for the 11.60+
  bootstrap, fixes A53 D-cache invalidation, prevents duplicate FPKG scope and
  plaintext latch slots, returns `EFAULT` on failed remote-syscall
  preparation, retries ShellUI patches and improves the ShellCore scan on
  DevKit/TestKit, and removes unused folder/image mounting code.
* ShadowMountPlus (latest at build time), Payload Manager v0.6.5 and the
  vendored etaHEN remain unchanged.

## [v0.7.9] - 2026-12-03

### Default payload chain

* **kstuff-ng updated to v1.02.** `payloads/default/kstuff.elf` now pins the
  official v1.02 release asset (2,020,776 bytes, sha256 `8c98e80d…`);
  `tools/download_deps.sh` verifies the new SHA-256 before staging it. See
  `payloads/default/kstuff-VENDOR.md` for provenance. The 1.02 release adds
  Devkit/Testkit support and fixes a SELF-launching regression from 1.01.
* ShadowMountPlus (latest at build time), Payload Manager v0.6.5 and the
  vendored etaHEN remain unchanged.

## [v0.7.8] - 2026-12-01

### Default payload chain

* **kstuff-ng updated to v1.01.** `payloads/default/kstuff.elf` now pins the
  official v1.01 release asset (1,966,248 bytes, sha256 `44eccc2e…`);
  `tools/download_deps.sh` verifies the new SHA-256 before staging it. See
  `payloads/default/kstuff-VENDOR.md` for provenance.
* **Payload Manager updated to v0.6.5** (was v0.6.3), pinned by tag in
  `tools/download_deps.sh` and verified against the release digest at build
  time.
* ShadowMountPlus 1.7beta12 and the vendored etaHEN (2.6B, ahead of the last
  public release 2.5B) remain unchanged.

### Performance

* **The payload ELF prefetch now overlaps the launch-consent screen.** The
  fetch is kicked off right after the kernel-state latch, before the user
  makes the Run/Exit decision, so the 13 MB cache read is largely done by the
  time they confirm. The hand-off still waits for it before the module graph
  boots, and a failed prefetch still refuses the boot before any kernel
  contact, so the safety ordering is unchanged.
* **Faster elfldr readiness and probe windows.** `payloads/autoload.js` polls
  the ELF loader every 100 ms instead of 200 ms, and the `elfldr-check.js`
  preflight re-probe window is trimmed from 3×400 ms to 2×300 ms. A loader
  that is already listening is still caught on the first connect, so the
  double-exploit guard is preserved.

## [v0.7.7] - 2026-11-30

### Default payload chain

* **kstuff replaced with EchoStretch's Kstuff NG v1.00.** The new design
  integrates the FPKG method for firmware 12.00–13.60 (by AsakuraFuuko,
  integrated by drakmor) and replaces the drakmor 1.15 DR test builds. It
  remains the first payload in the chain.
* **kstuff-ng is vendored.** `payloads/default/kstuff.elf` pins the official
  v1.00 release asset; `tools/download_deps.sh` verifies its SHA-256 before
  staging it, so builds stay reproducible and offline. See
  `payloads/default/kstuff-VENDOR.md` for provenance and update steps.
* ShadowMountPlus 1.7beta12, Payload Manager v0.6.3 and the vendored etaHEN
  remain unchanged.

## [v0.7.6] - 2026-11-28

### Default payload chain

* **kstuff updated to drakmor's `kstuff-1.15-dr-test4`**, replacing the
  `1.15-dr-test3-stable` build. The new test build targets native fPKG
  support from 12.xx through 13.60, fixes the FPKG issues reported on 12.xx,
  and includes further stability work. It remains the first payload in the
  chain.
* **The vendored binary was refreshed.** `payloads/default/` now carries
  `kstuff-1.15-dr-test4.elf`; `tools/download_deps.sh` verifies its pinned
  SHA-256 before staging it, so builds stay reproducible and offline. See
  `payloads/default/kstuff-VENDOR.md` for provenance and update steps.
* ShadowMountPlus 1.7beta12, Payload Manager v0.6.3 and the vendored etaHEN
  remain unchanged.

## [v0.7.5] - 2026-11-26

### Default payload chain

* **kstuff updated to drakmor's `kstuff-1.15-dr-test3-stable`**, replacing
  kstuff-lite v1.11. This 1.15 DR test build adds the PPR/resume work, fPKG
  scope patches and 13.60 offsets, and community testing reports Rest Mode
  working. It is the first chain payload, as before.
* **kstuff is now vendored, like etaHEN.** The build no longer downloads
  kstuff-lite from GitHub: the binary lives at
  `payloads/default/kstuff-1.15-dr-test3-stable.elf` (SHA-256 pinned and
  verified by `tools/download_deps.sh`) and is embedded from that copy.
  drakmor shared this build through the scene rather than as a tagged GitHub
  release, so vendoring keeps builds reproducible and offline. See
  `payloads/default/kstuff-VENDOR.md` for provenance and update steps, and
  `README.md` / `ARCHITECTURE.md` for the chain and build notes.
* ShadowMountPlus 1.7beta12, Payload Manager v0.6.3 and the vendored etaHEN
  remain unchanged.

## [v0.7.4] - 2026-11-16

### Default payload chain

* **ShadowMountPlus updated to 1.7beta12** (published 2026-11-08, now a
  regular release rather than a pre-release). On top of beta11 it adds the
  configuration format v2 (separate `config.ini` and `profiles.ini`, automatic
  migration and runtime reloads), safer mount and launch recovery with cleaner
  sandbox-layer teardown and M.2 storage handling, library scans that tolerate
  inaccessible folders and source changes, improved metadata/filename handling
  for PS4 trophies, `sce_sys` files and dynamic libraries, browser back
  navigation, an option to disable startup library notifications, and better
  support for long image mount paths.
* kstuff-lite v1.11, Payload Manager v0.6.3 and the vendored etaHEN remain
  unchanged: no newer official release exists for any of them (kstuff-lite's
  13.60 fixes on `main` and its `1.12` branch are still unreleased, and etaHEN's
  GitHub release is still 2.5B).

## [v0.7.3] - 2026-11-10

### Chain pages and payload hand-off

* **The autoload ELF left the chain pages.** It now ships as a cached
  sibling (`/app/<version>/wamphyre-autoload.elf`) shared by both chains,
  instead of ~17 MB of base64 inside each page: the pages parse in ~1.3 MB
  (was 18.5 MB), the AppCache holds ~15.7 MB instead of 37.3 MB (-58%), and
  the installer ELF that embeds the registry shrinks accordingly. The page's
  startup script (`frontend/autoloader/app.js`) prefetches the ELF before
  the WebKit stage -- a network fetch issued after the kernel exploit never
  returns -- validates the ELF header, and hands the bytes to
  `payloads/autoload.js`. A failed prefetch refuses the boot before
  anything runs, exactly like the kernel-state latch. The PC setup host pages
  still embed their installer ELF and skip the prefetch.
* **Zero-copy hand-off to elfldr.** When the payload buffer's backing-store
  pointer can be proved (four sampled dwords must match the bytes), the
  autoload payload sends straight from the page heap: no 12.9 MB mapping, no
  3.2 M write4 calls, 12.9 MB less peak memory during the hand-off. The
  verified mapping copy remains as the fallback, and the log states which
  path ran ("zero-copy" / "mapped copy").

### Reliability

* **Relapse's network preflight waits for DHCP.** A console that just booted
  can lack an interface address for a moment; the preflight now re-checks for
  up to 2 s (reusing one buffer) before stopping the chain with the precise
  reason, instead of stopping the whole run on the first look.
* **The WebKit retry loop is capped.** Every attempt logs a line, which kept
  the 90 s silence watchdog from ever firing; from attempt 25 the page spends
  one of its automatic retries on a fresh heap instead of spinning forever.

### Default payload chain

* kstuff-lite v1.11, ShadowMountPlus 1.7beta11 (the latest official release;
  upstream's 1.7beta12 is still marked prerelease), Payload Manager v0.6.3
  and the vendored etaHEN (2.6B, ahead of the last public release 2.5B)
  remain the newest releases at build time.

## [v0.7.2] - 2026-11-04

### Default payload chain

* **ShadowMountPlus updated to 1.7beta11** (latest official release at
  build time; the previous shipped build carried 1.7beta7). The jump
  includes the redesigned web interface for TV screens and gamepad
  navigation (beta8), SMB2/SMB3 transfers and installation with a
  guest/authenticated switch and a read-only mode (beta9), safe USB
  ejection from the web interface and library operations on other games
  during gameplay while protecting the active game (beta10), and the
  unified PKG installation queue with cover cards for PC, local storage
  and SMB — up to 32 PC files per batch, automatic game → update → DLC
  ordering, queues that survive failures/cancellations, estimated
  remaining time, improved PS4 DLC and PS5 media PKG detection (fixing
  the premature DLC failures 0x80E90004), and json-c leak / I/O error
  fixes (beta11). Removed forced FPKG closure when entering Rest Mode.
* kstuff-lite v1.11, Payload Manager v0.6.3 and the vendored etaHEN
  remain the latest official releases.

## [v0.7.1] - 2026-10-31

### New features

* Bumped version to 0.7.1 and completed full build: installer.elf, wamphyre-autoloader-host.py, and build/autoloader/*.html generated.
* All dependencies (kstuff-lite v1.11, ShadowMountPlus 1.7beta11, Payload Manager v0.6.3, etaHEN) verified as latest official releases.

### Default payload chain

* **ShadowMountPlus updated to 1.7beta7** (latest official release at build
  time, was 1.7-beta5fix1). Since the previous pin upstream fixed sandbox
  cleanup and mount ownership across process handoffs and relaunches,
  ShellCore hook reliability and startup handling while waiting for
  kstuff, duplicate-image remount loops across scan roots, HTTP service
  recovery after rest mode and socket loss, and sandbox USB recovery
  after device removal (beta7). 1.7beta8 (redesigned TV web UI with
  gamepad navigation, PKG installation from storage and PC-browser
  streaming, patch/DLC management, PS4 images and folders, LAN API access
  by default) is published as a prerelease, so the always-latest-official
  policy deliberately does not pick it up yet.
* **The SMP reload watchdog is removed.** v0.6.7 added a resident
  watchdog that re-sent ShadowMountPlus after every game close, because
  upstream 1.7-beta5fix1 could leave a stale prepared/mounted per-title
  state behind and wedge every later scan (upstream issue #153). Upstream
  1.7beta7 fixed the stale-state handling — the issue's original reporter
  confirmed the repro is gone, and the beta6 notes list the sandbox
  cleanup and mount-ownership fixes. With the chain now carrying
  1.7beta8, the workaround is dead weight: the autoloader no longer
  stays alive after the default chain. It launches the chain plus
  Payload Manager and exits; the payloads keep running on their own.
  (The upstream issue is still open pending broader testing; custom
  `autoload.txt` chains were never affected either way.)

## [v0.6.9] - 2026-10-20

### Default payload chain

* **Payload Manager updated to v0.6.3** (pinned release asset; was v0.6.1).
  Upstream v0.6.2 added an optional **Return After Autoload** setting,
  disabled by default, to go back to the dashboard about 3 s after all
  payloads load successfully (results stay visible if anything fails or is
  skipped), an option to hide payload icons on the dashboard for more text
  space, a collapsible release-details section on the payload pages and two
  new languages (Traditional Chinese, Romanian); it also made the ELF
  smaller by replacing the bundled emoji artwork with Twemoji images from a
  version-pinned CDN that are cached for offline reuse, and fixed the
  mobile upload controls. v0.6.3 is the hotfix for emojis that did not show
  up on the PS5. The vendored source tree under
  `third_party/ps5-unified-autoloader/third_party/ps5-payload-manager` is
  updated to the same tag. (pldmgr self-updates on the console from its own
  repository anyway — the pin only sets which version a fresh install
  starts from.)

## [v0.6.8] - 2026-10-16

### Stability & Reliability

* **The SMP reload watchdog retries a failed re-send.** The app-close
  watchdog used to fire the ShadowMountPlus re-send exactly once: a single
  transient send failure (an elfldr still busy, a lost loopback packet)
  silently left the session without a working SMP until the next app
  closed — precisely the wedge the watchdog exists to prevent. It now
  retries up to `SMP_RELOAD_ATTEMPTS` (3) attempts, `SMP_RELOAD_RETRY_MS`
  (2 s) apart, each a fresh connection plus a complete re-send; the
  notification spam stays at one toast, and the failure notification only
  appears once every attempt has failed.
* **Payload sends to elfldr are bounded by a send timeout (30 s).** elfldr
  reads exact lengths derived from the ELF header (`MSG_WAITALL`), so a
  sender that stalls blocked both sides forever: the chain hung in
  `send()` with no verdict and no watchdog could help mid-chain. Every
  send (chain payloads and watchdog re-sends alike) now times out after
  30 s; the timed-out socket closes, elfldr discards the truncated stream
  without executing it (verified: short `recv` returns are fatal in
  `elfldr_read`, nothing loads), and a retry always starts from a fresh
  connection.
* **A failed autoload hand-over is no longer reported as success.** When
  the autoload transfer died part-way ("ELF transfer failed after N
  bytes") the scheduled retry reload stopped at the already-running
  loader probe and was told "ELF loader already running. Nothing to do." —
  a lie, since elfldr holds the port while nothing is loaded and no
  reload can complete the chain. The page now remembers the failed
  hand-over (`wamp_elf_partial` in sessionStorage): the next load's
  already-running stop then demands a reboot instead of the untruth, and
  never reloads again. A delivered "Autoload: sent" clears the marker and
  keeps the classic nothing-to-do message for genuinely-idle sessions.
  Retry behaviour itself is unchanged — the failing run still schedules
  its normal clean retry; only the next load's verdict is honest now.

### Build system

* **The PS5 SDK ships in-repo (`tools/install_sdk.sh`).** The binary SDK
  distribution (v0.44, sha256-pinned, wrappers driving any host LLVM 15–23)
  is downloaded once into `tools/ps5-payload-sdk` (content-ignored) and
  completed with libmicrohttpd 1.0.1 by `tools/build_sdk_deps.sh`, so the
  full build never needs Docker on a machine that ran those two scripts:
  `build_release.sh` prefers the vendored SDK, honours the manual
  `/opt/ps5-payload-sdk` install next, and keeps the Docker image as
  fallback. `installer.elf` and `autoload.elf` link exactly as before; only
  the toolchain provisioning stopped being container-only.

### Tests

* `test_retry_orchestrator.js`: three new scenario groups — the failed
  hand-over marker is set on transfer failure, the next load's
  already-running stop demands a reboot (no reload, latch stays clean, a
  late success line cannot rewrite it), a delivered autoload clears the
  marker back to the classic nothing-to-do, and pre-transfer failures
  leave no marker at all.

## [v0.6.7] - 2026-10-15

### Default payload chain

* **ShadowMountPlus is reloaded automatically after every game close.**
  SMP keeps per-title runtime state (mounted/prepared books, kstuff's
  auto-pause) that can go stale after a game closes on some firmwares
  (upstream issue #153, open in 1.7-beta5fix1): once wedged, every later
  scan stays queued and no new title mounts until the payload is
  re-sent — the "mount one app and no other mounts afterwards" failure,
  while already-installed homebrew keeps launching because it never goes
  through SMP's mount pipeline. The unified autoloader now stays alive
  after the default chain as a small watchdog: it polls the running big
  app and, each time one closes, re-sends the embedded SMP ELF. Re-sending
  is the upstream-documented workaround and is safe by design — a fresh
  instance SIGTERMs the old one, whose shutdown path restores kstuff and
  releases its mounts, then takes over with clean state and rescans. A
  reload also repairs an SMP launch that failed during the chain itself.
  Custom `autoload.txt` chains are unchanged and keep full control.
* **Byepervisor removed from the default chain.** The v0.6.6 chain gate
  never actually launched it: it compared `kernel_get_fw_version()` against
  `0x0d3c0000`, but the kernel reports `0x13600000` on 13.60 (as the
  payload's own `kdlsym()` shows), so the step was skipped silently on every
  console. Fixing the constant would have made it launch for real — and
  hardware testing plus three upstream reports on 13.60 (Byepervisor-Reborn
  issues #8, #14, #15, all after our pinned commit) show that arming the
  hook freezes and powers the console off within seconds, before Rest Mode
  is even entered; upstream #16 also reports legitimate licences revoked
  after use. A chain step that can power off the console contradicts what
  this fork exists for, so the launch step, the embedded payload and its
  README section are removed. The source stays vendored (inert) at
  `third_party/byepervisor-reborn/` with an updated
  `WAMPHYRE_VENDOR_NOTE.md` documenting why, so it can return once upstream
  fixes the stability problems. Anyone who wants to experiment can still
  build it from that tree and send it manually through Payload Manager, at
  their own risk.
* **Payload Manager updated to v0.6.1** (pinned release asset; was v0.5.2).
  Upstream v0.6.0 rebuilt the repository browser into a full store view
  with search and live install badges, added cross-browser favorites stored
  on the console, and controller/History navigation for modals; v0.6.1
  restored automatic Disc Player termination on startup for BD-JB users.
  The vendored source tree under
  `third_party/ps5-unified-autoloader/third_party/ps5-payload-manager` is
  updated to the same tag. (pldmgr self-updates on the console from its own
  repository anyway — the pin only sets which version a fresh install
  starts from.)

## [v0.6.6] - 2026-10-14

### Default payload chain

* **Byepervisor hypervisor unlock on firmware 13.60.** The default chain
  now ends by arming [PS5Dev/Byepervisor-Reborn](https://github.com/PS5Dev/Byepervisor-Reborn)
  on 13.60, after kstuff-lite, ShadowMountPlus, etaHEN and Payload Manager
  are already running — nothing in the chain waits on it, and the console
  behaves exactly as before until the user chooses to enter Rest Mode and
  resume. After that round-trip the hypervisor's nested-paging protections
  are gone until the next full power cycle: kernel `.text` becomes
  readable and writable, which is what advanced payloads that need real
  kernel patching require, and payloads loaded afterwards (through Payload
  Manager, for example) run on the unlocked kernel. The unlock is
  optional — skipping the Rest Mode round-trip changes nothing about how
  the jailbreak works. The payload is vendored as source at
  `third_party/byepervisor-reborn/` (pinned upstream commit, plain
  directory), built with the PS5 Payload SDK, and embedded with one patch:
  the upstream demonstration write into kernel text is removed. Only 13.60
  is routed to it, and the payload additionally self-guards on unsupported
  firmware. Its offset table was verified byte-exactly against a live
  13.60 kernel dump (`RESEARCH/verify-offsets.js`).

## [v0.6.5] - 2026-10-13

### Stability & Reliability

* **Launch consent screen (Run/Exit).** Before anything runs — the module
  graph has not even booted — the chain page now shows one confirmation
  screen. It warns that a console fresh from a power cut or a Rebuild
  Database should be rebooted once first (a kernel exploit on a busy,
  just-rebuilt system is more likely to panic, a panic is another improper
  shutdown, and on a freshly repaired filesystem that is the path to a
  rebuild loop or a reformat), and that the `checking aio groups: n/N`
  sweep lines are progress, not a freeze. `Run` starts the exploit and
  remembers the choice in sessionStorage for the browser session, so
  automatic retries never re-ask; `Exit` stops boot with the builder's
  documented startup throw, leaving a final notice and running nothing at
  all. The kernel-state latch still runs first, so dirty or interrupted
  sessions are refused without asking. `app.js` now runs at the builder's
  startup top level (no IIFE): a nested async IIFE would detach from the
  builder's await and its rejections would stop nothing — top-level
  `await` suspends boot until the choice is made, and a top-level `throw`
  is what refuses it.
* **The release installer keeps the name `installer.elf`.** The version
  lives inside the binary (`WAMP_FULL_VERSION`) and in the
  `/app/<version>/` cache layout it installs; the PC host is still written
  as `wamphyre-autoloader-host_v<version>.py`, and the host pages embed
  the installer under a versioned virtual name automatically
  (`HOST_PAYLOAD_VIRTUAL` in the Makefile).

## [v0.6.4] - 2026-10-13

* **Branding: the browser header says "by Wamphyre".** The page title, the
  installer page and the generated build titles no longer credit PLK in the
  UI; PLK moves to the top of the credits where the fork belongs.
* **README rewritten:** shorter, focused on the fork's strengths — the
  jailbreak-and-payloads-in-one-launch experience, the built-in default
  chain, and the kernel-state safety model.
* `DONATE.md` removed.

## [v0.6.3] - 2026-10-13

### Stability & Reliability

* **Relapse defuse: transient sysctl-window failures no longer kill the run.**
  The window the slow kernel path uses drops the occasional read or write
  (measured live on 13.60: ~1 drop per run in ~600 window ops), and a single
  dropped op left an armed AIO group unverifiable — which the defuse counted
  as a skip, failing the whole gate and demanding a reboot. That was the
  "casi siempre falla en checking AIO groups" failure mode. Every defuse
  access is now retried with a forced full window re-aim (10 ms apart, 3
  attempts); a failure that persists through all attempts is still returned,
  so the verdict stays conservative. A failed head read can no longer be
  mistaken for an already-clear group (`rv` is checked before the
  already-clear accounting), and the sweep prints one progress line per
  armed group so a moving defuse never looks like a frozen page.

### Default payload chain

* **Default payload chain for unconfigured consoles.** When no
  `autoload.txt` exists, the autoloader now runs a built-in chain —
  kstuff-lite and ShadowMountPlus (each always fetched from its official
  release at build time), then the vendored etaHEN with its config template
  installed if missing (built-in FTP on port 1337, FPS meter off; an
  existing config is never touched) — each spaced 5 seconds apart, and
  finally Payload Manager as the manager UI. The unified autoloader ELF is
  now built locally from the vendored sources instead of downloaded from an
  upstream release.

## [v0.6.2] - 2026-10-12

### Stability & Reliability

* **Explicit cleanup verdicts gate every retry**: a kernel-phase failure is only
  retryable when the payload itself vouched for the kernel state. Poops already
  prints a verdict banner; Relapse now ends every run with one too — `rescue()`
  aggregates the AIO group defuse, the oid restoration, the crossed-pipe
  disarmament and the parked-worker release, and prints exactly one verdict
  line. A failure that says nothing about the kernel state is no longer
  assumed to be clean, so Relapse stops that used to auto-retry over an
  unvouched kernel now demand a reboot instead. Pre-kernel failures (a refused
  prefetch, missing loader hooks) vouch for themselves with "the kernel was
  never touched" and stay retryable.
* **Relapse refuses to escalate over armed AIO groups**: `defuseAioGroups()`
  returns whether the armed waiters were cleared, and `run()` now honours that
  result — a failed defuse stops the exploit before the privilege escalation
  and payload launch instead of carrying on over live waiters. Cleanup errors
  that were only logged (an unrestorable oid state, a pipe buffer that stayed
  crossed, unreleased parked workers, a skipped restoration when the fast
  kernel write path never came up) now feed the verdict: the run is not treated
  as a success, no krw handle is published, nothing is sent over the kernel,
  and the page's latch records it as dirty.
* **A pending watchdog reload can never fire mid-exploit**: a reload the
  pre-kernel watchdog scheduled while the page was silent is cancelled — and
  its spent retry attempt refunded — the moment the kernel payload starts.
  Previously the countdown kept running and could tear down the WebProcess in
  the middle of the kernel race, the one reload this orchestrator exists to
  prevent.
* **A late success cannot rescue a dirty verdict**: success markers no longer
  clear the retry state or record `clean` in the kernel-state latch once a dirty
  marker was seen. Previously a late "Autoload: sent" after a dirty failure
  erased the reboot demand from the latch, and the next launch would re-exploit
  over a kernel the previous run left modified.
* **A payload timeout stops the queue**: the standalone queue's deadline only
  ends the wait, it does not cancel the payload, so an overrun now stops the
  queue with "may still be running" instead of starting the next payload
  alongside one that may still be executing. New regression coverage in
  `tools/test_payload_queue.js`, alongside new orchestrator tests for the
  pending-reload cancellation, the sticky dirty verdict and the
  explicit-verdict retry rule, and upstream selftest coverage for Relapse's
  verdict lines.

## [v0.6.1] - 2026-10-08

### Wamphyre fork

* **Renamed to Wamphyre Autoloader** across the whole project: homescreen app
  (new Title ID `WAMP00001`), installer logs (`[WAMPI]`), artifacts
  (`wamphyre-autoloader-installer_v*.elf`, `wamphyre-autoloader-host_v*.py`),
  SDK docker image, web storage keys (`wamp_exploit`, `wamp_pending`,
  `wamp_kernel_state`, `wamp_rt_count`) and CI workflows. After a successful
  install, the legacy upstream app (`WKAL00001`) is uninstalled automatically,
  and stale legacy installer processes (`wkali.elf`) are killed on startup, so
  an unprotected upstream install can never be launched by accident.
* **New application icon**: a bat silhouette over a blood moon, generated from
  a new master `assets/icon.svg` (`make icons` now also falls back to
  cairosvg when rsvg-convert is unavailable).
* **Vendored upstream trees**: `third_party/` no longer uses git submodules —
  the upstream projects are plain directories in this repository, and
  `tools/download_deps.sh` pins the payload release tag instead of reading it
  from submodule metadata. `.github`, `.gitignore` and the CI workflows were
  restored after the repository move, with the Wamphyre naming applied.

### Stability & Reliability

* **Kernel-state latch (Relapse's missing safety net)**: the page now records each
  run's kernel outcome in sessionStorage — `inflight` while the kernel exploit
  runs, `clean` or `dirty` at the queue summary. A launch that finds `dirty` or
  `inflight` refuses to boot at all and demands a reboot, instead of firing
  Relapse's AIO use-after-free a second time over a kernel the previous run may
  have left half-modified. Rebooting the console clears the latch. Poops has had
  an equivalent latch of its own; Relapse had none.
* **Automatic retry with a safety gate**: the autoloader page now watches its own
  run. Clean failures (nothing left armed in the kernel) reload the page and
  re-run the whole chain automatically, up to 3 times per session with a visible
  countdown; dirty failures refuse to re-exploit and demand a reboot instead —
  re-running the kernel exploit on a half-modified kernel is what turns a failed
  run into a console panic.
* **Pre-kernel watchdog**: a wedged or silent WebKit stage before any kernel
  contact now recovers with an automatic reload instead of freezing on a dead
  page. The kernel stage itself is never interrupted.
* **Relapse network preflight**: Relapse requires a network interface with an
  address for its kernel-base leak. The autoloader now checks this before the
  kernel exploit starts and stops with a clear, non-retryable message when the
  console has no active connection, instead of burning a full exploit attempt
  on a guaranteed failure. Poops works offline and is never asked.
* **elfldr startup window**: the ELF loader check now re-probes briefly instead of
  trusting a single refused connection, so a loader that is still starting up
  is not mistaken for a dead one.
* **ELF transfer retries**: a failed chunk write during autoload is retried before
  the transfer is called off, so a transient hiccup does not waste a successful
  kernel exploit.
* New offline test suites for the retry orchestrator, the kernel-state latch and
  the network preflight (`tools/test_retry_orchestrator.js`), alongside updated
  payload checks.

* **9.05, 11.40 & 11.60**: Added missing offsets to fix Poops support.
  *(Note: Relapse remains unsupported on 9.05 and 11.40)*

## [v0.6.0] - 2026-10-07

### Unified Architecture & Upstream Remote Loader Base
* **Single Shared Base**: WebKit Autoloader is now built on top of [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader), unifying the userland exploit runner, ROP primitives, and payload pipeline across both Poops and Relapse.
* **Developer Iteration & Contributions**: Developers looking to experiment with, test, or improve Poops or Relapse can now do so easily in [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader) by loading payloads over the network (port 9027). Any improvements made in that repo can be contributed upstream to directly benefit both projects.

### Dropped umtx2 (FW <= 5.50)
* **Dropped Legacy umtx2 Support**: Support for firmwares 1.00–5.50 via umtx2 has been dropped in this release. That path was not receiving updates and was blocking development and architectural changes.
* **Future Lower Firmware Support**: Support for lower firmwares may be added back in the future if it is added to [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader). Contributions to bring lower firmware support to the new unified base are welcome!

### Exploit & Stability Improvements
* **Relapse Stability**: Stability and reliability improvements for the Relapse chain.

---
For changelogs of previous releases, see [GitHub Releases](https://github.com/itsPLK/ps5-webkit-autoloader/releases).

