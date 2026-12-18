# Control the native Debian desktop

Run `orbit` in a terminal on the Debian desktop, as the user who owns the OrbitOS session. A local agent can invoke the same executable. Each invocation sends one command to the running service. The service can run real shell commands and start applications under that account. Treat access to its control socket as access to the account.

## First commands

```sh
orbit system.describe
orbit system.status
orbit desktop.platform
orbit linux.run '{"command":"uname -m"}'
orbit desktop.apps
```

Run `orbit desktop.network` to check HTTPS from inside Linux. The command sends a credential-free HEAD request to Debian’s package archive, checks the TLS certificate and accepts only HTTP 200. Its JSON result includes `online` and `checkedAt` in Unix milliseconds. Checks time out after five seconds and share a cached result for ten seconds. Use `orbit desktop.network '{"refresh":true}'` to bypass the cache or `orbit ui.network` to open the desktop panel. A failed check may mean that this particular endpoint is unavailable.

If the service is stopped, start it from the Xfce session with `node /opt/orbit/tools/native.mjs`. This opens the desktop in the browser. To start the service alone, run the following in a separate terminal and leave it running.

```sh
node /opt/orbit/tools/native.mjs --no-open
```

Run `orbit desktop.open` to reopen the browser from a running service. Graphical applications need the service to have access to the graphical session. Use one service for that account and workspace. If you are running directly from this repository, `deploy/apps/orbit` is the Python 3 client.

## Find shared host folders

Use the Linux CLI to see which folders the host has shared with this session. If the list contains a share named `work`, open it in Thunar with the last command.

```sh
orbit system.describe '{"name":"mounts.open"}'
orbit mounts.list
orbit mounts.open '{"name":"work"}'
```

Each result includes the share’s `name`, its Linux `path` such as `/mnt/host/work`, and `writable`. This flag reports the directory owner’s write bit. Individual files and host permissions can still limit writes. A missing, unavailable or unresponsive mount returns `[]` after at most three seconds of discovery.

Only direct directories on the FUSE mount at `/mnt/host` qualify. Symbolic links are skipped. Names start with an ASCII letter or digit and contain up to 64 letters, digits, dots, underscores or hyphens. Use a name from the current list. Opening a share asks Thunar to display it in the graphical session and leaves host permissions unchanged.

## Drive the visible desktop

When Firefox pairs with the service, the CLI can discover and call the commands exposed by that window. Switch the shared sky readings to a table, check which view is displayed, then return to the chart.

```sh
orbit system.describe '{"name":"ui.table"}'
orbit ui.open '{"id":"survey"}'
orbit ui.table '{"id":"sky","mode":"table"}'
orbit ui.state
orbit ui.table '{"id":"sky","mode":"chart"}'
orbit ui.view '{"view":"graph"}'
orbit ide.open '{"id":"hello"}'
```

Check the script before running it with `orbit ide.run '{"id":"hello"}'`. It executes as your current Linux user. Use `orbit system.describe` to enumerate the active commands. The F3 palette and the Linux CLI share the same validation for actions such as `ui.view` and `ide.open`. The CLI can select a document or change the chart without simulating mouse clicks.

Only the most recently paired desktop receives UI commands. Closing the window leaves the object, task, shell and app commands available. UI requests have a 45-second deadline. If a tab disconnects during a change, read back state before retrying. A timeout does not roll back an action. The bridge is specific to the OrbitOS workspace. Other Xfce applications need their own automation support.

This channel is included in the ARM64 r2 archive, current source, the Docker desktop and new machines prepared by **Open Browser VM.command**. The original VM archive and the r2 live ISO predate the view bridge. They support the data and task CLI, with UI commands available through F3 or `window.orbit.run` inside the page.

## Inspect and run a task

The starter workspace has a task with the ID `probe`. Inspect its steps before running it, then read the result and the note it updates.

```sh
orbit object.list '{"type":"task"}'
orbit object.get '{"id":"probe"}'
orbit task.run '{"id":"probe"}'
orbit object.get '{"id":"machine"}'
```

Use `orbit system.describe '{"name":"task.run"}'` for the supported arguments. If a connection drops while a task is running, check the task's status and saved results before repeating it.

## Change a shared note

Find the objects that reference the sample observation window. Pass `-` to supply the JSON arguments over standard input. The edit below changes the shared note once. Resolve the two documents to see the same updated text through both references.

```sh
orbit object.backlinks '{"id":"outlook"}'
orbit object.update - <<'JSON'
{
  "id": "outlook",
  "body": "Next observation at 22:30 near Tromsø."
}
JSON
orbit object.resolve '{"id":"survey"}'
orbit object.resolve '{"id":"plan"}'
```

The native service keeps the workspace in `$XDG_DATA_HOME/orbitos/workspace.json`, normally `~/.local/share/orbitos/workspace.json`. To work with a note in a standard editor, export a text copy first.

```sh
orbit linux.export '{"id":"outlook"}'
cat "$HOME/Orbit/objects/outlook.txt"
```

Edit that text file and run `orbit linux.import '{"id":"outlook"}'` to replace the shared note body. Export and import are explicit operations. A later export overwrites the text copy.

## Launch or install an app

Choose an installed application from `orbit desktop.apps`. For example, launch Geany with the following command.

```sh
orbit desktop.launch '{"app":"geany"}'
```

Install Codex CLI in the current Linux account and check progress.

```sh
orbit desktop.install '{"app":"codex"}'
orbit desktop.installStatus
```

To install several apps, run `orbit desktop.installAll '{"apps":"vscode,cursor"}'`. Omit the arguments for all four tools. Each batch runs one installer at a time, skips installed tools and continues if a package fails. Wait until `desktop.installStatus` returns `running: false` and inspect the individual items. Failed items include an error message. The latest batch stays available until another starts or the service restarts. Check the command paths with `orbit-install status`.

On Pages, [connect Linux](README.md#start-with-internet) first. `orbit desktop.connectAgent '{"provider":"codex"}'` opens Codex in Terminal and remembers the choice. Use `claude` for Claude Code. Complete sign-in in Firefox inside Linux, then run `orbit desktop.agentStatus` to check the client's local login. The Pages session ends when Linux shuts down. See [installing coding tools](APPS.md#connect-an-agent-in-the-browser) for access and storage details. Use an isolated VM for sensitive work.

## Script interface

`orbit COMMAND [JSON|-]` defaults to an empty argument object. A successful call writes the result as JSON to stdout, indented for a terminal and on one line for a pipe. For example, print task titles with Python.

```sh
orbit object.list '{"type":"task"}' |
  python3 -c 'import json, sys; print(*(task["title"] for task in json.load(sys.stdin)), sep="\\n")'
```

The client exits with status 0 on success, 2 for invalid arguments or 1 for service and connection errors. Diagnostics go to stderr. The socket path is `$XDG_RUNTIME_DIR/orbitos/control.sock`, falling back to `$HOME/.local/state/orbitos/control.sock` when the runtime directory variable is empty or unset. If the client cannot connect, check that the service and client share the same account and runtime directory.

For a direct client, open a Unix stream socket and send one newline-terminated UTF-8 JSON object such as `{"name":"object.list","args":{"type":"task"}}`. Read one newline-terminated response containing either `value` or `error`, then close the connection. Keep the socket private to the desktop user.

## Verify a checkout

On 64-bit Linux, run as a regular user. The service test creates its own temporary home directory, redirects the desktop launcher to a private local file and removes the home at the end. It checks command discovery without installing or launching third-party apps.

```sh
node tests/native.mjs --cli-only
```

For the full test, install the project dependencies, run the build, and point `BROWSER_PATH` at an installed Chromium executable if Playwright cannot find it. The temporary filesystem needs to allow the test launcher script to execute.

```sh
npm ci
npm run build
node tests/native.mjs
```

The full test pairs a headless Chromium tab, edits a linked note from both the CLI and the desktop, exchanges text with a native Linux file, and checks persistence after restarting the service. Xfce sign-in and graphical package installers need separate checks.
