import type { BattleView, MarketSummary } from '@social-prediction/core';
import { InlineKeyboard } from 'grammy';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function oddsBar(yesPercent: number): string {
  const filled = Math.round(yesPercent / 10);
  return '🟩'.repeat(filled) + '🟥'.repeat(10 - filled);
}

function formatResolutionDate(iso?: string | null): string {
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

export interface MarketPagination {
  index: number;
  total: number;
  ownerId: string;
  ownerLabel?: string;
}

export function formatMarketCard(
  market: MarketSummary,
  pagination?: MarketPagination,
): string {
  const header =
    market.source === 'community'
      ? `🏘️ <b>${escapeHtml(market.communityName || 'Community')} Market</b>`
      : `${market.curated ? '⭐ ' : ''}🪐 <b>Jupiter · ${escapeHtml(market.category.toUpperCase())}</b>`;

  let statusLine = '';
  if (market.status === 'proposed') {
    const ends = market.challengeEndsAt
      ? ` · ends ${formatResolutionDate(market.challengeEndsAt)}`
      : '';
    statusLine = `\n⏳ <b>PROPOSED: ${market.proposedOutcome?.toUpperCase()}</b> (Challenge window${ends})`;
  } else if (market.status === 'disputed') {
    statusLine = `\n⚖️ <b>DISPUTED — Payouts Frozen</b>`;
  } else if (market.status === 'resolved') {
    statusLine = `\n🏁 <b>RESOLVED: ${market.outcome?.toUpperCase()}</b>`;
  } else if (market.status === 'cancelled') {
    statusLine = `\n🚫 <b>CANCELLED — 100% Refund Available</b>`;
  }

  const yesLabel = market.yesLabel || 'YES';
  const noLabel = market.noLabel || 'NO';
  const isH2H = Boolean(market.counterpartMarketId);
  const pageLine =
    pagination && pagination.total > 0
      ? `\n📄 Market <b>${pagination.index + 1} / ${pagination.total}</b>${
          pagination.ownerLabel
            ? ` · ${escapeHtml(pagination.ownerLabel)}'s view`
            : ''
        }`
      : '';

  const showEventLine =
    market.source === 'jupiter' &&
    !isH2H &&
    Boolean(market.eventTitle) &&
    !market.question.toLowerCase().includes(market.eventTitle.toLowerCase());

  return [
    `${header} · <code>#${market.shortId}</code>`,
    showEventLine ? `<i>${escapeHtml(market.eventTitle)}</i>` : '',
    ``,
    `<b>${escapeHtml(market.question)}</b>`,
    ``,
    `${oddsBar(market.odds.yesPercent)}`,
    `${isH2H ? '🔵' : '✅'} <b>${escapeHtml(yesLabel)} ${market.odds.yesPercent}%</b> ($${market.yesPrice.toFixed(2)})  |  ${isH2H ? '🔴' : '❌'} <b>${escapeHtml(noLabel)} ${market.odds.noPercent}%</b> ($${market.noPrice.toFixed(2)})`,
    ``,
    `💰 Volume: <b>$${market.totalVolume.toLocaleString('en-US')}</b>`,
    `📅 Resolves: <b>${formatResolutionDate(market.closesAt)}</b>${statusLine}${pageLine}`,
  ]
    .filter((l, i) => l !== '' || i === 2 || i === 4 || i === 7)
    .join('\n');
}

export function marketKeyboard(
  market: MarketSummary,
  pagination?: MarketPagination,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  const yesBtn = (market.yesLabel || 'YES').slice(0, 14);
  const noBtn = (market.noLabel || 'NO').slice(0, 14);
  const refreshCb = pagination
    ? `refresh:${market.shortId}:${pagination.ownerId}:${pagination.index}`
    : `refresh:${market.shortId}`;
  if (market.status === 'open') {
    kb.text(`${yesBtn} · Quick Bet`, `trade_quick:${market.shortId}:yes`)
      .text(`${noBtn} · Quick Bet`, `trade_quick:${market.shortId}:no`)
      .row()
      .text(`${yesBtn} · Custom $`, `trade_custom:${market.shortId}:yes`)
      .text(`${noBtn} · Custom $`, `trade_custom:${market.shortId}:no`)
      .row()
      .text('⚙️ My Bet Size', 'my_bet_size')
      .text('🔄 Refresh Price', refreshCb);
  } else if (market.status === 'proposed' && market.source === 'community') {
    kb.text('⚠️ Dispute Outcome', `dispute_start:${market.shortId}`).text(
      '✅ Finalize',
      `finalize:${market.shortId}`,
    );
  } else if (
    (market.status === 'resolved' || market.status === 'cancelled') &&
    market.source === 'community'
  ) {
    kb.text(
      market.status === 'cancelled' ? '💸 Claim Refund' : '💸 Claim Winnings',
      `claim:${market.shortId}`,
    );
  }
  if (pagination && pagination.total > 1) {
    const prevIdx =
      (pagination.index - 1 + pagination.total) % pagination.total;
    const nextIdx = (pagination.index + 1) % pagination.total;
    kb.row()
      .text('◀️ Prev', `mkt_nav:${pagination.ownerId}:${prevIdx}`)
      .text(`${pagination.index + 1} / ${pagination.total}`, 'mkt_noop')
      .text('Next ▶️', `mkt_nav:${pagination.ownerId}:${nextIdx}`);
  }
  return kb;
}

export function formatBattleCard(battle: BattleView): string {
  const lines = [
    `⚔️ <b>COMMUNITY BATTLE</b>`,
    `<b>${escapeHtml(battle.title)}</b>`,
    battle.description ? `<i>${escapeHtml(battle.description)}</i>` : '',
    battle.prizePoolUsdc > 0
      ? `💰 Prize Pool: <b>$${battle.prizePoolUsdc.toLocaleString('en-US')} USDC</b>`
      : '',
    `🎯 <b>How to Win:</b> ${escapeHtml(
      battle.winCriteria ||
        'Highest prediction accuracy (%) on battle markets (tie-breakers: volume, active traders).',
    )}`,
    ``,
  ].filter((l, idx) => l !== '' || idx === 5);

  if (battle.markets && battle.markets.length > 0) {
    lines.push(`📊 <b>Eligible Battle Markets:</b>`);
    for (const m of battle.markets.slice(0, 6)) {
      lines.push(`• <code>#${m.shortId}</code> ${escapeHtml(m.question)}`);
    }
    lines.push(``);
  }

  lines.push(`🏆 <b>Standings:</b>`);
  if (battle.standings.length === 0) {
    lines.push('No communities have joined yet. Admins can join via Dashboard → Battles.');
  } else {
    const medals = ['🥇', '🥈', '🥉'];
    for (const s of battle.standings) {
      const prefix = medals[s.rank - 1] ?? `${s.rank}.`;
      lines.push(
        `${prefix} <b>${escapeHtml(s.communityName)}</b> (${s.platform.toUpperCase()}) — <b>${s.accuracyPercent}%</b> accuracy · $${s.totalVolume.toLocaleString('en-US')} vol · ${s.activeTraders} traders`,
      );
    }
  }

  return lines.join('\n');
}
