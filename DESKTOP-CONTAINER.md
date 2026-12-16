# OrbitOS Linux desktop in Docker

This image runs a 64-bit Debian 13 user session. Firefox ESR opens OrbitOS inside Xfce. Geany, Thunar and the terminal run beside it. The host browser displays that desktop over noVNC. The native Node service and `orbit` CLI share a private Unix socket. Tasks can keep running after you close the viewing tab, while the container and Docker remain running.

## Start

Use a 64-bit Linux Docker engine or Docker Desktop with Linux containers. The first build downloads Debian packages. Run from the project folder.

```sh
docker compose -f compose.desktop.yaml up -d --build
docker compose -f compose.desktop.yaml exec desktop orbit-password
```

Open [the remote desktop](http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=remote) and enter the generated VNC password. Keep it private. Wait for the desktop to finish starting. If Xfce asks about its panel, select the default layout. You can reopen OrbitOS from the Xfce application menu or run `orbit desktop.open` in the container terminal.

## Use the native service

Try these commands in the Xfce terminal. From the host, prefix each command with `docker compose -f compose.desktop.yaml exec desktop`.

```sh
orbit desktop.platform
orbit desktop.apps
orbit desktop.launch '{"app":"geany"}'
orbit task.run '{"id":"probe","restart":true}'
orbit object.get '{"id":"machine"}'
```

The service runs commands as the desktop's Linux account. The container shares the Docker engine's kernel. Shell commands access the container's own home and network. Review plans before running them. The browser preview and developer IDE have separate workspaces. Move data explicitly with OrbitOS snapshots.

Use `npm install -g` in the terminal for user tools, or `orbit-install codex` and `orbit-install claude` for the optional coding CLIs. This unprivileged image has no sudo access. The system installers for VS Code and Cursor require a full Linux installation with administrator access.

## Stop and return

```sh
docker compose -f compose.desktop.yaml down
```

The named volume retains the home directory, including the object database, project files, browser profile, installed user tools and VNC password. Running processes end when the container stops. Review interrupted task results before resuming.

The Docker configuration publishes only the noVNC port on IPv4 loopback. VNC listens inside the container. Classic VNC authentication uses eight characters and this local connection has no transport encryption. Keep the port private. The service uses no host folders, Docker socket or provider credentials. Only run trusted programs because applications in the desktop share the same home and command authority.
