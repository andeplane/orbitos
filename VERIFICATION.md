# OrbitOS verification · December 2026

The goal was a full 64-bit Linux desktop, with browser execution and a common interface for humans and agents. A kernel boot, a working network, a graphical login and a verified application are separate checkpoints.

## 64-bit releases

| Target | Verified behavior | Evidence |
| --- | --- | --- |
| Chrome hosting x86-64 Debian | UEFI, kernel, 1280 px guest display, cloud-init setup prompt, keyboard input and internet through a local Tidemark relay. A Python program inside the guest verified TLS, HTTP 200 and the expected header from Debian’s InRelease file. The guest finished installing the desktop packages and reached a visible LightDM graphical login with Xorg, Node 20.19.2 and npm 9.2.0. A fresh run with the final native service entered credentials through the emulated keyboard and displayed the paired OrbitOS workspace, chart and dock inside Firefox on Xfce in under eight minutes. The relay was connected. The test used an added HTTPS probe and an alternate loopback relay port. | [Chrome desktop](docs/images/browser.png) |
| Debian Live x86-64 | Revision 2 displayed the paired OrbitOS desktop and chart in Firefox under diskless QEMU, BIOS online and UEFI offline. The Xfce session started the native service and Firefox. Linux reported x86_64, with Geany, Thunar, Xfce Terminal, Node and npm. The online guest completed an HTTPS request. | Integration test |
| Desktop VM | Both AMD64 and ARM64 reached password setup, installed Debian packages over NAT and started graphical sessions, Firefox and the native service under QEMU. These initial VM checks used an earlier web bundle. | Integration test |
| Fusion format | The growable VMDK matched the source disk. After verification and extraction, this exact ARM64 archive booted under QEMU with Apple hardware acceleration. Enrollment, NAT downloads, Xfce login and the OrbitOS desktop in Firefox worked. The CLI opened Geany. Screenshots of the VM framebuffer confirmed both windows. | Integration test |
| ARM64 revision 2 | Replaced the setup CD on the verified fresh VM and tested a clean copy. Checked the paired Firefox workspace, changed the visible chart to a table from the Linux CLI, read back the view, opened Geany and verified the destination archive checksum. | Integration test |
| Native desktop | Real Python CLI, private Unix socket, Bash, task runner, file exchange, state across restarts, browser pairing and denial of invalid, cross-origin and replayed requests. An edit from a native CLI appeared in a rendered document. A React edit appeared in the CLI and second document. The editor ran station.sh. A second integration run used the real CLI to discover and change the paired Chromium view, open a document, switch chart to table, reject invalid arguments and execute the editor script. | Integration test |
| Application installation | Installed Codex CLI 0.178.0, Claude Code 2.1.348, VS Code 1.151.0 and Cursor 3.34.23 in an isolated Debian 13 AMD64 container. All four version checks passed. Both editor desktop launchers were present. A separate Xvfb test hit a Docker namespace restriction before either Electron window appeared. The container retained its default sandbox. | Integration test |
| Applications on ARM64 | The original packaged VM installed VS Code 1.151.0, Codex CLI 0.178.0 and Claude Code 2.1.348. The native launcher opened a visible VS Code window. Both CLIs returned versions. No provider credentials were used. | Integration test |
| Docker desktop | Confirmed native UID 1000, Xfce, Firefox and Geany windows, CLI discovery of the paired UI, generated VNC password, noVNC HTTP response, persisted task result across container recreation and valid Compose syntax. Interactive VNC viewing from a browser remains untested. | Integration test |
| Developer Docker | code-server 4.150.0 and its authenticated workbench responded. Node 22, npm, Git, Codex and Claude Code ran. Installed a user package, wrote a project file, ran a Linux task and verified persistence in a fresh container. | Integration test |
| Portable preview | Strict TypeScript build, 19 Node tests, offline file launch in Chromium, command palette, linked edits, undo, chart and table, saved and executed code, task status, guest CLI, 9p files, reload, narrow viewport, live MCP pairing and updates. | Integration test |
| Preview Docker | A static container reproduced the preview assets byte for byte. The headless container completed a Linux task with networking disabled. Data persisted through restart. A shell task required a new grant after restart. | Integration test |

## Browser Docker and onboarding

A separate diagnostic CD installed Docker Engine 26.1.5 inside a fresh Chrome-hosted Debian 13 virtual machine. It ran BusyBox and pulled hello-world from Docker Hub. After shutdown and restarting Chrome with the same profile, a new Linux boot and container read the same volume marker without fetching the original media again. [Docker inside the VM](docs/images/docker.png).

The current native build passed the welcome and command tests in Chromium. An isolated Xfce session verified non-conflicting shortcuts, local PNG capture and explicit installer confirmation using test providers. No live account was used.

## Scope

- Chrome executes the 64-bit guest locally. Serving media and connecting to the internet require local helper processes. An initial private browser context ran out of temporary storage during APT installation. Use a regular profile. Software emulation can be slow. The launcher was exercised on a Mac mini. An ARM64 browser guest and VS Code inside the browser VM remain untested.
- Linux VM checks used QEMU. VMware Fusion, Workstation and installation on physical hardware were not tested. The live session is temporary. The stock Debian installer does not preserve OrbitOS.
- Native UI integration screenshots from the Linux container show the Debian edition of OrbitOS on an Ubuntu kernel. In that test container, Xfce applications were absent. App availability on the full Debian image was tested separately.
- Cursor’s graphical launch, extension installation, provider sign-in and live AI requests remain unverified. No model or account is connected.
- The object model is a user-space store and file projection. It does not change Linux kernel filesystem semantics. The user’s Linux account grants shell and app permissions.
- The legacy [portable guest](web/linux/README.md) is historical. Its exact upstream build configuration remains unverified. The repository excludes these historical binary images. The Pages deployment uses a separate Debian image.
