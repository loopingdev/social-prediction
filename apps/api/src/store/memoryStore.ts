import { randomBytes, randomUUID } from 'node:crypto';
import {
  type ActorContext,
  type ApproveProposalResult,
  type BattleStatus,
  type BattleView,
  type CommunityRevenueView,
  type CommunityRole,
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
  VOTER_SLASH_RATIO,
  type DisputeRuling,
  type LeaderboardEntry,
  type MarketCategory,
  type MarketProposalView,
  type MarketSide,
  type MarketStatus,
  type MarketSummary,
  type PlatformRevenueView,
  type PositionView,
  type ProposalStatus,
  type SocialPlatform,
  type TradeResult,
  type UserProfileView,
  calculateClaimablePayout,
  computeTradeFees,
  getOdds,
  quoteBuy,
  rankBattleCommunities,
} from '@social-prediction/core';
import {
  type JupiterPredictionClient,
  exportManagedWalletBase58,
  generateManagedWallet,
  isValidSolanaAddress,
} from '@social-prediction/solana';
import { hashPassword, signOwnerToken, verifyPassword } from '../auth.js';
import type { GovernanceConfig } from '../config.js';
import { ResultNotifier } from '../notifier.js';
import { ProtocolError, type ProtocolService } from './types.js';

interface MemUser {
  id: string;
  displayName: string;
  managedPubkey: string;
  encryptedSecretKey: string;
  externalPubkey: string | null;
  balanceUsdc: number;
  totalTrades: number;
  winCount: number;
  lastFaucetAt: number | null;
}

interface MemSocialAccount {
  userId: string;
  platform: SocialPlatform;
  platformUserId: string;
  handle: string;
}

interface MemLinkToken {
  code: string;
  userId: string;
  expiresAt: number;
  used: boolean;
}

interface MemCommunity {
  id: string;
  platform: SocialPlatform;
  platformCommunityId: string;
  name: string;
  ownerId: string | null;
  isActive: boolean;
  status: CommunityStatus;
  moderationReason: string | null;
  proposalMinVotes: number;
  challengeWindowHours: number;
  disputeBondUsdc: number;
  resolutionMinVotes: number;
  voterBondUsdc: number;
  roles: Map<string, CommunityRole>;
  curatedJupiterIds: Set<string>;
  announcedJupiterIds: Set<string>;
}

interface MemOwner {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
}

interface MemActivation {
  code: string;
  ownerId: string;
  platform: SocialPlatform;
  expiresAt: number;
  used: boolean;
}

interface MemCommunityMarket {
  id: string;
  shortId: string;
  communityId: string;
  creatorUserId: string;
  question: string;
  description: string | null;
  imageUrl: string | null;
  yesPool: number;
  noPool: number;
  totalVolume: number;
  status: MarketStatus;
  outcome: MarketSide | null;
  proposedOutcome: MarketSide | null;
  proposedByUserId: string | null;
  challengeEndsAt: string | null;
  disputedByUserId: string | null;
  disputeReason: string | null;
  disputeBondUsdc: number;
  voterRewardPoolUsdc: number;
  resolutionVotes: Map<
    string,
    { side: MarketSide; bondUsdc: number; settled: boolean }
  >;
  closesAt: string;
}

interface MemProposal {
  id: string;
  shortId: string;
  communityId: string;
  proposerUserId: string;
  question: string;
  description: string | null;
  imageUrl: string | null;
  requiredVotes: number;
  closesInHours: number;
  status: ProposalStatus;
  voterUserIds: Set<string>;
  graduatedMarketId: string | null;
  graduatedMarketShortId: string | null;
  createdAt: string;
  expiresAt: string;
}

interface MemPosition {
  id: string;
  marketId: string;
  marketShortId: string;
  question: string;
  userId: string;
  communityId: string | null;
  side: MarketSide;
  shares: number;
  costBasis: number;
  claimed: boolean;
}

interface MemTrade {
  id: string;
  marketId: string;
  userId: string;
  communityId: string | null;
  side: MarketSide;
  amountUsdc: number;
  sharesOut: number;
  effectivePrice: number;
  txSignature: string;
  createdAt: string;
}

interface MemBattle {
  id: string;
  title: string;
  description: string | null;
  status: BattleStatus;
  startsAt: string;
  endsAt: string;
  prizePoolUsdc: number;
  winnerCommunityId: string | null;
  rewardDistributedAt: string | null;
  communityIds: Set<string>;
  jupiterMarketIds: Set<string>;
}

function generateShortId(prefix = ''): string {
  return `${prefix}${randomBytes(3).toString('hex').toUpperCase()}`;
}

export class MemoryProtocolService implements ProtocolService {
  private readonly users = new Map<string, MemUser>();
  private readonly socialAccounts = new Map<string, MemSocialAccount>();
  private readonly linkTokens = new Map<string, MemLinkToken>();
  private readonly communities = new Map<string, MemCommunity>();
  private readonly owners = new Map<string, MemOwner>();
  private readonly activations = new Map<string, MemActivation>();
  private readonly communityMarkets = new Map<string, MemCommunityMarket>();
  private readonly proposals = new Map<string, MemProposal>();
  private readonly positions = new Map<string, MemPosition>();
  private readonly trades: MemTrade[] = [];
  private readonly battles = new Map<string, MemBattle>();

  private readonly governance: GovernanceConfig;
  private readonly notifier: ResultNotifier;
  private readonly tokenSecret: string;

  constructor(
    private readonly jupiter: JupiterPredictionClient,
    private readonly encryptionKeyHex: string,
    governance?: Partial<GovernanceConfig>,
    options?: {
      telegramBotToken?: string;
      discordBotToken?: string;
      tokenSecret?: string;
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
  }

  private isProtocolArbiter(actor: ActorContext): boolean {
    return (
      this.governance.protocolArbiterIds.has(actor.platformUserId) ||
      this.governance.protocolArbiterIds.has(
        `${actor.platform}:${actor.platformUserId}`,
      )
    );
  }

  private socialKey(platform: SocialPlatform, platformUserId: string): string {
    return `${platform}:${platformUserId}`;
  }

  private communityKey(
    platform: SocialPlatform,
    platformCommunityId: string,
  ): string {
    return `${platform}:${platformCommunityId}`;
  }

  private positionKey(
    marketId: string,
    userId: string,
    side: MarketSide,
  ): string {
    return `${marketId}:${userId}:${side}`;
  }

  private ensureUser(actor: ActorContext): MemUser {
    const sKey = this.socialKey(actor.platform, actor.platformUserId);
    const existingAccount = this.socialAccounts.get(sKey);
    if (existingAccount) {
      const user = this.users.get(existingAccount.userId);
      if (user) {
        existingAccount.handle = actor.handle;
        return user;
      }
    }

    const wallet = generateManagedWallet(this.encryptionKeyHex);
    const user: MemUser = {
      id: randomUUID(),
      displayName: actor.displayName || actor.handle,
      managedPubkey: wallet.publicKey,
      encryptedSecretKey: wallet.encryptedSecretKey,
      externalPubkey: null,
      balanceUsdc: 1000,
      totalTrades: 0,
      winCount: 0,
      lastFaucetAt: null,
    };
    this.users.set(user.id, user);
    this.socialAccounts.set(sKey, {
      userId: user.id,
      platform: actor.platform,
      platformUserId: actor.platformUserId,
      handle: actor.handle,
    });
    return user;
  }

  private ensureCommunity(
    actor: ActorContext,
    user: MemUser,
  ): MemCommunity | null {
    if (!actor.platformCommunityId) return null;
    const cKey = this.communityKey(actor.platform, actor.platformCommunityId);
    let community = this.communities.get(cKey);
    if (!community) {
      community = {
        id: randomUUID(),
        platform: actor.platform,
        platformCommunityId: actor.platformCommunityId,
        name: actor.communityName || `${actor.platform.toUpperCase()} Community`,
        ownerId: null,
        isActive: true,
        status: 'active',
        moderationReason: null,
        proposalMinVotes: this.governance.proposalMinVotes,
        challengeWindowHours: this.governance.challengeWindowHours,
        disputeBondUsdc: this.governance.disputeBondUsdc,
        resolutionMinVotes: DEFAULT_RESOLUTION_QUORUM,
        voterBondUsdc: DEFAULT_VOTER_BOND_USDC,
        roles: new Map(),
        curatedJupiterIds: new Set(),
        announcedJupiterIds: new Set(),
      };
      this.communities.set(cKey, community);
    } else if (actor.communityName) {
      community.name = actor.communityName;
    }

    if (actor.isCommunityAdmin) {
      community.roles.set(user.id, 'admin');
    } else if (!community.roles.has(user.id)) {
      community.roles.set(user.id, 'member');
    }
    return community;
  }

  private findCommunityById(id: string | null): MemCommunity | undefined {
    if (!id) return undefined;
    for (const c of this.communities.values()) {
      if (c.id === id) return c;
    }
    return undefined;
  }

  private findCommunityMarket(idOrShortId: string): MemCommunityMarket | null {
    const trimmed = idOrShortId.trim();
    const byId = this.communityMarkets.get(trimmed);
    if (byId) return byId;
    const upper = trimmed.toUpperCase();
    for (const m of this.communityMarkets.values()) {
      if (m.shortId.toUpperCase() === upper) return m;
    }
    return null;
  }

  private toCommunityMarketSummary(m: MemCommunityMarket): MarketSummary {
    const odds = getOdds(m.yesPool, m.noPool);
    const comm = this.findCommunityById(m.communityId);
    const traders = new Set<string>();
    for (const t of this.trades) {
      if (t.marketId === m.id) traders.add(t.userId);
    }
    let resolutionYesVotes = 0;
    let resolutionNoVotes = 0;
    for (const v of m.resolutionVotes.values()) {
      if (v.side === 'yes') resolutionYesVotes += 1;
      else resolutionNoVotes += 1;
    }
    return {
      id: m.id,
      shortId: m.shortId,
      eventTitle: `${comm?.name || 'Community'} Market`,
      category: 'community',
      question: m.question,
      description: m.description,
      yesPrice: odds.yesProbability,
      noPrice: odds.noProbability,
      odds,
      totalVolume: Math.round(m.totalVolume * 100) / 100,
      traderCount: traders.size,
      status: m.status,
      outcome: m.outcome,
      proposedOutcome: m.proposedOutcome,
      challengeEndsAt: m.challengeEndsAt,
      disputeReason: m.disputeReason,
      resolutionYesVotes,
      resolutionNoVotes,
      resolutionRequiredVotes:
        comm?.resolutionMinVotes ?? DEFAULT_RESOLUTION_QUORUM,
      voterBondUsdc: comm?.voterBondUsdc ?? DEFAULT_VOTER_BOND_USDC,
      voterRewardPoolUsdc: Math.round(m.voterRewardPoolUsdc * 10000) / 10000,
      closesAt: m.closesAt,
      source: 'community',
      imageUrl: m.imageUrl,
      communityId: m.communityId,
      communityName: comm?.name ?? null,
    };
  }

  private toProposalView(p: MemProposal): MarketProposalView {
    const comm = this.findCommunityById(p.communityId);
    const proposer = this.users.get(p.proposerUserId);
    return {
      id: p.id,
      shortId: p.shortId,
      communityId: p.communityId,
      communityName: comm?.name || 'Community',
      proposerUserId: p.proposerUserId,
      proposerName: proposer?.displayName || 'Member',
      question: p.question,
      description: p.description,
      imageUrl: p.imageUrl,
      approvalCount: p.voterUserIds.size,
      requiredVotes: p.requiredVotes,
      status: p.status,
      graduatedMarketId: p.graduatedMarketId,
      graduatedMarketShortId: p.graduatedMarketShortId,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
    };
  }

  private toProfileView(user: MemUser): UserProfileView {
    const linkedAccounts: UserProfileView['linkedAccounts'] = [];
    for (const acct of this.socialAccounts.values()) {
      if (acct.userId === user.id) {
        linkedAccounts.push({
          platform: acct.platform,
          handle: acct.handle,
        });
      }
    }
    const accuracyPercent =
      user.totalTrades > 0
        ? Math.round((user.winCount / user.totalTrades) * 1000) / 10
        : 0;

    return {
      userId: user.id,
      displayName: user.displayName,
      managedPubkey: user.managedPubkey,
      externalPubkey: user.externalPubkey,
      balanceUsdc: Math.round(user.balanceUsdc * 100) / 100,
      totalTrades: user.totalTrades,
      winCount: user.winCount,
      accuracyPercent,
      linkedAccounts,
    };
  }

  private enrichJupiterMarket(
    market: MarketSummary,
    community?: MemCommunity | null,
  ): MarketSummary {
    const localTraders = new Set<string>();
    let localVol = 0;
    for (const t of this.trades) {
      if (t.marketId === market.id) {
        localTraders.add(t.userId);
        localVol += t.amountUsdc;
      }
    }
    return {
      ...market,
      totalVolume: Math.round((market.totalVolume + localVol) * 100) / 100,
      traderCount: market.traderCount + localTraders.size,
      curated: community ? community.curatedJupiterIds.has(market.id) : false,
    };
  }

  async getOrCreateProfile(actor: ActorContext): Promise<UserProfileView> {
    const user = this.ensureUser(actor);
    this.ensureCommunity(actor, user);
    return this.toProfileView(user);
  }

  async claimFaucet(actor: ActorContext) {
    const user = this.ensureUser(actor);
    const now = Date.now();
    const cooldownMs = 15 * 60 * 1000;
    if (user.lastFaucetAt && now - user.lastFaucetAt < cooldownMs) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((cooldownMs - (now - user.lastFaucetAt)) / 1000),
      );
      throw new ProtocolError(
        429,
        'Faucet already claimed within the last 15 minutes. Try again later.',
        { retryAfterSeconds },
      );
    }
    const creditedUsdc = 1000;
    user.balanceUsdc += creditedUsdc;
    user.lastFaucetAt = now;
    return {
      creditedUsdc,
      newBalanceUsdc: Math.round(user.balanceUsdc * 100) / 100,
    };
  }

  async createLinkCode(actor: ActorContext) {
    const user = this.ensureUser(actor);
    const code = randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = Date.now() + 15 * 60 * 1000;
    this.linkTokens.set(code, {
      code,
      userId: user.id,
      expiresAt,
      used: false,
    });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  async redeemLinkCode(actor: ActorContext, code: string) {
    const token = this.linkTokens.get(code.trim().toUpperCase());
    if (!token || token.used || token.expiresAt < Date.now()) {
      throw new ProtocolError(400, 'Invalid or expired account link code');
    }
    const targetUser = this.users.get(token.userId);
    if (!targetUser) throw new ProtocolError(404, 'Target user not found');

    const currentUser = this.ensureUser(actor);
    if (currentUser.id !== targetUser.id) {
      for (const acct of this.socialAccounts.values()) {
        if (acct.userId === currentUser.id) acct.userId = targetUser.id;
      }
      for (const t of this.trades) {
        if (t.userId === currentUser.id) t.userId = targetUser.id;
      }
      for (const [key, pos] of [...this.positions.entries()]) {
        if (pos.userId === currentUser.id) {
          const mergedKey = this.positionKey(pos.marketId, targetUser.id, pos.side);
          const existing = this.positions.get(mergedKey);
          if (existing) {
            existing.shares += pos.shares;
            existing.costBasis += pos.costBasis;
          } else {
            pos.userId = targetUser.id;
            this.positions.set(mergedKey, pos);
          }
          this.positions.delete(key);
        }
      }
      targetUser.totalTrades += currentUser.totalTrades;
      targetUser.winCount += currentUser.winCount;
      this.users.delete(currentUser.id);
    }

    token.used = true;
    return this.toProfileView(targetUser);
  }

  async linkExternalWallet(actor: ActorContext, externalPubkey: string) {
    if (!isValidSolanaAddress(externalPubkey)) {
      throw new ProtocolError(400, 'Invalid Solana public key');
    }
    const user = this.ensureUser(actor);
    user.externalPubkey = externalPubkey;
    return this.toProfileView(user);
  }

  async withdraw(params: {
    actor: ActorContext;
    destinationAddress: string;
    amountUsdc: number;
  }) {
    if (!isValidSolanaAddress(params.destinationAddress)) {
      throw new ProtocolError(400, 'Invalid destination Solana address');
    }
    const user = this.ensureUser(params.actor);
    if (user.balanceUsdc < params.amountUsdc) {
      throw new ProtocolError(
        400,
        `Insufficient balance ($${user.balanceUsdc.toFixed(2)} USDC)`,
      );
    }
    user.balanceUsdc =
      Math.round((user.balanceUsdc - params.amountUsdc) * 100) / 100;
    const txSignature = `sim_wd_${randomBytes(16).toString('hex')}`;
    return {
      amountUsdc: params.amountUsdc,
      destinationAddress: params.destinationAddress,
      newBalanceUsdc: user.balanceUsdc,
      txSignature,
    };
  }

  async tip(params: {
    actor: ActorContext;
    recipientHandle?: string;
    recipientPlatformUserId?: string;
    amountUsdc: number;
  }) {
    const sender = this.ensureUser(params.actor);
    const amountUsdc = Math.round(params.amountUsdc * 100) / 100;
    const cleanHandle = params.recipientHandle?.replace(/^@/, '').trim().toLowerCase();

    let recipientSocial: MemSocialAccount | undefined;
    for (const acct of this.socialAccounts.values()) {
      if (
        params.recipientPlatformUserId &&
        acct.platform === params.actor.platform &&
        acct.platformUserId === params.recipientPlatformUserId
      ) {
        recipientSocial = acct;
        break;
      }
      if (cleanHandle && acct.handle.toLowerCase() === cleanHandle) {
        recipientSocial = acct;
        if (acct.platform === params.actor.platform) break;
      }
    }

    if (!recipientSocial) {
      throw new ProtocolError(
        404,
        `@${cleanHandle || 'user'} hasn't initialized their wallet yet. Ask them to run /start or /faucet first.`,
      );
    }

    const recipient = this.users.get(recipientSocial.userId);
    if (!recipient) throw new ProtocolError(404, 'Recipient wallet not found');
    if (recipient.id === sender.id) {
      throw new ProtocolError(400, 'You cannot tip yourself');
    }
    if (sender.balanceUsdc < amountUsdc) {
      throw new ProtocolError(
        400,
        `Insufficient balance ($${sender.balanceUsdc.toFixed(2)} USDC). Run /faucet first.`,
      );
    }

    sender.balanceUsdc = Math.round((sender.balanceUsdc - amountUsdc) * 100) / 100;
    recipient.balanceUsdc = Math.round((recipient.balanceUsdc + amountUsdc) * 100) / 100;
    const txSignature = `sim_tip_${randomBytes(16).toString('hex')}`;

    return {
      amountUsdc,
      recipientHandle: recipientSocial.handle,
      recipientDisplayName: recipient.displayName,
      recipientPubkey: recipient.managedPubkey,
      senderNewBalanceUsdc: sender.balanceUsdc,
      recipientNewBalanceUsdc: recipient.balanceUsdc,
      txSignature,
      explorerUrl: null,
    };
  }

  async exportPrivateKey(actor: ActorContext) {
    const user = this.ensureUser(actor);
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
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    const limit = params.limit ?? 8;

    // 1. If filtering exclusively for community-approved markets
    if (params.category === 'community') {
      if (!community) return [];
      return [...this.communityMarkets.values()]
        .filter((m) => m.communityId === community.id && m.status === 'open')
        .map((m) => this.toCommunityMarketSummary(m))
        .slice(0, limit);
    }

    // 2. If filtering for curated feed: curated Jupiter markets + community markets (open, proposed, disputed, resolved)
    if (params.filter === 'curated') {
      if (!community) return [];
      const commMarkets = [...this.communityMarkets.values()]
        .filter((m) => m.communityId === community.id)
        .map((m) => this.toCommunityMarketSummary(m));

      const curated: MarketSummary[] = [];
      for (const jupId of community.curatedJupiterIds) {
        const jm = await this.jupiter.getMarket(jupId);
        if (jm) curated.push(this.enrichJupiterMarket(jm, community));
      }
      return [...curated, ...commMarkets].slice(0, limit);
    }

    // 3. Default / search / category: Jupiter markets + open graduated community markets
    const jupList = params.query
      ? await this.jupiter.searchMarkets(params.query, limit)
      : await this.jupiter.listMarkets({
          category: params.category,
          filter: params.filter,
          limit,
        });

    const enrichedJup = jupList.map((m) => this.enrichJupiterMarket(m, community));

    // Prepend curated Jupiter markets + graduated community markets when no specific category is passed
    if (!params.category && !params.query && community) {
      const commMarkets = [...this.communityMarkets.values()]
        .filter((m) => m.communityId === community.id && m.status === 'open')
        .map((m) => this.toCommunityMarketSummary(m));

      // Sort curated Jupiter markets first
      enrichedJup.sort((a, b) => Number(Boolean(b.curated)) - Number(Boolean(a.curated)));
      return [...commMarkets, ...enrichedJup].slice(0, limit);
    }

    return enrichedJup.slice(0, limit);
  }

  private assertCommunityAllowed(community: MemCommunity | null) {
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

  private toCommunityView(c: MemCommunity): CommunityView {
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
      resolutionMinVotes: c.resolutionMinVotes,
      voterBondUsdc: c.voterBondUsdc,
    };
  }

  async curateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }): Promise<MarketSummary> {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    this.assertCommunityAllowed(community);
    if (!community) {
      throw new ProtocolError(
        400,
        'Run /curate inside a Telegram group or Discord server to pin a Jupiter market',
      );
    }
    const role = community.roles.get(user.id) ?? 'member';
    if (!params.actor.isCommunityAdmin && role !== 'admin') {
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
    community.curatedJupiterIds.add(jupMarket.id);
    return this.enrichJupiterMarket(jupMarket, community);
  }

  async uncurateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }) {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    if (!community) {
      throw new ProtocolError(400, 'Community context required');
    }
    const role = community.roles.get(user.id) ?? 'member';
    if (!params.actor.isCommunityAdmin && role !== 'admin') {
      throw new ProtocolError(
        403,
        'Only community admins can remove curated markets',
      );
    }
    const jupMarket = await this.jupiter.getMarket(params.jupiterMarketId);
    const targetId = jupMarket?.id ?? params.jupiterMarketId;

    const hasCommunityTrades = this.trades.some(
      (t) =>
        t.communityId === community.id &&
        (t.marketId === targetId ||
          (jupMarket?.shortId && t.marketId === jupMarket.shortId)),
    );
    if (hasCommunityTrades) {
      throw new ProtocolError(
        400,
        'Cannot remove this market because members in your community have already traded on it',
      );
    }

    const removed = community.curatedJupiterIds.delete(targetId);
    return { removed, jupiterMarketId: targetId };
  }

  async broadcastMarketResult(marketIdOrShortId: string) {
    const market = await this.getMarket(marketIdOrShortId);
    if (market.status !== 'resolved' && market.status !== 'cancelled') {
      throw new ProtocolError(
        400,
        'Market is still open — results can only be broadcast after resolution',
      );
    }
    const targets = [];

    if (market.source === 'community' && market.communityId) {
      const c = this.findCommunityById(market.communityId);
      if (c && c.isActive) {
        targets.push({
          platform: c.platform,
          platformCommunityId: c.platformCommunityId,
          communityName: c.name,
        });
      }
    } else {
      for (const c of this.communities.values()) {
        if (c.isActive && c.curatedJupiterIds.has(market.id)) {
          targets.push({
            platform: c.platform,
            platformCommunityId: c.platformCommunityId,
            communityName: c.name,
          });
          c.announcedJupiterIds.add(market.id);
        }
      }
    }

    const res = await this.notifier.broadcastMarketResult(market, targets);
    return { ...res, targetCount: targets.length };
  }

  async pollAndBroadcastResolvedCuratedMarkets(): Promise<number> {
    let totalSent = 0;
    const pendingByMarket = new Map<string, MemCommunity[]>();
    for (const c of this.communities.values()) {
      if (!c.isActive) continue;
      for (const jupId of c.curatedJupiterIds) {
        if (c.announcedJupiterIds.has(jupId)) continue;
        const arr = pendingByMarket.get(jupId) ?? [];
        arr.push(c);
        pendingByMarket.set(jupId, arr);
      }
    }

    for (const [jupId, comms] of pendingByMarket.entries()) {
      const m = await this.jupiter.getMarket(jupId);
      if (!m || (m.status !== 'resolved' && m.status !== 'cancelled')) continue;
      const res = await this.notifier.broadcastMarketResult(
        m,
        comms.map((c) => ({
          platform: c.platform,
          platformCommunityId: c.platformCommunityId,
          communityName: c.name,
        })),
      );
      for (const c of comms) c.announcedJupiterIds.add(jupId);
      totalSent += res.sent;
    }
    return totalSent;
  }

  async getMarket(marketIdOrShortId: string): Promise<MarketSummary> {
    const commMarket = this.findCommunityMarket(marketIdOrShortId);
    if (commMarket) {
      return this.toCommunityMarketSummary(commMarket);
    }
    const jupMarket = await this.jupiter.getMarket(marketIdOrShortId);
    if (!jupMarket) {
      throw new ProtocolError(404, `Market "${marketIdOrShortId}" not found`);
    }
    return this.enrichJupiterMarket(jupMarket);
  }

  private graduateProposal(proposal: MemProposal): MemCommunityMarket {
    const market: MemCommunityMarket = {
      id: randomUUID(),
      shortId: generateShortId('C'),
      communityId: proposal.communityId,
      creatorUserId: proposal.proposerUserId,
      question: proposal.question,
      description: proposal.description,
      imageUrl: proposal.imageUrl,
      yesPool: DEFAULT_INITIAL_LIQUIDITY,
      noPool: DEFAULT_INITIAL_LIQUIDITY,
      totalVolume: 0,
      status: 'open',
      outcome: null,
      proposedOutcome: null,
      proposedByUserId: null,
      challengeEndsAt: null,
      disputedByUserId: null,
      disputeReason: null,
      disputeBondUsdc: 0,
      voterRewardPoolUsdc: 0,
      resolutionVotes: new Map(),
      closesAt: new Date(
        Date.now() + proposal.closesInHours * 60 * 60 * 1000,
      ).toISOString(),
    };
    this.communityMarkets.set(market.id, market);
    proposal.status = 'approved';
    proposal.graduatedMarketId = market.id;
    proposal.graduatedMarketShortId = market.shortId;
    return market;
  }

  async proposeMarket(params: {
    actor: ActorContext;
    question: string;
    description?: string;
    imageUrl?: string;
    closesInHours: number;
    requiredVotes?: number;
  }): Promise<ApproveProposalResult> {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    this.assertCommunityAllowed(community);
    if (!community) {
      throw new ProtocolError(
        400,
        'Community market proposals must be created inside a Telegram group or Discord server',
      );
    }

    const requiredVotes = params.requiredVotes ?? community.proposalMinVotes;
    const now = Date.now();
    const proposal: MemProposal = {
      id: randomUUID(),
      shortId: generateShortId('P'),
      communityId: community.id,
      proposerUserId: user.id,
      question: params.question.trim(),
      description: params.description?.trim() ?? null,
      imageUrl: params.imageUrl?.trim() || null,
      requiredVotes,
      closesInHours: params.closesInHours,
      status: 'pending',
      voterUserIds: new Set([user.id]), // Proposer casts vote 1/N
      graduatedMarketId: null,
      graduatedMarketShortId: null,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 48 * 60 * 60 * 1000).toISOString(),
    };

    this.proposals.set(proposal.id, proposal);

    if (proposal.voterUserIds.size >= proposal.requiredVotes) {
      const market = this.graduateProposal(proposal);
      return {
        proposal: this.toProposalView(proposal),
        graduated: true,
        market: this.toCommunityMarketSummary(market),
      };
    }

    return {
      proposal: this.toProposalView(proposal),
      graduated: false,
      market: null,
    };
  }

  async listProposals(actor: ActorContext): Promise<MarketProposalView[]> {
    const user = this.ensureUser(actor);
    const community = this.ensureCommunity(actor, user);
    if (!community) return [];

    return [...this.proposals.values()]
      .filter((p) => p.communityId === community.id && p.status === 'pending')
      .map((p) => this.toProposalView(p));
  }

  async approveProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
  }): Promise<ApproveProposalResult> {
    const user = this.ensureUser(params.actor);
    const trimmed = params.proposalIdOrShortId.trim();
    const upper = trimmed.toUpperCase();

    let proposal: MemProposal | undefined = this.proposals.get(trimmed);
    if (!proposal) {
      for (const p of this.proposals.values()) {
        if (p.shortId.toUpperCase() === upper) {
          proposal = p;
          break;
        }
      }
    }

    if (!proposal) {
      throw new ProtocolError(404, `Proposal "${trimmed}" not found`);
    }
    if (proposal.status !== 'pending') {
      const existingMarket = proposal.graduatedMarketId
        ? this.communityMarkets.get(proposal.graduatedMarketId)
        : null;
      return {
        proposal: this.toProposalView(proposal),
        graduated: proposal.status === 'approved',
        market: existingMarket ? this.toCommunityMarketSummary(existingMarket) : null,
      };
    }
    if (proposal.voterUserIds.has(user.id)) {
      throw new ProtocolError(
        409,
        `You already voted to approve this proposal (${proposal.voterUserIds.size}/${proposal.requiredVotes})`,
      );
    }

    proposal.voterUserIds.add(user.id);

    if (proposal.voterUserIds.size >= proposal.requiredVotes) {
      const market = this.graduateProposal(proposal);
      return {
        proposal: this.toProposalView(proposal),
        graduated: true,
        market: this.toCommunityMarketSummary(market),
      };
    }

    return {
      proposal: this.toProposalView(proposal),
      graduated: false,
      market: null,
    };
  }

  async deleteProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
    reason: string;
  }): Promise<{ deleted: boolean; proposalShortId: string; broadcastSent: number }> {
    const user = this.ensureUser(params.actor);
    const cleanReason = params.reason.trim();
    if (cleanReason.length < 3) {
      throw new ProtocolError(400, 'Please provide a deletion reason (min 3 characters)');
    }
    const trimmed = params.proposalIdOrShortId.trim();
    const upper = trimmed.toUpperCase();
    let proposal: MemProposal | undefined = this.proposals.get(trimmed);
    if (!proposal) {
      for (const p of this.proposals.values()) {
        if (p.shortId.toUpperCase() === upper) {
          proposal = p;
          break;
        }
      }
    }
    if (!proposal) {
      throw new ProtocolError(404, `Proposal "${trimmed}" not found`);
    }
    if (proposal.status !== 'pending') {
      throw new ProtocolError(
        400,
        'Cannot delete a community market that has already been approved and launched',
      );
    }
    const comm = this.findCommunityById(proposal.communityId);
    const role = comm?.roles.get(user.id) ?? 'member';
    if (!params.actor.isCommunityAdmin && role !== 'admin') {
      throw new ProtocolError(
        403,
        'Only community owners/admins can delete pending market proposals',
      );
    }
    const view = this.toProposalView(proposal);
    this.proposals.delete(proposal.id);

    let broadcastSent = 0;
    if (comm && comm.isActive) {
      const removedBy =
        params.actor.displayName || params.actor.handle || 'Community Owner';
      const res = await this.notifier
        .broadcastProposalDeleted(view, cleanReason, removedBy, [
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
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    this.assertCommunityAllowed(community);

    // 1. Check if this is a graduated Community Market (CPMM)
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (commMarket) {
      if (commMarket.status !== 'open') {
        throw new ProtocolError(400, 'Community market is no longer open');
      }
      if (community && commMarket.communityId !== community.id) {
        throw new ProtocolError(403, 'This market belongs to another community');
      }
      if (user.balanceUsdc < params.amountUsdc) {
        throw new ProtocolError(
          400,
          `Insufficient balance ($${user.balanceUsdc.toFixed(2)} USDC). Run /faucet to top up.`,
        );
      }

      const fees = computeTradeFees(params.amountUsdc);
      const quote = quoteBuy(
        commMarket.yesPool,
        commMarket.noPool,
        params.side,
        fees.netTradeUsdc,
      );
      commMarket.yesPool = quote.newYesPool;
      commMarket.noPool = quote.newNoPool;
      commMarket.totalVolume += params.amountUsdc;
      commMarket.voterRewardPoolUsdc =
        Math.round((commMarket.voterRewardPoolUsdc + fees.voterFeeUsdc) * 10000) /
        10000;

      user.balanceUsdc =
        Math.round((user.balanceUsdc - params.amountUsdc) * 100) / 100;
      user.totalTrades += 1;

      const pKey = this.positionKey(commMarket.id, user.id, params.side);
      const existingPos = this.positions.get(pKey);
      if (existingPos) {
        existingPos.shares += quote.sharesOut;
        existingPos.costBasis += params.amountUsdc;
      } else {
        this.positions.set(pKey, {
          id: randomUUID(),
          marketId: commMarket.id,
          marketShortId: commMarket.shortId,
          question: commMarket.question,
          userId: user.id,
          communityId: community?.id ?? commMarket.communityId,
          side: params.side,
          shares: quote.sharesOut,
          costBasis: params.amountUsdc,
          claimed: false,
        });
      }

      const txSignature = `sim_comm_${randomBytes(16).toString('hex')}`;
      const tradeRecord: MemTrade = {
        id: randomUUID(),
        marketId: commMarket.id,
        userId: user.id,
        communityId: community?.id ?? commMarket.communityId,
        side: params.side,
        amountUsdc: params.amountUsdc,
        sharesOut: quote.sharesOut,
        effectivePrice: quote.effectivePrice,
        txSignature,
        createdAt: new Date().toISOString(),
      };
      this.trades.push(tradeRecord);

      return {
        tradeId: tradeRecord.id,
        market: this.toCommunityMarketSummary(commMarket),
        side: params.side,
        amountUsdc: params.amountUsdc,
        sharesOut: quote.sharesOut,
        effectivePrice: quote.effectivePrice,
        txSignature,
        explorerUrl: null,
        newBalanceUsdc: user.balanceUsdc,
      };
    }

    // 2. Otherwise route through Jupiter Prediction Market API
    const market = await this.jupiter.getMarket(params.marketIdOrShortId);
    if (!market) {
      throw new ProtocolError(
        404,
        `Market "${params.marketIdOrShortId}" not found`,
      );
    }
    if (market.status !== 'open') {
      throw new ProtocolError(400, 'Jupiter market is no longer open');
    }
    if (
      this.jupiter.mode === 'simulated' &&
      user.balanceUsdc < params.amountUsdc
    ) {
      throw new ProtocolError(
        400,
        `Insufficient balance ($${user.balanceUsdc.toFixed(2)} USDC). Run /faucet to top up.`,
      );
    }

    const exec = await this.jupiter.executeOrder({
      traderEncryptedKey: user.encryptedSecretKey,
      market,
      side: params.side,
      amountUsdc: params.amountUsdc,
    });

    if (this.jupiter.mode === 'simulated') {
      user.balanceUsdc =
        Math.round((user.balanceUsdc - params.amountUsdc) * 100) / 100;
    }
    user.totalTrades += 1;

    const pKey = this.positionKey(market.id, user.id, params.side);
    const existingPos = this.positions.get(pKey);
    if (existingPos) {
      existingPos.shares += exec.sharesOut;
      existingPos.costBasis += params.amountUsdc;
    } else {
      this.positions.set(pKey, {
        id: randomUUID(),
        marketId: market.id,
        marketShortId: market.shortId,
        question: market.question,
        userId: user.id,
        communityId: community?.id ?? null,
        side: params.side,
        shares: exec.sharesOut,
        costBasis: params.amountUsdc,
        claimed: false,
      });
    }

    const tradeRecord: MemTrade = {
      id: randomUUID(),
      marketId: market.id,
      userId: user.id,
      communityId: community?.id ?? null,
      side: params.side,
      amountUsdc: params.amountUsdc,
      sharesOut: exec.sharesOut,
      effectivePrice: exec.effectivePrice,
      txSignature: exec.txSignature,
      createdAt: new Date().toISOString(),
    };
    this.trades.push(tradeRecord);

    return {
      tradeId: tradeRecord.id,
      market: this.enrichJupiterMarket(market, community),
      side: params.side,
      amountUsdc: params.amountUsdc,
      sharesOut: exec.sharesOut,
      effectivePrice: exec.effectivePrice,
      txSignature: exec.txSignature,
      explorerUrl: exec.explorerUrl,
      newBalanceUsdc: user.balanceUsdc,
    };
  }

  private creditWinners(marketId: string, outcome: MarketSide) {
    for (const pos of this.positions.values()) {
      if (pos.marketId === marketId && pos.side === outcome && pos.shares > 0) {
        const trader = this.users.get(pos.userId);
        if (trader) trader.winCount += 1;
      }
    }
  }

  async resolveMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    outcome: MarketSide;
  }): Promise<MarketSummary> {
    const user = this.ensureUser(params.actor);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(
        400,
        'Only community-approved markets can be resolved here (Jupiter markets resolve automatically)',
      );
    }
    if (commMarket.status !== 'open') {
      throw new ProtocolError(
        400,
        `Market is already ${commMarket.status}`,
      );
    }
    if (commMarket.creatorUserId !== user.id && !params.actor.isCommunityAdmin) {
      throw new ProtocolError(
        403,
        'Only the proposer or a community admin can propose a resolution',
      );
    }

    const comm = this.findCommunityById(commMarket.communityId);
    const challengeHours =
      comm?.challengeWindowHours ?? this.governance.challengeWindowHours;

    if (challengeHours <= 0) {
      commMarket.status = 'resolved';
      commMarket.outcome = params.outcome;
      commMarket.proposedOutcome = params.outcome;
      commMarket.proposedByUserId = user.id;
      this.creditWinners(commMarket.id, params.outcome);
      return this.toCommunityMarketSummary(commMarket);
    }

    commMarket.status = 'proposed';
    commMarket.proposedOutcome = params.outcome;
    commMarket.proposedByUserId = user.id;
    commMarket.challengeEndsAt = new Date(
      Date.now() + challengeHours * 60 * 60 * 1000,
    ).toISOString();

    return this.toCommunityMarketSummary(commMarket);
  }

  private settleResolutionVotes(
    commMarket: MemCommunityMarket,
    finalOutcome: MarketSide | 'cancel',
  ): void {
    const entries = [...commMarket.resolutionVotes.entries()].filter(
      ([, v]) => !v.settled,
    );
    if (entries.length === 0) return;

    const correctCount =
      finalOutcome === 'cancel'
        ? 0
        : entries.filter(([, v]) => v.side === finalOutcome).length;
    const rewardPerCorrect =
      correctCount > 0 && commMarket.voterRewardPoolUsdc > 0
        ? Math.round((commMarket.voterRewardPoolUsdc / correctCount) * 10000) /
          10000
        : 0;

    for (const [userId, vote] of entries) {
      vote.settled = true;
      const u = this.users.get(userId);
      if (!u) continue;
      let totalReturn = 0;
      if (finalOutcome === 'cancel') {
        totalReturn = vote.bondUsdc;
      } else if (vote.side === finalOutcome) {
        totalReturn =
          Math.round((vote.bondUsdc + rewardPerCorrect) * 10000) / 10000;
      } else {
        const slashed =
          Math.round(vote.bondUsdc * VOTER_SLASH_RATIO * 100) / 100;
        totalReturn = Math.round((vote.bondUsdc - slashed) * 100) / 100;
      }
      u.balanceUsdc = Math.round((u.balanceUsdc + totalReturn) * 10000) / 10000;
    }
  }

  async voteMarketResolution(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    side: MarketSide;
  }) {
    const user = this.ensureUser(params.actor);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commMarket.status !== 'proposed') {
      throw new ProtocolError(
        400,
        `Market is "${commMarket.status}" — member result voting is only open during the proposed challenge stage`,
      );
    }
    if (commMarket.resolutionVotes.has(user.id)) {
      throw new ProtocolError(
        400,
        'You have already cast a bonded vote on this market result',
      );
    }

    const comm = this.findCommunityById(commMarket.communityId);
    const bond = comm?.voterBondUsdc ?? DEFAULT_VOTER_BOND_USDC;
    if (bond > 0 && user.balanceUsdc < bond) {
      throw new ProtocolError(
        400,
        `Voting requires a $${bond} USDC credibility bond held by the platform (your balance: $${user.balanceUsdc.toFixed(2)})`,
      );
    }
    if (bond > 0) {
      user.balanceUsdc = Math.round((user.balanceUsdc - bond) * 100) / 100;
    }

    commMarket.resolutionVotes.set(user.id, {
      side: params.side,
      bondUsdc: bond,
      settled: false,
    });

    return {
      market: this.toCommunityMarketSummary(commMarket),
      side: params.side,
      bondUsdc: bond,
      newBalanceUsdc: user.balanceUsdc,
      explorerUrl: null,
    };
  }

  async finalizeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }): Promise<MarketSummary> {
    this.ensureUser(params.actor);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commMarket.status !== 'proposed' || !commMarket.proposedOutcome) {
      throw new ProtocolError(
        400,
        `Market is "${commMarket.status}" and cannot be finalized`,
      );
    }
    if (
      commMarket.challengeEndsAt &&
      Date.now() < new Date(commMarket.challengeEndsAt).getTime()
    ) {
      throw new ProtocolError(
        400,
        `Challenge window is still open until ${commMarket.challengeEndsAt}`,
      );
    }

    const comm = this.findCommunityById(commMarket.communityId);
    const requiredVotes = comm?.resolutionMinVotes ?? DEFAULT_RESOLUTION_QUORUM;
    if (requiredVotes > 0) {
      let yesVotes = 0;
      let noVotes = 0;
      for (const v of commMarket.resolutionVotes.values()) {
        if (v.side === 'yes') yesVotes += 1;
        else noVotes += 1;
      }
      const totalVotes = yesVotes + noVotes;
      if (totalVotes < requiredVotes) {
        throw new ProtocolError(
          400,
          `Member result vote quorum not reached (${totalVotes}/${requiredVotes} bonded votes). Members must vote before finalizing.`,
        );
      }
      const proposedVotes =
        commMarket.proposedOutcome === 'yes' ? yesVotes : noVotes;
      const oppositeVotes =
        commMarket.proposedOutcome === 'yes' ? noVotes : yesVotes;
      if (proposedVotes < oppositeVotes) {
        throw new ProtocolError(
          400,
          `Member votes oppose proposed ${commMarket.proposedOutcome.toUpperCase()} (${yesVotes} YES vs ${noVotes} NO) — dispute the market to escalate to the Protocol Arbiter Council.`,
        );
      }
    }

    commMarket.status = 'resolved';
    commMarket.outcome = commMarket.proposedOutcome;
    this.creditWinners(commMarket.id, commMarket.proposedOutcome);
    this.settleResolutionVotes(commMarket, commMarket.proposedOutcome);
    return this.toCommunityMarketSummary(commMarket);
  }

  async disputeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    reason: string;
  }): Promise<MarketSummary> {
    const user = this.ensureUser(params.actor);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commMarket.status !== 'proposed') {
      throw new ProtocolError(
        400,
        'Only markets in the proposed challenge window can be disputed',
      );
    }
    if (
      commMarket.challengeEndsAt &&
      Date.now() >= new Date(commMarket.challengeEndsAt).getTime()
    ) {
      throw new ProtocolError(400, 'Challenge window has already closed');
    }

    const hasPosition =
      this.positions.has(this.positionKey(commMarket.id, user.id, 'yes')) ||
      this.positions.has(this.positionKey(commMarket.id, user.id, 'no'));
    if (!hasPosition) {
      throw new ProtocolError(
        403,
        'Only traders holding a position in this market can file a dispute',
      );
    }

    const comm = this.findCommunityById(commMarket.communityId);
    const bond = comm?.disputeBondUsdc ?? this.governance.disputeBondUsdc;
    if (bond > 0) {
      if (user.balanceUsdc < bond) {
        throw new ProtocolError(
          400,
          `Dispute requires a $${bond} USDC anti-spam bond (your balance: $${user.balanceUsdc.toFixed(2)})`,
        );
      }
      user.balanceUsdc = Math.round((user.balanceUsdc - bond) * 100) / 100;
    }

    commMarket.status = 'disputed';
    commMarket.disputedByUserId = user.id;
    commMarket.disputeReason = params.reason.trim();
    commMarket.disputeBondUsdc = bond;

    return this.toCommunityMarketSummary(commMarket);
  }

  async ruleDispute(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary> {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commMarket.status !== 'disputed') {
      throw new ProtocolError(400, 'Market is not currently disputed');
    }

    const isArbiter = this.isProtocolArbiter(params.actor);
    const role = community?.roles.get(user.id) ?? 'member';
    const isCouncil =
      params.actor.isCommunityAdmin || role === 'admin' || role === 'trusted';

    if (!isArbiter && !isCouncil) {
      throw new ProtocolError(
        403,
        'Only the Community Council or a Protocol Arbiter can rule on disputes',
      );
    }
    if (!isArbiter && commMarket.proposedByUserId === user.id) {
      throw new ProtocolError(
        403,
        'The admin who proposed the disputed outcome cannot rule on their own dispute — escalate to another Council member or Protocol Arbiter',
      );
    }

    const overturned =
      params.ruling === 'cancel' ||
      params.ruling !== commMarket.proposedOutcome;

    if (
      overturned &&
      commMarket.disputedByUserId &&
      commMarket.disputeBondUsdc > 0
    ) {
      const disputer = this.users.get(commMarket.disputedByUserId);
      if (disputer) {
        disputer.balanceUsdc =
          Math.round((disputer.balanceUsdc + commMarket.disputeBondUsdc) * 100) /
          100;
      }
    }

    if (params.ruling === 'cancel') {
      commMarket.status = 'cancelled';
      commMarket.outcome = null;
    } else {
      commMarket.status = 'resolved';
      commMarket.outcome = params.ruling;
      this.creditWinners(commMarket.id, params.ruling);
    }
    this.settleResolutionVotes(commMarket, params.ruling);

    return this.toCommunityMarketSummary(commMarket);
  }

  async claimWinnings(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }) {
    const user = this.ensureUser(params.actor);
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) {
      throw new ProtocolError(404, 'Community market not found');
    }
    if (commMarket.status === 'open') {
      throw new ProtocolError(400, 'Market has not been resolved yet');
    }

    let totalPayout = 0;
    let alreadyClaimedPayout = 0;
    for (const side of ['yes', 'no'] as const) {
      const pos = this.positions.get(
        this.positionKey(commMarket.id, user.id, side),
      );
      if (!pos) continue;
      if (pos.claimed) {
        alreadyClaimedPayout += calculateClaimablePayout({
          status: commMarket.status,
          outcome: commMarket.outcome,
          positionSide: pos.side,
          shares: pos.shares,
          costBasis: pos.costBasis,
          claimed: false,
        });
        continue;
      }
      const payout = calculateClaimablePayout({
        status: commMarket.status,
        outcome: commMarket.outcome,
        positionSide: pos.side,
        shares: pos.shares,
        costBasis: pos.costBasis,
        claimed: pos.claimed,
      });
      if (payout > 0) {
        pos.claimed = true;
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
          `Already claimed $${claimedFormatted} USDC on #${commMarket.shortId}`,
        );
      }
      throw new ProtocolError(400, 'No claimable winnings for this market');
    }

    user.balanceUsdc = Math.round((user.balanceUsdc + totalPayout) * 100) / 100;
    return {
      payoutUsdc: Math.round(totalPayout * 100) / 100,
      newBalanceUsdc: user.balanceUsdc,
    };
  }

  async getPortfolio(actor: ActorContext) {
    const user = this.ensureUser(actor);
    const positions: PositionView[] = [];

    for (const pos of this.positions.values()) {
      if (pos.userId !== user.id) continue;
      const commMarket = this.communityMarkets.get(pos.marketId);
      const jupMarket = commMarket ? null : await this.jupiter.getMarket(pos.marketId);

      const status = commMarket?.status ?? jupMarket?.status ?? 'open';
      const outcome = commMarket?.outcome ?? jupMarket?.outcome ?? null;
      const currentPrice = commMarket
        ? pos.side === 'yes'
          ? getOdds(commMarket.yesPool, commMarket.noPool).yesProbability
          : getOdds(commMarket.yesPool, commMarket.noPool).noProbability
        : jupMarket
          ? pos.side === 'yes'
            ? jupMarket.yesPrice
            : jupMarket.noPrice
          : 0.5;

      const claimablePayout = calculateClaimablePayout({
        status,
        outcome,
        positionSide: pos.side,
        shares: pos.shares,
        costBasis: pos.costBasis,
        claimed: pos.claimed,
      });

      positions.push({
        positionId: pos.id,
        marketId: pos.marketId,
        marketShortId: pos.marketShortId,
        question: pos.question,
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
      profile: this.toProfileView(user),
      positions,
    };
  }

  async getLeaderboard(params: {
    actor: ActorContext;
    scope: 'community' | 'global';
    limit?: number;
  }) {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    const limit = params.limit ?? 10;

    const volumeByUser = new Map<string, number>();
    for (const t of this.trades) {
      if (params.scope === 'community') {
        if (!community || t.communityId !== community.id) continue;
      }
      volumeByUser.set(t.userId, (volumeByUser.get(t.userId) ?? 0) + t.amountUsdc);
    }

    const candidates = [...this.users.values()].filter((u) =>
      params.scope === 'community' ? volumeByUser.has(u.id) : u.totalTrades > 0,
    );

    candidates.sort((a, b) => {
      const accA = a.totalTrades > 0 ? a.winCount / a.totalTrades : 0;
      const accB = b.totalTrades > 0 ? b.winCount / b.totalTrades : 0;
      if (accB !== accA) return accB - accA;
      return (volumeByUser.get(b.id) ?? 0) - (volumeByUser.get(a.id) ?? 0);
    });

    const entries: LeaderboardEntry[] = candidates.slice(0, limit).map((u, idx) => ({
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

  private async toBattleView(battle: MemBattle): Promise<BattleView> {
    const statsInputs = [];
    for (const communityId of battle.communityIds) {
      const community = this.findCommunityById(communityId);
      if (!community) continue;

      let winningShares = 0;
      let totalResolvedShares = 0;
      let totalVolume = 0;
      const activeTraders = new Set<string>();

      for (const trade of this.trades) {
        if (trade.communityId !== communityId) continue;
        if (
          battle.jupiterMarketIds.size > 0 &&
          !battle.jupiterMarketIds.has(trade.marketId)
        ) {
          continue;
        }
        totalVolume += trade.amountUsdc;
        activeTraders.add(trade.userId);
      }

      for (const pos of this.positions.values()) {
        if (pos.communityId !== communityId) continue;
        if (
          battle.jupiterMarketIds.size > 0 &&
          !battle.jupiterMarketIds.has(pos.marketId)
        ) {
          continue;
        }
        const market = await this.jupiter.getMarket(pos.marketId);
        if (!market || market.status !== 'resolved' || !market.outcome) continue;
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
        activeTraders: activeTraders.size,
      });
    }

    const winnerComm = this.findCommunityById(battle.winnerCommunityId);
    return {
      id: battle.id,
      title: battle.title,
      description: battle.description,
      status: battle.status,
      startsAt: battle.startsAt,
      endsAt: battle.endsAt,
      prizePoolUsdc: battle.prizePoolUsdc,
      winnerCommunityId: battle.winnerCommunityId,
      winnerCommunityName: winnerComm?.name ?? null,
      rewardDistributedAt: battle.rewardDistributedAt,
      marketCount: battle.jupiterMarketIds.size,
      markets: [...battle.jupiterMarketIds].map((id) => ({
        id,
        shortId: id.slice(-8).toUpperCase(),
        question: id,
        status: 'open' as const,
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
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);

    let marketIds = params.jupiterMarketIds ?? [];
    if (marketIds.length === 0) {
      const trending = await this.jupiter.listMarkets({ limit: 5 });
      marketIds = trending.map((m) => m.id);
    }

    const now = Date.now();
    const battle: MemBattle = {
      id: randomUUID(),
      title: params.title.trim(),
      description: params.description?.trim() ?? null,
      status: 'active',
      startsAt: new Date(now).toISOString(),
      endsAt: new Date(now + params.durationDays * 24 * 60 * 60 * 1000).toISOString(),
      prizePoolUsdc: 0,
      winnerCommunityId: null,
      rewardDistributedAt: null,
      communityIds: new Set(community ? [community.id] : []),
      jupiterMarketIds: new Set(marketIds),
    };

    this.battles.set(battle.id, battle);

    const targets = [...this.communities.values()]
      .filter((c) => c.isActive && c.status === 'active')
      .map((c) => ({
        platform: c.platform,
        platformCommunityId: c.platformCommunityId,
        communityName: c.name,
      }));
    let broadcastSent = 0;
    if (targets.length > 0) {
      const bRes = await this.notifier
        .broadcastBattleCreated({
          battleTitle: battle.title,
          description: battle.description,
          prizePoolUsdc: battle.prizePoolUsdc,
          endsAt: battle.endsAt,
          dashboardUrl:
            process.env.DASHBOARD_URL || process.env.WEB_BASE_URL || null,
          targets,
        })
        .catch(() => ({ sent: 0, failed: 0 }));
      broadcastSent = bRes.sent;
    }

    return { ...this.toBattleView(battle), broadcastSent };
  }

  async joinBattle(params: { actor: ActorContext; battleId: string }) {
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    if (!community) {
      throw new ProtocolError(400, 'Must join a battle from inside a community');
    }
    const battle = this.battles.get(params.battleId);
    if (!battle) throw new ProtocolError(404, 'Battle not found');
    battle.communityIds.add(community.id);
    for (const jid of battle.jupiterMarketIds) {
      community.curatedJupiterIds.add(jid);
    }
    return this.toBattleView(battle);
  }

  async listBattles(): Promise<BattleView[]> {
    return Promise.all([...this.battles.values()].map((b) => this.toBattleView(b)));
  }

  async getBattle(battleId: string): Promise<BattleView> {
    const battle = this.battles.get(battleId);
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
    let marketIds = params.jupiterMarketIds ?? [];
    if (marketIds.length === 0 && !params.customMarkets?.length) {
      const trending = await this.jupiter.listMarkets({ limit: 5 });
      marketIds = trending.map((m) => m.id);
    }

    const now = Date.now();
    const battle: MemBattle = {
      id: randomUUID(),
      title: params.title.trim(),
      description: params.description?.trim() ?? null,
      status: 'active',
      startsAt: new Date(now).toISOString(),
      endsAt: new Date(
        now + params.durationDays * 24 * 60 * 60 * 1000,
      ).toISOString(),
      prizePoolUsdc: Math.round(params.prizePoolUsdc * 100) / 100,
      winnerCommunityId: null,
      rewardDistributedAt: null,
      communityIds: new Set(params.communityIds),
      jupiterMarketIds: new Set(marketIds),
    };
    this.battles.set(battle.id, battle);

    const targets = [...this.communities.values()]
      .filter((c) => c.isActive && c.status === 'active')
      .map((c) => ({
        platform: c.platform,
        platformCommunityId: c.platformCommunityId,
        communityName: c.name,
      }));
    let broadcastSent = 0;
    if (targets.length > 0) {
      const bRes = await this.notifier
        .broadcastBattleCreated({
          battleTitle: battle.title,
          description: battle.description,
          prizePoolUsdc: battle.prizePoolUsdc,
          endsAt: battle.endsAt,
          dashboardUrl:
            process.env.DASHBOARD_URL || process.env.WEB_BASE_URL || null,
          targets,
        })
        .catch(() => ({ sent: 0, failed: 0 }));
      broadcastSent = bRes.sent;
    }

    return { ...this.toBattleView(battle), broadcastSent };
  }

  async adminAddCommunityToBattle(params: {
    battleId: string;
    communityId: string;
  }): Promise<BattleView> {
    const battle = this.battles.get(params.battleId);
    if (!battle) throw new ProtocolError(404, 'Battle not found');
    const comm = this.findCommunityById(params.communityId);
    if (!comm) throw new ProtocolError(404, 'Community not found');
    battle.communityIds.add(comm.id);
    return this.toBattleView(battle);
  }

  async adminSettleBattle(params: {
    battleId: string;
    winnerCommunityId?: string;
  }) {
    const battle = this.battles.get(params.battleId);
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

    const winnerComm = this.findCommunityById(winnerId);
    if (!winnerComm) throw new ProtocolError(404, 'Winner community not found');

    const winnerTraderIds = new Set<string>();
    for (const t of this.trades) {
      if (t.communityId === winnerId) winnerTraderIds.add(t.userId);
    }
    if (winnerTraderIds.size === 0) {
      for (const uid of winnerComm.roles.keys()) winnerTraderIds.add(uid);
    }

    const rewardedTraders = winnerTraderIds.size;
    const perTraderUsdc =
      battle.prizePoolUsdc > 0 && rewardedTraders > 0
        ? Math.round((battle.prizePoolUsdc / rewardedTraders) * 100) / 100
        : 0;

    if (perTraderUsdc > 0) {
      for (const uid of winnerTraderIds) {
        const u = this.users.get(uid);
        if (u) {
          u.balanceUsdc = Math.round((u.balanceUsdc + perTraderUsdc) * 100) / 100;
        }
      }
    }

    battle.status = 'completed';
    battle.winnerCommunityId = winnerId;
    battle.rewardDistributedAt = new Date().toISOString();

    const targets = [...battle.communityIds]
      .map((cid) => this.findCommunityById(cid))
      .filter((c): c is MemCommunity => Boolean(c && c.isActive))
      .map((c) => ({
        platform: c.platform,
        platformCommunityId: c.platformCommunityId,
        communityName: c.name,
      }));

    const broadcast = await this.notifier.broadcastBattleWinner({
      battleTitle: battle.title,
      winnerCommunityName: winnerComm.name,
      prizePoolUsdc: battle.prizePoolUsdc,
      rewardedTraders,
      perTraderUsdc,
      targets,
    });

    return {
      battle: await this.toBattleView(battle),
      rewardedTraders,
      perTraderUsdc,
      broadcastSent: broadcast.sent,
    };
  }

  async adminSetCommunityActive(params: {
    communityId: string;
    isActive: boolean;
  }): Promise<CommunityView> {
    const c = this.findCommunityById(params.communityId);
    if (!c) throw new ProtocolError(404, 'Community not found');
    c.isActive = params.isActive;
    c.status = params.isActive ? 'active' : 'paused';
    return this.toCommunityView(c);
  }

  async adminModerateCommunity(params: {
    communityId: string;
    status: CommunityStatus;
    reason?: string;
  }): Promise<CommunityView> {
    const c = this.findCommunityById(params.communityId);
    if (!c) throw new ProtocolError(404, 'Community not found');
    c.status = params.status;
    c.isActive = params.status === 'active';
    c.moderationReason =
      params.status === 'active' ? null : (params.reason?.trim() ?? null);
    return this.toCommunityView(c);
  }

  async listCommunities(): Promise<CommunityView[]> {
    return [...this.communities.values()].map((c) => ({
      id: c.id,
      platform: c.platform,
      platformCommunityId: c.platformCommunityId,
      name: c.name,
      ownerId: c.ownerId,
      isActive: c.isActive,
      proposalMinVotes: c.proposalMinVotes,
      challengeWindowHours: c.challengeWindowHours,
      disputeBondUsdc: c.disputeBondUsdc,
    }));
  }

  async registerOwner(params: {
    email: string;
    password: string;
    displayName: string;
  }) {
    const email = params.email.trim().toLowerCase();
    for (const o of this.owners.values()) {
      if (o.email === email) {
        throw new ProtocolError(409, 'An account with this email already exists');
      }
    }
    const owner: MemOwner = {
      id: randomUUID(),
      email,
      displayName: params.displayName.trim(),
      passwordHash: hashPassword(params.password),
    };
    this.owners.set(owner.id, owner);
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
    let found: MemOwner | undefined;
    for (const o of this.owners.values()) {
      if (o.email === email) {
        found = o;
        break;
      }
    }
    if (!found || !verifyPassword(params.password, found.passwordHash)) {
      throw new ProtocolError(401, 'Invalid email or password');
    }
    const token = signOwnerToken(
      { ownerId: found.id, email: found.email, displayName: found.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: found.id, email: found.email, displayName: found.displayName },
      token,
    };
  }

  async loginOrRegisterTelegramOwner(params: {
    telegramUserId: string;
    handle: string;
    displayName: string;
  }) {
    const email = `tg_${params.telegramUserId}@telegram.local`;
    let found: MemOwner | undefined;
    for (const o of this.owners.values()) {
      if (o.email === email) {
        found = o;
        break;
      }
    }
    if (!found) {
      found = {
        id: randomUUID(),
        email,
        displayName: params.displayName || `@${params.handle}`,
        passwordHash: hashPassword(randomBytes(24).toString('hex')),
      };
      this.owners.set(found.id, found);
    }
    const token = signOwnerToken(
      { ownerId: found.id, email: found.email, displayName: found.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: found.id, email: found.email, displayName: found.displayName },
      token,
    };
  }

  async loginOrRegisterDiscordOwner(params: {
    discordUserId: string;
    username: string;
    displayName: string;
  }) {
    const email = `dc_${params.discordUserId}@discord.local`;
    let found: MemOwner | undefined;
    for (const o of this.owners.values()) {
      if (o.email === email) {
        found = o;
        break;
      }
    }
    if (!found) {
      found = {
        id: randomUUID(),
        email,
        displayName: params.displayName || `@${params.username}`,
        passwordHash: hashPassword(randomBytes(24).toString('hex')),
      };
      this.owners.set(found.id, found);
    }
    const token = signOwnerToken(
      { ownerId: found.id, email: found.email, displayName: found.displayName },
      this.tokenSecret,
    );
    return {
      owner: { id: found.id, email: found.email, displayName: found.displayName },
      token,
    };
  }

  async listOwnerCommunities(ownerId: string): Promise<CommunityView[]> {
    return [...this.communities.values()]
      .filter((c) => c.ownerId === ownerId)
      .map((c) => ({
        id: c.id,
        platform: c.platform,
        platformCommunityId: c.platformCommunityId,
        name: c.name,
        ownerId: c.ownerId,
        isActive: c.isActive,
        proposalMinVotes: c.proposalMinVotes,
        challengeWindowHours: c.challengeWindowHours,
        disputeBondUsdc: c.disputeBondUsdc,
      }));
  }

  async createActivationCode(params: {
    ownerId: string;
    platform: SocialPlatform;
  }) {
    const code = randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = Date.now() + 30 * 60 * 1000;
    this.activations.set(code, {
      code,
      ownerId: params.ownerId,
      platform: params.platform,
      expiresAt,
      used: false,
    });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  async activateCommunity(params: { actor: ActorContext; code: string }) {
    const normalized = params.code.trim().toUpperCase();
    const act = this.activations.get(normalized);
    if (!act || act.used || act.expiresAt < Date.now()) {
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
    const user = this.ensureUser(params.actor);
    const community = this.ensureCommunity(params.actor, user);
    if (!community) throw new ProtocolError(400, 'Community not found');

    community.ownerId = act.ownerId;
    community.isActive = true;
    act.used = true;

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
    const c = this.findCommunityById(params.communityId);
    if (!c || c.ownerId !== params.ownerId) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }
    this.assertCommunityAllowed(c);
    c.isActive = params.isActive;
    c.status = params.isActive ? 'active' : 'paused';
    return this.toCommunityView(c);
  }

  async deleteCommunity(params: {
    ownerId: string;
    communityId: string;
  }): Promise<{ deleted: boolean; communityId: string; name: string }> {
    let targetKey: string | null = null;
    let targetName = '';
    for (const [k, c] of this.communities.entries()) {
      if (c.id === params.communityId && c.ownerId === params.ownerId) {
        targetKey = k;
        targetName = c.name;
        break;
      }
    }
    if (!targetKey) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }
    this.communities.delete(targetKey);
    for (const [pid, p] of this.proposals.entries()) {
      if (p.communityId === params.communityId) {
        this.proposals.delete(pid);
      }
    }
    for (const b of this.battles.values()) {
      b.communityIds.delete(params.communityId);
    }
    return { deleted: true, communityId: params.communityId, name: targetName };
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
    const c = this.findCommunityById(params.communityId);
    if (!c || c.ownerId !== params.ownerId) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }
    c.proposalMinVotes = params.proposalMinVotes;
    c.challengeWindowHours = params.challengeWindowHours;
    c.disputeBondUsdc = params.disputeBondUsdc;
    if (params.resolutionMinVotes !== undefined) {
      c.resolutionMinVotes = params.resolutionMinVotes;
    }
    if (params.voterBondUsdc !== undefined) {
      c.voterBondUsdc = params.voterBondUsdc;
    }
    return {
      id: c.id,
      platform: c.platform,
      platformCommunityId: c.platformCommunityId,
      name: c.name,
      ownerId: c.ownerId,
      isActive: c.isActive,
      proposalMinVotes: c.proposalMinVotes,
      challengeWindowHours: c.challengeWindowHours,
      disputeBondUsdc: c.disputeBondUsdc,
      resolutionMinVotes: c.resolutionMinVotes,
      voterBondUsdc: c.voterBondUsdc,
      treasuryPubkey: params.treasuryPubkey ?? null,
    };
  }

  async getCommunityRevenue(params: {
    ownerId: string;
    communityId: string;
  }): Promise<CommunityRevenueView> {
    const c = this.findCommunityById(params.communityId);
    if (!c || c.ownerId !== params.ownerId) {
      throw new ProtocolError(404, 'Community not found for this owner');
    }
    const cTrades = this.trades.filter((t) => t.communityId === c.id);
    const vol = cTrades.reduce((s, t) => s + t.amountUsdc, 0);
    const fees = computeTradeFees(vol);
    return {
      communityId: c.id,
      communityName: c.name,
      platform: c.platform,
      totalVolumeUsdc: Math.round(vol * 100) / 100,
      totalTrades: cTrades.length,
      communityFeeBps: DEFAULT_COMMUNITY_FEE_BPS,
      platformFeeBps: DEFAULT_PLATFORM_FEE_BPS,
      communityEarnedUsdc: Math.round(fees.communityFeeUsdc * 100) / 100,
      platformEarnedUsdc: Math.round(fees.platformFeeUsdc * 100) / 100,
      treasuryPubkey: null,
    };
  }

  async adminGetPlatformRevenue(): Promise<PlatformRevenueView> {
    const vol = this.trades.reduce((s, t) => s + t.amountUsdc, 0);
    const totalFees = computeTradeFees(vol);
    return {
      totalVolumeUsdc: Math.round(vol * 100) / 100,
      totalTrades: this.trades.length,
      communityFeeBps: DEFAULT_COMMUNITY_FEE_BPS,
      platformFeeBps: DEFAULT_PLATFORM_FEE_BPS,
      totalPlatformFeesUsdc: Math.round(totalFees.platformFeeUsdc * 100) / 100,
      totalCommunityFeesUsdc: Math.round(totalFees.communityFeeUsdc * 100) / 100,
      byCommunity: [],
    };
  }

  async adminListDisputes(): Promise<MarketSummary[]> {
    return [...this.communityMarkets.values()]
      .filter((m) => m.status === 'disputed')
      .map((m) => this.toCommunityMarketSummary(m));
  }

  async adminRuleDispute(params: {
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary> {
    const commMarket = this.findCommunityMarket(params.marketIdOrShortId);
    if (!commMarket) throw new ProtocolError(404, 'Community market not found');
    if (commMarket.status !== 'disputed') {
      throw new ProtocolError(400, 'Market is not currently disputed');
    }

    const overturned =
      params.ruling === 'cancel' ||
      params.ruling !== commMarket.proposedOutcome;
    if (
      overturned &&
      commMarket.disputedByUserId &&
      commMarket.disputeBondUsdc > 0
    ) {
      const disputer = this.users.get(commMarket.disputedByUserId);
      if (disputer) {
        disputer.balanceUsdc =
          Math.round((disputer.balanceUsdc + commMarket.disputeBondUsdc) * 100) /
          100;
      }
    }

    if (params.ruling === 'cancel') {
      commMarket.status = 'cancelled';
      commMarket.outcome = null;
    } else {
      commMarket.status = 'resolved';
      commMarket.outcome = params.ruling;
      this.creditWinners(commMarket.id, params.ruling);
    }
    this.settleResolutionVotes(commMarket, params.ruling);

    return this.toCommunityMarketSummary(commMarket);
  }

  async getPublicStats() {
    const vol = this.trades.reduce((s, t) => s + t.amountUsdc, 0);
    const totalFees = computeTradeFees(vol);
    const activeGroups = [...this.communities.values()].filter(
      (c) =>
        c.isActive &&
        c.status === 'active' &&
        !c.platformCommunityId.startsWith('dm:'),
    ).length;
    return {
      totalVolumeUsdc: Math.round(vol * 100) / 100,
      totalTrades: this.trades.length,
      activeCommunities: activeGroups,
      totalTraders: this.users.size,
      totalMarkets: this.communityMarkets.size,
      totalBattles: this.battles.size,
      communityFeesEarnedUsdc: Math.round(totalFees.communityFeeUsdc * 100) / 100,
    };
  }
}
