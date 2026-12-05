import type {
  ActorContext,
  ApproveProposalResult,
  BattleView,
  CommunityRevenueView,
  CommunityStatus,
  CommunityView,
  DashboardOwnerView,
  DisputeRuling,
  LeaderboardEntry,
  MarketCategory,
  MarketProposalView,
  MarketSide,
  MarketSummary,
  PlatformRevenueView,
  PositionView,
  SocialPlatform,
  TradeResult,
  UserProfileView,
} from '@social-prediction/core';

export class ProtocolError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly meta?: { retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = 'ProtocolError';
  }
}

export interface ProtocolService {
  getOrCreateProfile(actor: ActorContext): Promise<UserProfileView>;
  claimFaucet(actor: ActorContext): Promise<{
    creditedUsdc: number;
    newBalanceUsdc: number;
    txSignature?: string | null;
    explorerUrl?: string | null;
  }>;
  createLinkCode(actor: ActorContext): Promise<{
    code: string;
    expiresAt: string;
  }>;
  redeemLinkCode(actor: ActorContext, code: string): Promise<UserProfileView>;
  linkExternalWallet(
    actor: ActorContext,
    externalPubkey: string,
  ): Promise<UserProfileView>;
  withdraw(params: {
    actor: ActorContext;
    destinationAddress: string;
    amountUsdc: number;
  }): Promise<{
    amountUsdc: number;
    destinationAddress: string;
    newBalanceUsdc: number;
    txSignature: string;
    explorerUrl?: string | null;
  }>;

  tip(params: {
    actor: ActorContext;
    recipientHandle?: string;
    recipientPlatformUserId?: string;
    amountUsdc: number;
  }): Promise<{
    amountUsdc: number;
    recipientHandle: string;
    recipientDisplayName: string;
    recipientPubkey: string;
    senderNewBalanceUsdc: number;
    recipientNewBalanceUsdc: number;
    txSignature: string;
    explorerUrl?: string | null;
  }>;
  exportPrivateKey(actor: ActorContext): Promise<{
    publicKey: string;
    secretKeyBase58: string;
  }>;

  listMarkets(params: {
    actor: ActorContext;
    category?: MarketCategory;
    filter?: 'trending' | 'live' | 'new' | 'upcoming' | 'curated';
    query?: string;
    limit?: number;
  }): Promise<MarketSummary[]>;

  curateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }): Promise<MarketSummary>;

  uncurateMarket(params: {
    actor: ActorContext;
    jupiterMarketId: string;
  }): Promise<{ removed: boolean; jupiterMarketId: string }>;

  broadcastMarketResult(
    marketIdOrShortId: string,
  ): Promise<{ sent: number; failed: number; targetCount: number }>;

  pollAndBroadcastResolvedCuratedMarkets(): Promise<number>;

  getMarket(marketIdOrShortId: string): Promise<MarketSummary>;

  trade(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    side: MarketSide;
    amountUsdc: number;
  }): Promise<TradeResult>;

  resolveMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    outcome: MarketSide;
  }): Promise<MarketSummary>;

  voteMarketResolution(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    side: MarketSide;
  }): Promise<{
    market: MarketSummary;
    side: MarketSide;
    bondUsdc: number;
    newBalanceUsdc: number;
    explorerUrl?: string | null;
  }>;

  finalizeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }): Promise<MarketSummary>;

  disputeMarket(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    reason: string;
  }): Promise<MarketSummary>;

  ruleDispute(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary>;

  claimWinnings(params: {
    actor: ActorContext;
    marketIdOrShortId: string;
  }): Promise<{
    payoutUsdc: number;
    newBalanceUsdc: number;
    txSignature?: string | null;
    explorerUrl?: string | null;
  }>;

  proposeMarket(params: {
    actor: ActorContext;
    question: string;
    description?: string;
    imageUrl?: string;
    closesInHours: number;
    requiredVotes?: number;
  }): Promise<ApproveProposalResult>;

  listProposals(actor: ActorContext): Promise<MarketProposalView[]>;

  approveProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
  }): Promise<ApproveProposalResult>;

  deleteProposal(params: {
    actor: ActorContext;
    proposalIdOrShortId: string;
    reason: string;
  }): Promise<{ deleted: boolean; proposalShortId: string; broadcastSent: number }>;

  getPortfolio(actor: ActorContext): Promise<{
    profile: UserProfileView;
    positions: PositionView[];
  }>;

  getLeaderboard(params: {
    actor: ActorContext;
    scope: 'community' | 'global';
    limit?: number;
  }): Promise<{ scope: 'community' | 'global'; entries: LeaderboardEntry[] }>;

  createBattle(params: {
    actor: ActorContext;
    title: string;
    description?: string;
    durationDays: number;
    jupiterMarketIds?: string[];
  }): Promise<BattleView>;

  joinBattle(params: {
    actor: ActorContext;
    battleId: string;
  }): Promise<BattleView>;

  listBattles(): Promise<BattleView[]>;
  getBattle(battleId: string): Promise<BattleView>;
  listCommunities(): Promise<CommunityView[]>;

  // Platform Admin Battle Management & Rewards
  adminCreateBattle(params: {
    title: string;
    description?: string;
    durationDays: number;
    prizePoolUsdc: number;
    communityIds: string[];
    jupiterMarketIds?: string[];
    customMarkets?: Array<{ question: string; imageUrl?: string }>;
  }): Promise<BattleView>;

  adminAddCommunityToBattle(params: {
    battleId: string;
    communityId: string;
  }): Promise<BattleView>;

  adminSettleBattle(params: {
    battleId: string;
    winnerCommunityId?: string;
  }): Promise<{
    battle: BattleView;
    rewardedTraders: number;
    perTraderUsdc: number;
    broadcastSent: number;
  }>;

  adminSetCommunityActive(params: {
    communityId: string;
    isActive: boolean;
  }): Promise<CommunityView>;

  adminModerateCommunity(params: {
    communityId: string;
    status: CommunityStatus;
    reason?: string;
  }): Promise<CommunityView>;

  adminListDisputes(): Promise<MarketSummary[]>;

  adminRuleDispute(params: {
    marketIdOrShortId: string;
    ruling: DisputeRuling;
  }): Promise<MarketSummary>;

  // SaaS Community Owner Auth & Group Activation
  registerOwner(params: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<{ owner: DashboardOwnerView; token: string }>;

  loginOwner(params: {
    email: string;
    password: string;
  }): Promise<{ owner: DashboardOwnerView; token: string }>;

  loginOrRegisterTelegramOwner(params: {
    telegramUserId: string;
    handle: string;
    displayName: string;
  }): Promise<{ owner: DashboardOwnerView; token: string }>;

  loginOrRegisterDiscordOwner(params: {
    discordUserId: string;
    username: string;
    displayName: string;
  }): Promise<{ owner: DashboardOwnerView; token: string }>;

  listOwnerCommunities(ownerId: string): Promise<CommunityView[]>;

  createActivationCode(params: {
    ownerId: string;
    platform: SocialPlatform;
  }): Promise<{ code: string; expiresAt: string }>;

  activateCommunity(params: {
    actor: ActorContext;
    code: string;
  }): Promise<{
    activated: boolean;
    communityId: string;
    communityName: string;
  }>;

  setCommunityActive(params: {
    ownerId: string;
    communityId: string;
    isActive: boolean;
  }): Promise<CommunityView>;

  deleteCommunity(params: {
    ownerId: string;
    communityId: string;
  }): Promise<{ deleted: boolean; communityId: string; name: string }>;

  updateCommunitySettings(params: {
    ownerId: string;
    communityId: string;
    proposalMinVotes: number;
    challengeWindowHours: number;
    disputeBondUsdc: number;
    resolutionMinVotes?: number;
    voterBondUsdc?: number;
    treasuryPubkey?: string | null;
  }): Promise<CommunityView>;

  getCommunityRevenue(params: {
    ownerId: string;
    communityId: string;
  }): Promise<CommunityRevenueView>;

  adminGetPlatformRevenue(): Promise<PlatformRevenueView>;

  getPublicStats(): Promise<{
    totalVolumeUsdc: number;
    totalTrades: number;
    activeCommunities: number;
    totalTraders: number;
    totalMarkets: number;
    totalBattles: number;
    communityFeesEarnedUsdc: number;
  }>;
}
