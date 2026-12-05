import type { MarketOdds, MarketSide } from './types.js';

export interface TradeQuote {
  side: MarketSide;
  amountUsdc: number;
  sharesOut: number;
  effectivePrice: number;
  newYesPool: number;
  newNoPool: number;
  oddsBefore: MarketOdds;
  oddsAfter: MarketOdds;
  potentialPayout: number;
}

export const DEFAULT_INITIAL_LIQUIDITY = 100; // 100 YES / 100 NO virtual seed -> 50/50 odds
export const MIN_TRADE_USDC = 1;
export const MAX_TRADE_USDC = 10_000;
export const DEFAULT_COMMUNITY_FEE_BPS = 50; // 0.50% to Community Owner treasury
export const DEFAULT_VOTER_FEE_BPS = 50; // 0.50% to Correct Resolution Voters pool
export const DEFAULT_PLATFORM_FEE_BPS = 100; // 1.00% to Platform Protocol treasury

export interface TradeFeeBreakdown {
  grossUsdc: number;
  communityFeeUsdc: number;
  voterFeeUsdc: number;
  platformFeeUsdc: number;
  totalFeeUsdc: number;
  netTradeUsdc: number;
  communityFeeBps: number;
  voterFeeBps: number;
  platformFeeBps: number;
}

export function computeTradeFees(
  grossUsdc: number,
  communityFeeBps = DEFAULT_COMMUNITY_FEE_BPS,
  platformFeeBps = DEFAULT_PLATFORM_FEE_BPS,
  voterFeeBps = DEFAULT_VOTER_FEE_BPS,
): TradeFeeBreakdown {
  const communityFeeUsdc =
    Math.round(grossUsdc * (communityFeeBps / 10_000) * 10000) / 10000;
  const voterFeeUsdc =
    Math.round(grossUsdc * (voterFeeBps / 10_000) * 10000) / 10000;
  const platformFeeUsdc =
    Math.round(grossUsdc * (platformFeeBps / 10_000) * 10000) / 10000;
  const totalFeeUsdc =
    Math.round((communityFeeUsdc + voterFeeUsdc + platformFeeUsdc) * 10000) / 10000;
  const netTradeUsdc =
    Math.round(Math.max(0.01, grossUsdc - totalFeeUsdc) * 10000) / 10000;
  return {
    grossUsdc,
    communityFeeUsdc,
    voterFeeUsdc,
    platformFeeUsdc,
    totalFeeUsdc,
    netTradeUsdc,
    communityFeeBps,
    voterFeeBps,
    platformFeeBps,
  };
}

function round(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Compute implied YES / NO probabilities from CPMM reserves.
 * In a binary CPMM, P(YES) = noPool / (yesPool + noPool).
 */
export function getOdds(yesPool: number, noPool: number): MarketOdds {
  if (yesPool <= 0 || noPool <= 0) {
    throw new Error('Market pools must be positive');
  }
  const total = yesPool + noPool;
  const yesProbability = noPool / total;
  const noProbability = yesPool / total;
  const yesPercent = Math.round(yesProbability * 1000) / 10;
  const noPercent = Math.round((100 - yesPercent) * 10) / 10;

  return {
    yesProbability: round(yesProbability, 6),
    noProbability: round(noProbability, 6),
    yesPercent,
    noPercent,
  };
}

/**
 * Quote buying YES or NO shares using Constant Product Market Maker (CPMM):
 *
 * When a trader puts in `amountUsdc` to buy YES:
 * 1. The protocol mints `amountUsdc` YES and `amountUsdc` NO shares into the pool:
 *    yesPool' = yesPool + amountUsdc
 *    noPool'  = noPool  + amountUsdc
 * 2. The pool swaps the newly minted NO shares for YES shares preserving k = yesPool * noPool:
 *    newYesPool = (yesPool * noPool) / (noPool + amountUsdc)
 *    sharesOut  = (yesPool + amountUsdc) - newYesPool
 *
 * Symmetrical for buying NO.
 */
export function quoteBuy(
  yesPool: number,
  noPool: number,
  side: MarketSide,
  amountUsdc: number,
): TradeQuote {
  if (yesPool <= 0 || noPool <= 0) {
    throw new Error('Market pools must be positive');
  }
  if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) {
    throw new Error('Trade amount must be a positive number');
  }

  const oddsBefore = getOdds(yesPool, noPool);
  const k = yesPool * noPool;

  let newYesPool: number;
  let newNoPool: number;
  let sharesOut: number;

  if (side === 'yes') {
    newNoPool = noPool + amountUsdc;
    newYesPool = k / newNoPool;
    sharesOut = yesPool + amountUsdc - newYesPool;
  } else {
    newYesPool = yesPool + amountUsdc;
    newNoPool = k / newYesPool;
    sharesOut = noPool + amountUsdc - newNoPool;
  }

  if (sharesOut <= 0) {
    throw new Error('Trade produced zero shares');
  }

  const roundedYes = round(newYesPool, 6);
  const roundedNo = round(newNoPool, 6);
  const roundedShares = round(sharesOut, 6);
  const effectivePrice = round(amountUsdc / roundedShares, 6);
  const oddsAfter = getOdds(roundedYes, roundedNo);

  return {
    side,
    amountUsdc: round(amountUsdc, 2),
    sharesOut: roundedShares,
    effectivePrice,
    newYesPool: roundedYes,
    newNoPool: roundedNo,
    oddsBefore,
    oddsAfter,
    // Each winning share redeems for 1.00 USDC at resolution
    potentialPayout: round(roundedShares, 2),
  };
}

/**
 * Calculate claimable USDC payout for a resolved position.
 * Winning shares pay 1.00 USDC per share; losing shares pay 0.
 * If market is cancelled, trader is refunded their cost basis.
 */
export function calculateClaimablePayout(params: {
  status: 'open' | 'proposed' | 'disputed' | 'resolved' | 'cancelled';
  outcome: MarketSide | null;
  positionSide: MarketSide;
  shares: number;
  costBasis: number;
  claimed: boolean;
}): number {
  if (params.claimed) return 0;
  if (params.status === 'cancelled') {
    return round(params.costBasis, 2);
  }
  if (params.status !== 'resolved' || !params.outcome) {
    return 0;
  }
  if (params.positionSide === params.outcome) {
    return round(params.shares, 2);
  }
  return 0;
}
