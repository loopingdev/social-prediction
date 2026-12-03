import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    DO $$ BEGIN
      CREATE TYPE community_status AS ENUM ('active', 'paused', 'suspended', 'banned');
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;

    ALTER TABLE communities
      ADD COLUMN IF NOT EXISTS status community_status NOT NULL DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS moderation_reason text;
  `);

  console.log('[db] Added community moderation status & reason columns in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Moderation migration failed:', err);
  process.exit(1);
});
