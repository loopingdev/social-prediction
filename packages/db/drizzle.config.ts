import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'drizzle-kit';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

export default defineConfig({
  schema: './src/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Prefer Neon's direct (unpooled) connection for schema migrations
    url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || '',
  },
});
