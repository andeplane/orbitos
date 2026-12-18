# OrbitOS in the browser

The [Pages demo](https://andeplane.github.io/orbitos/) boots the x86-64 Debian 13 kernel inside desktop Chrome through [Tidemark](https://github.com/tidemarksh/tidemark). A local virtual CPU runs your programs. The web server sends boot media. It never receives a copy of your virtual disk.

## Where your work goes

The first start downloads a compressed QCOW2 disk in individually checked pieces. Chrome decompresses it directly to its origin-private file system (OPFS). A separate writable overlay records changes to Linux files, applications and settings. UEFI variables are another file. The VM advertises 40 GiB of virtual capacity. The physical space depends on your browser quota and the data written. Allow at least 6 GiB free for initial setup.

Within the guest, ordinary programs use the Debian filesystem. The command service saves the workspace in `~/.local/share/orbitos/workspace.json`. References point to objects by ID. A document and a chart can read the same table. `~/Orbit/objects/objects.jsonl` is a generated projection for Linux tools. Use `orbit linux.export` and `orbit linux.import` for explicit text exchange. The workspace store does not replace POSIX files.

Close applications and shut down Debian before closing the tab. Return to the same address with the same regular browser profile. A new device, another profile or the localhost launcher will have a different disk. The local launcher and the Pages demo keep independent copies. Clearing site data or eviction can erase them. Running processes stop when the tab closes.

For the Pages machine, export a backup under **Options** after shutdown. A `.orbitvm` file includes the guest disk, personal documents, settings and any credentials saved there. Checksums detect damage. The file is unencrypted. Store it privately. Restore to an empty workspace and retain the original until you have checked your restored files. For just the objects, use **System → Export JSON** inside OrbitOS.

## Network and account boundary

To connect a running Pages desktop, leave the tab open. Run `npx orbitos-connect` in your **computer's terminal**, using Node 22 or newer. Use the same Chrome profile, approve local network access if prompted and return to the original tab. Folder sharing still requires shutdown first. **Ctrl+Alt+M** shows the connection status. Keep the command open and use **Ctrl+C** to disconnect. If needed, run `npx orbitos-connect --no-open` and paste the printed local link into Chrome. The regular site address alone starts without sharing your network.

The [connector](deploy/connect/README.md) forwards public IPv4 traffic on TCP ports 80 and 443 and sends DNS questions to 1.1.1.1. It uses a one-time pairing code and an authenticated WebSocket on loopback. The desktop runs on the original Pages origin and uses its existing disk. Reconnecting does not overwrite your files or grant admin rights. The desktop checks Debian over HTTPS on startup and every 45 seconds while visible. Select the network status to see the last check, retry, or get setup instructions. The same check is available to agents via `orbit desktop.network`. A failed check can mean Debian is unreachable even when other sites work. **Ctrl+Alt+M** shows the browser’s connection to your helper. This alone does not verify a request inside Linux.

The public account remains unprivileged. The desktop offers verified user-space installs in **Welcome → Personalize** and **System**. The green **Network enabled** indicator follows an HTTPS check from Linux.

You can use OrbitOS without an AI account. To [connect an agent](APPS.md#connect-an-agent-in-the-browser), open **Assist** or **System → Agent**, choose Codex or Claude Code and open the client. Confirm installation in Terminal if prompted. Sign in with ChatGPT or Claude in Firefox inside Linux, then return to **Check sign-in**. The client reports its login status separately from the network check.

**Only sign in if you trust the site and your disk.** Other projects on the same Pages origin can access site storage. The agent can work with files available to your Linux account. The built-in launcher keeps agent login data in temporary storage until shutdown or reboot. Installed apps, your choice of agent and your files persist. Use a [dedicated VM](FULL-OS.md) for sensitive work.

The connected browser edition starts a local Tidemark relay and supports package downloads. Installing Docker inside Debian is separate from running the OrbitOS desktop in a Docker container. To try the former in a connected test guest, use Xfce Terminal.

```sh
sudo apt update
sudo apt install docker.io docker-cli
sudo systemctl enable --now docker
sudo docker run --rm hello-world
```

Use [Docker's Debian guide](https://docs.docker.com/engine/install/debian/) if you want upstream Docker CE packages. The public guest has a locked, unprivileged demo account.

## Starting the desktop

While Linux boots, the preview runs the workspace command engine on a temporary copy of the sample data. Switch the view, change a shared note or run the sample task. No AI account is needed. The preview is discarded when the desktop opens. Select the full-screen icon during startup to hide the outer browser. **Show Linux now** reveals the boot screen if you need to intervene.

On first install, Pages verifies a small [starter disk](deploy/pages-image/README.md#browser-workspace) in addition to the base. It opens OrbitOS in a dedicated full-screen Firefox window. Ordinary Firefox windows keep their usual controls.

OrbitOS [updates its system files automatically](https://andeplane.github.io/orbitos/docs/browser/#update) on the next boot, including after restoring an OrbitOS backup. Your files and preferences stay on the same disk. If you already have several disks, choose one in [desktop options](https://andeplane.github.io/orbitos/#settings) after shutdown. Each starts with the current desktop. Back up each disk separately.

## Welcome and ChatGPT

The first-run tour asks you to choose an hour in the aurora readings. At **Connect OrbitOS**, run `npx orbitos-connect` on the host, follow its link and wait for **Network enabled**, or choose **Skip for now**. At **Connect an agent**, choose your client or select **Continue** to skip. **Try ChatGPT** suggests a question for that hour. **Open field notes** works offline.

- **Open ChatGPT** opens only `https://chatgpt.com/` in a private Firefox window inside the connected Linux guest. OrbitOS sends no prompt or workspace data. The equivalent command in Xfce Terminal is `orbit desktop.chatgpt`.
- **Ctrl+Alt+M → Open ChatGPT in this browser** opens ChatGPT outside the VM in your regular browser. It works even when Linux is offline. ChatGPT on the web and Codex have separate sign-ins.

Use **Welcome** or `orbit ui.tour` to replay the tour. On Pages, **Assist** jumps to **Connect an agent**. **Personalize** on the first and last steps opens company, role, goal, provider and app choices. **Skip all** opens the workspace directly.

## Browser controls

The desktop takes the entire tab. Use the top bar icon to toggle full screen. Press **Ctrl+Alt+M** (**Control+Option+M** on a Mac) or tap with three fingers for full screen and shutdown. Use **Esc** to dismiss the menu. **Ctrl+Alt+S** saves a PNG of the guest display.

**Assistant** (Ctrl+Shift+A) opens an input panel for a focused Linux terminal. **Dictate** (Ctrl+Shift+Space) is optional and depends on browser speech recognition. Review the text and confirm the destination. The panel never presses Enter. A browser speech service may process microphone audio. Do not dictate passwords or access codes.

The full VM needs OPFS, Web Locks, Wasm threads, service workers and cross-origin isolation. Desktop Chrome is the reference browser. Touchscreens, embedded browsers and in-car browsers have varying memory limits and permission policies. Test only when parked.

## Browser performance

The Pages desktop starts in **Automatic** mode. It adapts to the tab and display density up to 1920 × 1200. For more detail, press **Ctrl+Alt+M** (**Control+Option+M** on Mac) and choose **Display on next boot → Sharper** for up to 2560 × 1600. **Faster** limits the screen to 1200 × 750 to reduce drawing work. Save, shut down and start OrbitOS to apply a change. The preference stays with the browser profile.

The same menu offers **Virtual CPUs on next boot**. Choose 2, 4 or 6 and restart OrbitOS. The default is 2. A higher count gives Linux more CPUs for parallel workloads and can increase host CPU load.

For a repeatable check, run these from the project root with Node 22 and Chrome. Set `CHROME` to your Chrome executable if it is outside the default install location.

```sh
npm ci --prefix deploy/browser64
node deploy/browser64/screen.bench.mjs
node deploy/browser64/benchmark.mjs
```

The first benchmark uses synthetic 32-bit framebuffers. It measures the time to scan and submit each update to a canvas. Pass a previous copy of `screen.js` as an argument for a direct comparison.

Set `ORBIT_COMPARE_DISPLAYS=1` for the second benchmark to repeat the same actions in Sharper mode on the same disk after shutting down a Faster run.

The second benchmark opens the public Pages site in a disposable Chrome profile and downloads a full Linux image. Allow several minutes and at least 6 GiB of free browser storage. It times the first visible response to F3 and Escape in the Linux workspace. Discard the first pair as warmup and compare the medians on the same machine. Set `ORBIT_PROOF` to a folder for screenshots. A fresh test starts offline and needs no account.
