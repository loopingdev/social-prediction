import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from './client.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();
import {
  battleCommunities,
  battleMarkets,
  battles,
  communities,
  markets,
  socialAccounts,
  users,
} from './schema.js';

async function seed() {
  const { db, pool } = createDbClient();

  console.log('Seeding Social Prediction Protocol demo data...');

  const [systemUser] = await db
    .insert(users)
    .values({
      displayName: 'Protocol Seed Bot',
      managedPubkey: 'Seed111111111111111111111111111111111111111',
      encryptedSecretKey: 'seed-not-for-signing',
      balanceUsdc: 10000,
    })
    .onConflictDoNothing()
    .returning();

  if (!systemUser) {
    console.log('Seed data already exists, skipping.');
    await pool.end();
    return;
  }

  await db.insert(socialAccounts).values({
    userId: systemUser.id,
    platform: 'discord',
    platformUserId: 'seed-admin-001',
    handle: 'protocol_admin',
  });

  const [solanaDegens, cryptoIndo] = await db
    .insert(communities)
    .values([
      {
        platform: 'discord',
        platformCommunityId: 'demo-discord-solana-degens',
        name: 'Solana Degens',
        creationPolicy: 'anyone',
      },
      {
        platform: 'telegram',
        platformCommunityId: 'demo-telegram-crypto-indonesia',
        name: 'Crypto Indonesia',
        creationPolicy: 'anyone',
      },
    ])
    .returning();

  const closesAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const [m1, m2] = await db
    .insert(markets)
    .values([
      {
        shortId: 'SOL200',
        scope: 'global',
        communityId: null,
        creatorUserId: systemUser.id,
        question: 'Will SOL reach $200 this month?',
        description: 'Global cross-community market resolved via Pyth/CoinGecko spot price.',
        yesPool: 78,
        noPool: 128,
        totalVolume: 12450,
        status: 'open',
        closesAt,
      },
      {
        shortId: 'BTC100K',
        scope: 'global',
        communityId: null,
        creatorUserId: systemUser.id,
        question: 'Will BTC close above $100K on Friday?',
        description: 'Global cross-community market settled on Friday 00:00 UTC.',
        yesPool: 92,
        noPool: 108,
        totalVolume: 8200,
        status: 'open',
        closesAt,
      },
    ])
    .returning();

  const [battle] = await db
    .insert(battles)
    .values({
      title: 'Weekly Crypto Prediction Battle #1',
      description: 'Solana Degens (Discord) vs Crypto Indonesia (Telegram) — Who predicts the crypto market better?',
      status: 'active',
      endsAt: closesAt,
    })
    .returning();

  await db.insert(battleCommunities).values([
    { battleId: battle.id, communityId: solanaDegens.id },
    { battleId: battle.id, communityId: cryptoIndo.id },
  ]);

  await db.insert(battleMarkets).values([
    { battleId: battle.id, marketId: m1.id },
    { battleId: battle.id, marketId: m2.id },
  ]);

  console.log('Seed complete! Created 2 communities, 2 global markets, and 1 cross-community battle.');
  await pool.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
