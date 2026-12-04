# Wamphyre vendor note — kstuff-ng v1.03

`kstuff.elf` is **vendored as a binary**, like `etaHEN.elf` in this
directory. It is not downloaded at build time.

## What it is

- **Payload:** Kstuff NG 1.03 by EchoStretch (the ELF prints
  `Welcome To Kstuff NG 1.03`).
- **Design:** EchoStretch's new kstuff implementation, built on the work of
  sleirsgoevy and the wider kstuff contributors. It supports firmware
  1.00&ndash;13.60; the native FPKG method for 12.00&ndash;13.60 comes from
  AsakuraFuuko and was integrated by drakmor.
- **Role in the chain:** first default-chain payload. It provides the kernel
  patches the rest of the chain expects (ShadowMountPlus mounting, etaHEN's
  app jailbreak). etaHEN's own bundled kstuff stays disabled by the config
  template (`[kstuff] autoload=false`), so there is exactly one kstuff.
- **Release notes:** changes since v1.02 improve FPKG installation
  reliability (retry the bootstrap on the other A53 lane and retry the full
  installation cycle when both lanes run the stock handler), use the
  GET_BACKTRACE dispatch table for the 11.60+ FPKG bootstrap, fix A53 D-cache
  invalidation so the worker also reads the final cache line, prevent
  duplicate FPKG scope and plaintext latch slots for the same thread, return
  `EFAULT` when remote syscall preparation fails after resolution, retry
  ShellUI patches as the process and trophy libraries become ready, improve
  the bounded ShellCore patch scan on DevKit and TestKit, and remove unused
  folder and image mounting code. The upstream release note labels this build
  "Kstuff-ng 1.03 Beta"; it is published as the official v1.03 release.

## Why it is vendored

This build is an official release, not a scene-only test binary:
[EchoStretch/kstuff-ng v1.03](https://github.com/EchoStretch/kstuff-ng/releases/tag/v1.03)
publishes the exact asset `kstuff.elf`. It is still committed here, like
etaHEN, so every build of this repository embeds the same tested bytes,
without network access or a moving upstream asset.

## Integrity

```
file:    kstuff.elf
size: 2,020,776 bytes
sha256: f14010100ae5eff5c198f28e66cbe93e5f00c6fc3a276036025ea1e414e3c701
release: https://github.com/EchoStretch/kstuff-ng/releases/tag/v1.03
```

`tools/download_deps.sh` verifies this hash before staging the binary as
`third_party/ps5-unified-autoloader/payloads/kstuff.elf`; `make payload-deps`
fails rather than embedding a different file. If the binary is ever replaced,
update the hash here and in `tools/download_deps.sh`.

## Updating it

1. Download the new `kstuff.elf` from an official kstuff-ng release.
2. Replace `payloads/default/kstuff.elf`.
3. Update the `size`, `sha256` and `release` values above and the
   `KSTUFF_VENDORED` / `KSTUFF_SHA256` pair in `tools/download_deps.sh`.
4. Update the chain name in
   `third_party/ps5-unified-autoloader/src/default_chain.c` if the version
   changed, then rebuild with `BUILD_TYPE=stable ./build_release.sh`.
5. Record the change in `CHANGELOG.md`.

## Licensing

kstuff-ng is distributed under the GNU General Public License v3.0
([LICENSE](https://github.com/EchoStretch/kstuff-ng/blob/main/LICENSE)).
The binary is vendored with full attribution to EchoStretch, sleirsgoevy,
AsakuraFuuko, drakmor and the kstuff contributors.
