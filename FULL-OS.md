# OrbitOS Desktop on 64-bit Debian

This edition boots a [Debian 13 cloud image](https://cloud.debian.org/images/cloud/trixie/latest/) on the VM’s own CPU architecture. Xfce, Firefox ESR, Geany, a terminal, Node.js, npm and Python run within Debian. Orbit’s desktop starts at graphical login and uses this Linux account’s programs and files. The [browser edition and web appliance](DEPLOYMENT.md) remain separate options.

## Get a virtual machine

**From an archive.** Use the revision 2 ARM64 archive for Apple Silicon. A newly built archive from the script below omits the revision suffix. Copy the `.vmwarevm.tar.gz` and its `.sha256` file to a local disk. On macOS you can verify the Apple Silicon build with `shasum -a 256 -c OrbitOS-Desktop-arm64-r2.vmwarevm.tar.gz.sha256` from that directory. Extract the archive. On macOS, double-click the extracted `.vmwarevm` package in Finder. On VMware Workstation, open `Orbit.vmx` inside the directory. Keep all the files together. If VMware asks whether the VM was copied, select **I copied it** for a fresh instance.

**From source on macOS.** Double-click [Build OrbitOS Desktop.command](deploy/full/Build%20OrbitOS%20Desktop.command) in Finder. It creates a fresh VM beside this project and opens it in VMware Fusion when installed in the usual Applications folder. The script needs Python 3.9 or newer with HTTPS support.

**From a terminal.** Run one of these commands from the project root. The builder needs macOS `hdiutil` or Linux `xorriso`. Use a local filesystem that supports sparse files. If you changed the React source, rebuild `web/app.mjs` first with `npm ci && npm run build`.

| Host CPU | Command |
| --- | --- |
| Apple Silicon or 64-bit Arm | `python3 -B deploy/full/build.py --arch arm64 ../virtual-machines` |
| Intel or AMD x86-64 | `python3 -B deploy/full/build.py --arch amd64 ../virtual-machines` |

Open `OrbitOS-Desktop-<arch>.vmwarevm`. The VM uses EFI, 2 virtual CPUs, 4 GiB of RAM, a 40 GiB sparse disk and a VMXNET3 network adapter. The optional `--disk-gib` flag accepts 20–256. Allow space for the disk to grow. Give the VM more RAM and CPU cores before boot if you plan to use several IDEs at once.

## First boot

1. Keep **NAT with DHCP** enabled and the bundled **seed.iso** connected. Start the VM. Debian configures the disk and network and loads the [NoCloud seed](https://docs.cloud-init.io/en/latest/reference/datasources/nocloud.html).
2. Click in the VM console. When asked, choose a password for the local account **orbit** and type it again. The console uses the US keyboard layout and hides your input. The image contains no preset password.
3. Leave the VM running while it retrieves and installs desktop packages from Debian. First boot requires an internet connection. The screen shows package progress. After installation, the graphical login appears.
4. Sign in as **orbit** with your new password. Open the default Xfce session if prompted. Firefox opens OrbitOS. Choose **Applications → Development → OrbitOS** to open it again. You can detach the seed CD after setup succeeds.

## Try the native desktop

Open **Xfce Terminal** and try these commands.

```sh
uname -m
node --version
npm --version
orbit desktop.platform
orbit desktop.apps
orbit desktop.launch '{"app":"geany"}'
orbit object.create '{"type":"note","title":"Native desktop","body":"From the Linux terminal"}'
orbit object.list
```

The account has normal sudo access with its password. Use `sudo apt update` and `sudo apt install <package>` for Debian software. [Optional app installers](APPS.md) support Codex CLI, Claude Code, VS Code and Cursor. Each requires an explicit install request. Accounts and provider credentials are yours to configure.

The desktop service runs under **orbit**. Its control socket is private to this user. A browser opened through the launcher receives a session link. The native terminal can execute real commands, including modifying your files and reaching the internet. Run trusted commands only. The builder leaves host shares, inbound port forwarding and remote login unconfigured.

- The workspace lives in `~/.local/share/orbitos/workspace.json`. Files available to Linux tools are under `~/Orbit/objects`. Export a snapshot through Orbit before replacing the VM.
- If Firefox takes too long on first launch and its pairing link expires, or if you want to reopen the desktop, use `orbit desktop.open`. To restart the service if it stopped, run `orbit-desktop`.
- To stop launching Orbit at login, disable the OrbitOS entry in Xfce **Session and Startup → Application Autostart**.
- To diagnose setup failures, check the VM network and seed CD. The installer retries package failures. Once you have set a password, sign in on a text console with Ctrl+Alt+F2 and run `sudo journalctl -u orbit-setup.service` and `sudo tail -n 60 /var/log/orbit-setup.log`.
- Shut down Debian normally to keep the disk consistent.

## Packaging and checks

The builder checks the downloaded archive against Debian’s SHA-512 list over HTTPS, retains the matching digest, and copies only the guest assets into the seed. Use `python3 -B deploy/full/build.py --seed-only ../seed` to create only the seed for a compatible Debian 13 generic cloud disk.

Run the following on a Linux test host with Python, `xorriso`, `ca-certificates`, `qemu-system-x86` and `ovmf` for x86-64, or `qemu-system-arm` and `qemu-efi-aarch64` for Arm.

```sh
python3 -B tests/full-boot.py amd64
python3 -B tests/full-boot.py arm64
```

Each run builds a disposable VM with a random test password, uses QEMU software emulation with internet access and checks the console, desktop installation, graphical session and native Geany launch. The temporary disk is removed at exit. Allow at least 8 GiB of free temporary storage. These tests exercise the guest under QEMU. VMware-specific hardware and application behavior require a separate VMware run.

To transport a fresh, never-booted VM, `deploy/full/archive.py` uses `qemu-img` to create a growable single-file VMDK, checks sector contents against the original, and verifies the copied archive using SHA-256. Run this on a filesystem that supports sparse files, and provide a separate destination directory for the archive.

```sh
python3 -B deploy/full/archive.py ../virtual-machines/OrbitOS-Desktop-arm64.vmwarevm ../archives
```

To test an existing verified archive on Apple Silicon with Homebrew QEMU, use the following command. It uses Apple’s hypervisor and unpacks a disposable copy under `TMPDIR`. Keep temporary data on a fast local volume. Add `--screenshots captures` to save the Orbit and Geany views from the disposable guest. With current builds, add `--views` to test the CLI switching a chart to a table in Firefox.

```sh
python3 -B tests/full-boot.py arm64 --archive ../archives/OrbitOS-Desktop-arm64.vmwarevm.tar.gz
```
