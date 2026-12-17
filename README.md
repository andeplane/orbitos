# OrbitOS

[**Start the 64-bit browser demo**](https://andeplane.github.io/orbitos/) · [Read the manual](https://andeplane.github.io/orbitos/docs/) · [Run it yourself](https://andeplane.github.io/orbitos/docs/run/) · [Releases and source archives](https://github.com/andeplane/orbitos/releases) · [How the disk works](BROWSER.md)

OrbitOS boots Debian 13 with Xfce and a React desktop. People and agents work on the same objects. A Linux command can switch the visible chart to a table, edit a shared note or run a task and inspect its results.

## Try the browser demo

Open the demo in a regular desktop Chrome profile. OrbitOS boots automatically and opens **Welcome** on the first visit. The download includes Firefox, Geany, Xfce, Node and a native terminal. A WebAssembly virtual machine executes the Linux kernel in the tab. No cloud computer runs your session. The guest signs in locally as the unprivileged demo user. Keep secrets out of the public demo.

Allow 6 GiB of available site storage. The first download is about 680 MiB. A saved machine reopens from this browser profile. Shut it down before leaving. After shutdown, choose **Options** to export a backup. Software emulation takes time, especially when Firefox starts inside Debian.

During startup, switch a chart to a table, change a note used in two documents or run a two-step task. These examples use temporary sample data. Click the full-screen icon on the boot screen or the right side of the desktop bar to hide the browser controls. After startup the desktop fills the tab. Press **Ctrl+Alt+M** (Control+Option+M on Mac) or tap with three fingers for power and display options.

## Take the quick tour

1. Choose an hour in the sample aurora readings.
2. At **Connect OrbitOS**, [connect Linux to the web](#start-with-internet) or choose **Skip for now**.
3. At **Connect an agent**, choose **Codex** or **Claude Code** for **Assist**. The public demo saves your choice on its own disk. For sign-in, press **Ctrl+Alt+M** (**Control+Option+M** on Mac) and choose **Set up a private agent**. Choose your client again on the private desktop.
4. **Try ChatGPT** suggests a question for that hour. When Linux is online, **Open ChatGPT** opens a private Firefox window inside the guest. OrbitOS sends no question or workspace content. Choose **Open field notes** to see the sample even offline.

For your own account, press **Ctrl+Alt+M → Open ChatGPT in this browser** on Pages. This uses your regular browser outside Linux, regardless of the guest’s connection or disk version. ChatGPT controls availability and sign-in.

Use **Skip all** to go straight to the workspace. Choose **Welcome** to replay the tour or **Assist** on Pages to jump to **Connect an agent**. If the agent step is missing, [try the updated desktop](https://andeplane.github.io/orbitos/docs/browser/#update) and keep your existing disk.

## Make it yours

Choose **Personalize** on the first or last tour step.

1. Enter a company, choose **Just me**, or skip the question.
2. Pick a [suggested role](docs/images/roles.png) or type your own. Local rules recognize a few industry names. No company directory is queried.
3. Give the first task a name or customize an example.
4. Choose one or more AI providers, or none. The selection is a preference. Signing in is a separate action.
5. Review [optional applications](docs/images/recommendations.png). Choosing **Finish** opens a document linked to your working notes and any first task. The first task is a record of your goal with no executable steps until you add them. **Skip all** leaves the sample workspace available.

Open **Welcome → Personalize** again to change the setup. Repeating your answers reopens the same document. Changing company, role or goal starts a separate workspace document and preserves the previous one.

Open **System → Agent** to change your choice or [sign in on a private desktop](APPS.md#connect-an-agent-on-a-private-desktop). **Assist** opens your preferred client there. Before you set a preference, OrbitOS uses your profile if it lists exactly one supported provider. **Forget choice** clears the preference and leaves the client signed in.

Run `orbit desktop.platform` to inspect your local preferences and `orbit system.describe '{"name":"desktop.personalize"}'` to see how to create the same workspace from an agent.

## Start with internet

Leave the desktop running. With Node.js 22 or newer, run this in **your computer's terminal**.

```sh
npx orbitos-connect
```

Allow local network access if Chrome asks. Use the same browser profile. If a desktop is already running, the new tab connects it and tells you when to switch back. Leave the command running. **Ctrl+C** disconnects it. No server account or separate Linux installation is needed. See [what gets shared](deploy/connect/README.md).

Wait for **Network enabled** in the tour. The green **Connected to internet** check in the desktop bar means Linux reached Debian over HTTPS. Choose **Offline · Complete setup** for help. **Share folders** beside it opens the folder setup and lists any active mounts. Older browser disks have a setup shortcut at the top center. In **Personalize**, the connection unlocks individual installs and **Install all** for missing suggestions. Check progress under **System → Linux applications**. For an older disk, shut down first, open [desktop options](https://andeplane.github.io/orbitos/#settings) and select **Try updated desktop**. It uses a separate disk. You can switch back after shutdown. Use **Ctrl+Alt+M** to check the connector or copy the command on any disk.

The [npm package](https://www.npmjs.com/package/orbitos-connect) is also available as a [Pages archive](https://andeplane.github.io/orbitos/connect.tgz).

## Share local folders

Shut down OrbitOS before changing folder access. From your Mac or Linux terminal with Node 22+ and Python 3.9+, select folders individually. Run the example from a directory containing `docs` and `src`.

```sh
npx orbitos-connect --mount reference=./docs --mount-rw project=./src
```

Choose **My Computer** in the sidebar or visit `/mnt/host` in Linux. The `reference` folder is read-only. Changes to `project` affect your computer directly, including deletions. Share only non-sensitive folders with trusted apps and agents. A fresh Chrome profile lets you use the new driver without touching an older disk.

Agents can discover the grants with `orbit mounts.list` and open one with `orbit mounts.open '{"name":"project"}'`. See [folder permissions and limitations](deploy/connect/README.md#share-project-folders).

## Install apps and use personal accounts

For a separate VM with your own user account, check out this repository and start **Start OrbitOS.command** on macOS or run `python3 -B deploy/launch.py` on Linux. Use a dedicated browser profile. The helper serves your disk and restricts the internet relay to your local launcher. Choose your own password for the guest user `orbit`. You can then install the optional coding tools. See the prerequisites below. Use the [full VM](FULL-OS.md) or [Docker](DESKTOP-CONTAINER.md) for sessions that keep running when you close your browser.

For an external login, press **Ctrl+Alt+M** and choose **Sign in → Open Serial** in the local launcher. Follow the [browser sign-in guide](APPS.md#sign-in-through-your-regular-browser). GitHub Pages and localhost have separate disks. The Pages demo permits user-local installs. Launching Codex and Claude from the demo UI stays disabled. Keep personal accounts out of the shared Pages origin.

## Choose where Linux runs

| Target | Start here | Where the work runs |
| --- | --- | --- |
| **Browser VM** | [Start OrbitOS.command](Start%20OrbitOS.command) on macOS, or `python3 -B deploy/launch.py` | A Tidemark 64-bit virtual machine in desktop Chrome. A local relay supplies internet access. |
| **Persistent Linux VM** | [Build OrbitOS Desktop.command](deploy/full/Build%20OrbitOS%20Desktop.command) on macOS or [VM instructions](FULL-OS.md) | Debian ARM64 for Apple Silicon or AMD64 for Intel/AMD. Xfce runs inside the guest. |
| **Live ISO** | [Live boot and build instructions](LIVE.md) | An x86-64 computer or VM boots Debian directly. The live session is temporary. |
| **Docker desktop** | [Debian desktop in Docker](DESKTOP-CONTAINER.md) | A persistent Debian Xfce desktop, displayed in a browser via noVNC. Tasks keep running when you disconnect. |
| **Development container** | [Docker IDE instructions](DEV.md) | code-server, terminal, Node, Codex and Claude Code inside a persistent 64-bit Debian container. |
| **Portable preview** | [Single-file overview](PREVIEW.md) | A small 32-bit Buildroot guest inside the HTML file, useful offline. Its kernel and package capabilities differ from the Debian editions. |

## Start the 64-bit browser version

To build without the prepared kit on macOS, run **Start OrbitOS.command** from the extracted source folder. On Linux, use the Python command in the table. The launcher uses Python 3.9+, Node.js 22+, npm, curl, current stable Rust with Cargo, and macOS hdiutil or Linux xorriso. The separate **Open Browser VM.command** shortcut is intended for users who already have the optional Apple Silicon kit beside the source tree. Use a normal Chrome profile with at least 6 GiB of available browser storage. Incognito storage can run out during package installation. Expect a slower first boot on software emulation.

1. The launcher prepares a Debian cloud disk, checks its SHA-512 against Debian's list and generates a setup CD. It starts the [Tidemark relay](https://github.com/tidemarksh/tidemark/blob/main/docs/hosting/relay.md) on loopback and opens the [browser VM](http://127.0.0.1:8871/). Keep that terminal open. The default guest is AMD64.
2. Click **Start machine**, then click the graphical display for keyboard input. Make a new password for the Linux user **orbit**. Type it twice. The initial keyboard layout is US and the screen hides passwords.
3. Debian installs the graphical desktop over the network. Keep the tab active. Use **Ctrl+Alt+M → Serial** to check installation progress. Sign in as **orbit** once the login screen appears.
4. Use Debian's shutdown command before closing the page. Return with the same browser profile and port to continue. Deleting site data erases the writable virtual disk. Replacing the original setup ISO does not change an already-created machine.

The tab executes the operating system. A local Node process serves its emulator and media. The bundled network relay can reach destinations available to your Mac, including local network services. Only run trusted guest code. The relay opens network connections for the guest and runs only on the same computer. Closing the tab stops the VM. For a machine that works while you close your browser, use the persistent VM or [Docker desktop](DESKTOP-CONTAINER.md).

See [browser loader details](deploy/browser64/BROWSER64.md) for manual media selection, diagnostics and storage limits. Read [the test record](VERIFICATION.md) for the exact level reached on each target.

## Run directly on a Linux computer

On an existing Debian 13 system with Xfce, Python 3, Node.js 20.19 or newer and xdg-utils, open a terminal in this folder and run the commands below as your regular user. This uses your actual account and files. Use a VM if you want an isolated machine.

```sh
export PATH="$PWD/deploy/apps:$HOME/.local/bin:$PATH"
node tools/native.mjs
```

Leave the process open. Run `./deploy/apps/orbit desktop.platform` in a second terminal. With the Xfce session still active, the CLI can read objects and run tasks after the browser closes. Stop the service with Ctrl+C. System application availability depends on what you installed in Debian. The packaged VM installs Xfce Terminal, Firefox ESR, Thunar and Geany for you.

## Try the same object from two interfaces

Open **Aurora field notes**. In Xfce Terminal, run the following.

```sh
orbit desktop.platform
orbit object.update '{"id":"outlook","body":"The sky has cleared over the fjord."}'
orbit object.backlinks '{"id":"outlook"}'
```

With the current source and the browser VM launcher you can also drive the visible page from the same terminal.

```sh
orbit ui.open '{"id":"survey"}'
orbit ui.table '{"id":"sky","mode":"table"}'
orbit ui.state
orbit ui.open '{"id":"plan"}'
```

**Night shift brief** and **Aurora field notes** both show the new observation. The object graph shows which documents refer to it. Switch **Sky readings** between a chart and a table. Press **F3** to discover commands and edit their arguments. In **Code editor**, open `station.sh` and run it to print the platform and read the shared observation.

## Run a task

Open **Tasks → Capture Linux details** and select **Run task**. Inspect **Machine report** from the linked document. The same plan can be run again from a terminal.

```sh
orbit task.run '{"id":"probe","restart":true}'
orbit object.get '{"id":"machine"}'
```

Tasks own their steps, cursor, status and results. Review imported plans before running them. Tasks using shell commands or importing files require an explicit shell grant for each run. A stopped process can leave a side effect without its checkpoint. Inspect the latest result before resuming.

## Install desktop and CLI tools

**System → Linux applications** offers launch and install actions. Alternatively run any of the following in Xfce Terminal as the desktop user.

```sh
orbit-install codex
orbit-install claude
orbit-install vscode
orbit-install cursor
orbit-install status
```

Geany is included. Use APT for other Linux packages. Follow the vendors’ login prompts after installing AI clients. No account, API key, hosted model or unattended planner is provisioned. See [applications](APPS.md) and the [native CLI guide](NATIVE.md).

## Architecture and trust

The [React and TypeScript desktop](src/main.tsx) sends named commands with structured arguments. The [native service](tools/native.mjs) runs them on Linux. A private Unix socket serves local agents. After a desktop pairs, it advertises its view and editor commands through the same Linux CLI. For example, `orbit ui.state` tells the agent which document you are viewing. The browser exposes `window.orbit.run` to the active page. Third-party programs retain their own interfaces. A one-use loopback link pairs the browser. This grants real user-level control. Only run trusted scripts, and keep the desktop and relay ports private. In a live ISO session the live account has passwordless sudo.

The object filesystem is implemented in user space. It gives documents, records, notes, tasks and tables stable IDs with ordered references and backlinks. On Linux the service stores them in `~/.local/share/orbitos/workspace.json` and projects records to `~/Orbit/objects/objects.jsonl`. Ordinary programs use the native filesystem. The kernel and POSIX paths are unchanged. Use **System → Export JSON** for a portable snapshot. The VM, preview and Docker workspaces have independent storage.

The [optional MCP bridge](MCP.md) connects external clients to the portable desktop. For native Linux, give an authorized local agent the [orbit CLI](NATIVE.md). [Preview Docker and headless modes](DEPLOYMENT.md) are separate from the [64-bit desktop](FULL-OS.md).

## Develop

Run `npm ci` and `npm run build` with Node.js 22 or newer to rebuild the desktop. The source kit includes compiled assets. Run `python3 tools/fetch-preview.py` to fetch the optional historical boot assets. Then run `npm run verify` with Chromium and Playwright available to test the portable version. See the individual deployment guides for native and browser VM checks.

## Publish a browser build

The [Pages workflow](.github/workflows/pages.yml) runs on launcher changes to main and manual dispatch from main. Pages accepts the main branch. The deployment fails if the release disk is missing or its digest has changed. [Verification](.github/workflows/verify.yml) runs the TypeScript build, Linux desktop and object tests, browser launcher checks and synthetic sign-in tests before deployment. The Pages build also prepares the full-screen workspace layer for fresh installations. Existing disks stay intact.

The [image builder](deploy/pages-image/README.md) provides a separate release step for desktop changes. Version 0.1.0 is pinned to the release and SHA-256 in `deploy/pages`. A hosted image update requires a new verified disk and matching sources, then updating the pinned version and digest. A running tab keeps its own writable overlay. Export a backup before clearing site data or testing an upgrade.
