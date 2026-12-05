export type SocialPlatform = 'telegram' | 'discord' | 'slack' | 'whatsapp' | 'x';

export type MarketSource = 'jupiter' | 'community';

export type MarketCategory =
  | 'crypto'
  | 'sports'
  | 'politics'
  | 'economics'
  | 'tech'
  | 'culture'
  | 'esports'
  | 'community';

export type MarketSide = 'yes' | 'no';
export type MarketStatus =
  | 'open'
  | 'proposed'
  | 'disputed'
  | 'resolved'
  | 'cancelled';
export type DisputeRuling = 'yes' | 'no' | 'cancel';
export type ProposalStatus = 'pending' | 'approved' | 'expired';
export type CommunityRole = 'admin' | 'trusted' | 'member';
export type BattleStatus = 'upcoming' | 'active' | 'completed';

export const DEFAULT_PROPOSAL_QUORUM = 10;
export const DEFAULT_CHALLENGE_WINDOW_HOURS = 6;
export const DEFAULT_DISPUTE_BOND_USDC = 25;
export const DEFAULT_RESOLUTION_QUORUM = 3;
export const DEFAULT_VOTER_BOND_USDC = 25;
export const VOTER_SLASH_RATIO = 0.5;

/**
 * Standardized actor context sent by every social adapter.
 */
export interface ActorContext {
  platform: SocialPlatform;
  platformUserId: string;
  handle: string;
  displayName?: string;
  platformCommunityId?: string;
  communityName?: string;
  isCommunityAdmin?: boolean;
}

export interface MarketOdds {
  yesProbability: number; // 0..1
  noProbability: number; // 0..1
  yesPercent: number; // 0..100
  noPercent: number; // 0..100
}

/**
 * Unified market representation for both Curated Jupiter Markets
 * and 10-Vote Community-Approved Markets.
 */
export interface MarketSummary {
  id: string;
  shortId: string;
  eventTitle: string;
  category: MarketCategory;
  question: string;
  description: string | null;
  yesPrice: number; // 0.01..0.99 USD
  noPrice: number; // 0.01..0.99 USD
  yesLabel?: string; // e.g. "Chiefs" for H2H sports, defaults to "YES"
  noLabel?: string; // e.g. "Rams" for H2H sports, defaults to "NO"
  counterpartMarketId?: string | null; // Side B marketId on Jupiter H2H pairs
  odds: MarketOdds;
  totalVolume: number;
  traderCount: number;
  status: MarketStatus;
  outcome: MarketSide | null;
  proposedOutcome?: MarketSide | null;
  challengeEndsAt?: string | null;
  disputeReason?: string | null;
  resolutionYesVotes?: number;
  resolutionNoVotes?: number;
  resolutionRequiredVotes?: number;
  voterBondUsdc?: number;
  voterRewardPoolUsdc?: number;
  closesAt: string;
  source: MarketSource;
  imageUrl?: string | null;
  communityId?: string | null;
  communityName?: string | null;
  curated?: boolean;
  onchainPubkey?: string | null;
  explorerUrl?: string | null;
}

export interface MarketProposalView {
  id: string;
  shortId: string;
  communityId: string;
  communityName: string;
  proposerUserId: string;
  proposerName: string;
  question: string;
  description: string | null;
  imageUrl?: string | null;
  approvalCount: number;
  requiredVotes: number;
  status: ProposalStatus;
  graduatedMarketId: string | null;
  graduatedMarketShortId: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface ApproveProposalResult {
  proposal: MarketProposalView;
  graduated: boolean;
  market: MarketSummary | null;
}

export interface TradeResult {
  tradeId: string;
  market: MarketSummary;
  side: MarketSide;
  amountUsdc: number;
  sharesOut: number;
  effectivePrice: number;
  txSignature: string;
  explorerUrl: string | null;
  newBalanceUsdc: number;
}

export interface UserProfileView {
  userId: string;
  displayName: string;
  managedPubkey: string;
  externalPubkey: string | null;
  balanceUsdc: number;
  totalTrades: number;
  winCount: number;
  accuracyPercent: number;
  linkedAccounts: Array<{
    platform: SocialPlatform;
    handle: string;
  }>;
}

export interface PositionView {
  positionId: string;
  marketId: string;
  marketShortId: string;
  question: string;
  status: MarketStatus;
  outcome: MarketSide | null;
  side: MarketSide;
  shares: number;
  costBasis: number;
  currentOdds: number;
  estimatedValue: number;
  claimablePayout: number;
  claimed: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  totalTrades: number;
  winCount: number;
  accuracyPercent: number;
  totalVolume: number;
}

export interface DashboardOwnerView {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin?: boolean;
}

export type CommunityStatus = 'active' | 'paused' | 'suspended' | 'banned';

export interface CommunityView {
  id: string;
  platform: SocialPlatform;
  platformCommunityId: string;
  name: string;
  ownerId?: string | null;
  isActive?: boolean;
  status?: CommunityStatus;
  moderationReason?: string | null;
  proposalMinVotes?: number;
  challengeWindowHours?: number;
  disputeBondUsdc?: number;
  resolutionMinVotes?: number;
  voterBondUsdc?: number;
  treasuryPubkey?: string | null;
  earnedFeesUsdc?: number;
}

export interface CommunityRevenueView {
  communityId: string;
  communityName: string;
  platform: SocialPlatform;
  totalVolumeUsdc: number;
  totalTrades: number;
  communityFeeBps: number;
  platformFeeBps: number;
  communityEarnedUsdc: number;
  platformEarnedUsdc: number;
  treasuryPubkey: string | null;
}

export interface PlatformRevenueView {
  totalVolumeUsdc: number;
  totalTrades: number;
  communityFeeBps: number;
  platformFeeBps: number;
  totalPlatformFeesUsdc: number;
  totalCommunityFeesUsdc: number;
  byCommunity: Array<{
    communityId: string;
    communityName: string;
    platform: SocialPlatform;
    volumeUsdc: number;
    trades: number;
    communityFeesUsdc: number;
    platformFeesUsdc: number;
  }>;
}

export interface BattleStanding {
  rank: number;
  communityId: string;
  communityName: string;
  platform: SocialPlatform;
  accuracyPercent: number;
  totalVolume: number;
  activeTraders: number;
  winningShares: number;
  totalResolvedShares: number;
}

export interface BattleMarketRef {
  id: string;
  shortId: string;
  question: string;
  status: MarketStatus;
}

export interface BattleView {
  id: string;
  title: string;
  description: string | null;
  status: BattleStatus;
  startsAt: string;
  endsAt: string;
  prizePoolUsdc: number;
  winnerCommunityId: string | null;
  winnerCommunityName: string | null;
  rewardDistributedAt: string | null;
  marketCount: number;
  markets?: BattleMarketRef[];
  winCriteria?: string;
  standings: BattleStanding[];
  explorerUrl?: string | null;
  broadcastSent?: number;
}
