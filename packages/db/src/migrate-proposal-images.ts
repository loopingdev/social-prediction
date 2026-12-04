import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    ALTER TABLE markets ADD COLUMN IF NOT EXISTS image_url text;
    ALTER TABLE market_proposals ADD COLUMN IF NOT EXISTS image_url text;
  `);

  console.log('[db] Added image_url column to markets and market_proposals.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Migration failed:', err);
  process.exit(1);
});
