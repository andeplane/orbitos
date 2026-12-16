# OrbitOS developer workspace

This optional Docker service opens [code-server](https://github.com/coder/code-server/releases/tag/v4.150.0) on loopback. The editor, terminal and coding tools run inside 64-bit Debian. The full OrbitOS browser VM and persistent Debian desktop run independently of Docker.

## Start the IDE

From this folder on a machine running Docker Engine with Compose, run these commands. The initial build needs network access for the official images and npm packages.

```sh
docker compose -f compose.dev.yaml up -d --build
docker compose -f compose.dev.yaml exec dev orbit-password
```

Open [the developer workspace](http://127.0.0.1:8443/) in a new tab and enter the password printed by the second command. Keep it private. If startup is still in progress, wait for `docker compose -f compose.dev.yaml ps` to report healthy and run the password command again. The service uses HTTP on loopback. Keep the port private.

Open **Terminal → New Terminal**. The default directory is `/home/coder/project`.

```sh
node --version
npm --version
codex --version
claude --version
orbit object.list
```

The image pins code-server 4.150.0, Node 22.24.0 with npm 10.9.9, [Codex CLI](https://github.com/openai/codex#installation) 0.178.0 and [Claude Code](https://code.claude.com/docs/en/setup#install-with-npm) 2.1.348. It includes no provider credentials. Running `codex` or `claude` interactively may require a provider account and can incur charges. Review requested permissions before authorizing a session. Keep secrets out of project files, prompts and snapshots.

## Install tools

Use the IDE terminal. The unprivileged account installs global npm commands into `~/.local/bin`. For example, try `npm install -g cowsay@1.6.0`, then `cowsay Orbit`. To use another version of a bundled CLI, install its official package under the same account. User tools take precedence. Review dependencies before installing software. For system libraries, extend the Dockerfile and rebuild the image.

## Move work between the desktop and IDE

The `orbit` command wraps the [headless runner](HEADLESS.md). It defaults to `/home/coder/project/orbit.json`. You can set `ORBIT_WORKSPACE` to another file. The Debian terminal runs Node and the coding CLIs. The runner's `linux.run` and Linux task steps execute in its separate emulated Buildroot environment.

1. Export a JSON snapshot in OrbitOS. Drag it into the IDE file explorer as `desktop.json`.
2. Back up the IDE workspace, then import. Import replaces the workspace. Review any task steps before running them.

```sh
orbit snapshot.export > "before-$(date +%s).json"
orbit snapshot.import - < desktop.json
orbit object.list
orbit task.run '{"id":"probe","restart":true}'
orbit object.get '{"id":"machine"}'
orbit snapshot.export > result.json
```

3. Download `result.json` from the file explorer. Back up the current desktop before importing the result. Snapshots are independent copies. There is no background merge.

## Stop and return

Run `docker compose -f compose.dev.yaml down` to stop the IDE. The named Docker volume retains the home directory, including project files, password, extensions, user-installed tools and any credentials you later save there. The next `up` reuses it. Protect the volume and back up important files separately. The container does not mount host folders, a Docker socket or a credential store. It can reach the network, and tools in the IDE share access to the same home directory.

## What was verified

On an x86-64 Linux worker, Docker Engine served the password-protected workbench over HTTP. The test checked both CLI versions, installed a user tool and ran the sample Orbit Linux task. A replacement container read the saved result and ran the installed tool. The Compose configuration passed validation separately. Provider sign-in, model calls and ARM64 execution remain untested for this image.
