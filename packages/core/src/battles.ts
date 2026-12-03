import type { BattleStanding, SocialPlatform } from './types.js';

export interface CommunityBattleStatsInput {
  communityId: string;
  communityName: string;
  platform: SocialPlatform;
  winningShares: number;
  totalResolvedShares: number;
  totalVolume: number;
  activeTraders: number;
}

/**
 * Compute ranked standings for a Cross-Community Prediction Battle.
 * Primary sort: share-weighted prediction accuracy (%).
 * Secondary sort: total community volume.
 * Tertiary sort: active traders count.
 */
export function rankBattleCommunities(
  entries: CommunityBattleStatsInput[],
): BattleStanding[] {
  const scored = entries.map((entry) => {
    const accuracyPercent =
      entry.totalResolvedShares > 0
        ? Math.round((entry.winningShares / entry.totalResolvedShares) * 1000) / 10
        : 0;

    return {
      ...entry,
      accuracyPercent,
    };
  });

  scored.sort((a, b) => {
    if (b.accuracyPercent !== a.accuracyPercent) {
      return b.accuracyPercent - a.accuracyPercent;
    }
    if (b.totalVolume !== a.totalVolume) {
      return b.totalVolume - a.totalVolume;
    }
    return b.activeTraders - a.activeTraders;
  });

  return scored.map((entry, idx) => ({
    rank: idx + 1,
    communityId: entry.communityId,
    communityName: entry.communityName,
    platform: entry.platform,
    accuracyPercent: entry.accuracyPercent,
    totalVolume: Math.round(entry.totalVolume * 100) / 100,
    activeTraders: entry.activeTraders,
    winningShares: Math.round(entry.winningShares * 100) / 100,
    totalResolvedShares: Math.round(entry.totalResolvedShares * 100) / 100,
  }));
}
