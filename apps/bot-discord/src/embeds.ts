import type {
  BattleView,
  MarketProposalView,
  MarketSummary,
} from '@social-prediction/core';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';

function oddsBar(yesPercent: number): string {
  const filled = Math.round(yesPercent / 10);
  return '🟩'.repeat(filled) + '🟥'.repeat(10 - filled);
}

function progressBar(current: number, total: number): string {
  const ratio = Math.min(1, total > 0 ? current / total : 0);
  const filled = Math.round(ratio * 10);
  return '🟦'.repeat(filled) + '⬜'.repeat(10 - filled);
}

export function buildMarketEmbed(market: MarketSummary): EmbedBuilder {
  const authorName =
    market.source === 'community'
      ? `🏘️ ${market.communityName || 'Community'} Market · #${market.shortId}`
      : `${market.curated ? '⭐ ' : ''}🪐 Jupiter · ${market.category.toUpperCase()} · #${market.shortId}`;

  const embed = new EmbedBuilder()
    .setColor(market.status === 'resolved' ? 0x6366f1 : 0x10b981)
    .setAuthor({ name: authorName })
    .setTitle(market.question)
    .setDescription(
      [
        market.source === 'jupiter' ? `*${market.eventTitle}*` : '',
        oddsBar(market.odds.yesPercent),
        `**YES ${market.odds.yesPercent}%** ($${market.yesPrice.toFixed(2)})  ·  **NO ${market.odds.noPercent}%** ($${market.noPrice.toFixed(2)})`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .addFields(
      {
        name: 'Volume',
        value: `$${market.totalVolume.toLocaleString()}`,
        inline: true,
      },
      {
        name: 'Status',
        value:
          market.status === 'proposed'
            ? `PROPOSED (${market.proposedOutcome?.toUpperCase()})`
            : market.status === 'disputed'
              ? 'DISPUTED (Frozen)'
              : market.status === 'resolved'
                ? `RESOLVED (${market.outcome?.toUpperCase()})`
                : market.status === 'cancelled'
                  ? 'CANCELLED (Refund)'
                  : 'OPEN',
        inline: true,
      },
    )
    .setFooter({
      text:
        market.source === 'community'
          ? 'Community-Approved Market · Social Prediction Protocol'
          : 'Powered by Jupiter Prediction Markets · Solana',
    });

  if (market.imageUrl) {
    embed.setThumbnail(market.imageUrl);
  }

  return embed;
}

export function buildMarketButtons(
  market: MarketSummary,
  options?: { showCurate?: boolean },
): ActionRowBuilder<ButtonBuilder>[] {
  if (market.status === 'open') {
    const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:yes:10`)
        .setLabel('YES $10')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:yes:50`)
        .setLabel('YES $50')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:no:10`)
        .setLabel('NO $10')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:no:50`)
        .setLabel('NO $50')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`refresh:${market.shortId}`)
        .setLabel('Refresh')
        .setStyle(ButtonStyle.Secondary),
    );
    if (options?.showCurate && market.source === 'jupiter' && !market.curated) {
      const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`curate:${market.shortId}`)
          .setLabel('⭐ Curate to Server')
          .setStyle(ButtonStyle.Primary),
      );
      return [row1, row2];
    }
    return [row1];
  }

  if (market.status === 'proposed') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`dispute_hint:${market.shortId}`)
          .setLabel('⚠️ Dispute')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`finalize:${market.shortId}`)
          .setLabel('✅ Finalize')
          .setStyle(ButtonStyle.Success),
      ),
    ];
  }

  if (
    (market.status === 'resolved' || market.status === 'cancelled') &&
    market.source === 'community'
  ) {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`claim:${market.shortId}`)
          .setLabel(
            market.status === 'cancelled' ? 'Claim Refund' : 'Claim Winnings',
          )
          .setStyle(ButtonStyle.Primary),
      ),
    ];
  }

  return [];
}

export function buildProposalEmbed(proposal: MarketProposalView): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x3b82f6)
    .setAuthor({
      name: `🗳️ Market Proposal · #${proposal.shortId} · Proposed by ${proposal.proposerName}`,
    })
    .setTitle(proposal.question)
    .setDescription(
      [
        progressBar(proposal.approvalCount, proposal.requiredVotes),
        `👍 Approvals: **${proposal.approvalCount} / ${proposal.requiredVotes}**`,
        '',
        `Reaching **${proposal.requiredVotes} unique approvals** automatically launches this as a live tradeable market.`,
      ].join('\n'),
    )
    .setFooter({ text: `${proposal.communityName} · Social Prediction Protocol` });
}

export function buildProposalButtons(
  proposal: MarketProposalView,
): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`approve:${proposal.shortId}`)
        .setLabel(
          `👍 Approve (${proposal.approvalCount}/${proposal.requiredVotes})`,
        )
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

export function buildBattleEmbed(battle: BattleView): EmbedBuilder {
  const medals = ['🥇', '🥈', '🥉'];
  const standingLines =
    battle.standings.length === 0
      ? ['No communities have entered yet. Click **Join Battle** below!']
      : battle.standings.map((s) => {
          const prefix = medals[s.rank - 1] ?? `${s.rank}.`;
          return `${prefix} **${s.communityName}** (${s.platform.toUpperCase()}) — **${s.accuracyPercent}%** accuracy · $${s.totalVolume.toLocaleString()} vol · ${s.activeTraders} traders`;
        });

  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`⚔️ ${battle.title}`)
    .setDescription(
      [battle.description, '', ...standingLines].filter((x) => x !== null).join('\n'),
    )
    .setFooter({
      text: `${battle.marketCount} battle markets · Ends ${new Date(battle.endsAt).toLocaleDateString()}`,
    });
}

export function buildBattleButtons(
  battle: BattleView,
): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`battle_join:${battle.id}`)
        .setLabel('Join with This Server')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}
