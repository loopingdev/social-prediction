import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    ALTER TABLE communities
      ADD COLUMN IF NOT EXISTS proposal_min_votes integer NOT NULL DEFAULT 10,
      ADD COLUMN IF NOT EXISTS challenge_window_hours double precision NOT NULL DEFAULT 6,
      ADD COLUMN IF NOT EXISTS dispute_bond_usdc double precision NOT NULL DEFAULT 25;
  `);

  console.log('[db] Added per-community governance settings columns to communities in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Community settings migration failed:', err);
  process.exit(1);
});
