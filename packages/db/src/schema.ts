import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const socialPlatformEnum = pgEnum('social_platform', [
  'telegram',
  'discord',
  'slack',
  'whatsapp',
  'x',
]);

export const marketScopeEnum = pgEnum('market_scope', ['global', 'community']);
export const marketSideEnum = pgEnum('market_side', ['yes', 'no']);
export const marketStatusEnum = pgEnum('market_status', [
  'open',
  'proposed',
  'disputed',
  'resolved',
  'cancelled',
]);
export const creationPolicyEnum = pgEnum('creation_policy', [
  'admin_only',
  'trusted',
  'anyone',
]);
export const communityRoleEnum = pgEnum('community_role', [
  'admin',
  'trusted',
  'member',
]);
export const battleStatusEnum = pgEnum('battle_status', [
  'upcoming',
  'active',
  'completed',
]);
export const proposalStatusEnum = pgEnum('proposal_status', [
  'pending',
  'approved',
  'expired',
]);
export const communityStatusEnum = pgEnum('community_status', [
  'active',
  'paused',
  'suspended',
  'banned',
]);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  displayName: varchar('display_name', { length: 128 }).notNull(),
  managedPubkey: varchar('managed_pubkey', { length: 64 }).notNull().unique(),
  encryptedSecretKey: text('encrypted_secret_key').notNull(),
  externalPubkey: varchar('external_pubkey', { length: 64 }),
  balanceUsdc: doublePrecision('balance_usdc').notNull().default(0),
  totalTrades: integer('total_trades').notNull().default(0),
  winCount: integer('win_count').notNull().default(0),
  lastFaucetAt: timestamp('last_faucet_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const socialAccounts = pgTable(
  'social_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: socialPlatformEnum('platform').notNull(),
    platformUserId: varchar('platform_user_id', { length: 128 }).notNull(),
    handle: varchar('handle', { length: 128 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('social_accounts_platform_uid_idx').on(
      table.platform,
      table.platformUserId,
    ),
    index('social_accounts_user_idx').on(table.userId),
  ],
);

export const accountLinkTokens = pgTable('account_link_tokens', {
  code: varchar('code', { length: 12 }).primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const communities = pgTable(
  'communities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    platform: socialPlatformEnum('platform').notNull(),
    platformCommunityId: varchar('platform_community_id', { length: 128 }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    ownerId: uuid('owner_id').references(() => dashboardOwners.id, {
      onDelete: 'set null',
    }),
    isActive: boolean('is_active').notNull().default(true),
    status: communityStatusEnum('status').notNull().default('active'),
    moderationReason: text('moderation_reason'),
    proposalMinVotes: integer('proposal_min_votes').notNull().default(10),
    challengeWindowHours: doublePrecision('challenge_window_hours')
      .notNull()
      .default(6),
    disputeBondUsdc: doublePrecision('dispute_bond_usdc').notNull().default(25),
    resolutionMinVotes: integer('resolution_min_votes').notNull().default(3),
    voterBondUsdc: doublePrecision('voter_bond_usdc').notNull().default(25),
    treasuryPubkey: varchar('treasury_pubkey', { length: 64 }),
    earnedFeesUsdc: doublePrecision('earned_fees_usdc').notNull().default(0),
    creationPolicy: creationPolicyEnum('creation_policy')
      .notNull()
      .default('anyone'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('communities_platform_cid_idx').on(
      table.platform,
      table.platformCommunityId,
    ),
  ],
);

export const dashboardOwners = pgTable('dashboard_owners', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 160 }).notNull().unique(),
  displayName: varchar('display_name', { length: 128 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const communityActivations = pgTable('community_activations', {
  code: varchar('code', { length: 16 }).primaryKey(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => dashboardOwners.id, { onDelete: 'cascade' }),
  platform: socialPlatformEnum('platform').notNull().default('telegram'),
  usedCommunityId: uuid('used_community_id').references(() => communities.id, {
    onDelete: 'set null',
  }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const communityMembers = pgTable(
  'community_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communities.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: communityRoleEnum('role').notNull().default('member'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('community_members_unique_idx').on(
      table.communityId,
      table.userId,
    ),
  ],
);

export const markets = pgTable(
  'markets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shortId: varchar('short_id', { length: 12 }).notNull().unique(),
    onchainPubkey: varchar('onchain_pubkey', { length: 64 }),
    scope: marketScopeEnum('scope').notNull().default('community'),
    communityId: uuid('community_id').references(() => communities.id, {
      onDelete: 'set null',
    }),
    creatorUserId: uuid('creator_user_id')
      .notNull()
      .references(() => users.id),
    question: varchar('question', { length: 240 }).notNull(),
    description: text('description'),
    imageUrl: text('image_url'),
    yesPool: doublePrecision('yes_pool').notNull().default(100),
    noPool: doublePrecision('no_pool').notNull().default(100),
    totalVolume: doublePrecision('total_volume').notNull().default(0),
    status: marketStatusEnum('status').notNull().default('open'),
    outcome: marketSideEnum('outcome'),
    proposedOutcome: marketSideEnum('proposed_outcome'),
    proposedByUserId: uuid('proposed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    challengeEndsAt: timestamp('challenge_ends_at', { withTimezone: true }),
    disputedByUserId: uuid('disputed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    disputeReason: text('dispute_reason'),
    disputeBondUsdc: doublePrecision('dispute_bond_usdc').notNull().default(0),
    voterRewardPoolUsdc: doublePrecision('voter_reward_pool_usdc')
      .notNull()
      .default(0),
    closesAt: timestamp('closes_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('markets_scope_status_idx').on(table.scope, table.status),
    index('markets_community_idx').on(table.communityId),
  ],
);

export const positions = pgTable(
  'positions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    communityId: uuid('community_id').references(() => communities.id, {
      onDelete: 'set null',
    }),
    side: marketSideEnum('side').notNull(),
    shares: doublePrecision('shares').notNull().default(0),
    costBasis: doublePrecision('cost_basis').notNull().default(0),
    claimed: boolean('claimed').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('positions_market_user_side_idx').on(
      table.marketId,
      table.userId,
      table.side,
    ),
    index('positions_user_idx').on(table.userId),
  ],
);

export const trades = pgTable(
  'trades',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    communityId: uuid('community_id').references(() => communities.id, {
      onDelete: 'set null',
    }),
    side: marketSideEnum('side').notNull(),
    amountUsdc: doublePrecision('amount_usdc').notNull(),
    communityFeeUsdc: doublePrecision('community_fee_usdc').notNull().default(0),
    voterFeeUsdc: doublePrecision('voter_fee_usdc').notNull().default(0),
    platformFeeUsdc: doublePrecision('platform_fee_usdc').notNull().default(0),
    sharesOut: doublePrecision('shares_out').notNull(),
    priceAfter: doublePrecision('price_after').notNull(),
    txSignature: varchar('tx_signature', { length: 128 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('trades_market_idx').on(table.marketId),
    index('trades_community_idx').on(table.communityId),
    index('trades_user_idx').on(table.userId),
  ],
);

export const battles = pgTable('battles', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 120 }).notNull(),
  description: text('description'),
  status: battleStatusEnum('status').notNull().default('active'),
  prizePoolUsdc: doublePrecision('prize_pool_usdc').notNull().default(0),
  winnerCommunityId: uuid('winner_community_id').references(
    () => communities.id,
    { onDelete: 'set null' },
  ),
  rewardDistributedAt: timestamp('reward_distributed_at', {
    withTimezone: true,
  }),
  startsAt: timestamp('starts_at', { withTimezone: true }).defaultNow().notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const battleCommunities = pgTable(
  'battle_communities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    battleId: uuid('battle_id')
      .notNull()
      .references(() => battles.id, { onDelete: 'cascade' }),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communities.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('battle_communities_unique_idx').on(
      table.battleId,
      table.communityId,
    ),
  ],
);

export const battleMarkets = pgTable(
  'battle_markets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    battleId: uuid('battle_id')
      .notNull()
      .references(() => battles.id, { onDelete: 'cascade' }),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('battle_markets_unique_idx').on(table.battleId, table.marketId),
  ],
);

export const marketProposals = pgTable(
  'market_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shortId: varchar('short_id', { length: 12 }).notNull().unique(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communities.id, { onDelete: 'cascade' }),
    proposerUserId: uuid('proposer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    question: varchar('question', { length: 240 }).notNull(),
    description: text('description'),
    imageUrl: text('image_url'),
    requiredVotes: integer('required_votes').notNull().default(10),
    closesInHours: integer('closes_in_hours').notNull().default(168),
    status: proposalStatusEnum('status').notNull().default('pending'),
    graduatedMarketId: uuid('graduated_market_id').references(() => markets.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('market_proposals_community_status_idx').on(
      table.communityId,
      table.status,
    ),
  ],
);

export const proposalVotes = pgTable(
  'proposal_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => marketProposals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('proposal_votes_unique_idx').on(table.proposalId, table.userId),
  ],
);

export const curatedMarkets = pgTable(
  'curated_markets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communities.id, { onDelete: 'cascade' }),
    jupiterMarketId: varchar('jupiter_market_id', { length: 128 }).notNull(),
    curatedByUserId: uuid('curated_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    resultAnnouncedAt: timestamp('result_announced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('curated_markets_unique_idx').on(
      table.communityId,
      table.jupiterMarketId,
    ),
  ],
);

export const marketResolutionVotes = pgTable(
  'market_resolution_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    side: marketSideEnum('side').notNull(),
    bondUsdc: doublePrecision('bond_usdc').notNull().default(25),
    settled: boolean('settled').notNull().default(false),
    rewardUsdc: doublePrecision('reward_usdc').notNull().default(0),
    slashedUsdc: doublePrecision('slashed_usdc').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('market_resolution_votes_unique_idx').on(
      table.marketId,
      table.userId,
    ),
    index('market_resolution_votes_market_idx').on(table.marketId),
  ],
);
