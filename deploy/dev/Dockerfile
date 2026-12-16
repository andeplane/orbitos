FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS node
FROM codercom/code-server:4.150.0@sha256:7d9dc40e24bc3629179e3faf6902b3878b2947897e1c0ffa57e4f9b4fe201ceb

USER root
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm/ /usr/local/lib/node_modules/npm/
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && rm -f /etc/sudoers.d/nopasswd /usr/local/bin/fixuid \
    && install -d -o coder -g coder /opt/orbit-tools /home/coder/project /home/coder/.local/bin

# Keep bundled CLIs outside the volume. A user upgrade in ~/.local takes precedence.
USER coder
ENV HOME=/home/coder \
    NPM_CONFIG_PREFIX=/home/coder/.local \
    PATH="/home/coder/.local/bin:/opt/orbit-tools/bin:$PATH" \
    DISABLE_AUTOUPDATER=1
RUN npm install --global --prefix /opt/orbit-tools --no-audit --no-fund \
        @openai/codex@0.178.0 @anthropic-ai/claude-code@2.1.348 \
    && npm cache clean --force \
    && node --version && npm --version && codex --version && claude --version

# install -d gives intermediate directories to root. The IDE and npm both use ~/.local.
# Login shells may reset PATH, so make the bundled binaries available there too.
USER root
RUN install -d -o coder -g coder /home/coder/.local /home/coder/.local/share \
    && ln -s /opt/orbit-tools/bin/codex /usr/local/bin/codex \
    && ln -s /opt/orbit-tools/bin/claude /usr/local/bin/claude
USER coder

COPY package.json /opt/orbit/
COPY web/core.mjs web/runtime.mjs web/seed.mjs /opt/orbit/web/
COPY web/linux/ /opt/orbit/web/linux/
COPY tools/headless.mjs /opt/orbit/tools/
COPY --chmod=0755 deploy/dev/orbit deploy/dev/orbit-password /usr/local/bin/
COPY --chown=coder:coder deploy/dev/WELCOME.md /home/coder/project/
WORKDIR /home/coder/project

HEALTHCHECK --interval=15s --timeout=5s --start-period=8s \
    CMD ["curl", "--fail", "--silent", "http://127.0.0.1:8080/healthz"]
ENTRYPOINT ["/usr/bin/dumb-init", "--", "/usr/bin/code-server"]
CMD ["--bind-addr", "0.0.0.0:8080", "--auth", "password", "--disable-telemetry", "--disable-update-check", "/home/coder/project"]
