import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    ALTER TABLE communities ADD COLUMN IF NOT EXISTS resolution_min_votes integer NOT NULL DEFAULT 3;
    ALTER TABLE communities ADD COLUMN IF NOT EXISTS voter_bond_usdc double precision NOT NULL DEFAULT 25;
    ALTER TABLE markets ADD COLUMN IF NOT EXISTS voter_reward_pool_usdc double precision NOT NULL DEFAULT 0;
    ALTER TABLE trades ADD COLUMN IF NOT EXISTS voter_fee_usdc double precision NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS market_resolution_votes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      market_id uuid NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      side market_side NOT NULL,
      bond_usdc double precision NOT NULL DEFAULT 25,
      settled boolean NOT NULL DEFAULT false,
      reward_usdc double precision NOT NULL DEFAULT 0,
      slashed_usdc double precision NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS market_resolution_votes_unique_idx
      ON market_resolution_votes (market_id, user_id);
    CREATE INDEX IF NOT EXISTS market_resolution_votes_market_idx
      ON market_resolution_votes (market_id);
  `);

  console.log('[db] Added bonded resolution voting columns and market_resolution_votes table.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Migration failed:', err);
  process.exit(1);
});
