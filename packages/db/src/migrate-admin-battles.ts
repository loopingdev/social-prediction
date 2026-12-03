import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    ALTER TABLE battles
      ADD COLUMN IF NOT EXISTS prize_pool_usdc double precision NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS winner_community_id uuid REFERENCES communities(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS reward_distributed_at timestamptz;
  `);

  console.log('[db] Added battle prize pool and winner reward columns in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Admin battle migration failed:', err);
  process.exit(1);
});
