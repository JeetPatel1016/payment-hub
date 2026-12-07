# syntax=docker/dockerfile:1.7
# One Dockerfile for the whole monorepo. Targets:
#   node  - api, worker, simulator and the one-shot migrate job (compose picks the command)
#   web   - the built dashboard served by nginx

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-bookworm-slim AS base
# openssl: Prisma's schema engine (used by `prisma migrate deploy`) links against it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.26.0
WORKDIR /repo

# ---- install: manifests first, so code changes do not bust the dependency layer
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/simulator/package.json apps/simulator/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/providers/package.json packages/providers/
COPY packages/server-kit/package.json packages/server-kit/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ---- build everything
FROM deps AS build
COPY . .
RUN pnpm build

# ---- drop dev dependencies from the built workspace
FROM build AS node-prune
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    CI=true pnpm install --frozen-lockfile --prod --offline

# ---- runtime for the Node services
FROM base AS node
ENV NODE_ENV=production
COPY --from=node-prune /repo /repo
USER node
# Overridden per service in docker-compose.yml
CMD ["node", "apps/api/dist/main.js"]

# ---- dashboard
FROM nginx:1.29-alpine AS web
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
