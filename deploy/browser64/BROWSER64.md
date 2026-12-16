# OrbitOS in a 64-bit browser VM

This edition runs a full Debian 13 machine in a desktop browser. The [Tidemark SDK](https://github.com/tidemarksh/tidemark/blob/main/docs/sdk/README.md) supplies the CPU emulator, UEFI firmware, disks, network card and graphical display. The local server supplies static files. The VM runs in the tab and stops when you close it. For unattended jobs, use the [installed desktop VM](../../FULL-OS.md).

## Start from the project folder

Use a regular desktop Chrome profile, Node.js 22 or later, npm, Python 3, and either macOS hdiutil or Linux xorriso. Incognito storage can fill up while Debian installs packages. The loader checks for at least 6 GiB of available browser quota on first use. Allow additional free space for dependencies, the guest and its applications. The local relay build also needs stable Rust and Cargo.

1. Download the [Debian 13 generic AMD64 QCOW2 image](https://cloud.debian.org/images/cloud/trixie/latest/debian-13-generic-amd64.qcow2) and check the matching entry in [Debian’s SHA-512 list](https://cloud.debian.org/images/cloud/trixie/latest/SHA512SUMS). For an Arm guest, select the [ARM64 image](https://cloud.debian.org/images/cloud/trixie/latest/debian-13-generic-arm64.qcow2) and choose ARM64 at startup. Both machines use software emulation.
2. From the OrbitOS project root, create the installer CD and start the loader.

   ```sh
   python3 -B deploy/full/build.py --seed-only ../browser-media
   cd deploy/browser64
   npm ci --ignore-scripts
   npm start
   ```

3. From the project root in another terminal, start the [official Tidemark relay](https://github.com/tidemarksh/tidemark/blob/main/docs/hosting/relay.md) with `sh deploy/relay/start.sh`. It builds the first time. Leave it running while the guest needs internet. The default setup accepts the loader origin at port 8871 and listens on loopback only.
4. Open [the local loader](http://127.0.0.1:8871/). Choose the QCOW2 image and the generated `../browser-media/seed.iso`. Enter `ws://127.0.0.1:8765/` for the local relay. Choose **Start machine**. Leaving the relay blank gives you an offline boot that can reach the password prompt. The installer needs internet for desktop packages.
5. Linux fills the tab. Click the Linux screen and type a new password twice when prompted for the Linux user **orbit**. Typing is hidden. The initial keyboard layout is US. Once the graphical login appears, sign in as **orbit**. Follow [the desktop instructions](../../FULL-OS.md#try-the-native-desktop) to try native commands.

If you already have a fresh VMware bundle, use the bundled `seed.iso`. You can convert an unused, flat raw VMware disk with `qemu-img convert -f raw -O qcow2 Orbit-flat.vmdk Orbit.qcow2`. The picker takes a standalone QCOW2 image. Keep the original VM powered off during conversion.

## Machine controls

Press **Ctrl + Alt + M** (**Control + Option + M** on a Mac) or **tap with three fingers** to open the controls. Press **Esc**, select **Close** or tap outside the panel to return to Linux. The display and serial console use the same shortcut. On devices that reserve three-finger gestures for the system, use the keyboard.

- **Serial** shows the boot log and Linux console. Open the controls again and select **Display** to return to the graphical session.
- **Sign in** opens CLI sign-in instructions when a relay is configured. Start the login yourself in Serial. Check the destination before approving a link. Keep passwords and login codes out of **Assistant** and **Dictate**.
- **Full screen** requests browser fullscreen. Linux already fills the tab if the browser declines. The launcher asks the guest to match the available space. If a guest keeps its own resolution, the display stretches to fit and may change shape. No desktop pixels are cropped.
- **Assistant**, **Dictate** and **Screenshot** stay hidden until requested. **Ctrl + Shift + A** toggles Assistant. **Ctrl + Shift + Space** opens dictation options. The browser may use an online speech service if you opt into dictation.

## Storage and networking

The virtual machine has two emulated CPUs, 2 GiB RAM and a sparse 40 GiB virtual disk. The first launch copies the base disk and setup CD into this browser’s origin-private file system. The guest writes to a separate disk there. Your selected source files stay unchanged. Restart with the same browser profile, origin and port, and choose **Continue machine**. The relay address is chosen on each start.

Use **Shut down** and wait for the machine to stop before closing the tab or stopping the two terminal processes. **Force off** can lose changes. Closing the browser or suspending the host can interrupt work. Clearing site data, running in a temporary profile or browser storage eviction can destroy the guest. Keep separate backups. One browser origin holds one VM. To try a second machine, use a separate profile. A Web Lock prevents simultaneous writers from this loader.

The browser page serves the pinned runtime, firmware and terminal from local npm packages. A relay handles guest network traffic. Use a trusted relay only. It can observe network destinations and unencrypted traffic. The public web has no direct route to this loopback server. The loader does not open guest application ports. The test for internet is an HTTPS request from Debian. The relay does not forward ICMP ping.

## Integrating a launcher

Run `node server.mjs` with these optional environment settings. Both standard media files must be in the same directory for the preset. The server handles just the two named media URLs and the allowlisted static assets. It receives no uploads.

| Variable | Meaning |
| --- | --- |
| `ORBIT_BROWSER_DIR` | Folder containing `debian-13-generic-amd64.qcow2` or its arm64 equivalent plus `seed.iso`. Omit for file pickers. |
| `ORBIT_BROWSER_ARCH` | `amd64` by default, or `arm64` for the Arm preset |
| `ORBIT_BROWSER_RELAY` | `1` prefills the official local relay URL. Start the relay separately. |
| `PORT` | Loader port, default `8871`. Pass the same value to the relay script. |

## Verification

Run from this directory after installing dependencies. The smoke check starts a temporary headless Chrome profile and destroys it at the end. Set `CHROME` to a Chrome executable if the usual channel is unavailable.

```sh
npm test
node login-smoke.mjs
npm run smoke -- /path/to/debian-13-generic-amd64.qcow2 /path/to/seed.iso amd64
```

The server tests cover loopback restrictions, origin isolation, file access and both machine families. The login smoke test uses a synthetic guest to exercise edge-to-edge display, keyboard and touch controls, fullscreen fallback, Assistant and provider links without signing in. The offline smoke check requires the Debian guest to reach the actual OrbitOS password prompt on its serial console and fill the tab.

For a network check, stop any existing relay on port 8765 first. Use a new scratch directory and the diagnostic seed generated below. This adds a Python request to Debian’s release index inside the guest, checks TLS, HTTP 200 and the expected signed metadata header, and prints the guest architecture. The check does not authenticate the release signature. The temporary relay accepts the test page’s origin only.

```sh
scratch=$(mktemp -d)
ORBIT_RELAY_DIR="$scratch/relay" sh ../relay/start.sh --build-only
python3 -B probe_seed.py "$scratch/probe"
ORBIT_SMOKE_RELAY="$scratch/relay/bin/tm-relay" npm run smoke -- /path/to/debian-13-generic-amd64.qcow2 "$scratch/probe/seed.iso" amd64
```

Set `ORBIT_SMOKE_DESKTOP=1` on the final command for a longer run. This types a disposable random password at the graphical console, waits up to 15 minutes for the installer’s graphical-login readiness check and writes setup and login screenshots to the working directory. A timeout leaves desktop completion unverified. The probe seed is for testing only.
