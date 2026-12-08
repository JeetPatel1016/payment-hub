-- CreateEnum
CREATE TYPE "attempt_outcome" AS ENUM ('processed', 'ignored', 'parked', 'failed', 'dead');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('paid', 'failed', 'partially_refunded', 'refunded', 'disputed');

-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('active', 'canceled');

-- AlterEnum
BEGIN;
CREATE TYPE "event_status_new" AS ENUM ('received', 'processed', 'ignored', 'parked', 'failed', 'dead');
ALTER TABLE "public"."events" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "events" ALTER COLUMN "status" TYPE "event_status_new" USING ("status"::text::"event_status_new");
ALTER TYPE "event_status" RENAME TO "event_status_old";
ALTER TYPE "event_status_new" RENAME TO "event_status";
DROP TYPE "public"."event_status_old";
ALTER TABLE "events" ALTER COLUMN "status" SET DEFAULT 'received';
COMMIT;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "amount_minor" BIGINT,
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "customer_ref" TEXT,
ADD COLUMN     "normalized_type" TEXT,
ADD COLUMN     "object_ref" TEXT,
ADD COLUMN     "parent_ref" TEXT;

-- CreateTable
CREATE TABLE "event_attempts" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "outcome" "attempt_outcome" NOT NULL,
    "detail" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "payment_ref" TEXT NOT NULL,
    "customer_ref" TEXT,
    "amount_minor" BIGINT NOT NULL,
    "refunded_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "status" "order_status" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "subscription_ref" TEXT NOT NULL,
    "customer_ref" TEXT,
    "status" "subscription_status" NOT NULL,
    "last_event_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_balances" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "customer_ref" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "balance_minor" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_balances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_attempts_event_id_number_key" ON "event_attempts"("event_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_provider_payment_ref_key" ON "orders"("provider", "payment_ref");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_subscription_ref_key" ON "subscriptions"("provider", "subscription_ref");

-- CreateIndex
CREATE UNIQUE INDEX "customer_balances_provider_customer_ref_currency_key" ON "customer_balances"("provider", "customer_ref", "currency");

-- AddForeignKey
ALTER TABLE "event_attempts" ADD CONSTRAINT "event_attempts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
