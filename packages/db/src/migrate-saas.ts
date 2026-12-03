import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS dashboard_owners (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar(160) NOT NULL UNIQUE,
      display_name varchar(128) NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    ALTER TABLE communities
      ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES dashboard_owners(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

    CREATE TABLE IF NOT EXISTS community_activations (
      code varchar(16) PRIMARY KEY,
      owner_id uuid NOT NULL REFERENCES dashboard_owners(id) ON DELETE CASCADE,
      platform social_platform NOT NULL DEFAULT 'telegram',
      used_community_id uuid REFERENCES communities(id) ON DELETE SET NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    ALTER TABLE curated_markets
      ADD COLUMN IF NOT EXISTS result_announced_at timestamptz;
  `);

  console.log('[db] SaaS owner auth, community activation, and broadcast columns ready in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] SaaS migration failed:', err);
  process.exit(1);
});
