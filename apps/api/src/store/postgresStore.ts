import { randomBytes } from 'node:crypto';
import {
  type ActorContext,
  type ApproveProposalResult,
  type BattleView,
  type CommunityRevenueView,
  type CommunityStatus,
  type CommunityView,
  DEFAULT_CHALLENGE_WINDOW_HOURS,
  DEFAULT_COMMUNITY_FEE_BPS,
  DEFAULT_DISPUTE_BOND_USDC,
  DEFAULT_INITIAL_LIQUIDITY,
  DEFAULT_PLATFORM_FEE_BPS,
  DEFAULT_PROPOSAL_QUORUM,
  DEFAULT_RESOLUTION_QUORUM,
  DEFAULT_VOTER_BOND_USDC,
  DEFAULT_VOTER_FEE_BPS,
  VOTER_SLASH_RATIO,
  type DisputeRuling,
  type LeaderboardEntry,
  type MarketCategory,
  type MarketProposalView,
  type MarketSide,
  type MarketSummary,
  type PlatformRevenueView,
  type PositionView,
  type TradeResult,
  type UserProfileView,
  calculateClaimablePayout,
  computeTradeFees,
  getOdds,
  quoteBuy,
  rankBattleCommunities,
} from '@social-prediction/core';
import {
  type Database,
  accountLinkTokens,
  battleCommunities,
  battleMarkets,
  battles,
  communities,
  communityActivations,
  communityMembers,
  curatedMarkets,
  dashboardOwners,
  marketProposals,
  marketResolutionVotes,
  markets,
  positions,
  proposalVotes,
  socialAccounts,
  trades,
  users,
} from '@social-prediction/db';
import {
  type JupiterPredictionClient,
  type SolanaProgramClient,
  exportManagedWalletBase58,
  generateManagedWallet,
  isValidSolanaAddress,
} from '@social-prediction/solana';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { hashPassword, signOwnerToken, verifyPassword } from '../auth.js';
import type { GovernanceConfig } from '../config.js';
import { ResultNotifier } from '../notifier.js';
import { ProtocolError, type ProtocolService } from './types.js';

function generateShortId(prefix = ''): string {
  return `${prefix}${randomBytes(3).toString('hex').toUpperCase()}`;
}

export class PostgresProtocolService implements ProtocolService {
  private readonly governance: GovernanceConfig;
  private readonly notifier: ResultNotifier;
  private readonly tokenSecret: string;
  private readonly solana?: SolanaProgramClient;

  constructor(
    private readonly db: Database,
    private readonly jupiter: JupiterPredictionClient,
    private readonly encryptionKeyHex: string,
    governance?: Partial<GovernanceConfig>,
    options?: {
      telegramBotToken?: string;
      discordBotToken?: string;
      tokenSecret?: string;
      solana?: SolanaProgramClient;
    },
  ) {
    this.governance = {
      proposalMinVotes: governance?.proposalMinVotes ?? DEFAULT_PROPOSAL_QUORUM,
      challengeWindowHours:
        governance?.challengeWindowHours ?? DEFAULT_CHALLENGE_WINDOW_HOURS,
      disputeBondUsdc: governance?.disputeBondUsdc ?? DEFAULT_DISPUTE_BOND_USDC,
      protocolArbiterIds: governance?.protocolArbiterIds ?? new Set(),
    };
    this.notifier = new ResultNotifier(
      options?.telegramBotToken,
      options?.discordBotToken,
    );
    this.tokenSecret =
      options?.tokenSecret || 'dev-internal-adapter-key-change-me';
    this.solana = options?.solana;
  }

  private isProtocolArbiter(actor: ActorContext): boolean {
    return (
      this.governance.protocolArbiterIds.has(actor.platformUserId) ||
      this.governance.protocolArbiterIds.has(
        `${actor.platform}:${actor.platformUserId}`,
      )
    );
  }

  private async ensureUser(actor: ActorContext) {
    const existing = await this.db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.platform, actor.platform),
          eq(socialAccounts.platformUserId, actor.platformUserId),
        ),
      )
      .limit(1);

    if (existing[0]) {
      const [user] = await this.db
        .select()
        .from(users)
        .where(eq(users.id, existing[0].userId))
        .limit(1);
      if (user) return user;
    }

    const wallet = generateManagedWallet(this.encryptionKeyHex);
    const [createdUser] = await this.db
      .insert(users)
      .values({
        displayName: actor.displayName || actor.handle,
        managedPubkey: wallet.publicKey,
        encryptedSecretKey: wallet.encryptedSecretKey,
        balanceUsdc: 1000,
      })
      .returning();

    await this.db.insert(socialAccounts).values({
      userId: createdUser.id,
      platform: actor.platform,
      platformUserId: actor.platformUserId,
      handle: actor.handle,
    });

    return createdUser;
  }

  private async ensureCommunity(actor: ActorContext, userId: string) {
    if (!actor.platformCommunityId) return null;

    let [community] = await this.db
      .select()
      .from(communities)
      .where(
        and(
          eq(communities.platform, actor.platform),
          eq(communities.platformCommunityId, actor.platformCommunityId),
        ),
      )
      .limit(1);

    if (!community) {
      [community] = await this.db
        .insert(communities)
        .values({
          platform: actor.platform,
          platformCommunityId: actor.platformCommunityId,
          name: actor.communityName || `${actor.platform.toUpperCase()} Community`,
          creationPolicy: 'anyone',
        })
        .returning();
    }

    const [member] = await this.db
      .select()
      .from(communityMembers)
      .where(
        and(
          eq(communityMembers.communityId, community.id),
          eq(communityMembers.userId, userId),
        ),
      )
      .limit(1);

    if (!member) {
      await this.db.insert(communityMembers).values({
        communityId: community.id,
        userId,
        role: actor.isCommunityAdmin ? 'admin' : 'member',
      });
    } else if (actor.isCommunityAdmin && member.role !== 'admin') {
      await this.db
        .update(communityMembers)
        .set({ role: 'admin' })
        .where(eq(communityMembers.id, member.id));
    }

    return community;
  }

  private async ensureJupiterMarketRow(
    jupMarket: MarketSummary,
    actorUserId: string,
  ) {
    const [existing] = await this.db
      .select()
      .from(markets)
      .where(eq(markets.onchainPubkey, jupMarket.id))
      .limit(1);

    if (existing) return existing;

    const [byShort] = await this.db
      .select()
      .from(markets)
      .where(eq(markets.shortId, jupMarket.shortId))
      .limit(1);

    if (byShort) {
      const [updated] = await this.db
        .update(markets)
        .set({ onchainPubkey: jupMarket.id })
        .where(eq(markets.id, byShort.id))
        .returning();
      return updated;
    }

    const [created] = await this.db
      .insert(markets)
      .values({
        shortId: jupMarket.shortId.slice(0, 12),
        onchainPubkey: jupMarket.id.slice(0, 64),
        scope: 'global',
        communityId: null,
        creatorUserId: actorUserId,
        question: jupMarket.question.slice(0, 240),
        description: jupMarket.description,
        yesPool: jupMarket.yesPrice * 100,
        noPool: jupMarket.noPrice * 100,
        totalVolume: jupMarket.totalVolume,
        status: jupMarket.status,
        outcome: jupMarket.outcome,
        closesAt: new Date(jupMarket.closesAt),
      })
      .returning();

    return created;
  }

  private async findCommunityMarketRow(idOrShortId: string) {
    const trimmed = idOrShortId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmed,
      );

    const [row] = await this.db
      .select()
      .from(markets)
      .where(
        and(
          eq(markets.scope, 'community'),
          isUuid
            ? eq(markets.id, trimmed)
            : eq(markets.shortId, trimmed.toUpperCase()),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  private async toCommunityMarketSummary(
    m: typeof markets.$inferSelect,
  ): Promise<MarketSummary> {
    const odds = getOdds(m.yesPool, m.noPool);
    let communityName: string | null = null;
    let resolutionMinVotes = DEFAULT_RESOLUTION_QUORUM;
    let voterBondUsdc = DEFAULT_VOTER_BOND_USDC;
    if (m.communityId) {
      const [comm] = await this.db
        .select({
          name: communities.name,
          resolutionMinVotes: communities.resolutionMinVotes,
          voterBondUsdc: communities.voterBondUsdc,
        })
        .from(communities)
        .where(eq(communities.id, m.communityId))
        .limit(1);
      communityName = comm?.name ?? null;
      if (comm) {
        resolutionMinVotes = comm.resolutionMinVotes ?? DEFAULT_RESOLUTION_QUORUM;
        voterBondUsdc = comm.voterBondUsdc ?? DEFAULT_VOTER_BOND_USDC;
      }
    }

    const [{ count }] = await this.db
      .select({ count: sql<number>`count(distinct ${trades.userId})::int` })
      .from(trades)
      .where(eq(trades.marketId, m.id));

    const voteRows = await this.db
      .select({ side: marketResolutionVotes.side })
      .from(marketResolutionVotes)
      .where(eq(marketResolutionVotes.marketId, m.id));
    const resolutionYesVotes = voteRows.filter((v) => v.side === 'yes').length;
    const resolutionNoVotes = voteRows.filter((v) => v.side === 'no').length;

    return {
      id: m.id,
      shortId: m.shortId,
      eventTitle: communityName ? `${communityName} Market` : '⚔️ Battle Market',
      category: 'community',
      question: m.question,
      description: m.description,
      yesPrice: odds.yesProbability,
      noPrice: odds.noProbability,
      odds,
      totalVolume: Math.round(m.totalVolume * 100) / 100,
      traderCount: count ?? 0,
      status: m.status,
      outcome: m.outcome,
      proposedOutcome: m.proposedOutcome,
      challengeEndsAt: m.challengeEndsAt?.toISOString() ?? null,
      disputeReason: m.disputeReason,
      resolutionYesVotes,
      resolutionNoVotes,
      resolutionRequiredVotes: resolutionMinVotes,
      voterBondUsdc,
      voterRewardPoolUsdc:
        Math.round((m.voterRewardPoolUsdc ?? 0) * 10000) / 10000,
      closesAt: m.closesAt.toISOString(),
      source: 'community',
      imageUrl: m.imageUrl ?? null,
      communityId: m.communityId,
      communityName: communityName ?? '⚔️ Battle',
      onchainPubkey: m.onchainPubkey,
      explorerUrl:
        m.onchainPubkey && this.solana
          ? this.solana.addressExplorerUrl(m.onchainPubkey)
          : null,
    };
  }

  private async toProposalView(
    p: typeof marketProposals.$inferSelect,
  ): Promise<MarketProposalView> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(proposalVotes)
      .where(eq(proposalVotes.proposalId, p.id));

    const [comm] = await this.db
      .select({ name: communities.name })
      .from(communities)
      .where(eq(communities.id, p.communityId))
      .limit(1);

    const [proposer] = await this.db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, p.proposerUserId))
      .limit(1);

    let graduatedShortId: string | null = null;
    if (p.graduatedMarketId) {
      const [gm] = await this.db
        .select({ shortId: markets.shortId })
        .from(markets)
        .where(eq(markets.id, p.graduatedMarketId))
        .limit(1);
      graduatedShortId = gm?.shortId ?? null;
    }

    return {
      id: p.id,
      shortId: p.shortId,
      communityId: p.communityId,
      communityName: comm?.name || 'Community',
      proposerUserId: p.proposerUserId,
      proposerName: proposer?.displayName || 'Member',
      question: p.question,
      description: p.description,
      imageUrl: p.imageUrl ?? null,
      approvalCount: count ?? 0,
      requiredVotes: p.requiredVotes,
      status: p.status,
      graduatedMarketId: p.graduatedMarketId,
      graduatedMarketShortId: graduatedShortId,
      createdAt: p.createdAt.toISOString(),
      expiresAt: p.expiresAt.toISOString(),
    };
  }

  private async toProfileView(userId: string): Promise<UserProfileView> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) throw new ProtocolError(404, 'User not found');

    const linked = await this.db
      .select({
        platform: socialAccounts.platform,
        handle: socialAccounts.handle,
      })
      .from(socialAccounts)
      .where(eq(socialAccounts.userId, userId));

    const accuracyPercent =
      user.totalTrades > 0
        ? Math.round((user.winCount / user.totalTrades) * 1000) / 10
        : 0;

    let liveBalance = user.balanceUsdc;
    if (this.solana) {
      liveBalance = await this.solana.getOnchainUsdcBalance(user.managedPubkey);
      if (Math.abs(liveBalance - user.balanceUsdc) > 0.001) {
        await this.db
          .update(users)
          .set({ balanceUsdc: Math.round(liveBalance * 100) / 100 })
          .where(eq(users.id, user.id));
      }
    }

    return {
      userId: user.id,
      displayName: user.displayName,
      managedPubkey: user.managedPubkey,
      externalPubkey: user.externalPubkey,
      balanceUsdc: Math.round(liveBalance * 100) / 100,
      totalTrades: user.totalTrades,
      winCount: user.winCount,
      accuracyPercent,
      linkedAccounts: linked,
    };
  }

  async getOrCreateProfile(actor: ActorContext): Promise<UserProfileView> {
    const user = await this.ensureUser(actor);
    await this.ensureCommunity(actor, user.id);
    return this.toProfileView(user.id);
  }

  async claimFaucet(actor: ActorContext) {
    const user = await this.ensureUser(actor);
    const now = Date.now();
    const cooldownMs = 15 * 60 * 1000;
    if (
      user.lastFaucetAt &&
      now - user.lastFaucetAt.getTime() < cooldownMs
    ) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((cooldownMs - (now - user.lastFaucetAt.getTime())) / 1000),
      );
      throw new ProtocolError(
        429,
        'Faucet already claimed within the last 15 minutes. Try again later.',
        { retryAfterSeconds },
      );
    }

    const creditedUsdc = 1000;
    let newBalanceUsdc =
      Math.round((user.balanceUsdc + creditedUsdc) * 100) / 100;
    let txSignature: string | null = null;
    let explorerUrl: string | null = null;

    if (this.solana) {
      const mintRes = await this.solana.mintFaucetUsdc(
        user.managedPubkey,
        creditedUsdc,
      );
      txSignature = mintRes.signature;
      explorerUrl = mintRes.explorerUrl;
      newBalanceUsdc =
        Math.round(
          (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
        ) / 100;
    }

    await this.db
      .update(users)
      .set({ balanceUsdc: newBalanceUsdc, lastFaucetAt: new Date(now) })
      .where(eq(users.id, user.id));

    return { creditedUsdc, newBalanceUsdc, txSignature, explorerUrl };
  }

  async createLinkCode(actor: ActorContext) {
    const user = await this.ensureUser(actor);
    const code = randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.db.insert(accountLinkTokens).values({
      code,
      userId: user.id,
      expiresAt,
    });

    return { code, expiresAt: expiresAt.toISOString() };
  }

  async redeemLinkCode(actor: ActorContext, code: string) {
    const normalized = code.trim().toUpperCase();
    const [token] = await this.db
      .select()
      .from(accountLinkTokens)
      .where(eq(accountLinkTokens.code, normalized))
      .limit(1);

    if (!token || token.usedAt || token.expiresAt.getTime() < Date.now()) {
      throw new ProtocolError(400, 'Invalid or expired account link code');
    }

    const currentUser = await this.ensureUser(actor);
    if (currentUser.id !== token.userId) {
      await this.db
        .update(socialAccounts)
        .set({ userId: token.userId })
        .where(eq(socialAccounts.userId, currentUser.id));

      await this.db
        .update(trades)
        .set({ userId: token.userId })
        .where(eq(trades.userId, currentUser.id));

      await this.db
        .update(users)
        .set({
          totalTrades: sql`${users.totalTrades} + ${currentUser.totalTrades}`,
          winCount: sql`${users.winCount} + ${currentUser.winCount}`,
        })
        .where(eq(users.id, token.userId));
    }

    await this.db
      .update(accountLinkTokens)
      .set({ usedAt: new Date() })
      .where(eq(accountLinkTokens.code, normalized));

    return this.toProfileView(token.userId);
  }

  async linkExternalWallet(actor: ActorContext, externalPubkey: string) {
    if (!isValidSolanaAddress(externalPubkey)) {
      throw new ProtocolError(400, 'Invalid Solana public key');
    }
    const user = await this.ensureUser(actor);
    await this.db
      .update(users)
      .set({ externalPubkey })
      .where(eq(users.id, user.id));
    return this.toProfileView(user.id);
  }

  async withdraw(params: {
    actor: ActorContext;
    destinationAddress: string;
    amountUsdc: number;
  }) {
    if (!isValidSolanaAddress(params.destinationAddress)) {
      throw new ProtocolError(400, 'Invalid destination Solana address');
    }
    const user = await this.ensureUser(params.actor);
    const currentBalance = this.solana
      ? await this.solana.getOnchainUsdcBalance(user.managedPubkey)
      : user.balanceUsdc;
    if (currentBalance < params.amountUsdc) {
      throw new ProtocolError(
        400,
        `Insufficient on-chain balance ($${currentBalance.toFixed(2)} USDC). Run /faucet or /deposit first.`,
      );
    }

    let txSignature = `sim_wd_${randomBytes(16).toString('hex')}`;
    let explorerUrl: string | null = null;
    let newBalanceUsdc =
      Math.round((currentBalance - params.amountUsdc) * 100) / 100;
    if (this.solana) {
      const onchain = await this.solana.transferUsdc({
        senderEncryptedKey: user.encryptedSecretKey,
        destinationAddress: params.destinationAddress,
        amountUsdc: params.amountUsdc,
      });
      txSignature = onchain.signature;
      explorerUrl = onchain.explorerUrl;
      newBalanceUsdc =
        Math.round(
          (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
        ) / 100;
    }

    await this.db
      .update(users)
      .set({ balanceUsdc: newBalanceUsdc })
      .where(eq(users.id, user.id));
    return {
      amountUsdc: params.amountUsdc,
      destinationAddress: params.destinationAddress,
      newBalanceUsdc,
      txSignature,
      explorerUrl,
    };
  }

  async tip(params: {
    actor: ActorContext;
    recipientHandle?: string;
    recipientPlatformUserId?: string;
    amountUsdc: number;
  }) {
    const sender = await this.ensureUser(params.actor);
    const amountUsdc = Math.round(params.amountUsdc * 100) / 100;
    if (amountUsdc <= 0) {
      throw new ProtocolError(400, 'Tip amount must be greater than $0');
    }

    let recipientSocial: typeof socialAccounts.$inferSelect | undefined;
    if (params.recipientPlatformUserId) {
      const [byId] = await this.db
        .select()
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.platform, params.actor.platform),
            eq(socialAccounts.platformUserId, params.recipientPlatformUserId),
          ),
        )
        .limit(1);
      recipientSocial = byId;
    }

    const cleanHandle = params.recipientHandle?.replace(/^@/, '').trim();
    if (!recipientSocial && cleanHandle) {
      const matches = await this.db
        .select()
        .from(socialAccounts)
        .where(sql`lower(${socialAccounts.handle}) = lower(${cleanHandle})`);
      recipientSocial =
        matches.find((m) => m.platform === params.actor.platform) ?? matches[0];
    }

    if (!recipientSocial) {
      const label = cleanHandle ? `@${cleanHandle}` : 'That user';
      throw new ProtocolError(
        404,
        `${label} hasn't initialized their wallet yet. Ask them to run /start or /faucet first.`,
      );
    }

    const [recipient] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, recipientSocial.userId))
      .limit(1);

    if (!recipient) {
      throw new ProtocolError(404, 'Recipient wallet not found');
    }
    if (recipient.id === sender.id) {
      throw new ProtocolError(400, 'You cannot tip yourself');
    }

    const senderCurrentBal = this.solana
      ? await this.solana.getOnchainUsdcBalance(sender.managedPubkey)
      : sender.balanceUsdc;

    if (senderCurrentBal < amountUsdc) {
      throw new ProtocolError(
        400,
        `Insufficient on-chain balance ($${senderCurrentBal.toFixed(2)} USDC). Run /faucet or /deposit first.`,
      );
    }

    let txSignature = `sim_tip_${randomBytes(16).toString('hex')}`;
    let explorerUrl: string | null = null;
    let senderNewBalanceUsdc =
      Math.round((senderCurrentBal - amountUsdc) * 100) / 100;
    let recipientNewBalanceUsdc =
      Math.round((recipient.balanceUsdc + amountUsdc) * 100) / 100;

    if (this.solana) {
      const onchain = await this.solana.transferUsdc({
        senderEncryptedKey: sender.encryptedSecretKey,
        destinationAddress: recipient.managedPubkey,
        amountUsdc,
      });
      txSignature = onchain.signature;
      explorerUrl = onchain.explorerUrl;
      senderNewBalanceUsdc =
        Math.round(
          (await this.solana.getOnchainUsdcBalance(sender.managedPubkey)) * 100,
        ) / 100;
      recipientNewBalanceUsdc =
        Math.round(
          (await this.solana.getOnchainUsdcBalance(recipient.managedPubkey)) *
            100,
        ) / 100;
    }

    await this.db
      .update(users)
      .set({ balanceUsdc: senderNewBalanceUsdc })
      .where(eq(users.id, sender.id));
    await this.db
      .update(users)
      .set({ balanceUsdc: recipientNewBalanceUsdc })
      .where(eq(users.id, recipient.id));

    return {
      amountUsdc,
      recipientHandle: recipientSocial.handle,
      recipientDisplayName: recipient.displayName,
      recipientPubkey: recipient.managedPubkey,
      senderNewBalanceUsdc,
      recipientNewBalanceUsdc,
      txSignature,
      explorerUrl,
    };
  }

  async exportPrivateKey(actor: ActorContext) {
    const user = await this.ensureUser(actor);
    return exportManagedWalletBase58(
      user.encryptedSecretKey,
      this.encryptionKeyHex,
    );
  }

  async listMarkets(params: {
    actor: ActorContext;
    category?: MarketCategory;
    filter?: 'trending' | 'live' | 'new' | 'upcoming' | 'curated';
    query?: string;
    limit?: number;
  }): Promise<MarketSummary[]> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    const limit = params.limit ?? 8;

    if (params.category === 'community') {
      if (!community) return [];
      const rows = await this.db
        .select()
        .from(markets)
        .where(
          and(
            eq(markets.scope, 'community'),
            eq(markets.communityId, community.id),
            eq(markets.status, 'open'),
          ),
        )
        .orderBy(desc(markets.totalVolume))
        .limit(limit);
      return Promise.all(rows.map((r) => this.toCommunityMarketSummary(r)));
    }

    const curatedSet = new Set<string>();
    if (community) {
      const cRows = await this.db
        .select({ jupId: curatedMarkets.jupiterMarketId })
        .from(curatedMarkets)
        .where(eq(curatedMarkets.communityId, community.id));
      for (const r of cRows) curatedSet.add(r.jupId);
    }

    if (params.filter === 'curated') {
      if (!community) return [];
      const commRows = await this.db
        .select()
        .from(markets)
        .where(
          and(
            eq(markets.scope, 'community'),
            eq(markets.communityId, community.id),
          ),
        )
        .orderBy(desc(markets.createdAt))
        .limit(limit);

      // Also include any global custom battle markets for battles this community has joined
      const joinedBattleMarketRows = await this.db
        .select({ market: markets })
        .from(battleCommunities)
        .innerJoin(
          battleMarkets,
          eq(battleCommunities.battleId, battleMarkets.battleId),
        )
        .innerJoin(markets, eq(battleMarkets.marketId, markets.id))
        .where(
          and(
            eq(battleCommunities.communityId, community.id),
            eq(markets.scope, 'community'),
          ),
        );

      const seenIds = new Set(commRows.map((r) => r.id));
      const combinedCommRows = [...commRows];
      for (const row of joinedBattleMarketRows) {
        if (!seenIds.has(row.market.id)) {
          seenIds.add(row.market.id);
          combinedCommRows.push(row.market);
        }
      }

      const commSummaries = await Promise.all(
        combinedCommRows.map((r) => this.toCommunityMarketSummary(r)),
      );

      const curated: MarketSummary[] = [];
      for (const jupId of curatedSet) {
        const jm = await this.jupiter.getMarket(jupId);
        if (jm) curated.push({ ...jm, curated: true });
      }
      return [...curated, ...commSummaries].slice(0, limit);
    }

    const jupList = params.query
      ? await this.jupiter.searchMarkets(params.query, limit)
      : await this.jupiter.listMarkets({
          category: params.category,
          filter: params.filter,
          limit,
        });

    const enrichedJup = jupList.map((m) => ({
      ...m,
      curated: curatedSet.has(m.id),
    }));

    if (!params.category && !params.query && community) {
      const commRows = await this.db
        .select()
        .from(markets)
        .where(
          and(
            eq(markets.scope, 'community'),
            eq(markets.communityId, community.id),
            eq(markets.status, 'open'),
          ),
        )
        .orderBy(desc(markets.createdAt))
        .limit(4);
      const commSummaries = await Promise.all(
        commRows.map((r) => this.toCommunityMarketSummary(r)),
      );
      enrichedJup.sort((a, b) => Number(Boolean(b.curated)) - Number(Boolean(a.curated)));
      return [...commSummaries, ...enrichedJup].slice(0, limit);
    }

    return enrichedJup.slice(0, limit);
  }

  private assertCommunityAllowed(
    community: typeof communities.$inferSelect | null,
  ) {
    if (!community) return;
    if (community.status === 'banned' || community.status === 'suspended') {
      const why = community.moderationReason
        ? `: ${community.moderationReason}`
        : '';
      throw new ProtocolError(
        403,
        `This community is ${community.status} by platform admin${why}`,
      );
    }
  }

  private async resolveCommunityTreasury(communityId: string | null): Promise<{
    treasuryPubkey: string | null;
    ownerManagedUserId: string | null;
  }> {
    if (!communityId) return { treasuryPubkey: null, ownerManagedUserId: null };
    const [comm] = await this.db
      .select({
        treasuryPubkey: communities.treasuryPubkey,
        ownerId: communities.ownerId,
        platform: communities.platform,
      })
      .from(communities)
      .where(eq(communities.id, communityId))
      .limit(1);

    if (!comm) return { treasuryPubkey: null, ownerManagedUserId: null };
    if (comm.treasuryPubkey) {
      return { treasuryPubkey: comm.treasuryPubkey, ownerManagedUserId: null };
    }
    if (!comm.ownerId) {
      return { treasuryPubkey: null, ownerManagedUserId: null };
    }

    const [owner] = await this.db
      .select()
      .from(dashboardOwners)
      .where(eq(dashboardOwners.id, comm.ownerId))
      .limit(1);
    if (!owner) return { treasuryPubkey: null, ownerManagedUserId: null };

    const tgMatch = /^tg_(.+)@telegram\.local$/i.exec(owner.email);
    const dcMatch = /^dc_(.+)@discord\.local$/i.exec(owner.email);
    const lookupPlatform = tgMatch
      ? ('telegram' as const)
      : dcMatch
        ? ('discord' as const)
        : comm.platform;
    const lookupUserId = tgMatch
      ? tgMatch[1]
      : dcMatch
        ? dcMatch[1]
        : `owner:${owner.id}`;

    const ownerUser = await this.ensureUser({
      platform: lookupPlatform,
      platformUserId: lookupUserId,
      handle: owner.displayName || lookupUserId,
      displayName: owner.displayName,
    });

    return {
      treasuryPubkey: ownerUser.managedPubkey,
      ownerManagedUserId: ownerUser.id,
    };
  }

  private toCommunityView(c: typeof communities.$inferSelect): CommunityView {
    return {
      id: c.id,
      platform: c.platform,
      platformCommunityId: c.platformCommunityId,
      name: c.name,
      ownerId: c.ownerId,
      isActive: c.isActive,
      status: c.status,
      moderationReason: c.moderationReason,
      proposalMinVotes: c.proposalMinVotes,
      challengeWindowHours: c.challengeWindowHours,
      disputeBondUsdc: c.disputeBondUsdc,
      resolutionMinVotes: c.resolutionMinVotes ?? DEFAULT_RESOLUTION_QUORUM,
      voterBondUsdc: c.voterBondUsdc ?? DEFAULT_VOTER_BOND_USDC,
      treasuryPubkey: c.treasuryPubkey ?? null,
      earnedFeesUsdc: Math.round((c.earnedFeesUsdc ?? 0) * 10000) / 10000,
    };
  }

  async curateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }): Promise<MarketSummary> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    this.assertCommunityAllowed(community);
    if (!community) {
      throw new ProtocolError(
        400,
        'Run /curate inside a Telegram group or Discord server to pin a Jupiter market',
      );
    }
    const [member] = await this.db
      .select({ role: communityMembers.role })
      .from(communityMembers)
      .where(
        and(
          eq(communityMembers.communityId, community.id),
          eq(communityMembers.userId, user.id),
        ),
      )
      .limit(1);
    if (!params.actor.isCommunityAdmin && member?.role !== 'admin') {
      throw new ProtocolError(
        403,
        'Only community admins can curate Jupiter markets',
      );
    }
    const jupMarket = await this.jupiter.getMarket(params.jupiterMarketId);
    if (!jupMarket) {
      throw new ProtocolError(
        404,
        `Jupiter market "${params.jupiterMarketId}" not found`,
      );
    }

    await this.db
      .insert(curatedMarkets)
      .values({
        communityId: community.id,
        jupiterMarketId: jupMarket.id,
        curatedByUserId: user.id,
      })
      .onConflictDoNothing();

    return { ...jupMarket, curated: true };
  }

  async uncurateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }) {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    if (!community) {
      throw new ProtocolError(400, 'Community context required');
    }
    const [member] = await this.db
      .select({ role: communityMembers.role })
      .from(communityMembers)
      .where(
        and(
          eq(communityMembers.communityId, community.id),
          eq(communityMembers.userId, user.id),
        ),
      )
      .limit(1);
    if (!params.actor.isCommunityAdmin && member?.role !== 'admin') {
      throw new ProtocolError(
        403,
        'Only community admins can remove curated markets',
      );
    }

    const jupMarket = await this.jupiter.getMarket(params.jupiterMarketId);
    const targetId = jupMarket?.id ?? params.jupiterMarketId;

    const [marketRow] = await this.db
      .select({ id: markets.id })
      .from(markets)
      .where(
        jupMarket?.shortId
          ? sql`(${markets.onchainPubkey} = ${targetId} OR ${markets.shortId} = ${jupMarket.shortId})`
          : eq(markets.onchainPubkey, targetId),
      )
      .limit(1);

    if (marketRow) {
      const [{ tradeCount }] = await this.db
        .select({ tradeCount: sql<number>`count(*)::int` })
        .from(trades)
        .where(
          and(
            eq(trades.marketId, marketRow.id),
            eq(trades.communityId, community.id),
          ),
        );
      if (tradeCount > 0) {
        throw new ProtocolError(
          400,
          'Cannot remove this market because members in your community have already traded on it',
        );
      }
    }

    const deleted = await this.db
      .delete(curatedMarkets)
      .where(
        and(
          eq(curatedMarkets.communityId, community.id),
          eq(curatedMarkets.jupiterMarketId, targetId),
        ),
      )
      .returning();

    return { removed: deleted.length > 0, jupiterMarketId: targetId };
  }

  async broadcastMarketResult(marketIdOrShortId: string) {
    const market = await this.getMarket(marketIdOrShortId);
    if (market.status !== 'resolved' && market.status !== 'cancelled') {
      throw new ProtocolError(
        400,
        'Market is still open — results can only be broadcast after resolution',
      );
    }
    const targets: Array<{
      platform: string;
      platformCommunityId: string;
      communityName: string;
    }> = [];

    if (market.source === 'community' && market.communityId) {
      const [c] = await this.db
        .select()
        .from(communities)
        .where(eq(communities.id, market.communityId))
        .limit(1);
      if (c && c.isActive) {
        targets.push({
          platform: c.platform,
          platformCommunityId: c.platformCommunityId,
          communityName: c.name,
        });
      }
    } else {
      const rows = await this.db
        .select({ community: communities, curatedId: curatedMarkets.id })
        .from(curatedMarkets)
        .innerJoin(communities, eq(curatedMarkets.communityId, communities.id))
        .where(eq(curatedMarkets.jupiterMarketId, market.id));

      for (const r of rows) {
        if (!r.community.isActive) continue;
        targets.push({
          platform: r.community.platform,
          platformCommunityId: r.community.platformCommunityId,
          communityName: r.community.name,
        });
        await this.db
          .update(curatedMarkets)
          .set({ resultAnnouncedAt: new Date() })
          .where(eq(curatedMarkets.id, r.curatedId));
      }
    }

    const res = await this.notifier.broadcastMarketResult(market, targets);
    return { ...res, targetCount: targets.length };
  }

  async pollAndBroadcastResolvedCuratedMarkets(): Promise<number> {
    const unannounced = await this.db
      .select({
        curatedId: curatedMarkets.id,
        jupiterMarketId: curatedMarkets.jupiterMarketId,
        community: communities,
      })
      .from(curatedMarkets)
      .innerJoin(communities, eq(curatedMarkets.communityId, communities.id))
      .where(isNull(curatedMarkets.resultAnnouncedAt));

    const byMarket = new Map<
      string,
      Array<{ curatedId: string; community: typeof communities.$inferSelect }>
    >();
    for (const row of unannounced) {
      if (!row.community.isActive) continue;
      const list = byMarket.get(row.jupiterMarketId) ?? [];
      list.push({ curatedId: row.curatedId, community: row.community });
      byMarket.set(row.jupiterMarketId, list);
    }

    let totalSent = 0;
    for (const [jupId, entries] of byMarket.entries()) {
      const market = await this.jupiter.getMarket(jupId);
      if (!market || (market.status !== 'resolved' && market.status !== 'cancelled')) {
        continue;
      }
      const res = await this.notifier.broadcastMarketResult(
        market,
        entries.map((e) => ({
          platform: e.community.platform,
          platformCommunityId: e.community.platformCommunityId,
          communityName: e.community.name,
        })),
      );
      await this.db
        .update(curatedMarkets)
        .set({ resultAnnouncedAt: new Date() })
        .where(
          inArray(
            curatedMarkets.id,
            entries.map((e) => e.curatedId),
          ),
        );
      totalSent += res.sent;
    }

    return totalSent;
  }

  async getMarket(marketIdOrShortId: string): Promise<MarketSummary> {
    const commRow = await this.findCommunityMarketRow(marketIdOrShortId);
    if (commRow) return this.toCommunityMarketSummary(commRow);

    const market = await this.jupiter.getMarket(marketIdOrShortId);
    if (!market) {
      throw new ProtocolError(404, `Market "${marketIdOrShortId}" not found`);
    }
    return market;
  }

  private async graduateProposal(
    proposal: typeof marketProposals.$inferSelect,
  ) {
    const shortId = generateShortId('C');
    const closesAt = new Date(
      Date.now() + proposal.closesInHours * 60 * 60 * 1000,
    );

    let challengeHours = this.governance.challengeWindowHours;
    let disputeBond = this.governance.disputeBondUsdc;
    if (proposal.communityId) {
      const [c] = await this.db
        .select({
          challengeWindowHours: communities.challengeWindowHours,
          disputeBondUsdc: communities.disputeBondUsdc,
        })
        .from(communities)
        .where(eq(communities.id, proposal.communityId))
        .limit(1);
      if (c) {
        challengeHours = c.challengeWindowHours;
        disputeBond = c.disputeBondUsdc;
      }
    }

    let onchainPubkey: string | null = null;
    let txExplorerUrl: string | null = null;
    if (this.solana) {
      const onchain = await this.solana.initializeMarket({
        marketShortId: shortId,
        question: proposal.question,
        closesAtUnix: Math.floor(closesAt.getTime() / 1000),
        initialLiquidityUsdc: DEFAULT_INITIAL_LIQUIDITY,
        challengeWindowSecs: Math.round(challengeHours * 3600),
        disputeBondUsdc: disputeBond,
      });
      onchainPubkey = onchain.marketPubkey;
      txExplorerUrl = onchain.explorerUrl;
    }

    const [createdMarket] = await this.db
      .insert(markets)
      .values({
        shortId,
        onchainPubkey,
        scope: 'community',
        communityId: proposal.communityId,
        creatorUserId: proposal.proposerUserId,
        question: proposal.question,
        description: proposal.description,
        imageUrl: proposal.imageUrl ?? null,
        yesPool: DEFAULT_INITIAL_LIQUIDITY,
        noPool: DEFAULT_INITIAL_LIQUIDITY,
        totalVolume: 0,
        status: 'open',
        closesAt,
      })
      .returning();

    const [updatedProposal] = await this.db
      .update(marketProposals)
      .set({
        status: 'approved',
        graduatedMarketId: createdMarket.id,
      })
      .where(eq(marketProposals.id, proposal.id))
      .returning();

    return { updatedProposal, createdMarket, txExplorerUrl };
  }

  async proposeMarket(params: {
    actor: ActorContext;
    question: string;
    description?: string;
    imageUrl?: string;
    closesInHours: number;
    requiredVotes?: number;
  }): Promise<ApproveProposalResult> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    this.assertCommunityAllowed(community);
    if (!community) {
      throw new ProtocolError(
        400,
        'Community market proposals must be created inside a Telegram group or Discord server',
      );
    }

    const requiredVotes = params.requiredVotes ?? community.proposalMinVotes;
    const [proposal] = await this.db
      .insert(marketProposals)
      .values({
        shortId: generateShortId('P'),
        communityId: community.id,
        proposerUserId: user.id,
        question: params.question.trim(),
        description: params.description?.trim() ?? null,
        imageUrl: params.imageUrl?.trim() || null,
        requiredVotes,
        closesInHours: params.closesInHours,
        status: 'pending',
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
      })
      .returning();

    await this.db.insert(proposalVotes).values({
      proposalId: proposal.id,
      userId: user.id,
    });

    const target =
      community.isActive && params.actor.platformUserId.startsWith('owner:')
        ? [
            {
              platform: community.platform,
              platformCommunityId: community.platformCommunityId,
              communityName: community.name,
            },
          ]
        : [];

    if (1 >= requiredVotes) {
      const { updatedProposal, createdMarket, txExplorerUrl } =
        await this.graduateProposal(proposal);
      const summary = await this.toCommunityMarketSummary(createdMarket);
      const finalMarket = txExplorerUrl
        ? { ...summary, explorerUrl: txExplorerUrl }
        : summary;
      if (target.length > 0) {
        await this.notifier
          .broadcastMarketLive(finalMarket, target)
          .catch(() => {});
      }
      return {
        proposal: await this.toProposalView(updatedProposal),
        graduated: true,
        market: finalMarket,
      };
    }

    const proposalView = await this.toProposalView(proposal);
    if (target.length > 0) {
      await this.notifier
        .broadcastMarketProposal(proposalView, target)
        .catch(() => {});
    }

    return {
      proposal: proposalView,
      graduated: false,
      market: null,
    };
  }

  async listProposals(actor: ActorContext): Promise<MarketProposalView[]> {
    const user = await this.ensureUser(actor);
    const community = await this.ensureCommunity(actor, user.id);
    if (!community) return [];

    const rows = await this.db
      .select()
      .from(marketProposals)
      .where(
        and(
          eq(marketProposals.communityId, community.id),
          eq(marketProposals.status, 'pending'),
        ),
      )
      .orderBy(desc(marketProposals.createdAt))
      .limit(10);

    return Promise.all(rows.map((r) => this.toProposalView(r)));
  }

  async approveProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
  }): Promise<ApproveProposalResult> {
    const user = await this.ensureUser(params.actor);
    const trimmed = params.proposalIdOrShortId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmed,
      );

    const [proposal] = await this.db
      .select()
      .from(marketProposals)
      .where(
        isUuid
          ? eq(marketProposals.id, trimmed)
          : eq(marketProposals.shortId, trimmed.toUpperCase()),
      )
      .limit(1);

    if (!proposal) {
      throw new ProtocolError(404, `Proposal "${trimmed}" not found`);
    }

    if (proposal.status !== 'pending') {
      let existingMarket: MarketSummary | null = null;
      if (proposal.graduatedMarketId) {
        const [mRow] = await this.db
          .select()
          .from(markets)
          .where(eq(markets.id, proposal.graduatedMarketId))
          .limit(1);
        if (mRow) existingMarket = await this.toCommunityMarketSummary(mRow);
      }
      return {
        proposal: await this.toProposalView(proposal),
        graduated: proposal.status === 'approved',
        market: existingMarket,
      };
    }

    const [alreadyVoted] = await this.db
      .select()
      .from(proposalVotes)
      .where(
        and(
          eq(proposalVotes.proposalId, proposal.id),
          eq(proposalVotes.userId, user.id),
        ),
      )
      .limit(1);

    if (alreadyVoted) {
      throw new ProtocolError(409, 'You already voted to approve this proposal');
    }

    await this.db.insert(proposalVotes).values({
      proposalId: proposal.id,
      userId: user.id,
    });

    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(proposalVotes)
      .where(eq(proposalVotes.proposalId, proposal.id));

    if (count >= proposal.requiredVotes) {
      const { updatedProposal, createdMarket, txExplorerUrl } =
        await this.graduateProposal(proposal);
      const summary = await this.toCommunityMarketSummary(createdMarket);
      const finalMarket = txExplorerUrl
        ? { ...summary, explorerUrl: txExplorerUrl }
        : summary;
      if (params.actor.platformUserId.startsWith('owner:')) {
        const [comm] = await this.db
          .select()
          .from(communities)
          .where(eq(communities.id, proposal.communityId))
          .limit(1);
        if (comm && comm.isActive) {
          await this.notifier
            .broadcastMarketLive(finalMarket, [
              {
                platform: comm.platform,
                platformCommunityId: comm.platformCommunityId,
                communityName: comm.name,
              },
            ])
            .catch(() => {});
        }
      }
      return {
        proposal: await this.toProposalView(updatedProposal),
        graduated: true,
        market: finalMarket,
      };
    }

    return {
      proposal: await this.toProposalView(proposal),
      graduated: false,
      market: null,
    };
  }

  async deleteProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
    reason: string;
  }): Promise<{ deleted: boolean; proposalShortId: string; broadcastSent: number }> {
    const user = await this.ensureUser(params.actor);
    const trimmed = params.proposalIdOrShortId.trim();
    const cleanReason = params.reason.trim();
    if (cleanReason.length < 3) {
      throw new ProtocolError(400, 'Please provide a deletion reason (min 3 characters)');
    }

    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmed,
      );

    const [proposal] = await this.db
      .select()
      .from(marketProposals)
      .where(
        isUuid
          ? eq(marketProposals.id, trimmed)
          : eq(marketProposals.shortId, trimmed.toUpperCase()),
      )
      .limit(1);

    if (!proposal) {
      throw new ProtocolError(404, `Proposal "${trimmed}" not found`);
    }
    if (proposal.status !== 'pending') {
      throw new ProtocolError(
        400,
        'Cannot delete a community market that has already been approved and launched',
      );
    }

    const [comm] = await this.db
      .select()
      .from(communities)
      .where(eq(communities.id, proposal.communityId))
      .limit(1);

    const [member] = await this.db
      .select({ role: communityMembers.role })
      .from(communityMembers)
      .where(
        and(
          eq(communityMembers.communityId, proposal.communityId),
          eq(communityMembers.userId, user.id),
        ),
      )
      .limit(1);

    if (!params.actor.isCommunityAdmin && member?.role !== 'admin') {
      throw new ProtocolError(
        403,
        'Only community owners/admins can delete pending market proposals',
      );
    }

    const proposalView = await this.toProposalView(proposal);

    await this.db
      .delete(marketProposals)
      .where(eq(marketProposals.id, proposal.id));

    let broadcastSent = 0;
    if (comm && comm.isActive) {
      const removedBy =
        params.actor.displayName || params.actor.handle || 'Community Owner';
      const res = await this.notifier
        .broadcastProposalDeleted(proposalView, cleanReason, removedBy, [
          {
            platform: comm.platform,
            platformCommunityId: comm.platformCommunityId,
            communityName: comm.name,
          },
        ])
        .catch(() => ({ sent: 0, failed: 0 }));
      broadcastSent = res.sent;
    }

    return {
      deleted: true,
      proposalShortId: proposal.shortId,
      broadcastSent,
    };
  }

  async trade(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    side: MarketSide;
    amountUsdc: number;
  }): Promise<TradeResult> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    this.assertCommunityAllowed(community);

    // 1. Check if graduated Community Market (CPMM)
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (commRow) {
      if (commRow.status !== 'open') {
        throw new ProtocolError(400, 'Community market is no longer open');
      }
      if (community && commRow.communityId && commRow.communityId !== community.id) {
        throw new ProtocolError(403, 'This market belongs to another community');
      }
      const currentBalance = this.solana
        ? await this.solana.getOnchainUsdcBalance(user.managedPubkey)
        : user.balanceUsdc;
      if (currentBalance < params.amountUsdc) {
        throw new ProtocolError(
          400,
          `Insufficient on-chain balance ($${currentBalance.toFixed(2)} USDC). Run /faucet or /deposit to top up.`,
        );
      }

      const fees = computeTradeFees(params.amountUsdc);
      const quote = quoteBuy(
        commRow.yesPool,
        commRow.noPool,
        params.side,
        fees.netTradeUsdc,
      );

      let txSignature = `sim_comm_${randomBytes(16).toString('hex')}`;
      let explorerUrl: string | null = null;
      let onchainPubkey = commRow.onchainPubkey;

      const feeCommunityId = community?.id ?? commRow.communityId;
      const {
        treasuryPubkey: feeCommunityTreasury,
        ownerManagedUserId: feeOwnerManagedUserId,
      } = await this.resolveCommunityTreasury(feeCommunityId);

      if (this.solana) {
        if (!onchainPubkey) {
          const initRes = await this.solana.initializeMarket({
            marketShortId: commRow.shortId,
            question: commRow.question,
            closesAtUnix: Math.floor(commRow.closesAt.getTime() / 1000),
            initialLiquidityUsdc: Math.max(1, commRow.yesPool),
            challengeWindowSecs: Math.round(
              this.governance.challengeWindowHours * 3600,
            ),
            disputeBondUsdc: this.governance.disputeBondUsdc,
          });
          onchainPubkey = initRes.marketPubkey;
        }
        const buyRes = await this.solana.buyShares({
          traderEncryptedKey: user.encryptedSecretKey,
          marketShortId: commRow.shortId,
          side: params.side,
          amountUsdc: fees.netTradeUsdc,
          minSharesOutUsdc: 0,
          communityFeeUsdc: fees.communityFeeUsdc,
          communityTreasuryAddress: feeCommunityTreasury,
          platformFeeUsdc:
            Math.round((fees.platformFeeUsdc + fees.voterFeeUsdc) * 10000) /
            10000,
        });
        txSignature = buyRes.signature;
        explorerUrl = buyRes.explorerUrl;
      }

      const newBalance = this.solana
        ? Math.round(
            (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
          ) / 100
        : Math.round((currentBalance - params.amountUsdc) * 100) / 100;

      await this.db
        .update(users)
        .set({ balanceUsdc: newBalance, totalTrades: user.totalTrades + 1 })
        .where(eq(users.id, user.id));

      const [updatedMarket] = await this.db
        .update(markets)
        .set({
          onchainPubkey,
          yesPool: quote.newYesPool,
          noPool: quote.newNoPool,
          totalVolume: commRow.totalVolume + params.amountUsdc,
          voterRewardPoolUsdc:
            Math.round(
              ((commRow.voterRewardPoolUsdc ?? 0) + fees.voterFeeUsdc) * 10000,
            ) / 10000,
        })
        .where(eq(markets.id, commRow.id))
        .returning();

      const [existingPos] = await this.db
        .select()
        .from(positions)
        .where(
          and(
            eq(positions.marketId, commRow.id),
            eq(positions.userId, user.id),
            eq(positions.side, params.side),
          ),
        )
        .limit(1);

      if (existingPos) {
        await this.db
          .update(positions)
          .set({
            shares: existingPos.shares + quote.sharesOut,
            costBasis: existingPos.costBasis + params.amountUsdc,
            updatedAt: new Date(),
          })
          .where(eq(positions.id, existingPos.id));
      } else {
        await this.db.insert(positions).values({
          marketId: commRow.id,
          userId: user.id,
          communityId: community?.id ?? commRow.communityId,
          side: params.side,
          shares: quote.sharesOut,
          costBasis: params.amountUsdc,
        });
      }

      const [tradeRow] = await this.db
        .insert(trades)
        .values({
          marketId: commRow.id,
          userId: user.id,
          communityId: feeCommunityId,
          side: params.side,
          amountUsdc: params.amountUsdc,
          communityFeeUsdc: fees.communityFeeUsdc,
          voterFeeUsdc: fees.voterFeeUsdc,
          platformFeeUsdc: fees.platformFeeUsdc,
          sharesOut: quote.sharesOut,
          priceAfter: quote.effectivePrice,
          txSignature,
        })
        .returning();

      if (feeCommunityId && fees.communityFeeUsdc > 0) {
        await this.db
          .update(communities)
          .set({
            earnedFeesUsdc: sql`${communities.earnedFeesUsdc} + ${fees.communityFeeUsdc}`,
          })
          .where(eq(communities.id, feeCommunityId));
        if (feeOwnerManagedUserId) {
          await this.db
            .update(users)
            .set({
              balanceUsdc: sql`${users.balanceUsdc} + ${fees.communityFeeUsdc}`,
            })
            .where(eq(users.id, feeOwnerManagedUserId));
        }
      }

      return {
        tradeId: tradeRow.id,
        market: await this.toCommunityMarketSummary(updatedMarket),
        side: params.side,
        amountUsdc: params.amountUsdc,
        sharesOut: quote.sharesOut,
        effectivePrice: quote.effectivePrice,
        txSignature,
        explorerUrl,
        newBalanceUsdc: newBalance,
      };
    }

    // 2. Jupiter Prediction Market
    const jupMarket = await this.jupiter.getMarket(params.marketIdOrShortId);
    if (!jupMarket) {
      throw new ProtocolError(
        404,
        `Market "${params.marketIdOrShortId}" not found`,
      );
    }
    if (jupMarket.status !== 'open') {
      throw new ProtocolError(400, 'Jupiter market is no longer open');
    }

    const useDevnetMirror =
      this.jupiter.mode === 'simulated' && Boolean(this.solana);

    const currentBalance =
      useDevnetMirror && this.solana
        ? await this.solana.getOnchainUsdcBalance(user.managedPubkey)
        : user.balanceUsdc;

    if (
      this.jupiter.mode === 'simulated' &&
      currentBalance < params.amountUsdc
    ) {
      throw new ProtocolError(
        400,
        `Insufficient balance ($${currentBalance.toFixed(2)} USDC). Run /faucet to top up.`,
      );
    }

    const jupFees = computeTradeFees(
      params.amountUsdc,
      DEFAULT_COMMUNITY_FEE_BPS + DEFAULT_VOTER_FEE_BPS,
      DEFAULT_PLATFORM_FEE_BPS,
      0,
    );
    const exec = await this.jupiter.executeOrder({
      traderEncryptedKey: user.encryptedSecretKey,
      market: jupMarket,
      side: params.side,
      amountUsdc: useDevnetMirror ? jupFees.netTradeUsdc : params.amountUsdc,
    });

    let txSignature = exec.txSignature;
    let explorerUrl = exec.explorerUrl;

    const {
      treasuryPubkey: jupCommunityTreasury,
      ownerManagedUserId: jupFeeOwnerManagedUserId,
    } = await this.resolveCommunityTreasury(community?.id ?? null);

    if (useDevnetMirror && this.solana) {
      const mirrorShortId = jupMarket.shortId.slice(0, 16);
      const marketPda = this.solana.deriveMarketPda(mirrorShortId);
      const existingPda = await this.solana.connection.getAccountInfo(
        marketPda,
        'confirmed',
      );
      if (!existingPda) {
        const parsedCloses = Math.floor(
          new Date(jupMarket.closesAt).getTime() / 1000,
        );
        const minFutureCloses = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
        const closesAtUnix = Number.isFinite(parsedCloses)
          ? Math.max(parsedCloses, minFutureCloses)
          : minFutureCloses;
        await this.solana.initializeMarket({
          marketShortId: mirrorShortId,
          question: jupMarket.question,
          closesAtUnix,
          initialLiquidityUsdc: 100,
          challengeWindowSecs: 0,
          disputeBondUsdc: 0,
        });
      }
      const buyRes = await this.solana.buyShares({
        traderEncryptedKey: user.encryptedSecretKey,
        marketShortId: mirrorShortId,
        side: params.side,
        amountUsdc: jupFees.netTradeUsdc,
        minSharesOutUsdc: 0,
        communityFeeUsdc: jupFees.communityFeeUsdc,
        communityTreasuryAddress: jupCommunityTreasury,
        platformFeeUsdc: jupFees.platformFeeUsdc,
      });
      txSignature = buyRes.signature;
      explorerUrl = buyRes.explorerUrl;
    }

    const marketRow = await this.ensureJupiterMarketRow(jupMarket, user.id);
    const newBalance =
      useDevnetMirror && this.solana
        ? Math.round(
            (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
          ) / 100
        : this.jupiter.mode === 'simulated'
          ? Math.round((user.balanceUsdc - params.amountUsdc) * 100) / 100
          : user.balanceUsdc;

    await this.db
      .update(users)
      .set({ balanceUsdc: newBalance, totalTrades: user.totalTrades + 1 })
      .where(eq(users.id, user.id));

    const [existingPos] = await this.db
      .select()
      .from(positions)
      .where(
        and(
          eq(positions.marketId, marketRow.id),
          eq(positions.userId, user.id),
          eq(positions.side, params.side),
        ),
      )
      .limit(1);

    if (existingPos) {
      await this.db
        .update(positions)
        .set({
          shares: existingPos.shares + exec.sharesOut,
          costBasis: existingPos.costBasis + params.amountUsdc,
          updatedAt: new Date(),
        })
        .where(eq(positions.id, existingPos.id));
    } else {
      await this.db.insert(positions).values({
        marketId: marketRow.id,
        userId: user.id,
        communityId: community?.id ?? null,
        side: params.side,
        shares: exec.sharesOut,
        costBasis: params.amountUsdc,
      });
    }

    const [tradeRow] = await this.db
      .insert(trades)
      .values({
        marketId: marketRow.id,
        userId: user.id,
        communityId: community?.id ?? null,
        side: params.side,
        amountUsdc: params.amountUsdc,
        communityFeeUsdc: jupFees.communityFeeUsdc,
        platformFeeUsdc: jupFees.platformFeeUsdc,
        sharesOut: exec.sharesOut,
        priceAfter: exec.effectivePrice,
        txSignature,
      })
      .returning();

    if (community && jupFees.communityFeeUsdc > 0) {
      await this.db
        .update(communities)
        .set({
          earnedFeesUsdc: sql`${communities.earnedFeesUsdc} + ${jupFees.communityFeeUsdc}`,
        })
        .where(eq(communities.id, community.id));
      if (jupFeeOwnerManagedUserId) {
        await this.db
          .update(users)
          .set({
            balanceUsdc: sql`${users.balanceUsdc} + ${jupFees.communityFeeUsdc}`,
          })
          .where(eq(users.id, jupFeeOwnerManagedUserId));
      }
    }

    return {
      tradeId: tradeRow.id,
      market: jupMarket,
      side: params.side,
      amountUsdc: params.amountUsdc,
      sharesOut: exec.sharesOut,
      effectivePrice: exec.effectivePrice,
      txSignature,
      explorerUrl,
      newBalanceUsdc: newBalance,
    };
  }

  private async creditWinners(marketId: string, outcome: MarketSide) {
    const winners = await this.db
      .select({ userId: positions.userId })
      .from(positions)
      .where(and(eq(positions.marketId, marketId), eq(positions.side, outcome)));

    if (winners.length > 0) {
      const winnerIds = [...new Set(winners.map((w) => w.userId))];
      await this.db
        .update(users)
        .set({ winCount: sql`${users.winCount} + 1` })
        .where(inArray(users.id, winnerIds));
    }
  }

  async resolveMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    outcome: MarketSide;
  }): Promise<MarketSummary> {
    const user = await this.ensureUser(params.actor);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) {
      throw new ProtocolError(
        400,
        'Only community-approved markets can be resolved here (Jupiter markets resolve automatically)',
      );
    }
    if (commRow.status !== 'open') {
      throw new ProtocolError(400, `Market is already ${commRow.status}`);
    }
    if (commRow.creatorUserId !== user.id && !params.actor.isCommunityAdmin) {
      throw new ProtocolError(
        403,
        'Only the proposer or a community admin can propose a resolution',
      );
    }

    let challengeHours = this.governance.challengeWindowHours;
    let disputeBondUsdc = this.governance.disputeBondUsdc;
    let targetCommunity: typeof communities.$inferSelect | null = null;
    if (commRow.communityId) {
      const [c] = await this.db
        .select()
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c) {
        targetCommunity = c;
        challengeHours = c.challengeWindowHours;
        disputeBondUsdc = c.disputeBondUsdc;
      }
    }

    const targets =
      targetCommunity && targetCommunity.isActive
        ? [
            {
              platform: targetCommunity.platform,
              platformCommunityId: targetCommunity.platformCommunityId,
              communityName: targetCommunity.name,
            },
          ]
        : [];

    let txExplorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey) {
      const res = await this.solana.proposeResolution({
        marketShortId: commRow.shortId,
        outcome: params.outcome,
      });
      txExplorerUrl = res.explorerUrl;
    }

    if (challengeHours <= 0) {
      const [updated] = await this.db
        .update(markets)
        .set({
          status: 'resolved',
          outcome: params.outcome,
          proposedOutcome: params.outcome,
          proposedByUserId: user.id,
          resolvedAt: new Date(),
        })
        .where(eq(markets.id, commRow.id))
        .returning();
      await this.creditWinners(commRow.id, params.outcome);
      const summary = await this.toCommunityMarketSummary(updated);
      const finalSummary = txExplorerUrl
        ? { ...summary, explorerUrl: txExplorerUrl }
        : summary;
      if (targets.length > 0) {
        await this.notifier
          .broadcastMarketResult(finalSummary, targets)
          .catch(() => {});
      }
      return finalSummary;
    }

    const challengeEndsAt = new Date(
      Date.now() + challengeHours * 60 * 60 * 1000,
    );
    const [updated] = await this.db
      .update(markets)
      .set({
        status: 'proposed',
        proposedOutcome: params.outcome,
        proposedByUserId: user.id,
        challengeEndsAt,
      })
      .where(eq(markets.id, commRow.id))
      .returning();

    const summary = await this.toCommunityMarketSummary(updated);
    const proposedSummary = txExplorerUrl
      ? { ...summary, explorerUrl: txExplorerUrl }
      : summary;
    if (targets.length > 0) {
      await this.notifier
        .broadcastResolutionProposal(proposedSummary, disputeBondUsdc, targets)
        .catch(() => {});
    }
    return proposedSummary;
  }

  private async settleResolutionVotes(
    marketId: string,
    finalOutcome: MarketSide | 'cancel',
    voterRewardPoolUsdc: number,
  ): Promise<void> {
    const votes = await this.db
      .select()
      .from(marketResolutionVotes)
      .where(
        and(
          eq(marketResolutionVotes.marketId, marketId),
          eq(marketResolutionVotes.settled, false),
        ),
      );
    if (votes.length === 0) return;

    const correctVotes =
      finalOutcome === 'cancel'
        ? []
        : votes.filter((v) => v.side === finalOutcome);
    const rewardPerCorrectVoter =
      correctVotes.length > 0 && voterRewardPoolUsdc > 0
        ? Math.round((voterRewardPoolUsdc / correctVotes.length) * 10000) / 10000
        : 0;

    const onchainPayouts: Array<{ recipientAddress: string; amountUsdc: number }> = [];

    for (const v of votes) {
      let refundUsdc = 0;
      let rewardUsdc = 0;
      let slashedUsdc = 0;

      if (finalOutcome === 'cancel') {
        refundUsdc = v.bondUsdc;
      } else if (v.side === finalOutcome) {
        refundUsdc = v.bondUsdc;
        rewardUsdc = rewardPerCorrectVoter;
      } else {
        slashedUsdc = Math.round(v.bondUsdc * VOTER_SLASH_RATIO * 100) / 100;
        refundUsdc = Math.round((v.bondUsdc - slashedUsdc) * 100) / 100;
      }

      const totalReturn = Math.round((refundUsdc + rewardUsdc) * 10000) / 10000;

      await this.db
        .update(marketResolutionVotes)
        .set({ settled: true, rewardUsdc, slashedUsdc })
        .where(eq(marketResolutionVotes.id, v.id));

      if (totalReturn > 0) {
        await this.db
          .update(users)
          .set({ balanceUsdc: sql`${users.balanceUsdc} + ${totalReturn}` })
          .where(eq(users.id, v.userId));

        if (this.solana) {
          const [u] = await this.db
            .select({ managedPubkey: users.managedPubkey })
            .from(users)
            .where(eq(users.id, v.userId))
            .limit(1);
          if (u) {
            onchainPayouts.push({
              recipientAddress: u.managedPubkey,
              amountUsdc: totalReturn,
            });
          }
        }
      }
    }

    if (this.solana && onchainPayouts.length > 0) {
      await this.solana
        .distributeUsdcFromAuthority(onchainPayouts)
        .catch((err) => {
          console.error('[solana] Failed to distribute voter settlements:', err);
        });
    }
  }

  async voteMarketResolution(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    side: MarketSide;
  }) {
    const user = await this.ensureUser(params.actor);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commRow.status !== 'proposed') {
      throw new ProtocolError(
        400,
        `Market is "${commRow.status}" — member result voting is only open during the proposed challenge stage`,
      );
    }

    const existingVote = await this.db
      .select({ id: marketResolutionVotes.id })
      .from(marketResolutionVotes)
      .where(
        and(
          eq(marketResolutionVotes.marketId, commRow.id),
          eq(marketResolutionVotes.userId, user.id),
        ),
      )
      .limit(1);
    if (existingVote.length > 0) {
      throw new ProtocolError(
        400,
        'You have already cast a bonded vote on this market result',
      );
    }

    let bond = DEFAULT_VOTER_BOND_USDC;
    if (commRow.communityId) {
      const [c] = await this.db
        .select({ voterBondUsdc: communities.voterBondUsdc })
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c && c.voterBondUsdc !== undefined) bond = c.voterBondUsdc;
    }

    const currentBalance = this.solana
      ? await this.solana.getOnchainUsdcBalance(user.managedPubkey)
      : user.balanceUsdc;

    if (bond > 0 && currentBalance < bond) {
      throw new ProtocolError(
        400,
        `Voting requires a $${bond} USDC credibility bond held by the platform (your balance: $${currentBalance.toFixed(2)})`,
      );
    }

    let explorerUrl: string | null = null;
    if (this.solana && bond > 0) {
      const tx = await this.solana.transferUsdc({
        senderEncryptedKey: user.encryptedSecretKey,
        destinationAddress: this.solana.authority.publicKey.toBase58(),
        amountUsdc: bond,
      });
      explorerUrl = tx.explorerUrl;
    }

    const newBalanceUsdc = this.solana
      ? Math.round(
          (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
        ) / 100
      : Math.round((currentBalance - bond) * 100) / 100;

    if (bond > 0) {
      await this.db
        .update(users)
        .set({ balanceUsdc: newBalanceUsdc })
        .where(eq(users.id, user.id));
    }

    await this.db.insert(marketResolutionVotes).values({
      marketId: commRow.id,
      userId: user.id,
      side: params.side,
      bondUsdc: bond,
    });

    const summary = await this.toCommunityMarketSummary(commRow);
    return {
      market: explorerUrl ? { ...summary, explorerUrl } : summary,
      side: params.side,
      bondUsdc: bond,
      newBalanceUsdc,
      explorerUrl,
    };
  }

  async finalizeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }): Promise<MarketSummary> {
    await this.ensureUser(params.actor);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) throw new ProtocolError(404, 'Community market not found');

    if (commRow.status !== 'proposed' || !commRow.proposedOutcome) {
      throw new ProtocolError(
        400,
        `Market is "${commRow.status}" and cannot be finalized`,
      );
    }
    if (commRow.challengeEndsAt && Date.now() < commRow.challengeEndsAt.getTime()) {
      throw new ProtocolError(
        400,
        `Challenge window is still open until ${commRow.challengeEndsAt.toISOString()}`,
      );
    }

    let requiredVotes = DEFAULT_RESOLUTION_QUORUM;
    if (commRow.communityId) {
      const [c] = await this.db
        .select({ resolutionMinVotes: communities.resolutionMinVotes })
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c && c.resolutionMinVotes !== undefined) {
        requiredVotes = c.resolutionMinVotes;
      }
    }

    if (requiredVotes > 0) {
      const voteRows = await this.db
        .select({ side: marketResolutionVotes.side })
        .from(marketResolutionVotes)
        .where(eq(marketResolutionVotes.marketId, commRow.id));
      const yesVotes = voteRows.filter((v) => v.side === 'yes').length;
      const noVotes = voteRows.filter((v) => v.side === 'no').length;
      const totalVotes = yesVotes + noVotes;
      if (totalVotes < requiredVotes) {
        throw new ProtocolError(
          400,
          `Member result vote quorum not reached (${totalVotes}/${requiredVotes} bonded votes). Members must vote before finalizing.`,
        );
      }
      const proposedVotes =
        commRow.proposedOutcome === 'yes' ? yesVotes : noVotes;
      const oppositeVotes =
        commRow.proposedOutcome === 'yes' ? noVotes : yesVotes;
      if (proposedVotes < oppositeVotes) {
        throw new ProtocolError(
          400,
          `Member votes oppose proposed ${commRow.proposedOutcome.toUpperCase()} (${yesVotes} YES vs ${noVotes} NO) — dispute the market to escalate to the Protocol Arbiter Council.`,
        );
      }
    }

    let txExplorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey) {
      const res = await this.solana.finalizeMarket(commRow.shortId);
      txExplorerUrl = res.explorerUrl;
    }

    const [updated] = await this.db
      .update(markets)
      .set({
        status: 'resolved',
        outcome: commRow.proposedOutcome,
        resolvedAt: new Date(),
      })
      .where(eq(markets.id, commRow.id))
      .returning();

    await this.creditWinners(commRow.id, commRow.proposedOutcome);
    await this.settleResolutionVotes(
      commRow.id,
      commRow.proposedOutcome,
      commRow.voterRewardPoolUsdc ?? 0,
    );
    const summary = await this.toCommunityMarketSummary(updated);
    return txExplorerUrl ? { ...summary, explorerUrl: txExplorerUrl } : summary;
  }

  async disputeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    reason: string;
  }): Promise<MarketSummary> {
    const user = await this.ensureUser(params.actor);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) throw new ProtocolError(404, 'Community market not found');

    if (commRow.status !== 'proposed') {
      throw new ProtocolError(
        400,
        'Only markets in the proposed challenge window can be disputed',
      );
    }
    if (commRow.challengeEndsAt && Date.now() >= commRow.challengeEndsAt.getTime()) {
      throw new ProtocolError(400, 'Challenge window has already closed');
    }

    const userPos = await this.db
      .select({ id: positions.id })
      .from(positions)
      .where(
        and(eq(positions.marketId, commRow.id), eq(positions.userId, user.id)),
      )
      .limit(1);

    if (userPos.length === 0) {
      throw new ProtocolError(
        403,
        'Only traders holding a position in this market can file a dispute',
      );
    }

    let bond = this.governance.disputeBondUsdc;
    if (commRow.communityId) {
      const [c] = await this.db
        .select({ disputeBondUsdc: communities.disputeBondUsdc })
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c) bond = c.disputeBondUsdc;
    }
    if (bond > 0) {
      if (user.balanceUsdc < bond) {
        throw new ProtocolError(
          400,
          `Dispute requires a $${bond} USDC anti-spam bond (your balance: $${user.balanceUsdc.toFixed(2)})`,
        );
      }
      await this.db
        .update(users)
        .set({ balanceUsdc: Math.round((user.balanceUsdc - bond) * 100) / 100 })
        .where(eq(users.id, user.id));
    }

    let txExplorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey) {
      const res = await this.solana.disputeResolution({
        disputerEncryptedKey: user.encryptedSecretKey,
        marketShortId: commRow.shortId,
        bondUsdc: bond,
      });
      txExplorerUrl = res.explorerUrl;
    }

    const [updated] = await this.db
      .update(markets)
      .set({
        status: 'disputed',
        disputedByUserId: user.id,
        disputeReason: params.reason.trim(),
        disputeBondUsdc: bond,
      })
      .where(eq(markets.id, commRow.id))
      .returning();

    const summary = await this.toCommunityMarketSummary(updated);
    const disputedSummary = txExplorerUrl
      ? { ...summary, explorerUrl: txExplorerUrl }
      : summary;
    if (commRow.communityId) {
      const [c] = await this.db
        .select()
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c && c.isActive) {
        const disputerLabel = params.actor.handle
          ? `@${params.actor.handle}`
          : user.displayName;
        await this.notifier
          .broadcastMarketDisputed(disputedSummary, disputerLabel, params.reason.trim(), [
            {
              platform: c.platform,
              platformCommunityId: c.platformCommunityId,
              communityName: c.name,
            },
          ])
          .catch(() => {});
      }
    }
    return disputedSummary;
  }

  async ruleDispute(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) throw new ProtocolError(404, 'Community market not found');

    if (commRow.status !== 'disputed') {
      throw new ProtocolError(400, 'Market is not currently disputed');
    }

    const isArbiter = this.isProtocolArbiter(params.actor);
    let isCouncil = Boolean(params.actor.isCommunityAdmin);
    if (!isCouncil && community) {
      const [member] = await this.db
        .select({ role: communityMembers.role })
        .from(communityMembers)
        .where(
          and(
            eq(communityMembers.communityId, community.id),
            eq(communityMembers.userId, user.id),
          ),
        )
        .limit(1);
      isCouncil = member?.role === 'admin' || member?.role === 'trusted';
    }

    if (!isArbiter && !isCouncil) {
      throw new ProtocolError(
        403,
        'Only the Community Council or a Protocol Arbiter can rule on disputes',
      );
    }
    if (!isArbiter && commRow.proposedByUserId === user.id) {
      throw new ProtocolError(
        403,
        'The admin who proposed the disputed outcome cannot rule on their own dispute — escalate to another Council member or Protocol Arbiter',
      );
    }

    let txExplorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey && commRow.disputedByUserId) {
      const [disputer] = await this.db
        .select({ managedPubkey: users.managedPubkey })
        .from(users)
        .where(eq(users.id, commRow.disputedByUserId))
        .limit(1);
      if (disputer) {
        const res = await this.solana.ruleDispute({
          marketShortId: commRow.shortId,
          disputerAddress: disputer.managedPubkey,
          ruling: params.ruling,
        });
        txExplorerUrl = res.explorerUrl;
      }
    }

    const overturned =
      params.ruling === 'cancel' || params.ruling !== commRow.proposedOutcome;

    if (overturned && commRow.disputedByUserId && commRow.disputeBondUsdc > 0) {
      await this.db
        .update(users)
        .set({
          balanceUsdc: sql`${users.balanceUsdc} + ${commRow.disputeBondUsdc}`,
        })
        .where(eq(users.id, commRow.disputedByUserId));
    }

    const [updated] = await this.db
      .update(markets)
      .set(
        params.ruling === 'cancel'
          ? { status: 'cancelled', outcome: null, resolvedAt: new Date() }
          : {
              status: 'resolved',
              outcome: params.ruling,
              resolvedAt: new Date(),
            },
      )
      .where(eq(markets.id, commRow.id))
      .returning();

    if (params.ruling !== 'cancel') {
      await this.creditWinners(commRow.id, params.ruling);
    }
    await this.settleResolutionVotes(
      commRow.id,
      params.ruling,
      commRow.voterRewardPoolUsdc ?? 0,
    );

    const summary = await this.toCommunityMarketSummary(updated);
    return txExplorerUrl ? { ...summary, explorerUrl: txExplorerUrl } : summary;
  }

  async claimWinnings(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }) {
    const user = await this.ensureUser(params.actor);
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commRow.status === 'open') {
      throw new ProtocolError(400, 'Market has not been resolved yet');
    }

    const userPositions = await this.db
      .select()
      .from(positions)
      .where(
        and(eq(positions.marketId, commRow.id), eq(positions.userId, user.id)),
      );

    let totalPayout = 0;
    let alreadyClaimedPayout = 0;
    for (const pos of userPositions) {
      if (pos.claimed) {
        alreadyClaimedPayout += calculateClaimablePayout({
          status: commRow.status,
          outcome: commRow.outcome,
          positionSide: pos.side,
          shares: pos.shares,
          costBasis: pos.costBasis,
          claimed: false,
        });
        continue;
      }
      const payout = calculateClaimablePayout({
        status: commRow.status,
        outcome: commRow.outcome,
        positionSide: pos.side,
        shares: pos.shares,
        costBasis: pos.costBasis,
        claimed: pos.claimed,
      });
      if (payout > 0) {
        await this.db
          .update(positions)
          .set({ claimed: true })
          .where(eq(positions.id, pos.id));
        totalPayout += payout;
      }
    }

    if (totalPayout <= 0) {
      if (alreadyClaimedPayout > 0) {
        const claimedFormatted = (
          Math.round(alreadyClaimedPayout * 100) / 100
        ).toLocaleString('en-US');
        throw new ProtocolError(
          400,
          `Already claimed $${claimedFormatted} USDC on #${commRow.shortId}`,
        );
      }
      throw new ProtocolError(400, 'No claimable winnings for this market');
    }

    let newBalanceUsdc =
      Math.round((user.balanceUsdc + totalPayout) * 100) / 100;
    let txSignature: string | null = null;
    let explorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey) {
      const claimRes = await this.solana.claimWinnings({
        traderEncryptedKey: user.encryptedSecretKey,
        marketShortId: commRow.shortId,
      });
      txSignature = claimRes.signature;
      explorerUrl = claimRes.explorerUrl;
      newBalanceUsdc =
        Math.round(
          (await this.solana.getOnchainUsdcBalance(user.managedPubkey)) * 100,
        ) / 100;
    }

    await this.db
      .update(users)
      .set({ balanceUsdc: newBalanceUsdc })
      .where(eq(users.id, user.id));

    return {
      payoutUsdc: Math.round(totalPayout * 100) / 100,
      newBalanceUsdc,
      txSignature,
      explorerUrl,
    };
  }

  async getPortfolio(actor: ActorContext) {
    const user = await this.ensureUser(actor);
    const rows = await this.db
      .select({ pos: positions, market: markets })
      .from(positions)
      .innerJoin(markets, eq(positions.marketId, markets.id))
      .where(eq(positions.userId, user.id));

    const result: PositionView[] = [];
    for (const { pos, market } of rows) {
      const isCommunity = market.scope === 'community';
      const live =
        !isCommunity && market.onchainPubkey
          ? await this.jupiter.getMarket(market.onchainPubkey)
          : null;
      const status = live?.status ?? market.status;
      const outcome = live?.outcome ?? market.outcome;
      const currentPrice = isCommunity
        ? pos.side === 'yes'
          ? getOdds(market.yesPool, market.noPool).yesProbability
          : getOdds(market.yesPool, market.noPool).noProbability
        : live
          ? pos.side === 'yes'
            ? live.yesPrice
            : live.noPrice
          : 0.5;

      const claimablePayout = calculateClaimablePayout({
        status,
        outcome,
        positionSide: pos.side,
        shares: pos.shares,
        costBasis: pos.costBasis,
        claimed: pos.claimed,
      });

      const displayQuestion = live
        ? live.eventTitle &&
          !live.question.toLowerCase().includes(live.eventTitle.toLowerCase())
          ? `${live.eventTitle}: ${live.question}`
          : live.question
        : market.question;

      result.push({
        positionId: pos.id,
        marketId: isCommunity ? market.id : market.onchainPubkey || market.id,
        marketShortId: market.shortId,
        question: displayQuestion,
        status,
        outcome,
        side: pos.side,
        shares: Math.round(pos.shares * 100) / 100,
        costBasis: Math.round(pos.costBasis * 100) / 100,
        currentOdds: Math.round(currentPrice * 1000) / 10,
        estimatedValue:
          status === 'open'
            ? Math.round(pos.shares * currentPrice * 100) / 100
            : claimablePayout,
        claimablePayout,
        claimed: pos.claimed,
      });
    }

    return {
      profile: await this.toProfileView(user.id),
      positions: result,
    };
  }

  async getLeaderboard(params: {
    actor: ActorContext;
    scope: 'community' | 'global';
    limit?: number;
  }) {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    const limit = params.limit ?? 10;

    const tradeRows =
      params.scope === 'community' && community
        ? await this.db
            .select()
            .from(trades)
            .where(eq(trades.communityId, community.id))
        : await this.db.select().from(trades);

    const volumeByUser = new Map<string, number>();
    for (const t of tradeRows) {
      volumeByUser.set(t.userId, (volumeByUser.get(t.userId) ?? 0) + t.amountUsdc);
    }

    const userIds = [...volumeByUser.keys()];
    if (userIds.length === 0) {
      return { scope: params.scope, entries: [] };
    }

    const userRows = await this.db
      .select()
      .from(users)
      .where(inArray(users.id, userIds));

    userRows.sort((a, b) => {
      const accA = a.totalTrades > 0 ? a.winCount / a.totalTrades : 0;
      const accB = b.totalTrades > 0 ? b.winCount / b.totalTrades : 0;
      if (accB !== accA) return accB - accA;
      return (volumeByUser.get(b.id) ?? 0) - (volumeByUser.get(a.id) ?? 0);
    });

    const entries: LeaderboardEntry[] = userRows.slice(0, limit).map((u, idx) => ({
      rank: idx + 1,
      userId: u.id,
      displayName: u.displayName,
      totalTrades: u.totalTrades,
      winCount: u.winCount,
      accuracyPercent:
        u.totalTrades > 0 ? Math.round((u.winCount / u.totalTrades) * 1000) / 10 : 0,
      totalVolume: Math.round((volumeByUser.get(u.id) ?? 0) * 100) / 100,
    }));

    return { scope: params.scope, entries };
  }

  private async toBattleView(
    battle: typeof battles.$inferSelect,
  ): Promise<BattleView> {
    const bComms = await this.db
      .select({ community: communities })
      .from(battleCommunities)
      .innerJoin(communities, eq(battleCommunities.communityId, communities.id))
      .where(eq(battleCommunities.battleId, battle.id));

    const bMarkets = await this.db
      .select({
        marketId: battleMarkets.marketId,
        shortId: markets.shortId,
        question: markets.question,
        status: markets.status,
      })
      .from(battleMarkets)
      .innerJoin(markets, eq(battleMarkets.marketId, markets.id))
      .where(eq(battleMarkets.battleId, battle.id));
    const marketIdSet = new Set(bMarkets.map((m) => m.marketId));

    const statsInputs = [];
    for (const { community } of bComms) {
      const cTrades = await this.db
        .select()
        .from(trades)
        .where(eq(trades.communityId, community.id));

      const filteredTrades =
        marketIdSet.size > 0
          ? cTrades.filter((t) => marketIdSet.has(t.marketId))
          : cTrades;

      const totalVolume = filteredTrades.reduce((sum, t) => sum + t.amountUsdc, 0);
      const activeTraders = new Set(filteredTrades.map((t) => t.userId)).size;

      const cPositions = await this.db
        .select({ pos: positions, market: markets })
        .from(positions)
        .innerJoin(markets, eq(positions.marketId, markets.id))
        .where(eq(positions.communityId, community.id));

      let winningShares = 0;
      let totalResolvedShares = 0;
      for (const { pos, market } of cPositions) {
        if (marketIdSet.size > 0 && !marketIdSet.has(market.id)) continue;
        if (market.status !== 'resolved' || !market.outcome) continue;
        totalResolvedShares += pos.shares;
        if (pos.side === market.outcome) winningShares += pos.shares;
      }

      statsInputs.push({
        communityId: community.id,
        communityName: community.name,
        platform: community.platform,
        winningShares,
        totalResolvedShares,
        totalVolume,
        activeTraders,
      });
    }

    let winnerCommunityName: string | null = null;
    if (battle.winnerCommunityId) {
      const [wc] = await this.db
        .select({ name: communities.name })
        .from(communities)
        .where(eq(communities.id, battle.winnerCommunityId))
        .limit(1);
      winnerCommunityName = wc?.name ?? null;
    }

    return {
      id: battle.id,
      title: battle.title,
      description: battle.description,
      status: battle.status,
      startsAt: battle.startsAt.toISOString(),
      endsAt: battle.endsAt.toISOString(),
      prizePoolUsdc: Math.round(battle.prizePoolUsdc * 100) / 100,
      winnerCommunityId: battle.winnerCommunityId,
      winnerCommunityName,
      rewardDistributedAt: battle.rewardDistributedAt?.toISOString() ?? null,
      marketCount: marketIdSet.size,
      markets: bMarkets.map((m) => ({
        id: m.marketId,
        shortId: m.shortId,
        question: m.question,
        status: m.status,
      })),
      winCriteria:
        'Highest share-weighted prediction accuracy (%) on battle markets (tie-breakers: total volume, then active traders). Winning community splits the USDC prize pool.',
      standings: rankBattleCommunities(statsInputs),
    };
  }

  async createBattle(params: {
    actor: ActorContext;
    title: string;
    description?: string;
    durationDays: number;
    jupiterMarketIds?: string[];
  }): Promise<BattleView> {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);

    const [battle] = await this.db
      .insert(battles)
      .values({
        title: params.title.trim(),
        description: params.description?.trim() ?? null,
        status: 'active',
        endsAt: new Date(Date.now() + params.durationDays * 24 * 60 * 60 * 1000),
      })
      .returning();

    if (community) {
      await this.db
        .insert(battleCommunities)
        .values({ battleId: battle.id, communityId: community.id })
        .onConflictDoNothing();
    }

    const jupMarkets = params.jupiterMarketIds?.length
      ? (
          await Promise.all(
            params.jupiterMarketIds.map((id) => this.jupiter.getMarket(id)),
          )
        ).filter((m): m is MarketSummary => m !== null)
      : await this.jupiter.listMarkets({ limit: 5 });

    for (const jm of jupMarkets) {
      const row = await this.ensureJupiterMarketRow(jm, user.id);
      await this.db
        .insert(battleMarkets)
        .values({ battleId: battle.id, marketId: row.id })
        .onConflictDoNothing();
    }

    return this.toBattleView(battle);
  }

  /**
   * Auto-curates a battle's Jupiter markets into a joining community's feed
   * (custom battle markets with scope='community' & communityId=null are automatically
   * surfaced in listMarkets(filter:'curated') via battle_communities join).
   */
  private async syncBattleMarketsToCommunity(
    battleId: string,
    communityId: string,
    actorUserId?: string,
  ): Promise<void> {
    const bMarkets = await this.db
      .select({ market: markets })
      .from(battleMarkets)
      .innerJoin(markets, eq(battleMarkets.marketId, markets.id))
      .where(eq(battleMarkets.battleId, battleId));

    let curatingUserId = actorUserId;
    if (!curatingUserId) {
      const [anyUser] = await this.db
        .select({ id: users.id })
        .from(users)
        .limit(1);
      curatingUserId = anyUser?.id;
    }
    if (!curatingUserId) return;

    for (const { market } of bMarkets) {
      if (market.scope === 'global' && market.onchainPubkey) {
        await this.db
          .insert(curatedMarkets)
          .values({
            communityId,
            jupiterMarketId: market.onchainPubkey,
            curatedByUserId: curatingUserId,
          })
          .onConflictDoNothing();
      }
    }
  }

  async joinBattle(params: { actor: ActorContext; battleId: string }) {
    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    if (!community) {
      throw new ProtocolError(400, 'Must join a battle from inside a community');
    }

    const [battle] = await this.db
      .select()
      .from(battles)
      .where(eq(battles.id, params.battleId))
      .limit(1);
    if (!battle) throw new ProtocolError(404, 'Battle not found');

    await this.db
      .insert(battleCommunities)
      .values({ battleId: battle.id, communityId: community.id })
      .onConflictDoNothing();

    await this.syncBattleMarketsToCommunity(battle.id, community.id, user.id);

    return this.toBattleView(battle);
  }

  async listBattles(): Promise<BattleView[]> {
    const rows = await this.db
      .select()
      .from(battles)
      .orderBy(desc(battles.createdAt))
      .limit(20);
    return Promise.all(rows.map((b) => this.toBattleView(b)));
  }

  async getBattle(battleId: string): Promise<BattleView> {
    const [battle] = await this.db
      .select()
      .from(battles)
      .where(eq(battles.id, battleId))
      .limit(1);
    if (!battle) throw new ProtocolError(404, 'Battle not found');
    return this.toBattleView(battle);
  }

  async adminCreateBattle(params: {
    title: string;
    description?: string;
    durationDays: number;
    prizePoolUsdc: number;
    communityIds: string[];
    jupiterMarketIds?: string[];
    customMarkets?: Array<{ question: string; imageUrl?: string }>;
  }): Promise<BattleView> {
    const endsAt = new Date(
      Date.now() + params.durationDays * 24 * 60 * 60 * 1000,
    );
    const [battle] = await this.db
      .insert(battles)
      .values({
        title: params.title.trim(),
        description: params.description?.trim() ?? null,
        status: 'active',
        prizePoolUsdc: Math.round(params.prizePoolUsdc * 100) / 100,
        endsAt,
      })
      .returning();

    let explorerUrl: string | null = null;
    if (this.solana) {
      const shortBattleId = battle.id.replace(/-/g, '').slice(0, 32);
      const onchain = await this.solana
        .createAndFundBattle({
          battleId: shortBattleId,
          endsAtUnix: Math.floor(endsAt.getTime() / 1000),
          prizePoolUsdc: params.prizePoolUsdc,
        })
        .catch((err) => {
          console.error('[api] On-chain createAndFundBattle failed:', err);
          return null;
        });
      explorerUrl = onchain?.explorerUrl ?? null;
    }

    if (params.communityIds.length > 0) {
      await this.db
        .insert(battleCommunities)
        .values(
          params.communityIds.map((communityId) => ({
            battleId: battle.id,
            communityId,
          })),
        )
        .onConflictDoNothing();
    }

    // Attach selected Jupiter markets & any admin-created custom battle markets
    const [anyUser] = await this.db.select({ id: users.id }).from(users).limit(1);
    if (anyUser) {
      const hasCustom = Boolean(params.customMarkets?.length);
      const jupMarkets = params.jupiterMarketIds?.length
        ? (
            await Promise.all(
              params.jupiterMarketIds.map((id) => this.jupiter.getMarket(id)),
            )
          ).filter((m): m is MarketSummary => m !== null)
        : hasCustom
          ? []
          : await this.jupiter.listMarkets({ limit: 5 });

      for (const jm of jupMarkets) {
        const row = await this.ensureJupiterMarketRow(jm, anyUser.id);
        await this.db
          .insert(battleMarkets)
          .values({ battleId: battle.id, marketId: row.id })
          .onConflictDoNothing();
      }

      if (params.customMarkets?.length) {
        for (const cm of params.customMarkets) {
          const shortId = generateShortId('B');
          let onchainPubkey: string | null = null;
          if (this.solana) {
            const initRes = await this.solana
              .initializeMarket({
                marketShortId: shortId,
                question: cm.question.trim(),
                closesAtUnix: Math.floor(endsAt.getTime() / 1000),
                initialLiquidityUsdc: DEFAULT_INITIAL_LIQUIDITY,
                challengeWindowSecs: 0,
                disputeBondUsdc: 0,
              })
              .catch((err) => {
                console.error(
                  '[api] On-chain custom battle market init failed:',
                  err,
                );
                return null;
              });
            onchainPubkey = initRes?.marketPubkey ?? null;
          }

          const [createdCustom] = await this.db
            .insert(markets)
            .values({
              shortId,
              onchainPubkey,
              scope: 'community',
              communityId: null,
              creatorUserId: anyUser.id,
              question: cm.question.trim(),
              description: `Cross-Community Battle Market: ${battle.title}`,
              imageUrl: cm.imageUrl?.trim() || null,
              yesPool: DEFAULT_INITIAL_LIQUIDITY,
              noPool: DEFAULT_INITIAL_LIQUIDITY,
              totalVolume: 0,
              status: 'open',
              closesAt: endsAt,
            })
            .returning();

          await this.db
            .insert(battleMarkets)
            .values({ battleId: battle.id, marketId: createdCustom.id })
            .onConflictDoNothing();
        }
      }

      // Auto-curate battle markets into any pre-selected participating communities
      for (const cid of params.communityIds) {
        await this.syncBattleMarketsToCommunity(battle.id, cid, anyUser.id);
      }
    }

    const view = await this.toBattleView(battle);

    // Broadcast new battle challenge to all registered active communities
    const registeredCommunities = await this.db
      .select()
      .from(communities)
      .where(
        and(eq(communities.isActive, true), eq(communities.status, 'active')),
      );

    let broadcastSent = 0;
    if (registeredCommunities.length > 0) {
      const broadcastRes = await this.notifier
        .broadcastBattleCreated({
          battleTitle: battle.title,
          description: battle.description,
          prizePoolUsdc: battle.prizePoolUsdc,
          endsAt: battle.endsAt.toISOString(),
          markets: view.markets ?? [],
          winCriteria: view.winCriteria,
          explorerUrl,
          dashboardUrl:
            process.env.DASHBOARD_URL || process.env.WEB_BASE_URL || null,
          targets: registeredCommunities.map((c) => ({
            platform: c.platform,
            platformCommunityId: c.platformCommunityId,
            communityName: c.name,
          })),
        })
        .catch((err) => {
          console.error('[api] Failed to broadcast new battle:', err);
          return { sent: 0, failed: 0 };
        });
      broadcastSent = broadcastRes.sent;
    }

    return {
      ...view,
      explorerUrl: explorerUrl ?? view.explorerUrl ?? null,
      broadcastSent,
    };
  }

  async adminAddCommunityToBattle(params: {
    battleId: string;
    communityId: string;
  }): Promise<BattleView> {
    const [battle] = await this.db
      .select()
      .from(battles)
      .where(eq(battles.id, params.battleId))
      .limit(1);
    if (!battle) throw new ProtocolError(404, 'Battle not found');

    const [comm] = await this.db
      .select()
      .from(communities)
      .where(eq(communities.id, params.communityId))
      .limit(1);
    if (!comm) throw new ProtocolError(404, 'Community not found');

    await this.db
      .insert(battleCommunities)
      .values({ battleId: battle.id, communityId: comm.id })
      .onConflictDoNothing();

    await this.syncBattleMarketsToCommunity(battle.id, comm.id);

    return this.toBattleView(battle);
  }

  async adminSettleBattle(params: {
    battleId: string;
    winnerCommunityId?: string;
  }) {
    const [battle] = await this.db
      .select()
      .from(battles)
      .where(eq(battles.id, params.battleId))
      .limit(1);
    if (!battle) throw new ProtocolError(404, 'Battle not found');
    if (battle.status === 'completed') {
      throw new ProtocolError(400, 'Battle has already been settled');
    }

    const view = await this.toBattleView(battle);
    const winnerId =
      params.winnerCommunityId || view.standings[0]?.communityId;
    if (!winnerId) {
      throw new ProtocolError(
        400,
        'No participating communities in this battle to award',
      );
    }

    const [winnerComm] = await this.db
      .select()
      .from(communities)
      .where(eq(communities.id, winnerId))
      .limit(1);
    if (!winnerComm) throw new ProtocolError(404, 'Winner community not found');

    // Compute per-trader weights for the winning community:
    // 1) winning shares on resolved battle markets -> 2) battle trading volume -> 3) equal split among members
    const bMarketRows = await this.db
      .select({ marketId: battleMarkets.marketId })
      .from(battleMarkets)
      .where(eq(battleMarkets.battleId, battle.id));
    const battleMarketIdSet = new Set(bMarketRows.map((m) => m.marketId));

    const winnerPositions = await this.db
      .select({ pos: positions, market: markets })
      .from(positions)
      .innerJoin(markets, eq(positions.marketId, markets.id))
      .where(eq(positions.communityId, winnerId));

    const winningSharesByUser = new Map<string, number>();
    for (const { pos, market } of winnerPositions) {
      if (battleMarketIdSet.size > 0 && !battleMarketIdSet.has(market.id)) {
        continue;
      }
      if (market.status === 'resolved' && market.outcome === pos.side) {
        winningSharesByUser.set(
          pos.userId,
          (winningSharesByUser.get(pos.userId) ?? 0) + pos.shares,
        );
      }
    }

    const commTrades = await this.db
      .select({
        userId: trades.userId,
        marketId: trades.marketId,
        amountUsdc: trades.amountUsdc,
      })
      .from(trades)
      .where(eq(trades.communityId, winnerId));

    const battleVolumeByUser = new Map<string, number>();
    for (const t of commTrades) {
      if (battleMarketIdSet.size > 0 && !battleMarketIdSet.has(t.marketId)) {
        continue;
      }
      battleVolumeByUser.set(
        t.userId,
        (battleVolumeByUser.get(t.userId) ?? 0) + t.amountUsdc,
      );
    }

    // Strict eligibility: ONLY users in the winning community who traded on this battle's eligible markets
    let weightingMode: 'winning_shares' | 'battle_volume' | 'equal' =
      'battle_volume';
    let weightsByUser = new Map<string, number>();

    if (winningSharesByUser.size > 0) {
      weightingMode = 'winning_shares';
      weightsByUser = winningSharesByUser;
    } else if (battleVolumeByUser.size > 0) {
      weightingMode = 'battle_volume';
      weightsByUser = battleVolumeByUser;
    }

    const recipientIds = [...weightsByUser.keys()];
    const totalWeight = [...weightsByUser.values()].reduce((a, b) => a + b, 0);

    // Load recipient wallets & social handles for real on-chain payouts and announcement breakdown
    const recipientUsers =
      recipientIds.length > 0
        ? await this.db
            .select()
            .from(users)
            .where(inArray(users.id, recipientIds))
        : [];
    const recipientSocials =
      recipientIds.length > 0
        ? await this.db
            .select()
            .from(socialAccounts)
            .where(inArray(socialAccounts.userId, recipientIds))
        : [];
    const handleByUser = new Map<string, string>();
    for (const s of recipientSocials) {
      if (!handleByUser.has(s.userId) || s.platform === winnerComm.platform) {
        handleByUser.set(s.userId, s.handle);
      }
    }

    const payoutPlan: Array<{
      userId: string;
      managedPubkey: string;
      label: string;
      amountUsdc: number;
      sharePercent: number;
    }> = [];

    if (battle.prizePoolUsdc > 0 && recipientUsers.length > 0 && totalWeight > 0) {
      const sortedUsers = [...recipientUsers].sort(
        (a, b) =>
          (weightsByUser.get(b.id) ?? 0) - (weightsByUser.get(a.id) ?? 0),
      );
      let allocated = 0;
      for (let i = 0; i < sortedUsers.length; i++) {
        const u = sortedUsers[i];
        const w = weightsByUser.get(u.id) ?? 0;
        const rawShare = w / totalWeight;
        const sharePercent = Math.round(rawShare * 1000) / 10;
        const amountUsdc =
          i === sortedUsers.length - 1
            ? Math.max(0, Math.round((battle.prizePoolUsdc - allocated) * 100) / 100)
            : Math.round(battle.prizePoolUsdc * rawShare * 100) / 100;
        allocated = Math.round((allocated + amountUsdc) * 100) / 100;
        if (amountUsdc <= 0) continue;
        const handle = handleByUser.get(u.id);
        const label =
          handle && !handle.startsWith('tg_')
            ? `@${handle}`
            : u.displayName || 'Trader';
        payoutPlan.push({
          userId: u.id,
          managedPubkey: u.managedPubkey,
          label,
          amountUsdc,
          sharePercent,
        });
      }
    }

    // 1) Settle battle on-chain + distribute real SPL USDC to each winner's managed wallet
    let settleExplorerUrl: string | null = null;
    let payoutExplorerUrl: string | null = null;
    if (this.solana) {
      const shortBattleId = battle.id.replace(/-/g, '').slice(0, 32);
      const shortCommId = winnerComm.id.replace(/-/g, '').slice(0, 32);
      const winnerStanding = view.standings.find(
        (s) => s.communityId === winnerId,
      );
      await this.solana
        .registerCommunity({
          communityId: shortCommId,
          platform: winnerComm.platform,
        })
        .catch(() => null);
      const settleRes = await this.solana
        .settleBattle({
          battleId: shortBattleId,
          winnerCommunityId: shortCommId,
          winnerAccuracyBps: Math.round(
            (winnerStanding?.accuracyPercent ?? 0) * 100,
          ),
        })
        .catch((err) => {
          console.error('[api] On-chain settleBattle failed:', err);
          return null;
        });
      settleExplorerUrl = settleRes?.explorerUrl ?? null;

      if (payoutPlan.length > 0) {
        const distRes = await this.solana
          .distributeUsdcFromAuthority(
            payoutPlan.map((p) => ({
              recipientAddress: p.managedPubkey,
              amountUsdc: p.amountUsdc,
            })),
          )
          .catch((err) => {
            console.error('[api] On-chain distributeUsdcFromAuthority failed:', err);
            return null;
          });
        payoutExplorerUrl = distRes?.explorerUrl ?? null;
      }
    }

    // 2) Sync each rewarded trader's DB balance (from real on-chain balance when Solana is enabled)
    for (const p of payoutPlan) {
      if (this.solana) {
        const liveBal =
          Math.round(
            (await this.solana.getOnchainUsdcBalance(p.managedPubkey)) * 100,
          ) / 100;
        await this.db
          .update(users)
          .set({ balanceUsdc: liveBal })
          .where(eq(users.id, p.userId));
      } else {
        await this.db
          .update(users)
          .set({ balanceUsdc: sql`${users.balanceUsdc} + ${p.amountUsdc}` })
          .where(eq(users.id, p.userId));
      }
    }

    const rewardedTraders = payoutPlan.length;
    const perTraderUsdc =
      rewardedTraders > 0
        ? Math.round((battle.prizePoolUsdc / rewardedTraders) * 100) / 100
        : 0;

    const [updated] = await this.db
      .update(battles)
      .set({
        status: 'completed',
        winnerCommunityId: winnerId,
        rewardDistributedAt: new Date(),
      })
      .where(eq(battles.id, battle.id))
      .returning();

    const participants = await this.db
      .select({ community: communities })
      .from(battleCommunities)
      .innerJoin(communities, eq(battleCommunities.communityId, communities.id))
      .where(eq(battleCommunities.battleId, battle.id));

    const targets = participants
      .filter((p) => p.community.isActive)
      .map((p) => ({
        platform: p.community.platform,
        platformCommunityId: p.community.platformCommunityId,
        communityName: p.community.name,
      }));

    const broadcast = await this.notifier.broadcastBattleWinner({
      battleTitle: battle.title,
      winnerCommunityName: winnerComm.name,
      prizePoolUsdc: battle.prizePoolUsdc,
      rewardedTraders,
      perTraderUsdc,
      weightingMode,
      payouts: payoutPlan.map((p) => ({
        label: p.label,
        amountUsdc: p.amountUsdc,
        sharePercent: p.sharePercent,
      })),
      settleExplorerUrl,
      payoutExplorerUrl,
      targets,
    });

    const settledView = await this.toBattleView(updated);
    return {
      battle: {
        ...settledView,
        explorerUrl:
          payoutExplorerUrl ?? settleExplorerUrl ?? settledView.explorerUrl ?? null,
      },
      rewardedTraders,
      perTraderUsdc,
      broadcastSent: broadcast.sent,
    };
  }

  async adminSetCommunityActive(params: {
    communityId: string;
    isActive: boolean;
  }): Promise<CommunityView> {
    const [updated] = await this.db
      .update(communities)
      .set({
        isActive: params.isActive,
        status: params.isActive ? 'active' : 'paused',
      })
      .where(eq(communities.id, params.communityId))
      .returning();

    if (!updated) throw new ProtocolError(404, 'Community not found');
    return this.toCommunityView(updated);
  }

  async adminModerateCommunity(params: {
    communityId: string;
    status: CommunityStatus;
    reason?: string;
  }): Promise<CommunityView> {
    const [updated] = await this.db
      .update(communities)
      .set({
        status: params.status,
        isActive: params.status === 'active',
        moderationReason:
          params.status === 'active' ? null : (params.reason?.trim() ?? null),
      })
      .where(eq(communities.id, params.communityId))
      .returning();

    if (!updated) throw new ProtocolError(404, 'Community not found');
    return this.toCommunityView(updated);
  }

  async adminListDisputes(): Promise<MarketSummary[]> {
    const rows = await this.db
      .select()
      .from(markets)
      .where(
        and(eq(markets.scope, 'community'), eq(markets.status, 'disputed')),
      )
      .orderBy(desc(markets.createdAt))
      .limit(50);
    return Promise.all(rows.map((r) => this.toCommunityMarketSummary(r)));
  }

  async adminRuleDispute(params: {
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary> {
    const commRow = await this.findCommunityMarketRow(params.marketIdOrShortId);
    if (!commRow) throw new ProtocolError(404, 'Community market not found');
    if (commRow.status !== 'disputed') {
      throw new ProtocolError(400, 'Market is not currently disputed');
    }

    let txExplorerUrl: string | null = null;
    if (this.solana && commRow.onchainPubkey && commRow.disputedByUserId) {
      const [disputer] = await this.db
        .select({ managedPubkey: users.managedPubkey })
        .from(users)
        .where(eq(users.id, commRow.disputedByUserId))
        .limit(1);
      if (disputer) {
        const res = await this.solana.ruleDispute({
          marketShortId: commRow.shortId,
          disputerAddress: disputer.managedPubkey,
          ruling: params.ruling,
        });
        txExplorerUrl = res.explorerUrl;
      }
    }

    const overturned =
      params.ruling === 'cancel' || params.ruling !== commRow.proposedOutcome;

    if (overturned && commRow.disputedByUserId && commRow.disputeBondUsdc > 0) {
      await this.db
        .update(users)
        .set({
          balanceUsdc: sql`${users.balanceUsdc} + ${commRow.disputeBondUsdc}`,
        })
        .where(eq(users.id, commRow.disputedByUserId));
    }

    const [updated] = await this.db
      .update(markets)
      .set(
        params.ruling === 'cancel'
          ? { status: 'cancelled', outcome: null, resolvedAt: new Date() }
          : {
              status: 'resolved',
              outcome: params.ruling,
              resolvedAt: new Date(),
            },
      )
      .where(eq(markets.id, commRow.id))
      .returning();

    if (params.ruling !== 'cancel') {
      await this.creditWinners(commRow.id, params.ruling);
    }
    await this.settleResolutionVotes(
      commRow.id,
      params.ruling,
      commRow.voterRewardPoolUsdc ?? 0,
    );

    const summary = await this.toCommunityMarketSummary(updated);
    const ruledSummary = txExplorerUrl
      ? { ...summary, explorerUrl: txExplorerUrl }
      : summary;

    if (commRow.communityId) {
      const [c] = await this.db
        .select()
        .from(communities)
        .where(eq(communities.id, commRow.communityId))
        .limit(1);
      if (c && c.isActive) {
        await this.notifier
          .broadcastMarketResult(ruledSummary, [
            {
              platform: c.platform,
              platformCommunityId: c.platformCommunityId,
              communityName: c.name,
            },
          ])
          .catch(() => {});
      }
    }

    return ruledSummary;
  }

  async listCommunities(): Promise<CommunityView[]> {
    const rows = await this.db
      .select()
      .from(communities)
      .orderBy(desc(communities.createdAt))
      .limit(50);
    return rows.map((c) => this.toCommunityView(c));
  }

  async registerOwner(params: {
    email: string;
    password: string;
    displayName: string;
  }) {
    const email = params.email.trim().toLowerCase();
    const [existing] = await this.db
      .select()
      .from(dashboardOwners)
      .where(eq(dashboardOwners.email, email))
      .limit(1);
    if (existing) {
      throw new ProtocolError(409, 'An account with this email already exists');
    }

    const [owner] = await this.db
      .insert(dashboardOwners)
      .values({
        email,
        displayName: params.displayName.trim(),
        passwordHash: hashPassword(params.password),
      })
      .returning();

    const token = signOwnerToken(
      { ownerId: owner.id, email: owner.email, displayName: owner.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: owner.id, email: owner.email, displayName: owner.displayName },
      token,
    };
  }

  async loginOwner(params: { email: string; password: string }) {
    const email = params.email.trim().toLowerCase();
    const [owner] = await this.db
      .select()
      .from(dashboardOwners)
      .where(eq(dashboardOwners.email, email))
      .limit(1);

    if (!owner || !verifyPassword(params.password, owner.passwordHash)) {
      throw new ProtocolError(401, 'Invalid email or password');
    }

    const token = signOwnerToken(
      { ownerId: owner.id, email: owner.email, displayName: owner.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: owner.id, email: owner.email, displayName: owner.displayName },
      token,
    };
  }

  async loginOrRegisterTelegramOwner(params: {
    telegramUserId: string;
    handle: string;
    displayName: string;
  }) {
    const email = `tg_${params.telegramUserId}@telegram.local`;
    let [owner] = await this.db
      .select()
      .from(dashboardOwners)
      .where(eq(dashboardOwners.email, email))
      .limit(1);

    if (!owner) {
      [owner] = await this.db
        .insert(dashboardOwners)
        .values({
          email,
          displayName: params.displayName || `@${params.handle}`,
          passwordHash: hashPassword(randomBytes(24).toString('hex')),
        })
        .returning();
    }

    const token = signOwnerToken(
      { ownerId: owner.id, email: owner.email, displayName: owner.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: owner.id, email: owner.email, displayName: owner.displayName },
      token,
    };
  }

  async loginOrRegisterDiscordOwner(params: {
    discordUserId: string;
    username: string;
    displayName: string;
  }) {
    const email = `dc_${params.discordUserId}@discord.local`;
    let [owner] = await this.db
      .select()
      .from(dashboardOwners)
      .where(eq(dashboardOwners.email, email))
      .limit(1);

    if (!owner) {
      [owner] = await this.db
        .insert(dashboardOwners)
        .values({
          email,
          displayName: params.displayName || `@${params.username}`,
          passwordHash: hashPassword(randomBytes(24).toString('hex')),
        })
        .returning();
    }

    const token = signOwnerToken(
      { ownerId: owner.id, email: owner.email, displayName: owner.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: owner.id, email: owner.email, displayName: owner.displayName },
      token,
    };
  }

  async listOwnerCommunities(ownerId: string): Promise<CommunityView[]> {
    const rows = await this.db
      .select()
      .from(communities)
      .where(eq(communities.ownerId, ownerId))
      .orderBy(desc(communities.createdAt));

    return rows.map((c) => this.toCommunityView(c));
  }

  async createActivationCode(params: {
    ownerId: string;
    platform: 'telegram' | 'discord' | 'slack' | 'whatsapp' | 'x';
  }) {
    const code = randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await this.db.insert(communityActivations).values({
      code,
      ownerId: params.ownerId,
      platform: params.platform,
      expiresAt,
    });
    return { code, expiresAt: expiresAt.toISOString() };
  }

  async activateCommunity(params: { actor: ActorContext; code: string }) {
    const normalized = params.code.trim().toUpperCase();
    const [act] = await this.db
      .select()
      .from(communityActivations)
      .where(eq(communityActivations.code, normalized))
      .limit(1);

    if (!act || act.usedAt || act.expiresAt.getTime() < Date.now()) {
      throw new ProtocolError(400, 'Invalid or expired activation code');
    }
    if (
      !params.actor.platformCommunityId ||
      params.actor.platformCommunityId.startsWith('dm:')
    ) {
      throw new ProtocolError(
        400,
        'Run /activate inside your Telegram group or Discord server (not DM)',
      );
    }

    const user = await this.ensureUser(params.actor);
    const community = await this.ensureCommunity(params.actor, user.id);
    if (!community) throw new ProtocolError(400, 'Community not found');

    await this.db
      .update(communities)
      .set({ ownerId: act.ownerId, isActive: true })
      .where(eq(communities.id, community.id));

    await this.db
      .update(communityActivations)
      .set({ usedAt: new Date(), usedCommunityId: community.id })
      .where(eq(communityActivations.code, normalized));

    return {
      activated: true,
      communityId: community.id,
      communityName: community.name,
    };
  }

  async setCommunityActive(params: {
    ownerId: string;
    communityId: string;
    isActive: boolean;
  }): Promise<CommunityView> {
    const [existing] = await this.db
      .select()
      .from(communities)
      .where(
        and(
          eq(communities.id, params.communityId),
          eq(communities.ownerId, params.ownerId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }
    this.assertCommunityAllowed(existing);

    const [updated] = await this.db
      .update(communities)
      .set({
        isActive: params.isActive,
        status: params.isActive ? 'active' : 'paused',
      })
      .where(eq(communities.id, existing.id))
      .returning();

    return this.toCommunityView(updated);
  }

  async deleteCommunity(params: {
    ownerId: string;
    communityId: string;
  }): Promise<{ deleted: boolean; communityId: string; name: string }> {
    const [existing] = await this.db
      .select({ id: communities.id, name: communities.name })
      .from(communities)
      .where(
        and(
          eq(communities.id, params.communityId),
          eq(communities.ownerId, params.ownerId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }

    await this.db.delete(communities).where(eq(communities.id, existing.id));

    return { deleted: true, communityId: existing.id, name: existing.name };
  }

  async updateCommunitySettings(params: {
    ownerId: string;
    communityId: string;
    proposalMinVotes: number;
    challengeWindowHours: number;
    disputeBondUsdc: number;
    resolutionMinVotes?: number;
    voterBondUsdc?: number;
    treasuryPubkey?: string | null;
  }): Promise<CommunityView> {
    if (params.treasuryPubkey && !isValidSolanaAddress(params.treasuryPubkey)) {
      throw new ProtocolError(400, 'Invalid Solana treasury wallet address');
    }
    const [updated] = await this.db
      .update(communities)
      .set({
        proposalMinVotes: params.proposalMinVotes,
        challengeWindowHours: params.challengeWindowHours,
        disputeBondUsdc: params.disputeBondUsdc,
        ...(params.resolutionMinVotes !== undefined
          ? { resolutionMinVotes: params.resolutionMinVotes }
          : {}),
        ...(params.voterBondUsdc !== undefined
          ? { voterBondUsdc: params.voterBondUsdc }
          : {}),
        ...(params.treasuryPubkey !== undefined
          ? { treasuryPubkey: params.treasuryPubkey }
          : {}),
      })
      .where(
        and(
          eq(communities.id, params.communityId),
          eq(communities.ownerId, params.ownerId),
        ),
      )
      .returning();

    if (!updated) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }

    return this.toCommunityView(updated);
  }

  async getCommunityRevenue(params: {
    ownerId: string;
    communityId: string;
  }): Promise<CommunityRevenueView> {
    const [comm] = await this.db
      .select()
      .from(communities)
      .where(
        and(
          eq(communities.id, params.communityId),
          eq(communities.ownerId, params.ownerId),
        ),
      )
      .limit(1);
    if (!comm) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }

    const [agg] = await this.db
      .select({
        totalVolume: sql<number>`coalesce(sum(${trades.amountUsdc}), 0)::float8`,
        totalTrades: sql<number>`count(*)::int`,
        commFees: sql<number>`coalesce(sum(${trades.communityFeeUsdc}), 0)::float8`,
        platFees: sql<number>`coalesce(sum(${trades.platformFeeUsdc}), 0)::float8`,
      })
      .from(trades)
      .where(eq(trades.communityId, comm.id));

    const { treasuryPubkey: resolvedTreasury } =
      await this.resolveCommunityTreasury(comm.id);
    return {
      communityId: comm.id,
      communityName: comm.name,
      platform: comm.platform,
      totalVolumeUsdc: Math.round((agg?.totalVolume ?? 0) * 100) / 100,
      totalTrades: agg?.totalTrades ?? 0,
      communityFeeBps: DEFAULT_COMMUNITY_FEE_BPS,
      platformFeeBps: DEFAULT_PLATFORM_FEE_BPS,
      communityEarnedUsdc: Math.round((agg?.commFees ?? 0) * 100) / 100,
      platformEarnedUsdc: Math.round((agg?.platFees ?? 0) * 100) / 100,
      treasuryPubkey: resolvedTreasury,
    };
  }

  async adminGetPlatformRevenue(): Promise<PlatformRevenueView> {
    const [totals] = await this.db
      .select({
        totalVolume: sql<number>`coalesce(sum(${trades.amountUsdc}), 0)::float8`,
        totalTrades: sql<number>`count(*)::int`,
        commFees: sql<number>`coalesce(sum(${trades.communityFeeUsdc}), 0)::float8`,
        platFees: sql<number>`coalesce(sum(${trades.platformFeeUsdc}), 0)::float8`,
      })
      .from(trades);

    const perComm = await this.db
      .select({
        communityId: communities.id,
        communityName: communities.name,
        platform: communities.platform,
        volumeUsdc: sql<number>`coalesce(sum(${trades.amountUsdc}), 0)::float8`,
        trades: sql<number>`count(${trades.id})::int`,
        communityFeesUsdc: sql<number>`coalesce(sum(${trades.communityFeeUsdc}), 0)::float8`,
        platformFeesUsdc: sql<number>`coalesce(sum(${trades.platformFeeUsdc}), 0)::float8`,
      })
      .from(communities)
      .leftJoin(trades, eq(trades.communityId, communities.id))
      .groupBy(communities.id, communities.name, communities.platform);

    return {
      totalVolumeUsdc: Math.round((totals?.totalVolume ?? 0) * 100) / 100,
      totalTrades: totals?.totalTrades ?? 0,
      communityFeeBps: DEFAULT_COMMUNITY_FEE_BPS,
      platformFeeBps: DEFAULT_PLATFORM_FEE_BPS,
      totalPlatformFeesUsdc: Math.round((totals?.platFees ?? 0) * 100) / 100,
      totalCommunityFeesUsdc: Math.round((totals?.commFees ?? 0) * 100) / 100,
      byCommunity: perComm
        .filter((r) => r.trades > 0)
        .map((r) => ({
          communityId: r.communityId,
          communityName: r.communityName,
          platform: r.platform,
          volumeUsdc: Math.round(r.volumeUsdc * 100) / 100,
          trades: r.trades,
          communityFeesUsdc: Math.round(r.communityFeesUsdc * 100) / 100,
          platformFeesUsdc: Math.round(r.platformFeesUsdc * 100) / 100,
        }))
        .sort((a, b) => b.volumeUsdc - a.volumeUsdc),
    };
  }

  async getPublicStats() {
    const [tradeTotals] = await this.db
      .select({
        totalVolume: sql<number>`coalesce(sum(${trades.amountUsdc}), 0)::float8`,
        totalTrades: sql<number>`count(*)::int`,
        commFees: sql<number>`coalesce(sum(${trades.communityFeeUsdc}), 0)::float8`,
      })
      .from(trades);
    const [commCount] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(communities)
      .where(
        and(
          eq(communities.isActive, true),
          eq(communities.status, 'active'),
          sql`${communities.platformCommunityId} NOT LIKE 'dm:%'`,
        ),
      );
    const [userCount] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    const [marketCount] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(markets);
    const [battleCount] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(battles);

    return {
      totalVolumeUsdc: Math.round((tradeTotals?.totalVolume ?? 0) * 100) / 100,
      totalTrades: tradeTotals?.totalTrades ?? 0,
      activeCommunities: commCount?.count ?? 0,
      totalTraders: userCount?.count ?? 0,
      totalMarkets: marketCount?.count ?? 0,
      totalBattles: battleCount?.count ?? 0,
      communityFeesEarnedUsdc:
        Math.round((tradeTotals?.commFees ?? 0) * 100) / 100,
    };
  }
}
