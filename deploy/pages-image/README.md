# OrbitOS browser demo disk

The x86-64 edition uses an independent Debian 13 desktop installation. It boots with a 40 GiB sparse virtual disk, Xfce, Geany, Firefox ESR and the native OrbitOS service. A local account named `orbit` signs in automatically. Its password and the root password are locked. It has no sudo group membership. SSH, cloud-init, the QEMU guest agent and automated package updates are disabled. The browser loader provides a virtual Ethernet adapter. Run `npx orbitos-connect` on the host to enable outbound web access. Systemd-networkd discovers that interface and requests an IPv4 address and DNS by DHCP. The guest contains no relay configuration or fallback DNS server. Browser storage belongs to the browser profile, so treat desktop files as visible to anyone who uses that profile.

## Build and inspect

Run on Linux x86-64 with Bash, Docker, GNU coreutils and the current built OrbitOS source tree. Allow 16 GiB free on a filesystem that supports sparse files and 12 GiB available RAM. The build container needs outbound HTTPS for Debian packages and the base disk. The installed guest can start offline.

```sh
bash build.sh /absolute/path/to/OrbitOS /absolute/path/to/new-output
```

The build uses the checksum-pinned [Debian cloud artifact from December 9, 2026](https://cloud.debian.org/images/cloud/trixie/20261209-2687/) and Debian's signed APT repositories. It preserves the BIOS and EFI partitions and the root filesystem identity, rebuilding the root volume from the installed guest tree. The staged Orbit files exclude preview machine binaries, development credentials and host configuration. The graphical login, keyboard shortcuts and desktop service all run as the local user. Apt package versions change as Debian updates its repositories, and filesystem timestamps and metadata vary between builds. Use each release's package and source inventories when auditing specific shipped bits.

Inspect the QEMU screenshots under `proof-demo`. Boot directly from the disk with no optical drive or relay. The smoke script requests the account identity, network configuration, native platform and shortcut state in a terminal, then asks Geany to launch. The test uses a disposable disk overlay. Add `--isolated-dhcp` to `test.py` to test an isolated QEMU DHCP adapter without a relay or internet access. Successful screenshot collection still requires checking what the screenshots show.

## Browser workspace

Pages uses the pinned v0.1.0 base with a small writable QCOW2 layer for new installations. Saved and restored OrbitOS disks receive current OrbitOS system files in place on the next boot, preserving the user’s workspace. A browser profile can contain several existing disks, each with its own files. See [updates and backups](https://andeplane.github.io/orbitos/docs/browser/#update).

The first OrbitOS window runs in a dedicated Firefox kiosk profile. After the paired view connects, a systemd service running as the desktop user emits the fixed string `ORBIT_DESKTOP_READY_V1` on the serial console. This lets the tab show the desktop as soon as it opens. The ordinary browser, Geany, terminal, accounts and network settings remain independent.

The Pages build runs the following on Linux with Python 3, gzip, qemu-utils, fdisk and e2fsprogs. Use a sparse-file capable temporary filesystem with at least 8 GiB free.

```sh
bash deploy/pages-image/workspace.sh --overlay OrbitOS.qcow2.gz workspace.qcow2.gz
```

The builder verifies both base hashes, reads back the installed files, service links and shared folder shortcut, checks ext4 and compares the resulting disk to the expected sectors. It includes the current native service and the matching `web/app.mjs` and `web/style.css` from the desktop build. The overlay refers to the original uncompressed base by the Tidemark backing name `image-0`. The Pages build uses Node.js to check that the SDK opens this layer before and after a backup round trip, using the real QCOW2 headers in a simulated file store.

For a disposable QEMU check, decompress the release as `image-0` and the layer as `disk.qcow2` in a fresh directory. Run `python3 deploy/pages-image/workspace-test.py /path/to/disk.qcow2 /path/to/new-captures` from the repository with qemu-system-x86 installed.

## Disk format

`demo/disk-000` and subsequent numbered chunks contain one gzip stream split **after** compression in 32 MiB parts. Concatenate in ascending order, verify the combined checksum and decompress once. The QCOW2 is a standalone image with no backing file. Use a separate per-user writable layer to avoid altering the distributed base.

```sh
(cd demo && sha256sum -c chunks.sha256)
cat demo/disk-* > demo.qcow2.gz
sha256sum -c demo/desktop-gzip.sha256
gzip -dc demo.qcow2.gz > demo.qcow2
sha256sum -c demo/desktop.sha256
qemu-img check demo.qcow2
```

## Redistribution

The [Debian distribution guidance](https://www.debian.org/CD/vendors/info) describes source availability and naming. This is a customized OrbitOS demo. Retain package notices, licenses, the application source and the matching Debian source mirror with each distributed revision. `licenses.tar.gz` contains Debian copyright files and common license texts. `packages.tsv` lists binary name, architecture, binary version, source name, source version, Built-Using and Static-Built-Using. The application copies its frontend notices to `/opt/orbit/web` and records all staged file hashes in `orbit.sha256`. The checksum manifests do not themselves constitute the corresponding source.
