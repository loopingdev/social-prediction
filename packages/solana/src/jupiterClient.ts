import { randomBytes } from 'node:crypto';
import type { MarketCategory, MarketSide, MarketSummary } from '@social-prediction/core';
import { VersionedTransaction } from '@solana/web3.js';
import { decryptManagedWallet } from './walletVault.js';

export type ExecutionMode = 'jupiter' | 'simulated';

export const USDC_MAINNET_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export interface JupiterClientConfig {
  mode: ExecutionMode;
  apiBaseUrl: string;
  apiKey?: string;
  depositMint?: string;
  encryptionKeyHex: string;
}

export interface JupiterTradeExecution {
  sharesOut: number;
  effectivePrice: number;
  txSignature: string;
  explorerUrl: string | null;
}

interface RawJupiterMarket {
  marketId?: string;
  id?: string;
  eventId?: string;
  category?: string;
  isTeamMarket?: boolean;
  question?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  rulesPrimary?: string;
  yesPrice?: number;
  noPrice?: number;
  yesBid?: number;
  yesAsk?: number;
  pricing?: {
    buyYesPriceUsd?: number;
    buyNoPriceUsd?: number;
    sellYesPriceUsd?: number;
    sellNoPriceUsd?: number;
    volume?: number;
  };
  volume?: number;
  volumeUsd?: number;
  imageUrl?: string;
  metadata?: {
    title?: string;
    subtitle?: string;
    imageUrl?: string;
    closeTime?: string | number;
  };
  status?: string;
  result?: string | null;
  outcome?: string | null;
  closeTime?: string | number;
  closesAt?: string | number;
  endDate?: string;
}

interface RawJupiterEvent {
  eventId?: string;
  id?: string;
  title?: string;
  category?: string;
  subtitle?: string;
  metadata?: {
    title?: string;
    subtitle?: string;
    imageUrl?: string;
    closeTime?: string | number;
  };
  markets?: RawJupiterMarket[];
}

/**
 * Fallback Jupiter-shaped markets used when JUPITER_API_KEY is not configured
 * or during offline automated tests.
 */
const FALLBACK_JUPITER_MARKETS: MarketSummary[] = [
  {
    id: 'jup-sol-200',
    shortId: 'SOL200',
    eventTitle: 'Solana Price Milestones',
    category: 'crypto',
    question: 'Will SOL reach $200 before the end of the month?',
    description: 'Jupiter Prediction Market (fallback snapshot — set JUPITER_API_KEY for live feed).',
    yesPrice: 0.62,
    noPrice: 0.38,
    odds: {
      yesProbability: 0.62,
      noProbability: 0.38,
      yesPercent: 62,
      noPercent: 38,
    },
    totalVolume: 124500,
    traderCount: 248,
    status: 'open',
    outcome: null,
    closesAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    source: 'jupiter',
  },
  {
    id: 'jup-btc-100k',
    shortId: 'BTC100K',
    eventTitle: 'Bitcoin Weekly Close',
    category: 'crypto',
    question: 'Will BTC close above $100,000 on Friday?',
    description: 'Jupiter Prediction Market (fallback snapshot — set JUPITER_API_KEY for live feed).',
    yesPrice: 0.54,
    noPrice: 0.46,
    odds: {
      yesProbability: 0.54,
      noProbability: 0.46,
      yesPercent: 54,
      noPercent: 46,
    },
    totalVolume: 382000,
    traderCount: 612,
    status: 'open',
    outcome: null,
    closesAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    source: 'jupiter',
  },
  {
    id: 'jup-fed-cut',
    shortId: 'FEDCUT',
    eventTitle: 'FOMC Rate Decision',
    category: 'economics',
    question: 'Will the Federal Reserve cut interest rates at the next FOMC meeting?',
    description: 'Jupiter Prediction Market (fallback snapshot — set JUPITER_API_KEY for live feed).',
    yesPrice: 0.41,
    noPrice: 0.59,
    odds: {
      yesProbability: 0.41,
      noProbability: 0.59,
      yesPercent: 41,
      noPercent: 59,
    },
    totalVolume: 910400,
    traderCount: 1420,
    status: 'open',
    outcome: null,
    closesAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    source: 'jupiter',
  },
];

function normalizePrice(raw: number | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  // Jupiter pricing may come in micro-USD (e.g. 620000 = $0.62) or 0..1 float
  const normalized = raw > 1 ? raw / 1_000_000 : raw;
  return Math.min(0.99, Math.max(0.01, Math.round(normalized * 1000) / 1000));
}

function makeShortId(marketId: string): string {
  const cleaned = marketId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleaned.length <= 10) return cleaned || 'JUPMKT';
  return cleaned.slice(-8);
}

function parseClosesAt(raw?: string | number): string {
  if (!raw) {
    return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (typeof raw === 'number') {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    : d.toISOString();
}

function buildClearQuestion(
  raw: RawJupiterMarket,
  eventTitle: string,
): string {
  const directQ = raw.question?.trim();
  if (directQ && (directQ.endsWith('?') || directQ.length >= 24)) {
    return directQ;
  }

  const rawTitle = (raw.metadata?.title || raw.title || '').trim();
  const cleanEvent = eventTitle.trim();

  if (rawTitle && rawTitle.endsWith('?')) {
    return rawTitle;
  }

  if (!rawTitle || rawTitle.toLowerCase() === cleanEvent.toLowerCase()) {
    return cleanEvent || 'Prediction Market';
  }

  if (
    !cleanEvent ||
    cleanEvent === 'Jupiter Event' ||
    cleanEvent === 'Jupiter Market'
  ) {
    return raw.isTeamMarket ? `Will ${rawTitle} win?` : rawTitle;
  }

  if (raw.isTeamMarket) {
    return `Will ${rawTitle} win — ${cleanEvent}?`;
  }

  if (cleanEvent.endsWith('?')) {
    return `${cleanEvent} (${rawTitle})`;
  }

  return `${cleanEvent}: ${rawTitle}?`;
}

function mapRawMarket(
  raw: RawJupiterMarket,
  eventTitle: string,
  category: MarketCategory,
  eventImageUrl?: string | null,
): MarketSummary | null {
  const id = raw.marketId || raw.id;
  if (!id) return null;

  const yesPrice =
    normalizePrice(raw.pricing?.buyYesPriceUsd) ??
    normalizePrice(raw.yesPrice) ??
    normalizePrice(raw.yesAsk) ??
    0.5;
  const noPrice =
    normalizePrice(raw.pricing?.buyNoPriceUsd) ??
    normalizePrice(raw.noPrice) ??
    Math.round((1 - yesPrice) * 1000) / 1000;

  const yesPercent = Math.round(yesPrice * 1000) / 10;
  const noPercent = Math.round((100 - yesPercent) * 10) / 10;

  const rawStatus = (raw.status || 'open').toLowerCase();
  const status: MarketSummary['status'] =
    rawStatus === 'closed' || rawStatus === 'resolved' || rawStatus === 'settled'
      ? 'resolved'
      : rawStatus === 'cancelled'
        ? 'cancelled'
        : 'open';

  const rawOutcome = (raw.result || raw.outcome || '').toLowerCase();
  const outcome: MarketSide | null =
    rawOutcome === 'yes' ? 'yes' : rawOutcome === 'no' ? 'no' : null;

  const volume = Number(raw.pricing?.volume ?? raw.volumeUsd ?? raw.volume ?? 0);

  return {
    id,
    shortId: makeShortId(id),
    eventTitle,
    category: ((raw.category?.toLowerCase() as MarketCategory | undefined) || category),
    question: buildClearQuestion(raw, eventTitle),
    description:
      raw.description ||
      raw.metadata?.subtitle ||
      raw.subtitle ||
      raw.rulesPrimary ||
      null,
    yesPrice,
    noPrice,
    yesLabel: 'YES',
    noLabel: 'NO',
    counterpartMarketId: null,
    odds: {
      yesProbability: yesPrice,
      noProbability: noPrice,
      yesPercent,
      noPercent,
    },
    totalVolume: Math.round(volume * 100) / 100,
    traderCount: 0,
    status,
    outcome,
    closesAt: parseClosesAt(
      raw.closeTime ?? raw.metadata?.closeTime ?? raw.closesAt ?? raw.endDate,
    ),
    source: 'jupiter',
    imageUrl: raw.metadata?.imageUrl || raw.imageUrl || eventImageUrl || null,
  };
}

/**
 * Pairs Jupiter head-to-head 2-team sports/match markets (`<base>-0` and `<base>-1`
 * where each side is its own YES-only contract with buyNoPriceUsd = 0) into a single
 * 2-team Match card showing Team A vs Team B with live odds for both teams.
 */
function mapEventMarkets(
  evt: RawJupiterEvent,
  fallbackCategory: MarketCategory,
  maxPerEvent?: number,
): MarketSummary[] {
  const cat = (evt.category?.toLowerCase() || fallbackCategory) as MarketCategory;
  const evtTitle = evt.metadata?.title || evt.title || 'Jupiter Event';
  const evtImg = evt.metadata?.imageUrl || null;
  const rawList = evt.markets ?? [];

  const results: MarketSummary[] = [];
  const consumed = new Set<number>();

  for (let i = 0; i < rawList.length; i++) {
    if (consumed.has(i)) continue;
    const rawA = rawList[i];
    const idA = rawA.marketId || rawA.id || '';

    // Detect H2H pair: "<base>-0" paired with "<base>-1"
    if (idA.endsWith('-0')) {
      const base = idA.slice(0, -2);
      const j = rawList.findIndex(
        (m, idx) =>
          idx !== i && !consumed.has(idx) && (m.marketId || m.id) === `${base}-1`,
      );
      if (j !== -1) {
        consumed.add(i);
        consumed.add(j);
        const rawB = rawList[j];
        const teamA = rawA.metadata?.title || rawA.title || rawA.question || 'Team A';
        const teamB = rawB.metadata?.title || rawB.title || rawB.question || 'Team B';
        const priceA =
          normalizePrice(rawA.pricing?.buyYesPriceUsd) ??
          normalizePrice(rawA.yesPrice) ??
          0.5;
        const priceB =
          normalizePrice(rawB.pricing?.buyYesPriceUsd) ??
          normalizePrice(rawB.yesPrice) ??
          Math.round((1 - priceA) * 1000) / 1000;
        const sum = priceA + priceB;
        const yesProb = sum > 0 ? priceA / sum : 0.5;
        const noProb = 1 - yesProb;
        const yesPercent = Math.round(yesProb * 1000) / 10;
        const noPercent = Math.round((100 - yesPercent) * 10) / 10;

        const volA = Number(rawA.pricing?.volume ?? rawA.volumeUsd ?? rawA.volume ?? 0);
        const volB = Number(rawB.pricing?.volume ?? rawB.volumeUsd ?? rawB.volume ?? 0);

        const rawStatus = (rawA.status || 'open').toLowerCase();
        const status: MarketSummary['status'] =
          rawStatus === 'closed' || rawStatus === 'resolved' || rawStatus === 'settled'
            ? 'resolved'
            : rawStatus === 'cancelled'
              ? 'cancelled'
              : 'open';

        const hasVs = evtTitle.toLowerCase().includes('vs');
        const cleanEvt = evtTitle.replace(/\?+$/, '').trim();
        const question = hasVs
          ? `Who will win: ${cleanEvt}?`
          : cleanEvt && cleanEvt !== 'Jupiter Event'
            ? `Who will win: ${teamA} vs ${teamB} (${cleanEvt})?`
            : `Who will win: ${teamA} vs ${teamB}?`;

        results.push({
          id: idA,
          shortId: makeShortId(idA),
          eventTitle: evtTitle,
          category: cat,
          question,
          description: rawA.description || evt.metadata?.subtitle || null,
          yesPrice: priceA,
          noPrice: priceB,
          yesLabel: teamA,
          noLabel: teamB,
          counterpartMarketId: rawB.marketId || rawB.id || null,
          odds: {
            yesProbability: Math.round(yesProb * 1000) / 1000,
            noProbability: Math.round(noProb * 1000) / 1000,
            yesPercent,
            noPercent,
          },
          totalVolume: Math.round((volA + volB) * 100) / 100,
          traderCount: 0,
          status,
          outcome:
            (rawA.result || rawA.outcome || '').toLowerCase() === 'yes'
              ? 'yes'
              : (rawB.result || rawB.outcome || '').toLowerCase() === 'yes'
                ? 'no'
                : null,
          closesAt: parseClosesAt(
            rawA.closeTime ??
              rawA.metadata?.closeTime ??
              evt.metadata?.closeTime ??
              rawA.closesAt ??
              rawA.endDate,
          ),
          source: 'jupiter',
          imageUrl: rawA.metadata?.imageUrl || rawA.imageUrl || evtImg,
        });
        if (maxPerEvent && results.length >= maxPerEvent) break;
        continue;
      }
    }

    consumed.add(i);
    const mapped = mapRawMarket(rawA, evtTitle, cat, evtImg);
    if (mapped) {
      results.push(mapped);
      if (maxPerEvent && results.length >= maxPerEvent) break;
    }
  }

  return results;
}

export class JupiterPredictionClient {
  private readonly cache = new Map<string, MarketSummary>();

  constructor(private readonly config: JupiterClientConfig) {
    if (!config.apiKey && (process.env.VITEST || process.env.NODE_ENV === 'test')) {
      for (const m of FALLBACK_JUPITER_MARKETS) {
        this.cache.set(m.id, m);
      }
    }
  }

  get mode(): ExecutionMode {
    return this.config.mode;
  }

  private get headers(): Record<string, string> {
    const h: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.config.apiKey) {
      h['x-api-key'] = this.config.apiKey;
    }
    return h;
  }

  /**
   * Fetch live trending/category prediction markets from Jupiter Prediction API.
   * Falls back to cached snapshot if JUPITER_API_KEY is unset or Jupiter API is unreachable.
   */
  async listMarkets(params?: {
    category?: MarketCategory;
    filter?: 'trending' | 'live' | 'new' | 'upcoming';
    limit?: number;
  }): Promise<MarketSummary[]> {
    const limit = params?.limit ?? 10;

    if (!this.config.apiKey) {
      const list = [...this.cache.values()].filter(
        (m) => !params?.category || m.category === params.category,
      );
      return list.slice(0, limit);
    }

    try {
      const url = new URL(`${this.config.apiBaseUrl.replace(/\/$/, '')}/events`);
      if (params?.category) url.searchParams.set('category', params.category);
      url.searchParams.set('filter', params?.filter ?? 'trending');
      url.searchParams.set('includeMarkets', 'true');

      const res = await fetch(url.toString(), { headers: this.headers });
      if (!res.ok) {
        throw new Error(`Jupiter API ${res.status}: ${res.statusText}`);
      }

      const payload = (await res.json()) as
        | RawJupiterEvent[]
        | { data?: RawJupiterEvent[]; events?: RawJupiterEvent[] };

      const events = Array.isArray(payload)
        ? payload
        : payload.data ?? payload.events ?? [];

      const markets: MarketSummary[] = [];
      for (const evt of events) {
        const mappedList = mapEventMarkets(evt, params?.category || 'crypto', 1);
        for (const mapped of mappedList) {
          this.cache.set(mapped.id, mapped);
          markets.push(mapped);
        }
      }

      return markets.slice(0, limit);
    } catch {
      const list = [...this.cache.values()].filter(
        (m) => !params?.category || m.category === params.category,
      );
      return list.slice(0, limit);
    }
  }

  /**
   * Search Jupiter prediction markets by keyword.
   */
  async searchMarkets(query: string, limit = 8): Promise<MarketSummary[]> {
    const q = query.trim().toLowerCase();
    if (!q) return this.listMarkets({ limit });

    if (this.config.apiKey) {
      try {
        const url = new URL(
          `${this.config.apiBaseUrl.replace(/\/$/, '')}/events/search`,
        );
        url.searchParams.set('query', query.trim());
        url.searchParams.set('includeMarkets', 'true');

        const res = await fetch(url.toString(), { headers: this.headers });
        if (res.ok) {
          const payload = (await res.json()) as
            | RawJupiterEvent[]
            | { data?: RawJupiterEvent[]; events?: RawJupiterEvent[] };
          const events = Array.isArray(payload)
            ? payload
            : payload.data ?? payload.events ?? [];

          const found: MarketSummary[] = [];
          for (const evt of events) {
            const mappedList = mapEventMarkets(evt, 'crypto');
            for (const mapped of mappedList) {
              this.cache.set(mapped.id, mapped);
              found.push(mapped);
            }
          }
          if (found.length > 0) return found.slice(0, limit);
        }
      } catch {
        // Fallback to local cache filter
      }
    }

    return [...this.cache.values()]
      .filter(
        (m) =>
          m.question.toLowerCase().includes(q) ||
          m.eventTitle.toLowerCase().includes(q) ||
          m.shortId.toLowerCase().includes(q),
      )
      .slice(0, limit);
  }

  /**
   * Look up a single Jupiter market by full marketId or shortId.
   */
  async getMarket(idOrShortId: string): Promise<MarketSummary | null> {
    const trimmed = idOrShortId.trim();
    const direct = this.cache.get(trimmed);
    if (direct) return direct;

    const upper = trimmed.toUpperCase();
    for (const m of this.cache.values()) {
      if (m.shortId.toUpperCase() === upper || m.id.toUpperCase() === upper) {
        return m;
      }
    }

    if (this.config.apiKey) {
      try {
        const url = `${this.config.apiBaseUrl.replace(/\/$/, '')}/markets/${encodeURIComponent(trimmed)}`;
        const res = await fetch(url, { headers: this.headers });
        if (res.ok) {
          const raw = (await res.json()) as RawJupiterMarket;
          // Hydrate from parent event so curated markets keep real category, full event title, and H2H team pairing
          if (raw.eventId) {
            try {
              const evtUrl = `${this.config.apiBaseUrl.replace(/\/$/, '')}/events/${encodeURIComponent(raw.eventId)}?includeMarkets=true`;
              const evtRes = await fetch(evtUrl, { headers: this.headers });
              if (evtRes.ok) {
                const evt = (await evtRes.json()) as RawJupiterEvent;
                const mappedList = mapEventMarkets(evt, 'crypto');
                let matched: MarketSummary | null = null;
                for (const m of mappedList) {
                  this.cache.set(m.id, m);
                  if (
                    m.id === raw.marketId ||
                    m.id === trimmed ||
                    m.counterpartMarketId === raw.marketId ||
                    m.shortId.toUpperCase() === upper
                  ) {
                    matched = m;
                  }
                }
                if (matched) return matched;
              }
            } catch {
              // Fall through to single-market mapping if event endpoint fails
            }
          }

          const mapped = mapRawMarket(
            raw,
            raw.title || 'Jupiter Market',
            (raw.category?.toLowerCase() as MarketCategory) || 'crypto',
          );
          if (mapped) {
            this.cache.set(mapped.id, mapped);
            return mapped;
          }
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  /**
   * Execute a YES/NO buy order on a Jupiter prediction market.
   * - `jupiter` mode: calls POST /orders, signs VersionedTransaction with managed wallet, posts to POST /execute.
   * - `simulated` mode: fills at current live Jupiter market price for paper-trading / battles.
   */
  async executeOrder(params: {
    traderEncryptedKey: string;
    market: MarketSummary;
    side: MarketSide;
    amountUsdc: number;
  }): Promise<JupiterTradeExecution> {
    const price =
      params.side === 'yes' ? params.market.yesPrice : params.market.noPrice;
    const sharesOut = Math.round((params.amountUsdc / price) * 1000) / 1000;

    if (this.config.mode === 'simulated' || !this.config.apiKey) {
      const txSignature = `sim_jup_${randomBytes(16).toString('hex')}`;
      return {
        sharesOut,
        effectivePrice: price,
        txSignature,
        explorerUrl: null,
      };
    }

    const signer = decryptManagedWallet(
      params.traderEncryptedKey,
      this.config.encryptionKeyHex,
    );

    const targetMarketId =
      params.side === 'no' && params.market.counterpartMarketId
        ? params.market.counterpartMarketId
        : params.market.id;
    const isYes =
      params.side === 'no' && params.market.counterpartMarketId
        ? true
        : params.side === 'yes';

    const depositAmount = String(Math.round(params.amountUsdc * 1_000_000));
    const orderRes = await fetch(
      `${this.config.apiBaseUrl.replace(/\/$/, '')}/orders`,
      {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({
          ownerPubkey: signer.publicKey.toBase58(),
          marketId: targetMarketId,
          isYes,
          isBuy: true,
          depositAmount,
          depositMint: this.config.depositMint || USDC_MAINNET_MINT,
        }),
      },
    );

    if (!orderRes.ok) {
      const errText = await orderRes.text();
      throw new Error(`Jupiter order build failed (${orderRes.status}): ${errText}`);
    }

    const buildData = (await orderRes.json()) as {
      transaction: string;
      execution?: { context?: string };
      order?: { contracts?: number };
    };

    const tx = VersionedTransaction.deserialize(
      Buffer.from(buildData.transaction, 'base64'),
    );
    tx.sign([signer]);

    const execRes = await fetch(
      `${this.config.apiBaseUrl.replace(/\/$/, '')}/execute`,
      {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({
          signedTransaction: Buffer.from(tx.serialize()).toString('base64'),
          context: buildData.execution?.context,
        }),
      },
    );

    const execData = (await execRes.json()) as {
      status?: string;
      signature?: string;
      error?: unknown;
    };

    if (!execRes.ok || execData.status !== 'Success' || !execData.signature) {
      throw new Error(
        `Jupiter execute failed: ${JSON.stringify(execData.error || execData)}`,
      );
    }

    return {
      sharesOut: buildData.order?.contracts ?? sharesOut,
      effectivePrice: price,
      txSignature: execData.signature,
      explorerUrl: `https://solscan.io/tx/${execData.signature}`,
    };
  }
}
