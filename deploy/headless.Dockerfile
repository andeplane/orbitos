FROM node:22-bookworm-slim
WORKDIR /opt/orbit
COPY web/core.mjs web/runtime.mjs web/seed.mjs ./web/
COPY web/linux ./web/linux
COPY tools/headless.mjs ./tools/
RUN mkdir /workspace && chown node:node /workspace
USER node
VOLUME ["/workspace"]
ENTRYPOINT ["node", "tools/headless.mjs", "--workspace", "/workspace/orbit.json"]
CMD ["--stdio"]
