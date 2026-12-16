# orbitos-connect

Give the [OrbitOS desktop](https://andeplane.github.io/orbitos/) web access through the computer running Chrome. Linux still runs in your tab.

1. Shut down any running OrbitOS tab. Use **Ctrl+Alt+M → Shut down**.
2. In your computer's terminal, with Node.js 22 or newer, run `npx https://andeplane.github.io/orbitos/connect.tgz`.
3. Allow local network access if Chrome asks. If the window does not open in the right profile, paste the printed local URL into the Chrome profile containing your saved disk.
4. Keep the command running. **Ctrl+C** disconnects it. Repeat the command when you want to reconnect.

Pass `--no-open` to print the local link without opening a browser. Both processes must be on the same computer. A phone or car browser cannot use a helper running on a different computer.

## What it shares

The helper listens on a random port on IPv4 loopback. A direct visit redirects to OrbitOS with a single-use pairing code in the fragment. The page exchanges it on loopback within two minutes for an in-memory credential. The helper checks the Pages origin and requires Wisp authentication. Opening the regular Pages URL alone does not start the helper or request local access.

Linux can make connections through this computer's internet address to public IPv4 addresses on TCP ports 80 and 443. The helper forwards DNS queries to 1.1.1.1 on UDP port 53. It rejects private and special-use destinations and directly attached IPv4 networks. It does not install a certificate or decrypt HTTPS. It provides no inbound ports or general VPN. Use a trusted desktop and disk. Only connect on a network where this use is allowed.

Keep personal credentials out of the Pages demo. Other projects on the same Pages origin share browser storage. The demo's installer and account restrictions are separate from network access. See [the browser guide](https://github.com/andeplane/orbitos/blob/main/BROWSER.md).
