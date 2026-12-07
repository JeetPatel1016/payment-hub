# Payment Hub

> A multi-provider payment event hub that turns unreliable webhooks into correct,
> exactly-once updates to orders, subscriptions and balances.

**Status:** milestone 1 of 7 (skeleton). Services boot, report health and run in
Docker Compose and CI. Webhook ingestion arrives in milestone 2.

## Quick start

Requires Docker.

```bash
docker compose up --build --wait
```

| Service   | URL                                | Purpose                                      |
| --------- | ---------------------------------- | -------------------------------------------- |
| web       | http://localhost:8080              | Dashboard (currently a system status page)   |
| api       | http://localhost:3000/health/ready | Webhook ingestion and dashboard API          |
| worker    | http://localhost:3001/health/ready | Event processing                             |
| simulator | http://localhost:3002/health/ready | Sends realistic and broken provider webhooks |

Postgres (5432) and Redis (6379) are exposed for local tools. Stop with
`docker compose down` (add `--volumes` to wipe data).

## Local development

Requires Node 26 and pnpm 12.

```bash
pnpm install
cp .env.example .env
docker compose up --wait postgres redis   # just the infrastructure
pnpm dev                                  # api, worker, simulator, web with watch mode
```

The dashboard dev server runs at http://localhost:5173 and proxies `/api` to the API.

| Command                           | Does                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `pnpm build`                      | Build every package and app                                       |
| `pnpm lint` / `pnpm format:check` | ESLint / Prettier                                                 |
| `pnpm typecheck`                  | TypeScript across the workspace (run `pnpm build:packages` first) |
| `pnpm test`                       | Vitest across the workspace                                       |
| `pnpm db:migrate`                 | Create and apply a Prisma migration in development                |

## Layout

```
apps/
  api/          NestJS: webhook ingestion + dashboard API
  worker/       NestJS: queue consumers, normalization, domain effects
  simulator/    NestJS: provider simulator
  web/          React + Vite dashboard
packages/
  shared/       Isomorphic types and Zod schemas
  db/           Prisma schema, migrations, generated client
  server-kit/   Shared NestJS modules: config, logging, database, Redis, health
```

Design choices and their trade-offs are recorded in [DECISIONS.md](DECISIONS.md).

## How this was built

Built with [Claude Code](https://claude.com/claude-code), with Jeet Patel
directing, reviewing and testing every milestone.
