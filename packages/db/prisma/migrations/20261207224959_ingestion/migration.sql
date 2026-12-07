-- CreateEnum
CREATE TYPE "delivery_outcome" AS ENUM ('accepted', 'duplicate', 'invalid_signature', 'malformed');

-- CreateEnum
CREATE TYPE "event_status" AS ENUM ('received', 'processing', 'processed', 'parked', 'failed', 'dead');

-- CreateTable
CREATE TABLE "raw_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT,
    "outcome" "delivery_outcome" NOT NULL,
    "reject_reason" TEXT,
    "headers" JSONB NOT NULL,
    "body" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event_id" UUID,

    CONSTRAINT "raw_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "event_status" NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "raw_events_provider_provider_event_id_idx" ON "raw_events"("provider", "provider_event_id");

-- CreateIndex
CREATE INDEX "raw_events_received_at_idx" ON "raw_events"("received_at");

-- CreateIndex
CREATE INDEX "raw_events_event_id_idx" ON "raw_events"("event_id");

-- CreateIndex
CREATE INDEX "events_status_created_at_idx" ON "events"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "events_provider_provider_event_id_key" ON "events"("provider", "provider_event_id");

-- AddForeignKey
ALTER TABLE "raw_events" ADD CONSTRAINT "raw_events_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
