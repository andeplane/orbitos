# OrbitOS Live for 64-bit Intel and AMD machines

The live image boots Debian 13.8 and Xfce. It starts the OrbitOS service under the logged-in Linux user and opens its interface in Firefox ESR. The terminal, Geany, Thunar and Firefox are native desktop applications. A regular Bash command runs on the guest kernel. Orbit commands are also available to a local agent through the same account's Unix socket.

## Boot the live session

Create a blank 64-bit x86 VM, attach the ISO as the optical drive and boot from it. The desktop needs no virtual disk or network to start. Allow at least 4 GiB RAM and two virtual CPUs. Select a NAT network with DHCP for internet access. On Apple Silicon, use x86-64 emulation in QEMU or UTM. VMware Fusion on Apple Silicon runs ARM guests, so use the project's ARM64 VM option there.

This is a temporary live session. Closing Firefox leaves the service running. Reopen OrbitOS from the application menu or run `orbit desktop.open` in Xfce Terminal. This also gives you a new pairing link if the first one expired during a slow emulated boot. Shutting down the VM discards any changes in RAM, including application installs, files, and Orbit state. Export work before powering off or use a persistent VM.

**Leave the “Install Debian” desktop icon alone.** The stock Debian installer can overwrite a disk and does not preserve the OrbitOS layer. Boot this image in a VM with no hard disk attached.

Use a disposable VM with no sensitive host shares. The standard Debian Live account has passwordless sudo. Programs started by an agent run with that account's authority. No AI provider account, model or credentials ship in the ISO.

## Check a session

In Xfce Terminal, try the following commands.

```sh
orbit desktop.platform
orbit desktop.apps
orbit linux.run '{"command":"uname -m && id -un"}'
orbit desktop.launch '{"app":"geany"}'
orbit-install status
orbit-live-check
```

Run `orbit-live-check --online` to include a DNS and HTTPS request to Debian's package mirror. Optional applications require internet access.

## Tested image

Use `OrbitOS-Live-amd64-r2.iso` from December 16, 2026. Revision 2 allows five minutes for the local browser to claim its single-use link. On slow emulated CPUs, Firefox could take longer than the original one-minute limit on its first launch.

The image is 3,905,617,920 bytes. Its SHA-256 digest is `91eb1344f97d590e84ff316058c6dde27e298b93406163ea47b4cb5bb08cfe6e`. In the folder containing the two release files, run `shasum -a 256 -c OrbitOS-Live-amd64-r2.iso.sha256` to verify the image.

In diskless QEMU tests, both the BIOS boot with user-mode networking and the UEFI boot without a network adapter reached Xfce as the regular user `user`. Both screenshots showed the paired workspace in Firefox, with the green “Debian 64-bit” indicator, the Aurora field notes and a chart.

The native OrbitOS socket reported Linux `6.12.117+deb13-amd64`. A shell command issued through that socket returned `x86_64`. Both sessions detected Firefox ESR, Thunar, Xfce Terminal, Geany 2.0, Node.js 24.24.0 and npm 11.21.3. The networked test also fetched the Debian mirror over HTTPS. These checks cover emulated x86-64 hardware. They do not test a physical PC, VMware, a model login or installation onto a disk.

## Build

Run the command below from the project root after building the current web assets. The build machine needs Python 3.9+, curl, tar with xz support, xorriso, mksquashfs and around 10 GiB of free space on a filesystem with Unix permissions and symlinks. Debian packages include `xorriso`, `squashfs-tools`, `xz-utils` and `qemu-system-x86`. The corresponding Homebrew tools are `xorriso`, `squashfs` and `qemu`.

```sh
python3 -B deploy/live/build.py --cache ../orbit-live-cache ../OrbitOS-Live-amd64.iso
(cd .. && shasum -a 256 -c OrbitOS-Live-amd64.iso.sha256)
python3 -B tests/live-boot.py ../OrbitOS-Live-amd64.iso ../orbit-live-results --online
```

Use fresh output and results paths. Omit `--online` for a boot with no network interface. The smoke test boots the ISO via QEMU software emulation, with no host directories or writable disks attached. It checks the graphical session, CLI connection to OrbitOS, x86-64 shell, native tools and Firefox process. Review `guest.log` and `screen.png` under the results directory. The test uses an explicit virtual product name to send diagnostics to the VM's serial port. A desktop check alone does not confirm that Firefox paired or rendered correctly.

To repeat the offline UEFI test on Debian 13, install `ovmf` and combine the read-only firmware and initial variable store into a temporary test image.

```sh
firmware=$(mktemp)
cat /usr/share/OVMF/OVMF_VARS_4M.fd /usr/share/OVMF/OVMF_CODE_4M.fd > "$firmware"
python3 -B tests/live-boot.py ../OrbitOS-Live-amd64.iso ../orbit-live-uefi --efi "$firmware"
rm -f "$firmware"
```

The builder pins SHA-256 checksums for the [Debian Live Xfce image](https://cdimage.debian.org/debian-cd/current-live/amd64/iso-hybrid/), [Node.js 24.24.0 with npm](https://nodejs.org/dist/v24.24.0/) and [Debian's Geany 2 packages](https://deb.debian.org/debian/pool/main/g/geany/). It prepares a second [live-boot filesystem module](https://manpages.debian.org/trixie/live-boot-doc/live-boot.7.en.html) containing Orbit, Node.js and the offline editor packages, then replays the original BIOS and UEFI boot catalog. The guest registers Geany with dpkg before the graphical login. Neither mounting a host filesystem nor privileged builds are required. The upstream inputs are pinned, but build timestamps can vary.
