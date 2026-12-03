import { describe, expect, it } from 'vitest';
import { rankBattleCommunities } from '../battles.js';

describe('Cross-Community Prediction Battles', () => {
  it('ranks communities by accuracy, then volume, then active traders', () => {
    const standings = rankBattleCommunities([
      {
        communityId: 'c1',
        communityName: 'Crypto Indonesia',
        platform: 'telegram',
        winningShares: 640,
        totalResolvedShares: 1000,
        totalVolume: 8200,
        activeTraders: 173,
      },
      {
        communityId: 'c2',
        communityName: 'Solana Degens',
        platform: 'discord',
        winningShares: 780,
        totalResolvedShares: 1000,
        totalVolume: 12450,
        activeTraders: 248,
      },
      {
        communityId: 'c3',
        communityName: 'DeFi Builders',
        platform: 'discord',
        winningShares: 780,
        totalResolvedShares: 1000,
        totalVolume: 5000,
        activeTraders: 90,
      },
    ]);

    expect(standings[0].communityName).toBe('Solana Degens');
    expect(standings[0].rank).toBe(1);
    expect(standings[0].accuracyPercent).toBe(78);

    expect(standings[1].communityName).toBe('DeFi Builders');
    expect(standings[1].rank).toBe(2);

    expect(standings[2].communityName).toBe('Crypto Indonesia');
    expect(standings[2].rank).toBe(3);
    expect(standings[2].accuracyPercent).toBe(64);
  });
});
