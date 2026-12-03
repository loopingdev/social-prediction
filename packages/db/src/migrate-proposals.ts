import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function migrate() {
  const { pool } = createDbClient();

  await pool.query(`
    DO $$ BEGIN
      CREATE TYPE proposal_status AS ENUM ('pending', 'approved', 'expired');
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;

    CREATE TABLE IF NOT EXISTS market_proposals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      short_id varchar(12) NOT NULL UNIQUE,
      community_id uuid NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      proposer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question varchar(240) NOT NULL,
      description text,
      required_votes integer NOT NULL DEFAULT 10,
      closes_in_hours integer NOT NULL DEFAULT 168,
      status proposal_status NOT NULL DEFAULT 'pending',
      graduated_market_id uuid REFERENCES markets(id) ON DELETE SET NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS market_proposals_community_status_idx
      ON market_proposals (community_id, status);

    CREATE TABLE IF NOT EXISTS proposal_votes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      proposal_id uuid NOT NULL REFERENCES market_proposals(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS proposal_votes_unique_idx
      ON proposal_votes (proposal_id, user_id);

    CREATE TABLE IF NOT EXISTS curated_markets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      community_id uuid NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      jupiter_market_id varchar(128) NOT NULL,
      curated_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS curated_markets_unique_idx
      ON curated_markets (community_id, jupiter_market_id);
  `);

  console.log('[db] Created market_proposals, proposal_votes, and curated_markets in Neon.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[db] Migration failed:', err);
  process.exit(1);
});
