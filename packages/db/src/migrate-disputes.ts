import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  // Add enum values safely outside a transaction block
  await pool.query(
    `ALTER TYPE market_status ADD VALUE IF NOT EXISTS 'proposed';`,
  );
  await pool.query(
    `ALTER TYPE market_status ADD VALUE IF NOT EXISTS 'disputed';`,
  );

  await pool.query(`
    ALTER TABLE markets
      ADD COLUMN IF NOT EXISTS proposed_outcome market_side,
      ADD COLUMN IF NOT EXISTS proposed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS challenge_ends_at timestamptz,
      ADD COLUMN IF NOT EXISTS disputed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS dispute_reason text,
      ADD COLUMN IF NOT EXISTS dispute_bond_usdc double precision NOT NULL DEFAULT 0;
  `);

  console.log('[db] Added optimistic resolution & dispute columns to markets in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Dispute migration failed:', err);
  process.exit(1);
});
