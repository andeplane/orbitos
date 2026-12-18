# orbitos-connect

Give the [OrbitOS desktop](https://andeplane.github.io/orbitos/) web access through the computer running Chrome. Linux still runs in your tab.

1. For web access, leave your OrbitOS tab open. Before adding shared folders, use **Ctrl+Alt+M → Shut down**.
2. In your computer's terminal, with Node.js 22 or newer, run `npx orbitos-connect`.
3. Allow local network access if Chrome asks. If the window does not open in the right profile, paste the printed local URL into the Chrome profile containing your saved disk.
4. Return to the original desktop when Chrome confirms the connection. Keep the command running. **Ctrl+C** disconnects it. Repeat the command when you want to reconnect.

Pass `--no-open` to print the local link without opening a browser. Both processes must be on the same computer. A phone or car browser cannot use a helper running on a different computer.

## Share project folders

On macOS or Linux with Python 3.9 or newer, shut down OrbitOS first. Run this from the parent of two separate folders.

```sh
npx orbitos-connect --mount reference=./docs --mount-rw project=./src
```

Find **My Computer** in the workspace sidebar or open `~/Shared`. The example makes `/mnt/host/reference` read-only and allows edits to `/mnt/host/project`. To share just the directory you are in, use `--mount .`. Give folders with spaces or duplicate names an alias, such as `--mount "design=My Designs"`. Use up to 16 distinct, non-overlapping directories. Without flags, the connector shares no files.

Treat the local launch URL as private. Apps, pages on the same origin and agents with session access could read these files. Use only trusted sessions and non-sensitive folders. A writable grant lets apps edit or delete real files on your computer. Edits take effect immediately. Save your work before stopping the helper. Disconnecting cannot retract data already copied.

Hidden names, common credential filenames, links, special files and nested filesystems are excluded. Name checks cannot recognize confidential content. Directory listings have a 512 KiB encoded limit. This is a live FUSE share with basic file operations. File locks, permissions, precise timestamp changes, executable bits and desktop apps that rely on hidden temporary files may not work. Keep full Git checkouts in Linux if you need the hidden Git metadata.

Run `orbit mounts.list` for the current grants or `orbit mounts.open '{"name":"project"}'` to open a folder in Thunar. The mount list contains Linux paths only.

The browser desktop updates automatically on the next boot. Use the same Chrome profile to keep working on your existing disk.

## What it shares

The helper listens on a random port on IPv4 loopback. A direct visit redirects to OrbitOS with a single-use pairing code in the fragment. The page exchanges it on loopback within two minutes for an in-memory credential. The helper checks the Pages origin and requires Wisp authentication. Opening the regular Pages URL alone does not start the helper or request local access.

Linux can make connections through this computer's internet address to public IPv4 addresses on TCP ports 80 and 443. The helper forwards DNS queries to 1.1.1.1 on UDP port 53. It rejects private and special-use destinations and directly attached IPv4 networks. It does not install a certificate or decrypt HTTPS. It provides no inbound ports or general VPN. Use a trusted desktop and disk. Only connect on a network where this use is allowed.

Connecting the network requires no AI account. For optional [Codex or Claude Code setup](https://andeplane.github.io/orbitos/docs/browser/#agent), choose **System → Agent**. Sign in only if you trust the site. Other projects on the same Pages origin share browser storage. Stopping the helper disconnects the network and leaves the local login in place. Sign out in the client or shut down Linux to end the Pages session. Use an isolated VM for sensitive work.
