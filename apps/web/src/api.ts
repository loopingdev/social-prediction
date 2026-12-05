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
} from '@social-prediction/core';

const TOKEN_STORAGE_KEY = 'spp_owner_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiRequest<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    details?: string[];
  };
  if (!res.ok) {
    throw new Error(data.error || res.statusText);
  }
  return data as T;
}

export interface OnchainStatus {
  enabled: boolean;
  cluster: 'devnet' | 'mainnet-beta' | 'testnet';
  programId: string | null;
  usdcMint: string | null;
  telegramBotUsername?: string | null;
  discordClientId?: string | null;
  programExplorerUrl: string | null;
  mintExplorerUrl: string | null;
}

export const dashboardApi = {
  getOnchainStatus: () => apiRequest<OnchainStatus>('GET', '/v1/onchain/status'),

  // Auth & Owner Communities
  register: (email: string, password: string, displayName: string) =>
    apiRequest<{ owner: DashboardOwnerView; token: string }>(
      'POST',
      '/v1/auth/register',
      { email, password, displayName },
    ),

  login: (email: string, password: string) =>
    apiRequest<{ owner: DashboardOwnerView; token: string }>(
      'POST',
      '/v1/auth/login',
      { email, password },
    ),

  startTelegramLogin: () =>
    apiRequest<{
      code: string;
      botUsername: string;
      deepLinkUrl: string;
      expiresAt: string;
    }>('POST', '/v1/auth/telegram/start', {}),

  checkTelegramLogin: (code: string) =>
    apiRequest<
      | { status: 'pending' | 'expired' }
      | { status: 'confirmed'; owner: DashboardOwnerView; token: string }
    >('GET', `/v1/auth/telegram/status/${encodeURIComponent(code)}`),

  me: () =>
    apiRequest<{
      owner: DashboardOwnerView;
      communities: CommunityView[];
    }>('GET', '/v1/auth/me'),

  listOwnerCommunities: () =>
    apiRequest<CommunityView[]>('GET', '/v1/owner/communities'),

  createActivationCode: (platform: 'telegram' | 'discord' = 'telegram') =>
    apiRequest<{ code: string; expiresAt: string }>(
      'POST',
      '/v1/owner/communities/activation-code',
      { platform },
    ),

  toggleCommunityActive: (communityId: string, isActive: boolean) =>
    apiRequest<CommunityView>(
      'POST',
      `/v1/owner/communities/${communityId}/toggle`,
      { isActive },
    ),

  deleteCommunity: (communityId: string) =>
    apiRequest<{ deleted: boolean; communityId: string; name: string }>(
      'DELETE',
      `/v1/owner/communities/${communityId}`,
    ),

  updateCommunitySettings: (
    communityId: string,
    settings: {
      proposalMinVotes: number;
      challengeWindowHours: number;
      disputeBondUsdc: number;
      resolutionMinVotes?: number;
      voterBondUsdc?: number;
      treasuryPubkey?: string | null;
    },
  ) =>
    apiRequest<CommunityView>(
      'POST',
      `/v1/owner/communities/${communityId}/settings`,
      settings,
    ),

  getCommunityRevenue: (communityId: string) =>
    apiRequest<CommunityRevenueView>(
      'GET',
      `/v1/owner/communities/${communityId}/revenue`,
    ),

  adminGetPlatformRevenue: () =>
    apiRequest<PlatformRevenueView>('GET', '/v1/admin/revenue'),

  // Markets & Curation
  listMarkets: (
    actor: ActorContext,
    options?: {
      category?: MarketCategory;
      filter?: 'trending' | 'live' | 'new' | 'upcoming' | 'curated';
      query?: string;
      limit?: number;
    },
  ) =>
    apiRequest<MarketSummary[]>('POST', '/v1/markets/list', {
      actor,
      ...options,
    }),

  curateMarket: (actor: ActorContext, jupiterMarketId: string) =>
    apiRequest<MarketSummary>('POST', '/v1/markets/curate', {
      actor,
      jupiterMarketId,
    }),

  uncurateMarket: (actor: ActorContext, jupiterMarketId: string) =>
    apiRequest<{ removed: boolean; jupiterMarketId: string }>(
      'POST',
      '/v1/markets/uncurate',
      { actor, jupiterMarketId },
    ),

  broadcastMarketResult: (marketIdOrShortId: string) =>
    apiRequest<{ sent: number; failed: number; targetCount: number }>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/broadcast`,
      {},
    ),

  // Proposals & Resolution
  proposeMarket: (
    actor: ActorContext,
    question: string,
    closesInHours?: number,
    imageUrl?: string,
  ) =>
    apiRequest<ApproveProposalResult>('POST', '/v1/proposals', {
      actor,
      question,
      ...(closesInHours !== undefined ? { closesInHours } : {}),
      ...(imageUrl?.trim() ? { imageUrl: imageUrl.trim() } : {}),
    }),

  listProposals: (actor: ActorContext) =>
    apiRequest<MarketProposalView[]>('POST', '/v1/proposals/list', { actor }),

  approveProposal: (actor: ActorContext, proposalShortId: string) =>
    apiRequest<ApproveProposalResult>(
      'POST',
      `/v1/proposals/${encodeURIComponent(proposalShortId)}/approve`,
      { actor },
    ),

  deleteProposal: (
    actor: ActorContext,
    proposalShortId: string,
    reason: string,
  ) =>
    apiRequest<{ deleted: boolean; proposalShortId: string; broadcastSent: number }>(
      'POST',
      `/v1/proposals/${encodeURIComponent(proposalShortId)}/delete`,
      { actor, reason },
    ),

  resolveMarket: (
    actor: ActorContext,
    marketShortId: string,
    outcome: MarketSide,
  ) =>
    apiRequest<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketShortId)}/resolve`,
      { actor, outcome },
    ),

  finalizeMarket: (actor: ActorContext, marketShortId: string) =>
    apiRequest<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketShortId)}/finalize`,
      { actor },
    ),

  ruleDispute: (
    actor: ActorContext,
    marketShortId: string,
    ruling: DisputeRuling,
  ) =>
    apiRequest<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketShortId)}/rule`,
      { actor, ruling },
    ),

  // Battles & Leaderboards
  getLeaderboard: (
    actor: ActorContext,
    scope: 'community' | 'global' = 'community',
  ) =>
    apiRequest<{ scope: string; entries: LeaderboardEntry[] }>(
      'POST',
      '/v1/leaderboard',
      { actor, scope },
    ),

  listBattles: () => apiRequest<BattleView[]>('GET', '/v1/battles'),

  joinBattle: (actor: ActorContext, battleId: string) =>
    apiRequest<BattleView>('POST', `/v1/battles/${battleId}/join`, { actor }),

  // Platform Admin
  listAllCommunities: () =>
    apiRequest<CommunityView[]>('GET', '/v1/communities'),

  adminSearchMarkets: (params: {
    query?: string;
    category?: MarketCategory;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.query?.trim()) qs.set('query', params.query.trim());
    if (params.category) qs.set('category', params.category);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<MarketSummary[]>('GET', `/v1/admin/markets${suffix}`);
  },

  adminCreateBattle: (params: {
    title: string;
    description?: string;
    durationDays: number;
    prizePoolUsdc: number;
    communityIds: string[];
    jupiterMarketIds?: string[];
    customMarkets?: Array<{ question: string; imageUrl?: string }>;
  }) => apiRequest<BattleView>('POST', '/v1/admin/battles', params),

  adminAddCommunityToBattle: (battleId: string, communityId: string) =>
    apiRequest<BattleView>(
      'POST',
      `/v1/admin/battles/${battleId}/add-community`,
      { communityId },
    ),

  adminSettleBattle: (battleId: string, winnerCommunityId?: string) =>
    apiRequest<{
      battle: BattleView;
      rewardedTraders: number;
      perTraderUsdc: number;
      broadcastSent: number;
    }>('POST', `/v1/admin/battles/${battleId}/settle`, {
      winnerCommunityId,
    }),

  adminToggleCommunityActive: (communityId: string, isActive: boolean) =>
    apiRequest<CommunityView>(
      'POST',
      `/v1/admin/communities/${communityId}/toggle`,
      { isActive },
    ),

  adminModerateCommunity: (
    communityId: string,
    status: CommunityStatus,
    reason?: string,
  ) =>
    apiRequest<CommunityView>(
      'POST',
      `/v1/admin/communities/${communityId}/moderate`,
      { status, reason },
    ),

  adminListDisputes: () =>
    apiRequest<MarketSummary[]>('GET', '/v1/admin/disputes'),

  adminRuleDispute: (marketShortId: string, ruling: DisputeRuling) =>
    apiRequest<MarketSummary>(
      'POST',
      `/v1/admin/disputes/${encodeURIComponent(marketShortId)}/rule`,
      { ruling },
    ),

  getPublicStats: () => apiRequest<PublicProtocolStats>('GET', '/v1/stats'),
};

export interface PublicProtocolStats {
  totalVolumeUsdc: number;
  totalTrades: number;
  activeCommunities: number;
  totalTraders: number;
  totalMarkets: number;
  totalBattles: number;
  communityFeesEarnedUsdc: number;
}
