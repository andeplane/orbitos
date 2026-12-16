# Orbit’s Linux guest

The browser runs an i686 Linux PC through v86. The 128 MiB guest boots a Buildroot kernel and initramfs, mounts the in-memory 9p share, and installs a small `orbit` executable from `guest.js`. The emulator has no network relay. In the standalone HTML the boot images come from embedded binary data. With a static server the browser first fetches the files under `vendor/`.

Before serving, testing or packaging the optional 32-bit preview from source, run this from the repository root with Python 3.9 or newer.

```sh
python3 tools/fetch-preview.py
```

The script downloads the three boot images from upstream, verifies their SHA-256 hashes and installs them in `web/linux/vendor/`. It reuses verified local copies. The standalone HTML embeds those images, so review the redistribution notes below before sharing a build.

Try these commands inside Linux.

```sh
uname -a
cat /proc/uptime
pwd
orbit system.describe
orbit object.list '{"type":"task"}'
orbit object.create '{"type":"note","title":"From Linux","body":"Created through the guest CLI."}'
```

The shell can modify the active workspace through allowed Orbit commands. Only run trusted commands and scripts. Linux runs as guest root. Treat this small, historical system as a local experiment.

## How the bridge works

- The UI sends noninteractive shell scripts through 9p. A serial event wakes the guest. Output includes stdout and stderr, and a nonzero exit rejects the request with `code` and `output`. Each invocation uses a fresh shell. The current directory and the guest filesystem persist for this boot.
- Linux programs use `orbit COMMAND '[JSON object]'`. The command writes the name and argument to a 9p file. The browser checks it via the application’s allowlist and replies with JSON. A failing request produces JSON and a nonzero status. The browser never executes guest output as JavaScript.
- The guest starts in `/orbit`. `linux.export` copies the body of a workspace object to `/orbit/<id>.txt`. Edit this copy with Linux tools and run `linux.import` to save it back. Each text transfer is limited to 2 MiB. The guest filesystem is volatile. Reloading loses unimported edits.
- A hung foreground command stops the VM after 30 seconds. Boot again to get a fresh machine. Browser background suspension can interrupt the guest.
- To run the focused browser test from the project root, make `playwright-core` and Chromium available and run `BROWSER_PATH=/path/to/chromium node tests/guest.browser.mjs`. The test switches the browser offline after boot.

## Vendored runtime

All assets are unmodified upstream binaries or modules. SHA-256 hashes are listed below. Licenses are in `vendor/LICENSE.*`.

| Files | Origin | Notices |
| --- | --- | --- |
| `libv86.mjs`, `v86.wasm`, `v86-fallback.wasm` | [v86 package 0.5.494](https://registry.npmjs.org/v86/-/v86-0.5.494.tgz), [source commit 3d290f2](https://github.com/copy/v86/tree/3d290f2fcdde31e41a70374fc87fc6ba19bc6849) | BSD-2-Clause, `LICENSE.v86`. See also `LICENSE.qemu`, `LICENSE.softfloat`, `LICENSE.zstd`, and `LICENSE.xxhash` for components. |
| `seabios.bin`, `vgabios.bin` | [v86 BIOS directory and build instructions](https://github.com/copy/v86/tree/3d290f2fcdde31e41a70374fc87fc6ba19bc6849/bios), [SeaBIOS rel-1.16.2](https://github.com/coreboot/seabios/tree/rel-1.16.2) | LGPL v3, `LICENSE.seabios` and `LICENSE.gpl3` |
| `linux.bin` | v86’s [Buildroot bzImage](https://i.copy.sh/buildroot-bzimage.bin), Linux [5.6.15](https://cdn.kernel.org/pub/linux/kernel/v5.x/linux-5.6.15.tar.xz) with BusyBox [1.31.1](https://busybox.net/downloads/busybox-1.31.1.tar.bz2) | Kernel and BusyBox GPL v2, `LICENSE.linux`. BusyBox © 1998–2015 by many authors. The image also contains Buildroot userland and libraries. |

The kernel and BusyBox links identify upstream source releases. The exact Buildroot configuration, patches, and complete corresponding source for this prebuilt system have not been established. Before publishing or redistributing this prototype, obtain those materials from the image builder or replace the image with a reproducible build and supply the corresponding source and notices.

```text
65891be1bf55be4f6d77e29e0aedd3c661c723916063620b14432d321cbba1c9  libv86.mjs
89743e8a7cceb91f8a702b0bd84b975711e7feacff7803f577cde3cb4087502a  v86.wasm
bf0ad6785498c743803117ac2d2f780d1d193afe98627e353cc91a9ac736bfd2  v86-fallback.wasm
73e3f359102e3a9982c35fce98eb7cd08f18303ac7f1ba6ebfbe6cdc1c244d98  seabios.bin
a4bc0d80cc3ca028c73dafa8fee396b8d054ce87ebd8abfbd31b06b437607880  vgabios.bin
7befbaea31e249d9a518c4b95fa42b2a193d0e3de46250d617cbdeb866ee28b0  linux.bin
```
