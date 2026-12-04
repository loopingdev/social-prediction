import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    ALTER TABLE communities ADD COLUMN IF NOT EXISTS treasury_pubkey varchar(64);
    ALTER TABLE communities ADD COLUMN IF NOT EXISTS earned_fees_usdc double precision NOT NULL DEFAULT 0;
    ALTER TABLE trades ADD COLUMN IF NOT EXISTS community_fee_usdc double precision NOT NULL DEFAULT 0;
    ALTER TABLE trades ADD COLUMN IF NOT EXISTS platform_fee_usdc double precision NOT NULL DEFAULT 0;
  `);

  console.log('[db] Added revenue fee columns to communities and trades.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Migration failed:', err);
  process.exit(1);
});
