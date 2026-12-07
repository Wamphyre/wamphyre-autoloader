# Wamphyre vendor note — kstuff-ng v1.04

`kstuff.elf` is **vendored as a binary**, like `etaHEN.elf` in this
directory. It is not downloaded at build time.

## What it is

- **Payload:** Kstuff NG 1.04 by EchoStretch (the ELF prints
  `Welcome To Kstuff NG 1.04`).
- **Design:** EchoStretch's new kstuff implementation, built on the work of
  sleirsgoevy and the wider kstuff contributors. It supports firmware
  1.00&ndash;13.60; the native FPKG method for 12.00&ndash;13.60 comes from
  AsakuraFuuko and was integrated by drakmor.
- **Role in the chain:** first default-chain payload. It provides the kernel
  patches the rest of the chain expects (ShadowMountPlus mounting, etaHEN's
  app jailbreak). etaHEN's own bundled kstuff stays disabled by the config
  template (`[kstuff] autoload=false`), so there is exactly one kstuff.
- **Release notes:** changes since v1.03 make startup and FPKG patch
  installation faster (Pharaoh2k), fix a kernel panic that could occur when
  launching a kstuff (Pharaoh2k), improve stability during rest mode, game
  loading and ShellUI patching, fix occasional `app.db` patch failures,
  harden SELF, RIF and legacy EEKPFS handling with additional bounds checks,
  and remove unused debugger code and pre-worker A53 reads while improving
  build reliability and diagnostics. The upstream release note labels this
  build "Kstuff-ng 1.04 Beta"; it is published as the official v1.04 release.

## Why it is vendored

This build is an official release, not a scene-only test binary:
[EchoStretch/kstuff-ng v1.04](https://github.com/EchoStretch/kstuff-ng/releases/tag/v1.04)
publishes the exact asset `kstuff.elf`. It is still committed here, like
etaHEN, so every build of this repository embeds the same tested bytes,
without network access or a moving upstream asset.

## Integrity

```
file:    kstuff.elf
size: 1,987,896 bytes
sha256: e026e08c000faba8a9efc22e37380f689f4978133ed2bfaff7f2f7d863bb0d00
release: https://github.com/EchoStretch/kstuff-ng/releases/tag/v1.04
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
