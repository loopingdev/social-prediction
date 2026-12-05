import type {
  ActorContext,
  ApproveProposalResult,
  BattleView,
  DisputeRuling,
  LeaderboardEntry,
  MarketCategory,
  MarketProposalView,
  MarketSide,
  MarketSummary,
  PositionView,
  TradeResult,
  UserProfileView,
} from './types.js';

export class ProtocolApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ProtocolApiError';
  }
}

export class ProtocolApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string | { message?: string; code?: string };
      message?: string;
      details?: string[];
      retryAfterSeconds?: number;
    };

    if (!res.ok) {
      const errMsg =
        typeof data.error === 'string'
          ? data.error
          : data.error && typeof data.error === 'object'
            ? data.error.message || data.error.code || JSON.stringify(data.error)
            : data.message || res.statusText || `HTTP ${res.status}`;
      const detail = data.details?.length ? ` (${data.details.join('; ')})` : '';
      throw new ProtocolApiError(
        res.status,
        `${errMsg}${detail}`,
        typeof data.retryAfterSeconds === 'number'
          ? data.retryAfterSeconds
          : undefined,
      );
    }

    return data as T;
  }

  getProfile(actor: ActorContext) {
    return this.request<UserProfileView>('POST', '/v1/identity/profile', {
      actor,
    });
  }

  claimFaucet(actor: ActorContext) {
    return this.request<{
      creditedUsdc: number;
      newBalanceUsdc: number;
      txSignature?: string | null;
      explorerUrl?: string | null;
    }>('POST', '/v1/identity/faucet', { actor });
  }

  linkAccount(actor: ActorContext, code?: string) {
    return this.request<
      | { linked: false; code: string; expiresAt: string }
      | { linked: true; profile: UserProfileView }
    >('POST', '/v1/identity/link', { actor, code });
  }

  linkExternalWallet(actor: ActorContext, externalPubkey: string) {
    return this.request<UserProfileView>('POST', '/v1/identity/wallet', {
      actor,
      externalPubkey,
    });
  }

  withdraw(
    actor: ActorContext,
    destinationAddress: string,
    amountUsdc: number,
  ) {
    return this.request<{
      amountUsdc: number;
      destinationAddress: string;
      newBalanceUsdc: number;
      txSignature: string;
      explorerUrl?: string | null;
    }>('POST', '/v1/identity/withdraw', {
      actor,
      destinationAddress,
      amountUsdc,
    });
  }

  tip(
    actor: ActorContext,
    params: {
      recipientHandle?: string;
      recipientPlatformUserId?: string;
      amountUsdc: number;
    },
  ) {
    return this.request<{
      amountUsdc: number;
      recipientHandle: string;
      recipientDisplayName: string;
      recipientPubkey: string;
      senderNewBalanceUsdc: number;
      recipientNewBalanceUsdc: number;
      txSignature: string;
      explorerUrl?: string | null;
    }>('POST', '/v1/identity/tip', {
      actor,
      ...params,
    });
  }

  exportPrivateKey(actor: ActorContext) {
    return this.request<{ publicKey: string; secretKeyBase58: string }>(
      'POST',
      '/v1/identity/export-key',
      { actor },
    );
  }

  listMarkets(
    actor: ActorContext,
    options?: {
      category?: MarketCategory;
      filter?: 'trending' | 'live' | 'new' | 'upcoming' | 'curated';
      query?: string;
      limit?: number;
    },
  ) {
    return this.request<MarketSummary[]>('POST', '/v1/markets/list', {
      actor,
      ...options,
    });
  }

  curateMarket(actor: ActorContext, jupiterMarketId: string) {
    return this.request<MarketSummary>('POST', '/v1/markets/curate', {
      actor,
      jupiterMarketId,
    });
  }

  uncurateMarket(actor: ActorContext, jupiterMarketId: string) {
    return this.request<{ removed: boolean; jupiterMarketId: string }>(
      'POST',
      '/v1/markets/uncurate',
      { actor, jupiterMarketId },
    );
  }

  activateCommunity(actor: ActorContext, code: string) {
    return this.request<{
      activated: boolean;
      communityId: string;
      communityName: string;
    }>('POST', '/v1/communities/activate', { actor, code });
  }

  confirmTelegramLogin(params: {
    code: string;
    telegramUserId: string;
    handle: string;
    displayName: string;
  }) {
    return this.request<{ confirmed: boolean; displayName: string }>(
      'POST',
      '/v1/auth/telegram/confirm',
      params,
    );
  }

  getMarket(idOrShortId: string) {
    return this.request<MarketSummary>(
      'GET',
      `/v1/markets/${encodeURIComponent(idOrShortId)}`,
    );
  }

  trade(
    actor: ActorContext,
    marketIdOrShortId: string,
    side: MarketSide,
    amountUsdc: number,
  ) {
    return this.request<TradeResult>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/trade`,
      { actor, side, amountUsdc },
    );
  }

  resolveMarket(
    actor: ActorContext,
    marketIdOrShortId: string,
    outcome: MarketSide,
  ) {
    return this.request<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/resolve`,
      { actor, outcome },
    );
  }

  voteResolution(
    actor: ActorContext,
    marketIdOrShortId: string,
    side: MarketSide,
  ) {
    return this.request<{
      market: MarketSummary;
      side: MarketSide;
      bondUsdc: number;
      newBalanceUsdc: number;
      explorerUrl?: string | null;
    }>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/vote-resolution`,
      { actor, side },
    );
  }

  finalizeMarket(actor: ActorContext, marketIdOrShortId: string) {
    return this.request<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/finalize`,
      { actor },
    );
  }

  disputeMarket(
    actor: ActorContext,
    marketIdOrShortId: string,
    reason: string,
  ) {
    return this.request<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/dispute`,
      { actor, reason },
    );
  }

  ruleDispute(
    actor: ActorContext,
    marketIdOrShortId: string,
    ruling: DisputeRuling,
  ) {
    return this.request<MarketSummary>(
      'POST',
      `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/rule`,
      { actor, ruling },
    );
  }

  claimWinnings(actor: ActorContext, marketIdOrShortId: string) {
    return this.request<{
      payoutUsdc: number;
      newBalanceUsdc: number;
      txSignature?: string | null;
      explorerUrl?: string | null;
    }>('POST', `/v1/markets/${encodeURIComponent(marketIdOrShortId)}/claim`, {
      actor,
    });
  }

  // Community 10-Vote Market Proposals
  proposeMarket(params: {
    actor: ActorContext;
    question: string;
    description?: string;
    imageUrl?: string;
    closesInHours?: number;
    requiredVotes?: number;
  }) {
    return this.request<ApproveProposalResult>('POST', '/v1/proposals', params);
  }

  listProposals(actor: ActorContext) {
    return this.request<MarketProposalView[]>('POST', '/v1/proposals/list', {
      actor,
    });
  }

  approveProposal(actor: ActorContext, proposalIdOrShortId: string) {
    return this.request<ApproveProposalResult>(
      'POST',
      `/v1/proposals/${encodeURIComponent(proposalIdOrShortId)}/approve`,
      { actor },
    );
  }

  getPortfolio(actor: ActorContext) {
    return this.request<{
      profile: UserProfileView;
      positions: PositionView[];
    }>('POST', '/v1/portfolio', { actor });
  }

  getLeaderboard(actor: ActorContext, scope: 'community' | 'global' = 'community') {
    return this.request<{
      scope: 'community' | 'global';
      entries: LeaderboardEntry[];
    }>('POST', '/v1/leaderboard', { actor, scope });
  }

  listBattles() {
    return this.request<BattleView[]>('GET', '/v1/battles');
  }

  createBattle(params: {
    actor: ActorContext;
    title: string;
    description?: string;
    durationDays?: number;
    jupiterMarketIds?: string[];
  }) {
    return this.request<BattleView>('POST', '/v1/battles', params);
  }

  joinBattle(actor: ActorContext, battleId: string) {
    return this.request<BattleView>('POST', `/v1/battles/${battleId}/join`, {
      actor,
    });
  }
}
