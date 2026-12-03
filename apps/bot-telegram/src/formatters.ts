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

export function formatMarketCard(market: MarketSummary): string {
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

  return [
    `${header} · <code>#${market.shortId}</code>`,
    market.source === 'jupiter' && !isH2H
      ? `<i>${escapeHtml(market.eventTitle)}</i>`
      : '',
    ``,
    `<b>${escapeHtml(market.question)}</b>`,
    ``,
    `${oddsBar(market.odds.yesPercent)}`,
    `${isH2H ? '🔵' : '✅'} <b>${escapeHtml(yesLabel)} ${market.odds.yesPercent}%</b> ($${market.yesPrice.toFixed(2)})  |  ${isH2H ? '🔴' : '❌'} <b>${escapeHtml(noLabel)} ${market.odds.noPercent}%</b> ($${market.noPrice.toFixed(2)})`,
    ``,
    `💰 Volume: <b>$${market.totalVolume.toLocaleString()}</b>`,
    `📅 Resolves: <b>${formatResolutionDate(market.closesAt)}</b>${statusLine}`,
  ]
    .filter((l, i) => l !== '' || i === 2 || i === 4 || i === 7)
    .join('\n');
}

export function marketKeyboard(market: MarketSummary): InlineKeyboard {
  const kb = new InlineKeyboard();
  const yesBtn = (market.yesLabel || 'YES').slice(0, 14);
  const noBtn = (market.noLabel || 'NO').slice(0, 14);
  if (market.status === 'open') {
    kb.text(`${yesBtn} · Quick Bet`, `trade_quick:${market.shortId}:yes`)
      .text(`${noBtn} · Quick Bet`, `trade_quick:${market.shortId}:no`)
      .row()
      .text(`${yesBtn} · Custom $`, `trade_custom:${market.shortId}:yes`)
      .text(`${noBtn} · Custom $`, `trade_custom:${market.shortId}:no`)
      .row()
      .text('⚙️ My Bet Size', 'my_bet_size')
      .text('🔄 Refresh Price', `refresh:${market.shortId}`);
  } else if (
    (market.status === 'resolved' || market.status === 'cancelled') &&
    market.source === 'community'
  ) {
    kb.text(
      market.status === 'cancelled' ? '💸 Claim Refund' : '💸 Claim Winnings',
      `claim:${market.shortId}`,
    );
  }
  return kb;
}

export function formatBattleCard(battle: BattleView): string {
  const lines = [
    `⚔️ <b>COMMUNITY BATTLE</b>`,
    `<b>${escapeHtml(battle.title)}</b>`,
    battle.description ? `<i>${escapeHtml(battle.description)}</i>` : '',
    ``,
  ].filter((l) => l !== '');

  if (battle.standings.length === 0) {
    lines.push('No communities have joined yet.');
  } else {
    const medals = ['🥇', '🥈', '🥉'];
    for (const s of battle.standings) {
      const prefix = medals[s.rank - 1] ?? `${s.rank}.`;
      lines.push(
        `${prefix} <b>${escapeHtml(s.communityName)}</b> (${s.platform.toUpperCase()}) — <b>${s.accuracyPercent}%</b> accuracy · $${s.totalVolume.toLocaleString()} vol · ${s.activeTraders} traders`,
      );
    }
  }

  return lines.join('\n');
}
