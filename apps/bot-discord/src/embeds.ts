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

export interface DiscordMarketPagination {
  index: number;
  total: number;
}

export function buildMarketEmbed(
  market: MarketSummary,
  pagination?: DiscordMarketPagination,
): EmbedBuilder {
  const authorName =
    market.source === 'community'
      ? `🏘️ ${market.communityName || 'Community'} Market · #${market.shortId}`
      : `${market.curated ? '⭐ ' : ''}🪐 Jupiter · ${market.category.toUpperCase()} · #${market.shortId}`;

  const isH2H = Boolean(market.counterpartMarketId);
  const showEventLine =
    market.source === 'jupiter' &&
    !isH2H &&
    Boolean(market.eventTitle) &&
    !market.question.toLowerCase().includes(market.eventTitle.toLowerCase());
  const yesLabel = market.yesLabel || 'YES';
  const noLabel = market.noLabel || 'NO';

  const embed = new EmbedBuilder()
    .setColor(market.status === 'resolved' ? 0x6366f1 : 0x10b981)
    .setAuthor({ name: authorName })
    .setTitle(market.question)
    .setDescription(
      [
        showEventLine ? `*${market.eventTitle}*` : '',
        oddsBar(market.odds.yesPercent),
        `**${yesLabel} ${market.odds.yesPercent}%** ($${market.yesPrice.toFixed(2)})  ·  **${noLabel} ${market.odds.noPercent}%** ($${market.noPrice.toFixed(2)})`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .addFields(
      {
        name: 'Volume',
        value: `$${market.totalVolume.toLocaleString('en-US')}`,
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
      text: [
        pagination && pagination.total > 0
          ? `Market ${pagination.index + 1} / ${pagination.total}`
          : '',
        market.source === 'community'
          ? 'Community-Approved Market · Social Prediction Protocol'
          : 'Powered by Jupiter Prediction Markets · Solana',
      ]
        .filter(Boolean)
        .join(' · '),
    });

  if (market.imageUrl) {
    embed.setThumbnail(market.imageUrl);
  }

  return embed;
}

export function buildMarketButtons(
  market: MarketSummary,
  options?: { showCurate?: boolean; pagination?: DiscordMarketPagination },
): ActionRowBuilder<ButtonBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  const yesBtn = (market.yesLabel || 'YES').slice(0, 14);
  const noBtn = (market.noLabel || 'NO').slice(0, 14);
  if (market.status === 'open') {
    const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:yes:10`)
        .setLabel(`${yesBtn} $10`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:yes:50`)
        .setLabel(`${yesBtn} $50`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:no:10`)
        .setLabel(`${noBtn} $10`)
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`trade:${market.shortId}:no:50`)
        .setLabel(`${noBtn} $50`)
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(
          options?.pagination
            ? `refresh:${market.shortId}:${options.pagination.index}`
            : `refresh:${market.shortId}`,
        )
        .setLabel('Refresh')
        .setStyle(ButtonStyle.Secondary),
    );
    rows.push(row1);
    if (options?.showCurate && market.source === 'jupiter' && !market.curated) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`curate:${market.shortId}`)
            .setLabel('⭐ Curate to Server')
            .setStyle(ButtonStyle.Primary),
        ),
      );
    }
  } else if (market.status === 'proposed') {
    rows.push(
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
    );
  } else if (
    (market.status === 'resolved' || market.status === 'cancelled') &&
    market.source === 'community'
  ) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`claim:${market.shortId}`)
          .setLabel(
            market.status === 'cancelled' ? 'Claim Refund' : 'Claim Winnings',
          )
          .setStyle(ButtonStyle.Primary),
      ),
    );
  }

  if (options?.pagination && options.pagination.total > 1) {
    const { index, total } = options.pagination;
    const prevIdx = (index - 1 + total) % total;
    const nextIdx = (index + 1) % total;
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mkt_nav:prev:${prevIdx}`)
          .setLabel('◀️ Prev')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('mkt_noop')
          .setLabel(`${index + 1} / ${total}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId(`mkt_nav:next:${nextIdx}`)
          .setLabel('Next ▶️')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  return rows;
}

export function buildProposalEmbed(proposal: MarketProposalView): EmbedBuilder {
  const embed = new EmbedBuilder()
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

  if (proposal.imageUrl) {
    embed.setThumbnail(proposal.imageUrl);
  }

  return embed;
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
      ? ['No communities have entered yet. Admins can join via **Dashboard → Battles** or click **Join** below!']
      : battle.standings.map((s) => {
          const prefix = medals[s.rank - 1] ?? `${s.rank}.`;
          return `${prefix} **${s.communityName}** (${s.platform.toUpperCase()}) — **${s.accuracyPercent}%** accuracy · $${s.totalVolume.toLocaleString('en-US')} vol · ${s.activeTraders} traders`;
        });

  const marketLines =
    battle.markets && battle.markets.length > 0
      ? [
          '',
          '📊 **Eligible Battle Markets:**',
          ...battle.markets
            .slice(0, 6)
            .map((m) => `• \`#${m.shortId}\` ${m.question}`),
        ]
      : [];

  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`⚔️ ${battle.title}`)
    .setDescription(
      [
        battle.description || '',
        battle.prizePoolUsdc > 0
          ? `💰 Prize Pool: **$${battle.prizePoolUsdc.toLocaleString('en-US')} USDC**`
          : '',
        `🎯 **How to Win:** ${
          battle.winCriteria ||
          'Highest prediction accuracy (%) on battle markets (tie-breakers: volume, active traders).'
        }`,
        ...marketLines,
        '',
        '🏆 **Standings:**',
        ...standingLines,
      ]
        .filter((x) => x !== '')
        .join('\n'),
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
