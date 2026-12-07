import { PrismaPg } from '@prisma/adapter-pg';

export * from './generated/prisma/client.js';

/**
 * Prisma 7 talks to Postgres through a driver adapter (node-postgres here)
 * instead of a bundled Rust engine.
 */
export function createPrismaAdapter(databaseUrl: string): PrismaPg {
  return new PrismaPg({ connectionString: databaseUrl });
}
