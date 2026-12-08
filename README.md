# Payment Hub

> A multi-provider payment event hub that turns unreliable webhooks into correct,
> exactly-once updates to orders, subscriptions and balances.

**Status:** milestone 3 of 7 (processing). Webhooks from Stripe and Razorpay are
verified, stored and deduplicated, then normalized and applied exactly once to
orders, subscriptions and balances, with retries, parking and a dead-letter queue.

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

## Processing guarantees

The worker maps each event to one internal type, then applies it in a single
Postgres transaction together with its status change. A crash at any point
leaves the event as it was, and the retry applies it once.

| Internal type           | Stripe                                                  | Razorpay                  | Effect                                         |
| ----------------------- | ------------------------------------------------------- | ------------------------- | ---------------------------------------------- |
| `payment.succeeded`     | `payment_intent.succeeded`                              | `payment.captured`        | Order `paid`; balance + amount                 |
| `payment.failed`        | `payment_intent.payment_failed`                         | `payment.failed`          | Order `failed` (unless already paid)           |
| `refund.created`        | `refund.created`                                        | `refund.created`          | Order (partially) `refunded`; balance - amount |
| `dispute.opened`        | `charge.dispute.created`                                | `payment.dispute.created` | Order `disputed`                               |
| `subscription.created`  | `customer.subscription.created`                         | `subscription.activated`  | Subscription `active`                          |
| `subscription.renewed`  | `invoice.paid` with `billing_reason=subscription_cycle` | `subscription.charged`    | Subscription `active`                          |
| `subscription.canceled` | `customer.subscription.deleted`                         | `subscription.cancelled`  | Subscription `canceled`                        |
| `invoice.paid`          | `invoice.paid` (other reasons)                          | `invoice.paid`            | Recorded only                                  |

Balances are the net amount paid per customer and currency, in integer minor
units. Any other provider event type is stored and marked `ignored`.

| Situation                                     | Event status           | What happens                                                              |
| --------------------------------------------- | ---------------------- | ------------------------------------------------------------------------- |
| Applied                                       | `processed`            | Effects committed together with the status                                |
| Same event processed twice, even concurrently | unchanged              | Row lock and status check: the second attempt is skipped                  |
| Refund or dispute before its payment          | `parked` → `processed` | Re-queued the moment the payment is processed; re-checked every 5 minutes |
| Subscription update older than current state  | `ignored`              | Recorded as stale; the subscription keeps its newer state                 |
| Attempt fails (e.g. database error)           | `failed` → `processed` | Up to 5 attempts, exponential backoff from 2 s with jitter                |
| Still failing after 5 attempts                | `dead`                 | The dead-letter queue, with the last error                                |
| Handled type with an unreadable payload       | `dead`                 | At once: retrying cannot fix it                                           |
| Parked for 24 hours                           | `dead`                 | What it waited for never arrived                                          |

Every attempt is kept in `event_attempts` with its outcome and error.

### Try it

With the stack running, the simulator sends a signed test-mode Razorpay payment:

```bash
curl -X POST localhost:3002/send/razorpay -H 'content-type: application/json' -d '{}'
# send it again: reuse the "eventId" from the response to get a "duplicate"
curl -X POST localhost:3002/send/razorpay -H 'content-type: application/json' \
  -d '{"eventId":"evt_..."}'
# the result: one paid order, and the balance counted once
docker compose exec postgres psql -U paymenthub -c 'select * from orders' -c 'select * from customer_balances'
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

| Command                           | Does                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm build`                      | Build every package and app                                                             |
| `pnpm lint` / `pnpm format:check` | ESLint / Prettier                                                                       |
| `pnpm typecheck`                  | TypeScript across the workspace (run `pnpm build:packages` first)                       |
| `pnpm test`                       | Vitest across the workspace                                                             |
| `pnpm test:integration`           | Ingestion and processing against real Postgres and Redis (Testcontainers; needs Docker) |
| `pnpm db:migrate`                 | Create and apply a Prisma migration in development                                      |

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
