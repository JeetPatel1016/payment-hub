# Payment Hub

> A multi-provider payment event hub that turns unreliable webhooks into correct,
> exactly-once updates to orders, subscriptions and balances.

**Status:** milestone 2 of 7 (ingestion). Webhooks from Stripe and Razorpay are
verified, stored and deduplicated, and each new event is queued exactly once.
Processing them arrives in milestone 3.

## Providers

| Provider | Signature                                           | Event id from                  | Replay window |
| -------- | --------------------------------------------------- | ------------------------------ | ------------- |
| Stripe   | `Stripe-Signature`: HMAC-SHA256 of `timestamp.body` | body (`id`)                    | 5 minutes     |
| Razorpay | `X-Razorpay-Signature`: hex HMAC-SHA256 of the body | header (`X-Razorpay-Event-Id`) | none          |

Razorpay signatures never expire, so a captured delivery verifies forever: the
unique `(provider, event id)` index is what stops it being processed twice.

## Ingestion guarantees

`POST /webhooks/:provider` verifies the signature against the exact bytes
received, records every delivery in `raw_events`, and answers fast:

| Delivery                                         | Response | Recorded as         | Event stored  | Queued |
| ------------------------------------------------ | -------- | ------------------- | ------------- | ------ |
| First delivery of an event                       | 200      | `accepted`          | yes           | once   |
| Same event again (any number, even concurrently) | 200      | `duplicate`         | no (same one) | no     |
| Bad or missing signature                         | 400      | `invalid_signature` | no            | no     |
| Valid signature, unusable body                   | 400      | `malformed`         | no            | no     |

If Redis is down when an event arrives, the API still answers 200 (the event is
safely in Postgres) and the worker's sweep queues it once Redis is back. Queue
jobs are keyed by event id, so queuing twice is harmless.

### Try it

With the stack running, the simulator sends a signed test-mode Razorpay event:

```bash
curl -X POST localhost:3002/send/razorpay -H 'content-type: application/json' -d '{}'
# send it again: reuse the "eventId" from the response to get a "duplicate"
curl -X POST localhost:3002/send/razorpay -H 'content-type: application/json' \
  -d '{"eventId":"evt_..."}'
```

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

| Command                           | Does                                                                     |
| --------------------------------- | ------------------------------------------------------------------------ |
| `pnpm build`                      | Build every package and app                                              |
| `pnpm lint` / `pnpm format:check` | ESLint / Prettier                                                        |
| `pnpm typecheck`                  | TypeScript across the workspace (run `pnpm build:packages` first)        |
| `pnpm test`                       | Vitest across the workspace                                              |
| `pnpm test:integration`           | Ingestion against real Postgres and Redis (Testcontainers; needs Docker) |
| `pnpm db:migrate`                 | Create and apply a Prisma migration in development                       |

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
  providers/    Provider adapters: signature checks, envelope parsing
  server-kit/   Shared NestJS modules: config, logging, database, Redis, queue, health
```

## How this was built

Built with [Claude Code](https://claude.com/claude-code), with Jeet Patel
directing, reviewing and testing every milestone.
