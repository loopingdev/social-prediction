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

    const replyMarkup =
      market.source === 'community'
        ? {
            inline_keyboard: [
              [
                {
                  text:
                    market.status === 'cancelled'
                      ? '💸 Claim Refund'
                      : '💸 Claim Winnings',
                  callback_data: `claim:${market.shortId}`,
                },
              ],
            ],
          }
        : undefined;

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
              ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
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

  async broadcastResolutionProposal(
    market: MarketSummary,
    disputeBondUsdc: number,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const challengeEnds = market.challengeEndsAt
      ? new Date(market.challengeEndsAt).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
        }) + ' UTC'
      : 'Soon';

    const outcomeLabel =
      market.proposedOutcome === 'yes'
        ? market.yesLabel || 'YES'
        : market.noLabel || 'NO';

    const solscanLine = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';

    const bondLine =
      disputeBondUsdc > 0
        ? `🛡️ Dispute Bond: <b>$${disputeBondUsdc.toLocaleString()} USDC</b> (refunded if overturned)`
        : '';

    const text = [
      `⏳ <b>RESOLUTION PROPOSED</b>`,
      `🏘️ Community · <code>#${market.shortId}</code>`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      `📌 Proposed Outcome: <b>${escapeHtml(outcomeLabel.toUpperCase())}</b>`,
      `🕒 Challenge Window Ends: <b>${challengeEnds}</b>`,
      bondLine,
      `💰 Total Volume: <b>$${market.totalVolume.toLocaleString()}</b>${solscanLine}`,
      ``,
      `Disagree with this outcome? Traders holding a position can tap <b>⚠️ Dispute Outcome</b> below or run <code>/dispute ${market.shortId} &lt;reason&gt;</code> before the challenge window closes.`,
    ]
      .filter((l, idx) => l !== '' || idx === 2 || idx === 4 || idx === 9)
      .join('\n');

    const replyMarkup = {
      inline_keyboard: [
        [
          {
            text: '⚠️ Dispute Outcome',
            callback_data: `dispute_start:${market.shortId}`,
          },
          {
            text: '✅ Finalize',
            callback_data: `finalize:${market.shortId}`,
          },
        ],
      ],
    };

    for (const target of targets) {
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
              link_preview_options: { is_disabled: true },
              reply_markup: replyMarkup,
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

  async broadcastMarketDisputed(
    market: MarketSummary,
    disputerLabel: string,
    reason: string,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const solscanLine = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';

    const text = [
      `⚖️ <b>MARKET DISPUTED — PAYOUTS FROZEN</b>`,
      `🏘️ Community · <code>#${market.shortId}</code>`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      `👤 Disputed by: <b>${escapeHtml(disputerLabel)}</b>`,
      `📝 Reason: <i>${escapeHtml(reason)}</i>${solscanLine}`,
      ``,
      `Escalated to Community Council / Protocol Arbiter for final ruling.`,
    ].join('\n');

    for (const target of targets) {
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
              link_preview_options: { is_disabled: true },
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
