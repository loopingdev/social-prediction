import type { MarketProposalView, MarketSummary } from '@social-prediction/core';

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

function formatUtcDate(iso?: string | null): string {
  if (!iso) return 'TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return (
    d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

/**
 * Broadcasts prediction market proposals, disputes, results, and battle winners
 * to all Telegram groups and Discord servers that curated or hosted the market.
 */
export class ResultNotifier {
  private readonly discordChannelCache = new Map<string, string>();

  constructor(
    private readonly telegramBotToken?: string,
    private readonly discordBotToken?: string,
  ) {}

  private async listDiscordCandidateChannels(guildId: string): Promise<string[]> {
    if (!this.discordBotToken) return [];
    const headers = {
      Authorization: `Bot ${this.discordBotToken}`,
    };
    const ordered: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (id?: string | null) => {
      if (id && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    };

    try {
      const gRes = await fetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}`,
        { headers },
      );
      if (gRes.ok) {
        const guild = (await gRes.json()) as { system_channel_id?: string | null };
        pushUnique(guild.system_channel_id);
      } else {
        console.warn(
          `[notifier] Discord GET guild ${guildId} failed (${gRes.status}): ${await gRes.text().catch(() => '')}`,
        );
      }

      const cRes = await fetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/channels`,
        { headers },
      );
      if (cRes.ok) {
        const channels = (await cRes.json()) as Array<{
          id: string;
          name?: string;
          type: number;
          position?: number;
        }>;
        const preferredName = (name?: string) => {
          const n = (name || '').toLowerCase();
          if (n.includes('predict') || n.includes('market') || n.includes('bet')) return 0;
          if (n === 'general' || n.includes('general') || n.includes('chat')) return 1;
          return 2;
        };
        const textChannels = channels
          .filter((c) => c.type === 0)
          .sort(
            (a, b) =>
              preferredName(a.name) - preferredName(b.name) ||
              (a.position ?? 0) - (b.position ?? 0),
          );
        for (const ch of textChannels) {
          pushUnique(ch.id);
        }
      } else {
        console.warn(
          `[notifier] Discord GET channels for guild ${guildId} failed (${cRes.status}): ${await cRes.text().catch(() => '')}`,
        );
      }
    } catch (err) {
      console.warn(`[notifier] Discord channel lookup error for guild ${guildId}:`, err);
    }

    return ordered;
  }

  private async postDiscord(
    guildId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    if (!this.discordBotToken) {
      console.warn('[notifier] Skipping Discord broadcast: DISCORD_BOT_TOKEN is not set in API env');
      return false;
    }
    if (guildId.startsWith('dm:')) return false;

    const cached = this.discordChannelCache.get(guildId);
    const candidates = cached
      ? [cached, ...(await this.listDiscordCandidateChannels(guildId)).filter((id) => id !== cached)]
      : await this.listDiscordCandidateChannels(guildId);

    if (candidates.length === 0) {
      console.warn(`[notifier] No writable text channel found for Discord guild ${guildId}`);
      return false;
    }

    for (const channelId of candidates) {
      try {
        const res = await fetch(
          `https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bot ${this.discordBotToken}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
          },
        );
        if (res.ok) {
          this.discordChannelCache.set(guildId, channelId);
          return true;
        }
        const errBody = await res.text().catch(() => '');
        console.warn(
          `[notifier] Discord POST to channel ${channelId} (guild ${guildId}) failed (${res.status}): ${errBody}`,
        );
        if (cached === channelId) {
          this.discordChannelCache.delete(guildId);
        }
      } catch (err) {
        console.warn(`[notifier] Discord POST network error on channel ${channelId}:`, err);
      }
    }

    return false;
  }

  private async postTelegram(
    chatId: string,
    text: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<boolean> {
    if (!this.telegramBotToken) {
      console.warn('[notifier] Skipping Telegram broadcast: TELEGRAM_BOT_TOKEN is not set in API env');
      return false;
    }
    if (chatId.startsWith('dm:')) return false;
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${this.telegramBotToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          }),
        },
      );
      if (!res.ok) {
        console.warn(
          `[notifier] Telegram sendMessage to ${chatId} failed (${res.status}): ${await res.text().catch(() => '')}`,
        );
      }
      return res.ok;
    } catch (err) {
      console.warn(`[notifier] Telegram sendMessage network error to ${chatId}:`, err);
      return false;
    }
  }

  async broadcastMarketProposal(
    proposal: MarketProposalView,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const tgText = [
      `🗳️ <b>NEW MARKET PROPOSAL</b>`,
      `🏘️ ${escapeHtml(proposal.communityName)} · <code>#${proposal.shortId}</code>`,
      ``,
      `<b>${escapeHtml(proposal.question)}</b>`,
      ...(proposal.description
        ? [``, escapeHtml(proposal.description)]
        : []),
      ``,
      `👤 Proposed by: <b>${escapeHtml(proposal.proposerName)}</b>`,
      `📊 Votes: <b>${proposal.approvalCount} / ${proposal.requiredVotes}</b> needed to launch`,
      ``,
      `Tap <b>👍 Vote to Approve</b> below to launch this market in your group!`,
    ].join('\n');

    const tgMarkup = {
      inline_keyboard: [
        [
          {
            text: `👍 Vote to Approve (${proposal.approvalCount}/${proposal.requiredVotes})`,
            callback_data: `approve:${proposal.shortId}`,
          },
        ],
      ],
    };

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0x3b82f6,
          author: {
            name: `🗳️ NEW MARKET PROPOSAL · #${proposal.shortId}`,
          },
          title: proposal.question,
          description: [
            ...(proposal.description ? [proposal.description, ''] : []),
            `👤 Proposed by: **${proposal.proposerName}**`,
            `📊 Votes: **${proposal.approvalCount} / ${proposal.requiredVotes}** needed to launch`,
            '',
            'Click **👍 Vote to Approve** below to launch this market!',
          ].join('\n'),
          ...(proposal.imageUrl ? { image: { url: proposal.imageUrl } } : {}),
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: `👍 Vote to Approve (${proposal.approvalCount}/${proposal.requiredVotes})`,
              custom_id: `approve:${proposal.shortId}`,
            },
          ],
        },
      ],
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(
          target.platformCommunityId,
          tgText,
          tgMarkup,
        );
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
      }
    }

    return { sent, failed };
  }

  async broadcastProposalDeleted(
    proposal: MarketProposalView,
    reason: string,
    removedBy: string,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const tgText = [
      `🗑️ <b>MARKET PROPOSAL REMOVED</b>`,
      `🏘️ ${escapeHtml(proposal.communityName)} · <code>#${proposal.shortId}</code>`,
      ``,
      `<b>${escapeHtml(proposal.question)}</b>`,
      ``,
      `👤 Removed by: <b>${escapeHtml(removedBy)}</b>`,
      `📝 Reason: <i>${escapeHtml(reason)}</i>`,
      ``,
      `This proposal was removed before reaching approval quorum.`,
    ].join('\n');

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0xef4444,
          author: {
            name: `🗑️ MARKET PROPOSAL REMOVED · #${proposal.shortId}`,
          },
          title: proposal.question,
          description: [
            `👤 Removed by: **${removedBy}**`,
            `📝 Reason: *${reason}*`,
            '',
            'This proposal was removed before reaching approval quorum.',
          ].join('\n'),
        },
      ],
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(target.platformCommunityId, tgText);
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
      }
    }

    return { sent, failed };
  }

  async broadcastMarketLive(
    market: MarketSummary,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const resolveDate = formatUtcDate(market.closesAt);
    const solscanHtml = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';
    const solscanMd = market.explorerUrl
      ? `\n🔗 [View on Solscan](<${market.explorerUrl}>)`
      : '';

    const tgText = [
      `🚀 <b>NEW COMMUNITY MARKET LIVE</b>`,
      `🏘️ ${escapeHtml(market.communityName || 'Community')} · <code>#${market.shortId}</code>`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      `🔵 YES <b>${market.odds.yesPercent}%</b> · 🔴 NO <b>${market.odds.noPercent}%</b>`,
      `📅 Closes: <b>${resolveDate}</b>${solscanHtml}`,
      ``,
      `Tap below to bet or run <code>/markets</code>!`,
    ].join('\n');

    const tgMarkup = {
      inline_keyboard: [
        [
          {
            text: `🔵 YES · Quick Bet`,
            callback_data: `trade_quick:${market.shortId}:yes`,
          },
          {
            text: `🔴 NO · Quick Bet`,
            callback_data: `trade_quick:${market.shortId}:no`,
          },
        ],
      ],
    };

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0x10b981,
          author: {
            name: `🚀 NEW COMMUNITY MARKET LIVE · #${market.shortId}`,
          },
          title: market.question,
          description: [
            `🔵 **YES ${market.odds.yesPercent}%** · 🔴 **NO ${market.odds.noPercent}%**`,
            `📅 Closes: **${resolveDate}**${solscanMd}`,
            '',
            'Click below to place a quick bet or run `/markets`!',
          ].join('\n'),
          ...(market.imageUrl ? { image: { url: market.imageUrl } } : {}),
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: 'YES · Bet $10',
              custom_id: `trade:${market.shortId}:yes:10`,
            },
            {
              type: 2,
              style: 4,
              label: 'NO · Bet $10',
              custom_id: `trade:${market.shortId}:no:10`,
            },
          ],
        },
      ],
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(
          target.platformCommunityId,
          tgText,
          tgMarkup,
        );
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
      }
    }

    return { sent, failed };
  }

  async broadcastMarketResult(
    market: MarketSummary,
    targets: NotificationTarget[],
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const outcomeText =
      market.status === 'cancelled'
        ? 'CANCELLED — 100% Refund Available'
        : `FINAL OUTCOME: ${(market.outcome || market.proposedOutcome || 'RESOLVED').toUpperCase()}`;

    const outcomeBanner =
      market.status === 'cancelled'
        ? '🚫 <b>CANCELLED — 100% Refund Available</b>'
        : `🏆 <b>${outcomeText}</b>`;

    const resolveDate = formatUtcDate(market.closesAt);

    const solscanHtml = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';
    const solscanMd = market.explorerUrl
      ? `\n🔗 [View on Solscan](<${market.explorerUrl}>)`
      : '';

    const tgText = [
      `📣 <b>PREDICTION MARKET RESULT</b>`,
      `${market.source === 'jupiter' ? '🌐 Global Market' : '🏘️ Community Market'}`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      outcomeBanner,
      `📅 Resolution Date: <b>${resolveDate}</b>`,
      `💰 Total Volume: <b>$${market.totalVolume.toLocaleString('en-US')}</b>${solscanHtml}`,
      ``,
      `Check /portfolio to view your results or claim winnings! · <code>#${market.shortId}</code>`,
    ].join('\n');

    const tgMarkup =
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

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: market.status === 'cancelled' ? 0xef4444 : 0x6366f1,
          author: {
            name: `📣 PREDICTION MARKET RESULT · #${market.shortId}`,
          },
          title: market.question,
          description: [
            market.status === 'cancelled'
              ? '🚫 **CANCELLED — 100% Refund Available**'
              : `🏆 **${outcomeText}**`,
            `📅 Resolution Date: **${resolveDate}**`,
            `💰 Total Volume: **$${market.totalVolume.toLocaleString('en-US')}**${solscanMd}`,
            '',
            'Run `/portfolio` or click below to claim winnings!',
          ].join('\n'),
        },
      ],
      ...(market.source === 'community'
        ? {
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 1,
                    label:
                      market.status === 'cancelled'
                        ? '💸 Claim Refund'
                        : '💸 Claim Winnings',
                    custom_id: `claim:${market.shortId}`,
                  },
                ],
              },
            ],
          }
        : {}),
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(
          target.platformCommunityId,
          tgText,
          tgMarkup,
        );
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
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

    const challengeEnds = formatUtcDate(market.challengeEndsAt);
    const outcomeLabel =
      market.proposedOutcome === 'yes'
        ? market.yesLabel || 'YES'
        : market.noLabel || 'NO';

    const solscanHtml = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';
    const solscanMd = market.explorerUrl
      ? `\n🔗 [View on Solscan](<${market.explorerUrl}>)`
      : '';

    const bondHtml =
      disputeBondUsdc > 0
        ? `🛡️ Dispute Bond: <b>$${disputeBondUsdc.toLocaleString('en-US')} USDC</b> (refunded if overturned)`
        : '';
    const bondMd =
      disputeBondUsdc > 0
        ? `🛡️ Dispute Bond: **$${disputeBondUsdc.toLocaleString('en-US')} USDC** (refunded if overturned)`
        : '';

    const voterBond = market.voterBondUsdc ?? 25;
    const reqVotes = market.resolutionRequiredVotes ?? 3;
    const rewardPool = market.voterRewardPoolUsdc ?? 0;

    const tgText = [
      `⏳ <b>RESOLUTION PROPOSED</b>`,
      `🏘️ Community Market`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      `📌 Proposed Outcome: <b>${escapeHtml(outcomeLabel.toUpperCase())}</b>`,
      `🗳️ Member Vote Quorum: <b>${(market.resolutionYesVotes ?? 0) + (market.resolutionNoVotes ?? 0)}/${reqVotes}</b> · Bond: <b>$${voterBond} USDC</b>`,
      `🎁 Correct Voters Share: <b>0.5% fee pool ($${rewardPool.toFixed(2)} USDC)</b> (wrong vote = 50% slashed to Protocol Treasury)`,
      `🕒 Challenge Window Ends: <b>${challengeEnds}</b>`,
      bondHtml,
      `💰 Total Volume: <b>$${market.totalVolume.toLocaleString('en-US')}</b>${solscanHtml}`,
      ``,
      `Cast your bonded vote below! Even after member quorum is reached, any trader holding a position can still tap <b>⚠️ Dispute Outcome</b> to escalate to the <b>Protocol Arbiter Council</b>.`,
    ]
      .filter((l, idx) => l !== '' || idx === 2 || idx === 4 || idx === 11)
      .join('\n');

    const tgMarkup = {
      inline_keyboard: [
        [
          {
            text: `🗳️ Vote YES ($${voterBond} bond)`,
            callback_data: `voteres:${market.shortId}:yes`,
          },
          {
            text: `🗳️ Vote NO ($${voterBond} bond)`,
            callback_data: `voteres:${market.shortId}:no`,
          },
        ],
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

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0xf59e0b,
          author: {
            name: `⏳ RESOLUTION PROPOSED · #${market.shortId}`,
          },
          title: market.question,
          description: [
            `📌 Proposed Outcome: **${outcomeLabel.toUpperCase()}**`,
            `🗳️ Member Vote Quorum: **${(market.resolutionYesVotes ?? 0) + (market.resolutionNoVotes ?? 0)}/${reqVotes}** · Bond: **$${voterBond} USDC**`,
            `🎁 Correct Voters Share: **0.5% fee pool ($${rewardPool.toFixed(2)} USDC)** (wrong vote = 50% slashed to Protocol Treasury)`,
            `🕒 Challenge Window Ends: **${challengeEnds}**`,
            bondMd,
            `💰 Total Volume: **$${market.totalVolume.toLocaleString('en-US')}**${solscanMd}`,
            '',
            `Vote below with a **$${voterBond} USDC** bond. Even after member votes pass, any position holder can still click **⚠️ Dispute Outcome** to trigger the **Protocol Arbiter Council**.`,
          ]
            .filter((l, idx) => l !== '' || idx === 6)
            .join('\n'),
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: `🗳️ Vote YES ($${voterBond} bond)`,
              custom_id: `voteres:${market.shortId}:yes`,
            },
            {
              type: 2,
              style: 2,
              label: `🗳️ Vote NO ($${voterBond} bond)`,
              custom_id: `voteres:${market.shortId}:no`,
            },
          ],
        },
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 4,
              label: '⚠️ Dispute Outcome',
              custom_id: `dispute_hint:${market.shortId}`,
            },
            {
              type: 2,
              style: 3,
              label: '✅ Finalize',
              custom_id: `finalize:${market.shortId}`,
            },
          ],
        },
      ],
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(
          target.platformCommunityId,
          tgText,
          tgMarkup,
        );
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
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

    const solscanHtml = market.explorerUrl
      ? `\n🔗 <a href="${market.explorerUrl}">View on Solscan</a>`
      : '';
    const solscanMd = market.explorerUrl
      ? `\n🔗 [View on Solscan](<${market.explorerUrl}>)`
      : '';

    const tgText = [
      `⚖️ <b>MARKET DISPUTED — PAYOUTS FROZEN</b>`,
      `🏘️ Community Market`,
      ``,
      `<b>${escapeHtml(market.question)}</b>`,
      ``,
      `👤 Disputed by: <b>${escapeHtml(disputerLabel)}</b>`,
      `📝 Reason: <i>${escapeHtml(reason)}</i>${solscanHtml}`,
      ``,
      `Escalated to Protocol Arbiter Council for final ruling. · <code>#${market.shortId}</code>`,
    ].join('\n');

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0xef4444,
          author: {
            name: `⚖️ MARKET DISPUTED — PAYOUTS FROZEN · #${market.shortId}`,
          },
          title: market.question,
          description: [
            `👤 Disputed by: **${disputerLabel}**`,
            `📝 Reason: *${reason}*${solscanMd}`,
            '',
            'Escalated to Community Council / Protocol Arbiter for final ruling.',
          ].join('\n'),
        },
      ],
    };

    for (const target of targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(target.platformCommunityId, tgText);
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
      }
    }

    return { sent, failed };
  }

  async broadcastBattleCreated(params: {
    battleTitle: string;
    description?: string | null;
    prizePoolUsdc: number;
    endsAt: string;
    markets?: Array<{ shortId: string; question: string }>;
    winCriteria?: string;
    explorerUrl?: string | null;
    dashboardUrl?: string | null;
    targets: NotificationTarget[];
  }): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const endsFormatted = formatUtcDate(params.endsAt);
    const solscanHtml = params.explorerUrl
      ? `\n🔗 <a href="${params.explorerUrl}">View on Solscan</a>`
      : '';
    const solscanMd = params.explorerUrl
      ? `\n🔗 [View on Solscan](<${params.explorerUrl}>)`
      : '';

    const prizeHtml =
      params.prizePoolUsdc > 0
        ? `💰 Prize Pool: <b>$${params.prizePoolUsdc.toLocaleString('en-US')} USDC</b>`
        : `🏆 Prize: <b>Community Bragging Rights</b>`;
    const prizeMd =
      params.prizePoolUsdc > 0
        ? `💰 Prize Pool: **$${params.prizePoolUsdc.toLocaleString('en-US')} USDC**`
        : `🏆 Prize: **Community Bragging Rights**`;

    const criteriaText =
      params.winCriteria ||
      'Highest share-weighted prediction accuracy (%) on the battle markets below (tie-breakers: total volume, then active traders). Winning community splits the prize pool!';

    const battleMarketsList = (params.markets ?? []).slice(0, 6);
    const marketsHtml =
      battleMarketsList.length > 0
        ? `\n📊 <b>Eligible Battle Markets:</b>\n` +
          battleMarketsList
            .map((m) => `• <code>#${m.shortId}</code> ${escapeHtml(m.question)}`)
            .join('\n')
        : '';
    const marketsMd =
      battleMarketsList.length > 0
        ? `\n📊 **Eligible Battle Markets:**\n` +
          battleMarketsList
            .map((m) => `• \`#${m.shortId}\` ${m.question}`)
            .join('\n')
        : '';

    const isPublicHttps = Boolean(
      params.dashboardUrl && params.dashboardUrl.startsWith('https://'),
    );

    const tgText = [
      `⚔️ <b>NEW CROSS-COMMUNITY BATTLE CHALLENGE!</b>`,
      ``,
      `<b>${escapeHtml(params.battleTitle)}</b>`,
      params.description ? `<i>${escapeHtml(params.description)}</i>` : '',
      ``,
      prizeHtml,
      `📅 Ends: <b>${endsFormatted}</b>`,
      `🎯 <b>How to Win:</b> ${escapeHtml(criteriaText)}${marketsHtml}${solscanHtml}`,
      ``,
      `🏘️ Community admins &amp; owners can enter this battle from the <b>Owner Dashboard → Battles</b> tab!`,
    ]
      .filter((l, idx) => l !== '' || idx === 1 || idx === 4 || idx === 8)
      .join('\n');

    const tgMarkup = isPublicHttps
      ? {
          inline_keyboard: [
            [
              {
                text: '⚔️ Join via Dashboard',
                url: params.dashboardUrl!,
              },
            ],
          ],
        }
      : undefined;

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0xf59e0b,
          author: {
            name: '⚔️ NEW CROSS-COMMUNITY BATTLE CHALLENGE',
          },
          title: params.battleTitle,
          description: [
            params.description ? `*${params.description}*` : '',
            prizeMd,
            `📅 Ends: **${endsFormatted}**`,
            `🎯 **How to Win:** ${criteriaText}${marketsMd}${solscanMd}`,
            '',
            '🏘️ Community admins & owners can enter this battle from the **Owner Dashboard → Battles** tab!',
          ]
            .filter((l, idx) => l !== '' || idx === 4)
            .join('\n'),
        },
      ],
      ...(isPublicHttps
        ? {
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 5,
                    label: '⚔️ Join via Dashboard',
                    url: params.dashboardUrl!,
                  },
                ],
              },
            ],
          }
        : {}),
    };

    for (const target of params.targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(
          target.platformCommunityId,
          tgText,
          tgMarkup,
        );
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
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
    weightingMode?: 'winning_shares' | 'battle_volume' | 'equal';
    payouts?: Array<{
      label: string;
      amountUsdc: number;
      sharePercent: number;
    }>;
    settleExplorerUrl?: string | null;
    payoutExplorerUrl?: string | null;
    targets: NotificationTarget[];
  }): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    const weightLabel =
      params.weightingMode === 'winning_shares'
        ? 'weighted by winning shares'
        : params.weightingMode === 'battle_volume'
          ? 'weighted by battle volume'
          : 'equal split';

    const rewardHtml =
      params.prizePoolUsdc > 0
        ? params.rewardedTraders > 0
          ? `💰 Prize Pool: <b>$${params.prizePoolUsdc.toLocaleString('en-US')} USDC</b> distributed to <b>${params.rewardedTraders}</b> member(s) (<i>${weightLabel}</i>)`
          : `💰 Prize Pool: <b>$${params.prizePoolUsdc.toLocaleString('en-US')} USDC</b> awarded to <b>${escapeHtml(params.winnerCommunityName)}</b>.`
        : `🏆 Bragging rights awarded to <b>${escapeHtml(params.winnerCommunityName)}</b>.`;

    const rewardMd =
      params.prizePoolUsdc > 0
        ? params.rewardedTraders > 0
          ? `💰 Prize Pool: **$${params.prizePoolUsdc.toLocaleString('en-US')} USDC** distributed to **${params.rewardedTraders}** member(s) (*${weightLabel}*)`
          : `💰 Prize Pool: **$${params.prizePoolUsdc.toLocaleString('en-US')} USDC** awarded to **${params.winnerCommunityName}**.`
        : `🏆 Bragging rights awarded to **${params.winnerCommunityName}**.`;

    const payoutLinesHtml =
      params.payouts && params.payouts.length > 0
        ? [
            ``,
            `💸 <b>Winner Payouts:</b>`,
            ...params.payouts.slice(0, 15).map(
              (p) =>
                `• <b>${escapeHtml(p.label)}</b> won <b>$${p.amountUsdc.toFixed(2)} USDC</b> (${p.sharePercent.toFixed(1)}% of $${params.prizePoolUsdc.toLocaleString('en-US')})`,
            ),
            ...(params.payouts.length > 15
              ? [`• <i>...and ${params.payouts.length - 15} more member(s)</i>`]
              : []),
          ]
        : [];

    const payoutLinesMd =
      params.payouts && params.payouts.length > 0
        ? [
            '',
            '💸 **Winner Payouts:**',
            ...params.payouts.slice(0, 15).map(
              (p) =>
                `• **${p.label}** won **$${p.amountUsdc.toFixed(2)} USDC** (${p.sharePercent.toFixed(1)}% of $${params.prizePoolUsdc.toLocaleString('en-US')})`,
            ),
            ...(params.payouts.length > 15
              ? [`• *...and ${params.payouts.length - 15} more member(s)*`]
              : []),
          ]
        : [];

    const solscanLinksHtml = [
      params.payoutExplorerUrl
        ? `<a href="${params.payoutExplorerUrl}">View Payout Tx on Solscan</a>`
        : '',
      params.settleExplorerUrl
        ? `<a href="${params.settleExplorerUrl}">View Settlement on Solscan</a>`
        : '',
    ].filter(Boolean);

    const solscanLinksMd = [
      params.payoutExplorerUrl
        ? `[View Payout Tx on Solscan](<${params.payoutExplorerUrl}>)`
        : '',
      params.settleExplorerUrl
        ? `[View Settlement on Solscan](<${params.settleExplorerUrl}>)`
        : '',
    ].filter(Boolean);

    const tgText = [
      `🏆 <b>COMMUNITY BATTLE COMPLETED</b>`,
      `<b>${escapeHtml(params.battleTitle)}</b>`,
      ``,
      `🥇 Winner: <b>${escapeHtml(params.winnerCommunityName)}</b>`,
      rewardHtml,
      ...payoutLinesHtml,
      ...(solscanLinksHtml.length > 0
        ? [``, `🔗 ${solscanLinksHtml.join(' · ')}`]
        : []),
      ``,
      `Check /balance to view your updated on-chain USDC balance!`,
    ].join('\n');

    const discordPayload: Record<string, unknown> = {
      embeds: [
        {
          color: 0xf59e0b,
          title: `🏆 COMMUNITY BATTLE COMPLETED — ${params.battleTitle}`,
          description: [
            `🥇 Winner: **${params.winnerCommunityName}**`,
            rewardMd,
            ...payoutLinesMd,
            ...(solscanLinksMd.length > 0
              ? ['', `🔗 ${solscanLinksMd.join(' · ')}`]
              : []),
            '',
            'Run `/profile` to view your updated on-chain USDC balance!',
          ].join('\n'),
        },
      ],
    };

    for (const target of params.targets) {
      if (target.platform === 'telegram' && this.telegramBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postTelegram(target.platformCommunityId, tgText);
        if (ok) sent += 1;
        else failed += 1;
      } else if (target.platform === 'discord' && this.discordBotToken) {
        if (target.platformCommunityId.startsWith('dm:')) continue;
        const ok = await this.postDiscord(
          target.platformCommunityId,
          discordPayload,
        );
        if (ok) sent += 1;
        else failed += 1;
      }
    }

    return { sent, failed };
  }
}
