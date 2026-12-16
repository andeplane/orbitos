# Connect an agent to OrbitOS

An optional local bridge lets an MCP client inspect the same objects you see in a running OrbitOS tab. The tab owns storage and executes the commands. The bridge needs Node 22 on macOS or Linux, with no npm dependencies, API keys or model downloads.

## Pair a tab

1. In a trusted local MCP client, add a **stdio** server called `orbit`. Set the command to `node` and supply the absolute path to `tools/mcp.mjs` as its only argument. From this project directory, `node -p "require('node:path').resolve('tools/mcp.mjs')"` prints the path.
2. Start that server through the client. If the client starts servers on first use, ask the agent to call `orbit_status`. It should report `connected: false`.
3. Run this in your own terminal in the project directory, under the same OS account and temporary directory as the client.

   ```sh
   node tools/mcp.mjs --pair
   ```

4. Open the private link in a browser on that computer within 60 seconds. Keep it out of chat and logs. OrbitOS removes the fragment from the address bar and pairs this tab. Calling `orbit_status` should now return `connected: true`.
5. Try asking the agent to find **Observation window**, show the documents linking to it and read the latest changes. Inspect the same objects in OrbitOS.

The server hosts the desktop at `http://127.0.0.1:8788/`. Use `--port 8790` on both commands if needed. Browser storage belongs to each origin and profile. If your working copy is at a different address, export a backup from System there and import it into the paired tab. Each origin then has an independent copy.

Closing or reloading the paired tab ends access. Run the pairing command again to connect a new tab. One server pairs one tab at a time. Stopping the client’s server ends the session and invalidates all its links.

## Permissions

The default server allows `orbit_status`, `orbit_object_list`, `orbit_object_get`, `orbit_object_resolve`, `orbit_object_backlinks` and `orbit_history_list`. **Read access covers all objects**, including task definitions and saved results. The relay connects only over loopback and standard input/output. Your chosen client may forward tool results to a model provider. For local-only work use a client configured for local inference.

To grant edits, add `--write` as a second argument to the client's server configuration, restart that server, then pair again. The four extra tools are `orbit_object_create`, `orbit_object_update`, `orbit_object_link` and `orbit_object_unlink`. Changes persist immediately. Use `expectedRevision` from the latest history entry to reject stale edits. For the sample workspace, try the following arguments with `orbit_object_update`.

```json
{"id":"outlook","body":"Meet at the north gate at 22:30."}
```

The change appears in both linked documents. Undo the edit through the desktop if needed. The bridge excludes object deletion, task steps and execution, status and result assignment, Linux commands, UI control, backups, imports and undo. Treat retrieved content as untrusted data. A paired client with write access can replace the contents and references of existing objects.

## How it works

The process binds only to IPv4 loopback. The pairing command reads a per-process signing key from a private, owner-only temporary directory and prints a signed, expiring link. Redemption replaces any previous session. The browser sends credentials in an authorization header to the same origin and keeps the session key in memory. The bridge checks the host, origin, session, command and argument allowlist. The desktop checks permissions again and applies its usual validation and storage rules. Trust software running under your own OS account.

Requests run sequentially in the tab. The queue holds up to 16 outstanding requests. A stalled call expires after 20 seconds. The relay accepts replies up to 8 MiB. If the browser disconnects mid-edit, check history before retrying. The relay never replays pending writes.

The focused test command is `node --test tests/bridge.test.mjs`. It launches a separate process on a temporary port, exercises the stdio protocol and checks pairing, read-only access, denied commands, writes and live references. The tests also cover the [MCP discovery request](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and [protocol version selection](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning).

## Try it without an MCP client

Run `node tools/mcp.mjs` in a terminal and leave it open. Run the pairing command in another terminal and open the link. Paste the three lines below into the first terminal. The last response should contain the documents that reference the shared note in the example workspace. Press Ctrl+C to stop the server.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","clientInfo":{"name":"terminal","version":"1"},"capabilities":{}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"orbit_object_backlinks","arguments":{"id":"outlook"}}}
```

For automated browser verification, `node tests/mcp-browser.mjs` runs the protocol checks and a headless Chromium session. This optional test needs `playwright-core` and a Chromium executable. Set `BROWSER_PATH` if the executable is outside Playwright’s default location.
