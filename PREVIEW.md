# OrbitOS portable preview

A browser desktop for people and agents. Buildroot Linux boots on a virtual x86 CPU in the tab. The desktop and the object store live alongside that virtual machine. Each can reach the other through the same command registry.

## Start

Open the packaged **OrbitOS.html** in desktop Chromium. It includes Linux, the emulator, the desktop and the starter workspace. Alternatively run from this folder with Python 3.

```sh
python3 deploy/serve.py
```

Open [the local desktop](http://127.0.0.1:8080). No account or model is required. The React and TypeScript sources are in `src/`. The prebuilt `web/` directory includes the compiled desktop, so you can package it with Node 22 or newer.

```sh
node tools/standalone.mjs OrbitOS.html
```

## Three experiments

1. Open **Observation window** from **Aurora field notes**. Edit the body. Open **Night shift brief** and find exactly that change. Both documents contain references to the same object. Open its backlinks or graph to see the relationship. Change the values in **Sky readings** to update the chart.
2. Open **Tasks** and run **Capture Linux details**. Check the saved **Machine report**. A task owns a list of commands, its current step and the results. Open the task to inspect the plan before running, including when someone else shared it with you.
3. In **Terminal** try the following commands, one line at a time.

```sh
uname -a
cat /orbit/objects.jsonl
orbit object.get '{"id":"outlook"}'
orbit object.update '{"id":"outlook","body":"Clouds have cleared over the fjord."}'
orbit object.backlinks '{"id":"outlook"}'
```

The guest is a small BusyBox environment. Each entry runs in a noninteractive shell. The working directory persists between commands. Shell variables do not. A hung command stops the guest after 30 seconds. Use `linux.boot` to start a new one. The guest has no configured network adapter. It can modify the current workspace through the `orbit` CLI, so only run shell code you trust.

## Use it as an agent

Press **F3** to discover operations. Browser agents in the page can call the same interface. These commands work in the browser developer console.

```js
const {run} = window.orbit
await run('system.describe')
await run('object.resolve', {id:'survey',depth:1})
const station = await run('object.create', {type:'record',title:'Station',fields:{latitude:69.65}})
await run('object.link', {id:'survey',target:station.id})
await run('ui.open', {id:'survey'})
await run('task.run', {id:'probe',restart:true})
```

The in-page API has the authority of the page. For an external client, [the optional MCP bridge](MCP.md) uses an explicit local pairing step and a narrower command list. Read access is the default. The desktop includes no model weights, ChatGPT client or API key.

## Storage and recovery

- **Objects** have permanent IDs, ordered outgoing references, a title, body and structured fields. Tables add rows. Tasks add commands, results, a cursor and status. Incoming links are derived. The store rejects dangling references. Resolving a cycle returns a marker.
- **Persistence** uses a transaction in IndexedDB, with localStorage plus Web Locks as a fallback. Memory mode loses its contents on reload. Browser profiles, different server addresses and portable files may have separate storage. Use System to export a JSON snapshot before changing origins or clearing storage. The portable HTML starts with sample objects and does not absorb workspace edits.
- **Conflicts** use an optional `expectedRevision` and a compare-and-swap at storage commit. Use `system.refresh` to reload another tab’s work. Undo reverses individual object changes, including progress checkpoints. It cannot rewind shell effects. The undo stack retains up to 100 changes within 512 KiB. Import replaces the workspace and clears undo.
- **Linux files** live in memory. The desktop projects a disposable view of the objects into `/orbit/objects.jsonl` on boot and after changes. Use `linux.export` with an ID to copy the object's body into `/orbit/<id>.txt`, then `linux.import` to write changes back. The transfer limit is 2 MiB. The underlying Linux filesystem and kernel are unchanged.
- **Tasks** execute only when requested. The allowed commands are listed by `system.status`. Review plans from untrusted sources. A plan containing `linux.run` or `linux.import` requires the **Run with shell** button or an explicit `allowShell: true` argument to `task.run`. Pause takes effect between steps. After interruption, review the last result before resuming. A crash between a side effect and its checkpoint can cause the step to run again. Keep one active executor per workspace.
- **Lifetime** follows the page. A background tab can suspend. Closing it powers off the guest. The desktop is a browser shell, so a Docker or VM web server alone does not keep this guest executing.

## Deployment and checks

See [Docker and VMware](DEPLOYMENT.md) for serving the desktop and [the headless runner](HEADLESS.md) for running commands against an explicit workspace outside a tab. Exchange snapshots between instances when needed.

```sh
npm ci
# Set BROWSER_PATH to a local Chromium executable if needed.
npm run verify
node tests/guest.browser.mjs
```

The browser tests use fresh profiles and sample data. Source details and license texts for the bundled guest are in [web/linux](web/linux/). Review the upstream terms and source availability before redistributing the binaries.
