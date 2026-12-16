# Serving the portable preview

For the full system see the [64-bit browser VM](deploy/browser64/BROWSER64.md), [native VM](FULL-OS.md), [live image](LIVE.md) or [Docker development environment](DEV.md). The appliance below serves the lightweight preview.

The browser runs the desktop, object store, commands and emulated Linux machine. Local preview, the Docker web server and the VMware appliance serve the same `web/` files. Closing the tab stops its active work. Use [headless Docker](#headless-docker-for-an-agent) for a controller that keeps working after the tab closes. The optional [MCP bridge](MCP.md) runs separately.

The packages use the prebuilt `web/app.mjs` and `web/style.css`. After editing `src/`, install the project dependencies and run `npm run build` before packaging again.

## Local preview

From the project root, run `python3 -B deploy/serve.py` and open [OrbitOS](http://127.0.0.1:8080/). Use Ctrl+C to stop. Set another port with `--port 8123`.

Keep the scheme, hostname and port consistent. The browser stores each origin's workspace separately. A different port, a switch from `127.0.0.1` to `localhost`, or a VM address change can make a workspace appear empty. Keep a backup before clearing site data or moving between hosts. Container and VM snapshots exclude browser storage.

## Docker

Run `docker compose up --build` and visit [OrbitOS](http://127.0.0.1:8080/). Stop with Ctrl+C followed by `docker compose down`. To use Docker Engine directly, run these commands.

```sh
docker build -t orbit-browser .
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8080:8080 orbit-browser
```

The container runs an unprivileged static file server. It needs no volumes, API keys or access to the Docker socket. The image build pulls Python Alpine. No package downloads occur at startup.

### Headless Docker for an agent

Build the optional Node image to give a trusted agent direct access to the command registry without opening a tab. The following commands create a named volume, run a sample task in Linux and read its saved report from a fresh container.

```sh
docker build -f deploy/headless.Dockerfile -t orbit-headless .
docker run --rm --read-only --network none --cap-drop ALL \
  -v orbit-data:/workspace orbit-headless task.run '{"id":"probe","restart":true}'
printf '%s\n' '{"id":1,"name":"object.get","args":{"id":"machine"}}' | \
  docker run -i --rm --read-only --network none --cap-drop ALL \
  -v orbit-data:/workspace orbit-headless
```

Keep stdin open for a long-running session. Each JSON request occupies one line and EOF shuts the guest down. The controller must supply work. The image includes no model or scheduler. The named volume stores `/workspace/orbit.json` across runs. Browser storage is independent. Use [snapshot transfer](HEADLESS.md#transfer-a-desktop-workspace) to move a workspace deliberately. Only attach the private state volume, and keep it separate from the static server's files.

## VMware Fusion or Workstation

The builder makes a Debian web appliance. Powering it on starts a small file server. The host browser supplies the graphical console and runs the v86 guest. The VM needs no nested virtualization. There is no installed graphical Debian desktop or unattended agent daemon.

Use Python 3.9+ with HTTPS support, `hdiutil` on macOS or `xorriso` on Linux, and at least 4 GiB of free space. Choose a fresh output folder outside the project. This command builds for Apple Silicon.

```sh
python3 -B deploy/vmware.py --arch arm64 ../orbit-virtual-machines
```

Use `--arch amd64` for Intel or AMD hosts. The architecture selects the outer VM and can differ from the build machine. The browser's emulated Linux stays x86 on both targets.

1. Move the whole generated `.vmwarevm` bundle to the target computer. Open it in Fusion or open its `Orbit.vmx` in Workstation. The firmware is EFI and the hardware version is 20.
2. Leave the seed CD connected and the network on NAT with DHCP. Start the VM. The first boot installs the included files from the CD using cloud-init. No guest password or login is needed.
3. Open the URL displayed on the guest console in your host browser. It has the form `http://<guest-ip>:8080/`. If the prompt appeared early, press Enter to refresh it. Use the guest's assigned IPv4 address. An address change creates a different browser origin.
4. Shut the appliance down through the hypervisor. To update the bundled desktop, build a fresh appliance and preserve your workspace separately.

The installer checks the [Debian 13 generic disk](https://cloud.debian.org/images/cloud/trixie/latest/) against Debian's SHA-512 list fetched over HTTPS, then records the matched digest in the bundle. The upstream `latest` image changes over time. The seed follows [cloud-init NoCloud](https://docs.cloud-init.io/en/latest/reference/datasources/nocloud.html). The service runs under a systemd dynamic user. No SSH keys, credentials or browser data are copied. Keep this unauthenticated HTTP appliance on a trusted private network. Avoid public port forwarding.

## Verification

```sh
python3 -B tests/deploy.py
python3 -B tests/deploy.py --url http://127.0.0.1:8080/
```

The first check starts a temporary loopback server. The second checks a running package, including a VM if you substitute its URL. Both compare every delivered asset to the source, check JavaScript and WebAssembly content types, and check for accidental directory listings and project file exposure.

For a boot check on a disposable Debian Linux worker, install `xorriso`, `python3`, `ca-certificates` and the appropriate QEMU packages.

| Appliance | Packages | Test |
| --- | --- | --- |
| ARM64 | `qemu-system-arm qemu-efi-aarch64` | `sh tests/deploy-boot.sh arm64` |
| x86-64 | `qemu-system-x86 ovmf` | `sh tests/deploy-boot.sh amd64` |

The test builds a fresh appliance, boots its VMDK with EFI, an NVMe controller, a VMXNET3 adapter and the seed ISO, and checks the HTTP service through a loopback port. QEMU supplies the virtual hardware directly. Only a run in VMware can verify the VMX configuration and VMware-specific behavior.
