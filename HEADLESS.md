# Run OrbitOS without a browser

An agent or scheduler can run a saved task, inspect its results and send more commands over a local pipe. The runner uses the desktop's object store code, command registry, Buildroot image and v86 emulator. It opens no port. Your controller supplies the decisions. The runner includes no model, scheduler or browser UI.

## Run a task

From the repository root, use Node 22.22 or newer. No npm install is needed. Pick a private workspace outside the project and the web server's files. This example creates a fresh directory.

```sh
state_dir="$(mktemp -d)"
state="$state_dir/orbit.json"
node tools/headless.mjs --workspace "$state" system.describe
node tools/headless.mjs --workspace "$state" object.get '{"id":"probe"}'
node tools/headless.mjs --workspace "$state" task.run '{"id":"probe"}'
node tools/headless.mjs --workspace "$state" object.get '{"id":"machine"}'
```

The first call creates the sample workspace. The probe boots Linux and saves the kernel report to the machine note. The last call reads the note from disk in a new process. Pass `{"id":"probe","restart":true}` to repeat the completed task. Read `system.status` for permitted task steps and `system.describe '{"name":"object.update"}'` for an individual schema. Linux starts on demand, including for a status check.

A single command writes its JSON result to stdout. On failure the runner writes a JSON error to stderr and exits with a nonzero status. A dash instead of the arguments reads one JSON value from stdin. The [Docker instructions](DEPLOYMENT.md#headless-docker-for-an-agent) run the same CLI with a persistent volume and networking disabled.

## Keep one Linux session open

Launch the runner with `--stdio` and keep its stdin open. Send one JSON request per line. This complete example exports a note, edits its file in Linux and saves the change back into the object.

```sh
node tools/headless.mjs --workspace "$state" --stdio <<'REQUESTS'
{"id":1,"name":"linux.export","args":{"id":"outlook"}}
{"id":2,"name":"linux.run","args":{"command":"echo 'Clear sky.' >> /orbit/outlook.txt"}}
{"id":3,"name":"linux.import","args":{"id":"outlook"}}
{"id":4,"name":"object.backlinks","args":{"id":"outlook"}}
REQUESTS
```

The first reply is `{"id":1,"value":"/orbit/outlook.txt"}`. Failures have an `error` string in place of `value`. Check each reply before sending dependent work. Requests execute sequentially, so a queued pause cannot interrupt an active task. EOF shuts down the guest after the last request. Each invocation gets a fresh guest filesystem. Only committed object data, history and task progress survive.

This pipe gives its caller full workspace access, including snapshot replacement and guest shell commands. Run only trusted code and inspect imported task plans. The guest has a memory-backed share and can update objects through its own `orbit` command. The runner does not mount host directories into the guest. A timed-out command stops Linux. Use `linux.boot` to start it again.

## Transfer a desktop workspace

Export a JSON snapshot in the desktop's **System** view. Use a separate destination for each copy. Import replaces the destination workspace, records the import and clears its undo stack. Review and back up changes on both sides first.

```sh
umask 077
node tools/headless.mjs --workspace "$state" snapshot.export > "$state_dir/before.json"
node tools/headless.mjs --workspace "$state" snapshot.import - < desktop.json
node tools/headless.mjs --workspace "$state" object.list '{"type":"task"}'
# Run the desired work here, then import the result in System.
node tools/headless.mjs --workspace "$state" snapshot.export > "$state_dir/result.json"
```

Browser and CLI storage are independent. No live synchronization or merge runs. In pipe mode, pass the exported object as `args.snapshot` to `snapshot.import`.

Use one active executor per file. A writer checks the revision under a short-lived lock before replacing the JSON file atomically. Use `expectedRevision` on supported commands and `system.refresh` after another writer's changes. If interrupted, inspect the last checkpoint before resuming with `task.run`. A step interrupted after its effects but before its checkpoint may run again. Only remove a stale adjacent `.lock` directory after confirming all writers have stopped.

Run `node --test tests/headless.test.mjs` to check snapshot transfer, persistence, CLI errors and a real guest session.
