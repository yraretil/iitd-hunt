# syntax=docker/dockerfile:1

# --- build: install the workspace, then produce a self-contained server bundle.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo

# Copy manifests first so dependency installation is cached independently of
# source edits. Every workspace package is represented because pnpm verifies
# the frozen lockfile against all importers.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
COPY tools/sim/package.json tools/sim/
RUN pnpm install --frozen-lockfile --filter @den/server...

COPY packages/shared packages/shared
COPY apps/server apps/server
# `deploy` resolves workspace:* links into a real node_modules tree. tsx lives
# in dependencies because the production image runs TypeScript directly
# (the repo deliberately has no build step).
RUN pnpm --filter @den/server deploy --prod /prod/server

# --- runtime: no pnpm, no source map of the monorepo, non-root user.
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=8787
WORKDIR /app

COPY --from=build --chown=node:node /prod/server /app

USER node
EXPOSE 8787

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1

CMD ["node", "--import", "tsx", "src/index.ts"]
