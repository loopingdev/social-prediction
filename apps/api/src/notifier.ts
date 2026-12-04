import type { MarketSummary } from '@social-prediction/core';

export interface NotificationTarget {
  platform: string;
  platformCommunityId: string;
  communityName: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Broadcasts a resolved/cancelled prediction market result to all Telegram groups
 * (or future Discord channels) that curated or hosted the market.
 */
export class ResultNotifier {
  constructor(private readonly telegramBotToken?: string) {}

  async broadcastMarketResult(
    market: MarketSummary,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const outcomeBanner =
      market.status === 'cancelled'
        ? '🚫 <b>CANCELLED — 100% Refund Available</b>'
        : `🏆 <b>FINAL OUTCOME: ${(market.outcome || market.proposedOutcome || 'RESOLVED').toUpperCase()}</b>`;

    const resolveDate = market.closesAt
      ? new Date(market.closesAt).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
        }) + ' UTC'
      : 'TBA';

    const solscanLine = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';

    const text = [
      `📣 <b>PREDICTION MARKET RESULT</b>`,
      `${market.source === 'jupiter' ? '🪐 Jupiter' : '🏘️ Community'} · <code>#${market.shortId}</code>`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      outcomeBanner,
      `📅 Resolution Date: <b>${resolveDate}</b>`,
      `💰 Total Volume: <b>$${market.totalVolume.toLocaleString()}</b>${solscanLine}`,
      ``,
      `Check /portfolio to view your results or claim winnings!`,
    ].join('\n');

    for (const target of targets) {
      if (target.platform !== 'telegram' || !this.telegramBotToken) continue;
      // Skip synthetic DM IDs (`dm:...`) — broadcast to real Telegram groups/chats
      if (target.platformCommunityId.startsWith('dm:')) continue;

      try {
        const res = await fetch(
          `https://api.telegram.org/bot${this.telegramBotToken}/sendMessage`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              chat_id: target.platformCommunityId,
              text,
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
            }),
          },
        );
        if (res.ok) {
          sent += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    return { sent, failed };
  }

  async broadcastBattleWinner(params: {
    battleTitle: string;
    winnerCommunityName: string;
    prizePoolUsdc: number;
    rewardedTraders: number;
    perTraderUsdc: number;
    targets: NotificationTarget[];
  }): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const rewardLine =
      params.prizePoolUsdc > 0
        ? params.rewardedTraders > 0
          ? `Prize Pool: <b>$${params.prizePoolUsdc.toLocaleString()} USDC</b> distributed to <b>${params.rewardedTraders}</b> active traders ($${params.perTraderUsdc.toFixed(2)} USDC each).`
          : `Prize Pool: <b>$${params.prizePoolUsdc.toLocaleString()} USDC</b> awarded to <b>${escapeHtml(params.winnerCommunityName)}</b>.`
        : `Bragging rights awarded to <b>${escapeHtml(params.winnerCommunityName)}</b>.`;

    const text = [
      `<b>COMMUNITY BATTLE COMPLETED</b>`,
      `<b>${escapeHtml(params.battleTitle)}</b>`,
      ``,
      `Winner: <b>${escapeHtml(params.winnerCommunityName)}</b>`,
      rewardLine,
      ``,
      `Check /balance to view your updated USDC balance.`,
    ].join('\n');

    for (const target of params.targets) {
      if (target.platform !== 'telegram' || !this.telegramBotToken) continue;
      if (target.platformCommunityId.startsWith('dm:')) continue;

      try {
        const res = await fetch(
          `https://api.telegram.org/bot${this.telegramBotToken}/sendMessage`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              chat_id: target.platformCommunityId,
              text,
              parse_mode: 'HTML',
            }),
          },
        );
        if (res.ok) sent += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }

    return { sent, failed };
  }
}
