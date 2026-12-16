# Install coding tools in the Debian desktop

Use the full **Debian 13 Xfce** VM. Open **Terminal Emulator** as the regular desktop user. The VM includes Geany for offline editing. The small 32-bit Linux guest embedded in the browser has a separate filesystem and cannot run these packages.

```sh
orbit-install status
```

Pick the tools you want. Each install command downloads one tool into the VM. You can open the terminal in your project folder before running a launch command.

| App | Install or update | Launch in the current folder |
| --- | --- | --- |
| [OpenAI Codex CLI](https://github.com/openai/codex#quickstart) | `orbit-install codex` | `codex` |
| [Anthropic Claude Code](https://code.claude.com/docs/en/setup#install-with-npm) | `orbit-install claude` | `claude` |
| [Microsoft Visual Studio Code](https://code.visualstudio.com/docs/setup/linux) | `orbit-install vscode` | `code .` |
| [Cursor](https://cursor.com/download) | `orbit-install cursor` | `cursor .` |

The installer never asks for an AI token. Complete any account login in the provider's application when you launch it. The terminal clients can work on files visible to your Debian account. Keep provider credentials out of workspace objects, shell commands and VM images you share.

## Try the connection to OrbitOS

While the native OrbitOS desktop is running under the same user, try the following in Xfce Terminal.

```sh
orbit system.describe
orbit object.list '{"type":"task"}'
```

A terminal agent can issue those same commands with your permission. For a first test, ask it to list tasks with the second command and summarize them without editing anything. The local `orbit` command talks to your active native workspace. Running a coding assistant alone starts no background task scheduler.

## What changes

- **Codex and Claude** use the publishers' npm packages, `@openai/codex@latest` and `@anthropic-ai/claude-code@latest`, with optional platform dependencies. They use the current user's `~/.local` prefix and verify the installed binaries with `--version`. The installer leaves system npm configuration and shell startup files alone. If `orbit-install status` reports a command outside PATH, run `export PATH="$HOME/.local/bin:$PATH"` in that terminal.
- **VS Code and Cursor** install for all users of this VM. The installer chooses amd64 or arm64 via dpkg, downloads the vendor's current Debian package over HTTPS and checks its package name and architecture. These checks catch a wrong download. They do not independently authenticate its contents. Only the final `apt-get` installation uses sudo. Review APT's proposed changes and any vendor prompt to add an update repository. The temporary download is removed on exit. [Microsoft documents its stable download URLs](https://code.visualstudio.com/docs/supporting/faq#how-do-i-download-a-previous-version-of-vs-code). Cursor uses the Linux Debian links from its [official downloads](https://cursor.com/download), with the release set to `latest`.
- **Status** checks command paths locally. It never launches an app. Verify each installed program individually with `codex --version`, `claude --version`, `code --version` or `cursor --version`.

For a separate Debian 13 desktop, the script is [deploy/apps/orbit-install](deploy/apps/orbit-install). It requires a regular account, internet access, ca-certificates, curl, dpkg, apt, gpg and sudo for editors, [Node.js](https://packages.debian.org/trixie/nodejs) and [npm](https://packages.debian.org/trixie/npm) for the CLIs. Debian's Node.js 20 package and npm are installed by the OrbitOS desktop setup. Use `./deploy/apps/orbit-install status` from a checkout.

## Test without signing in

From the repository root on a Linux Docker worker, run `sh tests/install-apps.sh`. This networked test installs all four tools in a disposable Debian 13 container. It mounts only the installer, read-only, and checks the command paths, desktop launchers and version output. No desktop session or provider credentials are required. A version check cannot verify a graphical session or an authenticated model request.

## Sign in through your regular browser

Use the **connected local launcher** with a new disk and the latest setup CD. The launcher enables **Sign in** when you configure a relay. Wait for desktop installation to finish. Press **Ctrl+Alt+M** and choose **Sign in → Open Serial**, press Enter and sign in as `orbit` with the Linux password you chose. Install the client from Welcome, System or this terminal.

| Account | In Serial | In your regular browser |
| --- | --- | --- |
| Anthropic | `orbit-login claude` | Click the printed authorization link and check the host before confirming. After signing in, return the code only to the prompt in Claude Code. See [Anthropic’s remote login steps](https://code.claude.com/docs/en/troubleshoot-install#oauth-login-fails-in-wsl2-ssh-or-containers). |
| OpenAI | `orbit-login codex` | Click the device link and enter the one-time code on OpenAI’s site. Device login may need to be enabled for your account or workspace. See [Codex device authentication](https://developers.openai.com/codex/auth/#login-on-headless-devices). |

The launcher recognizes specific provider URLs in xterm. Only a click followed by confirmation opens a tab. It does not monitor the clipboard or transfer access tokens through browser messages. The separate guest Firefox window and Xfce Terminal are pixels on a virtual display. The outer page cannot turn links drawn inside those pixels into clickable text. Use **Serial** for the external browser path.

If a provider changes the link format, check the address and manually open the complete CLI-printed remote link. A URL that sends you to localhost in the outer browser cannot reach a server listening only inside the guest. Use the remote flow, or run `claude auth login` directly in Xfce Terminal to use guest Firefox. End the serial login with `exit` when finished. Protect the guest disk like a signed-in computer.
