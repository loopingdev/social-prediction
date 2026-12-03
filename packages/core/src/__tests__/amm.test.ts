import { describe, expect, it } from 'vitest';
import { calculateClaimablePayout, getOdds, quoteBuy } from '../amm.js';

describe('CPMM AMM', () => {
  it('computes 50/50 odds for balanced pools', () => {
    const odds = getOdds(100, 100);
    expect(odds.yesProbability).toBe(0.5);
    expect(odds.noProbability).toBe(0.5);
    expect(odds.yesPercent).toBe(50);
    expect(odds.noPercent).toBe(50);
  });

  it('increases YES probability when buying YES and preserves invariant k', () => {
    const yesPool = 100;
    const noPool = 100;
    const quote = quoteBuy(yesPool, noPool, 'yes', 25);

    expect(quote.sharesOut).toBeGreaterThan(25); // Bought below $1/share
    expect(quote.oddsAfter.yesProbability).toBeGreaterThan(0.5);
    expect(quote.oddsAfter.noProbability).toBeLessThan(0.5);
    expect(quote.newYesPool * quote.newNoPool).toBeCloseTo(yesPool * noPool, 2);
    expect(quote.effectivePrice).toBeGreaterThan(0.5);
    expect(quote.effectivePrice).toBeLessThan(1);
  });

  it('is symmetric between YES and NO buys', () => {
    const qYes = quoteBuy(100, 100, 'yes', 50);
    const qNo = quoteBuy(100, 100, 'no', 50);

    expect(qYes.sharesOut).toBeCloseTo(qNo.sharesOut, 5);
    expect(qYes.oddsAfter.yesPercent).toBeCloseTo(qNo.oddsAfter.noPercent, 1);
  });

  it('calculates claimable payouts accurately', () => {
    expect(
      calculateClaimablePayout({
        status: 'resolved',
        outcome: 'yes',
        positionSide: 'yes',
        shares: 42.5,
        costBasis: 25,
        claimed: false,
      }),
    ).toBe(42.5);

    expect(
      calculateClaimablePayout({
        status: 'resolved',
        outcome: 'no',
        positionSide: 'yes',
        shares: 42.5,
        costBasis: 25,
        claimed: false,
      }),
    ).toBe(0);

    expect(
      calculateClaimablePayout({
        status: 'cancelled',
        outcome: null,
        positionSide: 'yes',
        shares: 42.5,
        costBasis: 25,
        claimed: false,
      }),
    ).toBe(25);

    expect(
      calculateClaimablePayout({
        status: 'resolved',
        outcome: 'yes',
        positionSide: 'yes',
        shares: 42.5,
        costBasis: 25,
        claimed: true,
      }),
    ).toBe(0);
  });
});
