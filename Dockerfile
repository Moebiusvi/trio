# Trio in a container: videos play in the browser. Used by docker-compose.yml.

FROM node:22-bookworm AS packages
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /trio
COPY package.json pnpm-*.yaml ./
COPY server/package.json server/
COPY web/package.json web/

# Everything, to build the pages.
FROM packages AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY server server
COPY web web
RUN pnpm build

# The tests of the server, on Linux: docker build --target test .
FROM build AS test
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg
RUN chown -R node:node server/test server/node_modules && chown node:node server
USER node
WORKDIR /trio/server
RUN node_modules/.bin/vitest run

# Only what the server needs to run.
FROM packages AS runtime
RUN pnpm install --frozen-lockfile --filter @trio/server && rm -rf web

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && install -d -o node -g node /config
COPY --from=runtime /trio /trio
COPY --from=build /trio/web/dist /trio/web/dist
COPY server/src /trio/server/src
USER node
WORKDIR /trio/server
ENV NODE_ENV=production TRIO_HOST=0.0.0.0 TRIO_CONFIG_DIR=/config
VOLUME /config
EXPOSE 8740 8741
CMD ["node", "--import", "tsx", "src/cli/serve.ts"]
HEALTHCHECK --start-period=20s CMD node -e "fetch('http://127.0.0.1:' + (process.env.TRIO_PORT || 8740) + '/api/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
