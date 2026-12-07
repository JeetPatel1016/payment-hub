# Architecture decisions

Short records of the choices that shape this codebase. Each one says what was
decided, why, and what it costs. Newest last.

---

## ADR-001: pnpm monorepo with three shared packages

**Date:** 2026-12-07 · **Status:** accepted

**Context.** Four deployables (api, worker, simulator, web) share types,
database access and service plumbing. Copy-pasting that across apps drifts.

**Decision.** One pnpm workspace:

| Package               | Holds                                                      | Used by                 |
| --------------------- | ---------------------------------------------------------- | ----------------------- |
| `packages/shared`     | Isomorphic types and Zod schemas (no Node or DOM APIs)     | every app               |
| `packages/db`         | Prisma schema, migrations, generated client                | server-kit, api, worker |
| `packages/server-kit` | NestJS config, logging, database, Redis and health modules | api, worker, simulator  |

Packages are consumed as built `dist/` output through `exports`, the same way
any npm dependency is.

**Consequences.** Packages must be built before apps typecheck or test
(`pnpm build:packages`; `pnpm dev` does it for you). No TypeScript path
aliases or project references to keep in sync.

---

## ADR-002: NestJS 12 for every backend service

**Date:** 2026-12-07 · **Status:** accepted

**Context.** The brief offered NestJS or Fastify. NestJS appears often in the
target job postings, and the project owner already uses it.

**Decision.** api, worker and simulator are all NestJS apps on the Express
adapter. NestJS 12 is ESM-only, so the whole backend is ESM (`"type": "module"`,
`module: nodenext`, `.js` extensions on relative imports).

**Consequences.** One DI and module model across services, so server-kit
modules plug into each. The worker runs as a full HTTP app (for its health
endpoint) rather than a bare script.

---

## ADR-003: Prisma 7 with the node-postgres driver adapter, pinned to 7.10.1

**Date:** 2026-12-07 · **Status:** accepted

**Context.** Prisma's npm `latest` tag currently points at an 8.0 release
candidate. Prisma 7 replaced the bundled Rust query engine with driver adapters
and moved connection config out of `schema.prisma` into `prisma.config.ts`.

**Decision.** Pin `prisma`, `@prisma/client` and `@prisma/adapter-pg` to the
stable 7.10.1. Generate the client into `packages/db/src/generated` (ignored by
git) as ESM. Run migrations in a one-shot `migrate` Compose service that every
app waits on (`service_completed_successfully`), not at app boot.

**Consequences.** No migration races when several app replicas start. `prisma`
is a runtime dependency of `packages/db`, because the migrate container needs
the CLI.

---

## ADR-004: Node.js 26 LTS and TypeScript 6.0

**Date:** 2026-12-07 · **Status:** accepted

**Context.** The brief said Node 22 LTS. Node 26 became the active LTS line in
October 2026; Node 22 is in maintenance. TypeScript `latest` is 7.0 (the native
compiler), but typescript-eslint supports `<6.1` and the NestJS CLI ships with
`~6.0`.

**Decision.** Node 26 everywhere (`.nvmrc`, Docker base image, CI). TypeScript
`~6.0.3`.

**Consequences.** Move to TypeScript 7 once typescript-eslint supports it.

---

## ADR-005: A readiness endpoint per service

**Date:** 2026-12-07 · **Status:** accepted

**Decision.** Every backend service exposes `GET /health/ready` via
`@nestjs/terminus`: 200 only if each configured dependency answers, 503 with
the failing component named otherwise. A service registers only the checks it
lists, so a check without its module behind it fails at boot.

There is no separate liveness endpoint: nothing would call it. Add one when a
deployment target needs to tell "process hung" apart from "dependency down".

Compose healthchecks use readiness, so `docker compose up --wait` returns only
when the system can process events. The Redis client fails commands fast
(`enableOfflineQueue: false`) so readiness reports an outage immediately
instead of hanging.

**Consequences.** Verified by stopping Redis: readiness turned 503 naming
Redis, and recovered without a restart when Redis came back.

---

## ADR-006: Environment validated with Zod at boot

**Date:** 2026-12-07 · **Status:** accepted

**Decision.** Each app declares a Zod schema (built from shared pieces in
server-kit) and `@nestjs/config` runs it at startup. A bad or missing variable
stops the service with every problem listed. Each service has its own default
port, so one `.env` serves all of them locally.

**Consequences.** Misconfiguration fails at deploy time, not on the first
webhook.

---

## ADR-007: One multi-target Dockerfile; production images carry production dependencies only

**Date:** 2026-12-07 · **Status:** accepted

**Decision.** A single root `Dockerfile` installs the workspace once, builds
everything, then prunes to production dependencies for the `node` target
(api, worker, simulator, migrate share it). The `web` target serves the Vite
build from nginx, which also proxies `/api/*` to the API, the same contract the
Vite dev server uses.

**Consequences.** Runtime-only bugs surface in Compose, not unit tests. The
first build hit one: server-kit declared NestJS as a peer and dev dependency,
so pruning removed it and the API crashed at startup. Fixed by making them real
dependencies (pnpm still resolves a single copy), and CI now runs a Compose
smoke test so this class of bug fails the build.

---

## ADR-008: Supply-chain defaults kept on

**Date:** 2026-12-07 · **Status:** accepted

**Context.** pnpm 12 refuses dependency install scripts unless allowed, and
refuses package versions published more recently than a minimum age.

**Decision.** Allow install scripts only for `prisma` and `@prisma/engines`
(needed to fetch the migration engine). Keep the release-age policy with no
exemptions: when typescript-eslint 8.75.0 was too new, pin `~8.74.0` instead of
whitelisting it.

**Consequences.** Occasionally one release behind on a fresh package.

---

## ADR-009: ESLint (not oxlint), plain CSS until the dashboard milestone

**Date:** 2026-12-07 · **Status:** accepted

**Decision.** The NestJS 12 starter ships oxlint, but one ESLint flat config
covers both the NestJS code and React (react-hooks rules), and ESLint is the
more widely known tool. The web app is a single status page for now, so the UI
component library (shadcn/ui or MUI) is decided in milestone 5, when there are
real screens to build.
