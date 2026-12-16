# OrbitOS developer workspace

Open **Terminal → New Terminal** to try the included tools.

```sh
node --version
npm --version
codex --version
claude --version
orbit object.list
orbit task.run '{"id":"probe","restart":true}'
orbit object.get '{"id":"machine"}'
```

The terminal is a Debian container. The `orbit` command uses the same runtime as the desktop, with its own `orbit.json` here. Shell steps inside Orbit tasks run in the emulated Buildroot guest.

To work on an existing desktop, export a snapshot in OrbitOS and drag it into this folder as `desktop.json`. Import replaces this workspace. First save a backup under a new name.

```sh
orbit snapshot.export > "backup-$(date +%s).json"
orbit snapshot.import - < desktop.json
```

After editing with Orbit commands, export a fresh snapshot. Download it through the file explorer and import it in the desktop.

```sh
orbit snapshot.export > result.json
```

Use `npm install -g <package>` for additional user tools. Your home directory persists in a private Docker volume. Only run `codex` or `claude` when ready to sign in to your own account. Review the provider's access requests before authorizing an agent.
