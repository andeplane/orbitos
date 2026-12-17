# Install coding tools in the Debian desktop

Use the **Debian 13 Xfce** desktop in the current browser VM or a newly built local VM. Open **System** to choose tools, or run the commands below in **Terminal Emulator** as the regular desktop user. Geany works offline. The separate 32-bit embedded Linux shell cannot run these packages.

On the public demo, run `npx orbitos-connect` on your computer and keep it running. Wait for the guest network check to succeed before installing. Allow several gigabytes of free space for all four tools. Installation uses the guest disk, and downloading and unpacking each package can take time under browser emulation. Existing saved disks keep their original installer.

**Use a private VM for account access.** The public demo allows package installation but disables Orbit’s Codex and Claude launch and sign-in actions. Do not enter credentials in the public VM, including in editors or the shell.

```sh
orbit-install status
```

Pick the tools you want. Each install command downloads one verified tool into the VM. Open a terminal in your project folder before launching an app.

| App | Install for this account | Launch in the current folder, private VM |
| --- | --- | --- |
| [OpenAI Codex CLI](https://github.com/openai/codex#quickstart) | `orbit-install codex` | `codex` |
| [Anthropic Claude Code](https://code.claude.com/docs/en/setup#install-with-npm) | `orbit-install claude` | `claude` |
| [Microsoft Visual Studio Code](https://code.visualstudio.com/docs/setup/linux) | `orbit-install vscode` | `code .` |
| [Cursor](https://cursor.com/download) | `orbit-install cursor` | `cursor .` |

Use the native service to install several tools in sequence. Omit the argument object to install all four. Already installed tools are skipped. The progress command returns the last batch for this service session, even if you close the setup screen. Each item reports `queued`, `installing`, `installed` or `failed`. Check the error for any failed item and retry it separately.

```sh
orbit desktop.installAll '{"apps":"codex,vscode"}'
orbit desktop.installStatus
```

The installer never asks for an AI token. In a private VM, complete any account login in the provider's application when you launch it. The terminal clients can work on files visible to your Debian account. Keep provider credentials out of workspace objects, shell commands and VM images you share.

## Connect an agent on a private desktop

On the public demo, **Assist** opens the **Connect an agent** tour step. Press **Ctrl+Alt+M** (**Control+Option+M** on Mac) and choose **Set up a private agent**. The private desktop uses a separate disk, so choose your client again there.

1. In **Welcome → Connect an agent** or **System → Agent**, select **Codex** or **Claude Code**. This saves your preference for **Assist**.
2. Choose **Open Codex** or **Open Claude Code**. Confirm installation if prompted. In the terminal, [sign in with ChatGPT](https://learn.chatgpt.com/docs/auth) in Codex or sign in directly in [Claude Code](https://code.claude.com/docs/en/legal-and-compliance). For sign-in outside the VM, see [Sign in through your regular browser](#sign-in-through-your-regular-browser).
3. Return to OrbitOS and choose **Check again**. **Signed in** means the client reports a saved login. OrbitOS makes no test request to a model.

**Assist** opens your chosen client in `~/Orbit`. Use **System → Agent** to switch clients. **Forget choice** clears only your preference. To sign out, use the client itself.

## Try the connection to OrbitOS

While the native OrbitOS desktop is running under the same user, try the following in Xfce Terminal.

```sh
orbit system.describe
orbit object.list '{"type":"task"}'
```

A terminal agent can issue those same commands with your permission. For a first test, ask it to list tasks with the second command and summarize them without editing anything. The local `orbit` command talks to your active native workspace. Running a coding assistant alone starts no background task scheduler.

## What changes

- **Codex 0.178.0 and Claude Code 2.1.352** use native Linux archives from the publishers’ npm packages. The installer checks each archive against its pinned SHA-512 digest before unpacking. No npm hooks run.
- **VS Code 1.151.0 and Cursor 3.35.4** use direct vendor Debian downloads. The installer checks pinned SHA-256 digests, package names and architecture before extracting the files. If a required library is missing, it also retrieves verified Debian 13 libraries for that editor. The installer adds desktop launchers under `~/.local/share/applications` and keeps the editor sandbox enabled.
- **All tools** install under `~/.local/lib/orbit-tools`. The installer checks `--version` before creating a link under `~/.local/bin`. It requires no sudo and leaves system packages, repositories and shell startup files alone. If needed, run `export PATH="$HOME/.local/bin:$PATH"` in the current terminal. The installer pins the releases listed above. It preserves existing executable launchers and rejects a changed download.
- **Status** checks command paths locally. It never launches an app. Verify each installed program individually with `codex --version`, `claude --version`, `code --version` or `cursor --version`.

For a separate Debian 13 desktop, the script is [deploy/apps/orbit-install](deploy/apps/orbit-install). It requires an amd64 or arm64 desktop, a regular account, internet access, ca-certificates, curl, dpkg, tar and Python 3.11 or later. Use `./deploy/apps/orbit-install status` from a checkout.

## Test without signing in

From the repository root on a Linux Docker worker, run `sh tests/install-apps.sh`. This networked test installs all four tools in a disposable Debian 13 container. It mounts the native service, desktop assets and app scripts read-only. It checks the batch API, command paths, desktop launchers, version output and restrictions on launching assistants. No desktop session or provider credentials are required. A version check cannot verify a graphical session or an authenticated model request.

## Sign in through your regular browser

Use the **connected local launcher** with a new disk and the latest setup CD. The launcher enables **Sign in** when you configure a relay. Wait for desktop installation to finish. Press **Ctrl+Alt+M** and choose **Sign in → Open Serial**, press Enter and sign in as `orbit` with the Linux password you chose. Install the client from Welcome, System or this terminal.

| Account | In Serial | In your regular browser |
| --- | --- | --- |
| Anthropic | `orbit-login claude` | Click the printed authorization link and check the host before confirming. After signing in, return the code only to the prompt in Claude Code. See [Anthropic’s remote login steps](https://code.claude.com/docs/en/troubleshoot-install#oauth-login-fails-in-wsl2-ssh-or-containers). |
| OpenAI | `orbit-login codex` | Click the device link and enter the one-time code on OpenAI’s site. Device login may need to be enabled for your account or workspace. See [Codex device authentication](https://developers.openai.com/codex/auth/#login-on-headless-devices). |

The launcher recognizes specific provider URLs in xterm. Only a click followed by confirmation opens a tab. It does not monitor the clipboard or transfer access tokens through browser messages. The separate guest Firefox window and Xfce Terminal are pixels on a virtual display. The outer page cannot turn links drawn inside those pixels into clickable text. Use **Serial** for the external browser path.

If a provider changes the link format, check the address and manually open the complete CLI-printed remote link. A URL that sends you to localhost in the outer browser cannot reach a server listening only inside the guest. Use the remote flow, or run `claude auth login` directly in Xfce Terminal to use guest Firefox. End the serial login with `exit` when finished. Protect the guest disk like a signed-in computer.
