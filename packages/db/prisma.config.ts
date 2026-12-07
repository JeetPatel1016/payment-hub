import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Local development keeps DATABASE_URL in the repo-root .env. Containers get it
// from the environment, so a missing file is fine.
config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` needs no database, so the URL is only required by
  // commands that connect (migrate, studio). They fail loudly without it.
  ...(url ? { datasource: { url } } : {}),
});
