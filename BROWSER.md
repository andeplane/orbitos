# OrbitOS in the browser

The [Pages demo](https://andeplane.github.io/orbitos/) boots the x86-64 Debian 13 kernel inside desktop Chrome through [Tidemark](https://github.com/tidemarksh/tidemark). A local virtual CPU runs your programs. The web server sends boot media. It never receives a copy of your virtual disk.

## Where your work goes

The first start downloads a compressed QCOW2 disk in individually checked pieces. Chrome decompresses it directly to its origin-private file system (OPFS). A separate writable overlay records changes to Linux files, applications and settings. UEFI variables are another file. The VM advertises 40 GiB of virtual capacity. The physical space depends on your browser quota and the data written. Allow at least 6 GiB free for initial setup.

Within the guest, ordinary programs use the Debian filesystem. The command service saves the workspace in `~/.local/share/orbitos/workspace.json`. References point to objects by ID. A document and a chart can read the same table. `~/Orbit/objects/objects.jsonl` is a generated projection for Linux tools. Use `orbit linux.export` and `orbit linux.import` for explicit text exchange. The workspace store does not replace POSIX files.

Close applications and shut down Debian before closing the tab. Return to the same address with the same regular browser profile. A new device, another profile or the localhost launcher will have a different disk. The local launcher and the Pages demo keep independent copies. Clearing site data or eviction can erase them. Running processes stop when the tab closes.

For the Pages machine, export a backup under **Options** after shutdown. A `.orbitvm` file includes the guest disk, personal documents, settings and any credentials saved there. Checksums detect damage. The file is unencrypted. Store it privately. Restore to an empty workspace and retain the original until you have checked your restored files. For just the objects, use **System → Export JSON** inside OrbitOS.

## Network and account boundary

GitHub Pages provides static files. The default guest boots with no internet relay. After shutting down, **Options → Network** accepts a trusted Tidemark relay with a `wss://` URL, for one boot. This requires a separate service. No shared relay is provided. The guest can request DHCP when an adapter is attached. The public account remains unprivileged and installer and sign-in controls stay disabled. The first-run guest text describes the default offline configuration. Open the power menu with **Ctrl+Alt+M** to check an active relay. The browser itself can still reach the web. Code served from other projects on the same GitHub Pages origin can access origin storage. **Keep real accounts and confidential work out of the public demo.** Use the connected [local launcher](README.md#start-with-internet) in a dedicated browser profile or use the [persistent VM](FULL-OS.md) for provider accounts. Never expose the local network helper to the public internet.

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

On first install, Pages verifies a small [starter disk](deploy/pages-image/README.md#browser-workspace) in addition to the base. It opens OrbitOS in a dedicated full-screen Firefox window. Ordinary Firefox windows keep their usual controls. Saved machines and backups keep their original setup.

## Browser controls

The desktop takes the entire tab. Press **Ctrl+Alt+M** (**Control+Option+M** on a Mac) or tap with three fingers for full screen and shutdown. Use **Esc** to dismiss the menu. If an older installation still shows the Firefox address bar, focus the workspace and choose **Toggle app full screen (F11)** in this menu. This sends F11 to the active Linux window. **Ctrl+Alt+S** saves a PNG of the guest display.

**Assistant** (Ctrl+Shift+A) opens an input panel for a focused Linux terminal. **Dictate** (Ctrl+Shift+Space) is optional and depends on browser speech recognition. Review the text and confirm the destination. The panel never presses Enter. A browser speech service may process microphone audio. Do not dictate passwords or access codes.

The full VM needs OPFS, Web Locks, Wasm threads, service workers and cross-origin isolation. Desktop Chrome is the reference browser. Touchscreens, embedded browsers and in-car browsers have varying memory limits and permission policies. Test only when parked.
