import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import {
  type ActorContext,
  type MarketSummary,
  type PositionView,
  ProtocolApiClient,
  ProtocolApiError,
} from '@social-prediction/core';
import dotenv from 'dotenv';
import { Bot, type Context, InlineKeyboard, webhookCallback } from 'grammy';
import {
  type MarketPagination,
  formatBattleCard,
  formatMarketCard,
  marketKeyboard,
} from './formatters.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

const isServerless = Boolean(
  process.env.VERCEL || process.env.TELEGRAM_WEBHOOK_MODE === '1',
);

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token && !isServerless) {
  console.error('[bot-telegram] TELEGRAM_BOT_TOKEN is required in .env');
  process.exit(1);
}

function resolveApiBaseUrl(): string {
  const configured = process.env.API_BASE_URL?.trim();
  const isLocalUrl =
    configured &&
    (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(configured));
  if (configured && !(isServerless && isLocalUrl)) {
    return configured.replace(/\/$/, '');
  }
  if (process.env.PUBLIC_APP_URL) {
    return `${process.env.PUBLIC_APP_URL.replace(/\/$/, '')}/api`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.replace(/^https?:\/\//, '').replace(/\/$/, '')}/api`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}/api`;
  }
  return 'http://localhost:3001';
}

const api = new ProtocolApiClient(
  resolveApiBaseUrl(),
  process.env.API_INTERNAL_KEY || 'dev-internal-adapter-key-change-me',
);

const bot = new Bot(token || '000000:placeholder-token-for-build');

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatMarketTitle(market: {
  question?: string;
  eventTitle?: string;
  shortId: string;
}): string {
  const q = (market.question || '').trim();
  const ev = (market.eventTitle || '').trim();
  const full =
    ev && q && !q.toLowerCase().includes(ev.toLowerCase())
      ? `${ev}: ${q}`
      : q || `#${market.shortId}`;
  return truncateText(full, 88);
}

function buildPortfolioView(balanceUsdc: number, positions: PositionView[]): {
  text: string;
  keyboard?: InlineKeyboard;
} {
  const rankPosition = (p: PositionView) => {
    if (!p.claimed && p.claimablePayout > 0) return 0; // Claimable first
    if (p.status === 'open' || p.status === 'proposed' || p.status === 'disputed')
      return 1; // Active positions next
    return 2; // Settled / claimed history last
  };
  const sorted = [...positions].sort((a, b) => rankPosition(a) - rankPosition(b));
  const shown = sorted.slice(0, 12);

  const lines = [
    `💼 <b>Portfolio</b> — Balance: <b>$${balanceUsdc.toLocaleString('en-US')} USDC</b>`,
    ``,
  ];

  shown.forEach((p, idx) => {
    const title = escapeHtml(
      truncateText(p.question || `Market #${p.marketShortId}`, 74),
    );
    const sideBadge = p.side === 'yes' ? '✅ YES' : '❌ NO';
    let statusBadge = '🟢 Open';
    if (p.claimed) {
      statusBadge = '✅ Claimed';
    } else if (p.claimablePayout > 0) {
      statusBadge = `💸 Claimable: $${p.claimablePayout.toLocaleString('en-US')}`;
    } else if (p.status === 'resolved') {
      statusBadge = '🏁 Lost';
    } else if (p.status === 'cancelled') {
      statusBadge = '🚫 Cancelled';
    } else if (p.status === 'disputed') {
      statusBadge = '⚖️ Disputed';
    } else if (p.status === 'proposed') {
      statusBadge = '⏳ Proposed';
    }

    const valueStr =
      p.status === 'open' || p.status === 'proposed' || p.status === 'disputed'
        ? `$${p.estimatedValue.toLocaleString('en-US')} est.`
        : `$${p.costBasis.toLocaleString('en-US')} bet`;

    lines.push(
      `<b>${idx + 1}. ${title}</b>\n   ${sideBadge} · ${p.shares} shares (${valueStr}) · ${statusBadge}`,
    );
  });

  if (sorted.length > shown.length) {
    lines.push(
      `\n<i>…and ${sorted.length - shown.length} older settled position${sorted.length - shown.length === 1 ? '' : 's'}.</i>`,
    );
  }

  const claimableMarkets = Array.from(
    new Map(
      sorted
        .filter((p) => !p.claimed && p.claimablePayout > 0)
        .map((p) => [
          p.marketShortId,
          { payout: p.claimablePayout, question: p.question },
        ]),
    ).entries(),
  );

  let keyboard: InlineKeyboard | undefined;
  if (claimableMarkets.length > 0) {
    keyboard = new InlineKeyboard();
    for (const [shortId, info] of claimableMarkets.slice(0, 6)) {
      const shortQ = truncateText(info.question || `#${shortId}`, 26);
      keyboard
        .text(
          `💸 Claim $${info.payout.toLocaleString('en-US')} · ${shortQ}`,
          `claim:${shortId}`,
        )
        .row();
    }
  }

  return { text: lines.join('\n\n').replace('\n\n\n', '\n\n'), keyboard };
}

// Per-user customizable Quick Bet size (persisted to disk so it survives restarts)
const DEFAULT_QUICK_BET_USDC = 10;
const PRESETS_FILE = resolve(process.cwd(), '.user-bet-presets.json');
const userQuickBetUsdc = new Map<string, number>();

try {
  if (existsSync(PRESETS_FILE)) {
    const parsed = JSON.parse(readFileSync(PRESETS_FILE, 'utf8')) as Record<
      string,
      number
    >;
    for (const [uid, amt] of Object.entries(parsed)) {
      if (Number.isFinite(amt) && amt > 0) userQuickBetUsdc.set(uid, amt);
    }
  }
} catch {
  // Ignore malformed cache file
}

function getUserQuickBet(telegramUserId: number | string): number {
  return userQuickBetUsdc.get(String(telegramUserId)) ?? DEFAULT_QUICK_BET_USDC;
}

function setUserQuickBet(telegramUserId: number | string, amountUsdc: number) {
  userQuickBetUsdc.set(String(telegramUserId), amountUsdc);
  if (isServerless) return;
  try {
    writeFileSync(
      PRESETS_FILE,
      JSON.stringify(Object.fromEntries(userQuickBetUsdc.entries()), null, 2),
      'utf8',
    );
  } catch {
    // Non-fatal if disk write fails
  }
}

// Pending custom-amount bet prompts keyed by `${chatId}:${userId}`
const pendingCustomBets = new Map<
  string,
  { shortId: string; side: 'yes' | 'no'; expiresAt: number }
>();

// Pending dispute reason prompts keyed by `${chatId}:${userId}`
const pendingDisputes = new Map<
  string,
  { shortId: string; expiresAt: number }
>();

// Active faucet cooldown countdown timers keyed by `${chatId}:${userId}`
const faucetCountdownTimers = new Map<string, ReturnType<typeof setInterval>>();

// Per-user market browser cache keyed by `${chatId}:${userId}` so navigating Prev/Next never affects other users
const userMarketBrowser = new Map<
  string,
  { markets: MarketSummary[]; ownerLabel: string; fetchedAt: number }
>();
const MARKET_BROWSER_TTL_MS = 5 * 60 * 1000;

async function getUserMarkets(
  ctx: Context,
  actor: ActorContext,
  forceRefresh = false,
): Promise<MarketSummary[]> {
  const key = `${ctx.chat?.id ?? 'dm'}:${ctx.from?.id ?? '0'}`;
  const cached = userMarketBrowser.get(key);
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < MARKET_BROWSER_TTL_MS
  ) {
    return cached.markets;
  }
  const list = await api.listMarkets(actor, { filter: 'curated', limit: 20 });
  userMarketBrowser.set(key, {
    markets: list,
    ownerLabel: mentionUser(ctx),
    fetchedAt: Date.now(),
  });
  return list;
}

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

function isGroupChat(ctx: Context): boolean {
  const type = ctx.chat?.type;
  return type === 'group' || type === 'supergroup';
}

async function extractActor(ctx: Context): Promise<ActorContext> {
  const from = ctx.from;
  if (!from) {
    throw new Error('Unable to identify Telegram user');
  }

  const chat = ctx.chat;
  const isGroup = isGroupChat(ctx);

  return {
    platform: 'telegram',
    platformUserId: String(from.id),
    handle: from.username || `tg_${from.id}`,
    displayName: [from.first_name, from.last_name].filter(Boolean).join(' '),
    platformCommunityId: isGroup && chat ? String(chat.id) : `dm:${from.id}`,
    communityName:
      isGroup && chat && 'title' in chat
        ? chat.title
        : `${from.first_name || 'Personal'}'s Space`,
    isCommunityAdmin: false,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function mentionUser(ctx: Context): string {
  if (ctx.from?.username) return `@${escapeHtml(ctx.from.username)}`;
  return escapeHtml(ctx.from?.first_name || 'Trader');
}

function handleError(ctx: Context, err: unknown) {
  const msg =
    err instanceof ProtocolApiError
      ? err.message
      : err instanceof Error
        ? err.message
        : 'Unexpected error';
  return ctx.reply(`⚠️ ${msg}`);
}

async function sendMarketCard(
  ctx: Context,
  market: MarketSummary,
  pagination?: MarketPagination,
) {
  const text = formatMarketCard(market, pagination);
  const keyboard = marketKeyboard(market, pagination);

  if (market.imageUrl) {
    try {
      await ctx.replyWithPhoto(market.imageUrl, {
        caption: text,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      });
      return;
    } catch {
      // Fallback to text card if Telegram cannot fetch remote image
    }
  }

  await ctx.reply(text, {
    parse_mode: 'HTML',
    reply_markup: keyboard,
  });
}

async function updateMarketCard(
  ctx: Context,
  market: MarketSummary,
  pagination?: MarketPagination,
) {
  const text = formatMarketCard(market, pagination);
  const keyboard = marketKeyboard(market, pagination);
  const msg = ctx.callbackQuery?.message;
  const hasPhoto = Boolean(msg && 'photo' in msg && msg.photo?.length);

  if (market.imageUrl && hasPhoto) {
    try {
      await ctx.editMessageMedia(
        {
          type: 'photo',
          media: market.imageUrl,
          caption: text,
          parse_mode: 'HTML',
        },
        { reply_markup: keyboard },
      );
      return;
    } catch {
      // Fallback if Telegram cannot fetch the new remote image or message is unchanged
    }
  }

  if (!market.imageUrl && !hasPhoto) {
    await ctx.editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
    return;
  }

  // Transitioning between photo card and text-only card: replace in-place so the chat stays 1 message
  await sendMarketCard(ctx, market, pagination);
  await ctx.deleteMessage().catch(() => {});
}

bot.command('start', async (ctx) => {
  try {
    const payload = (ctx.match || '').trim();
    if (payload.startsWith('login_') && !isGroupChat(ctx) && ctx.from) {
      const code = payload.slice('login_'.length).trim();
      const displayName =
        [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') ||
        ctx.from.username ||
        `User ${ctx.from.id}`;
      await api.confirmTelegramLogin({
        code,
        telegramUserId: String(ctx.from.id),
        handle: ctx.from.username || `tg_${ctx.from.id}`,
        displayName,
      });
      await ctx.reply(
        `✅ <b>Dashboard Login Confirmed!</b>\n\nWelcome, <b>${displayName}</b>. Switch back to your browser — you are now signed in to the Community Owner Dashboard.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    const actor = await extractActor(ctx);
    const profile = await api.getProfile(actor);
    const inGroup = isGroupChat(ctx);
    const botUsername = ctx.me?.username;
    const dashboardUrl =
      process.env.DASHBOARD_URL || process.env.WEB_BASE_URL || '';
    const isHttpsDashboard = dashboardUrl.startsWith('https://');
    const solscanCluster = process.env.SOLANA_RPC_URL?.includes('mainnet')
      ? ''
      : '?cluster=devnet';
    const walletSolscanUrl = `https://solscan.io/account/${profile.managedPubkey}${solscanCluster}`;

    if (inGroup) {
      const kb = new InlineKeyboard()
        .text('📊 Browse Markets', 'menu:markets')
        .text('💧 Claim Test USDC', 'menu:faucet')
        .row()
        .text('💼 My Portfolio', 'menu:portfolio')
        .text('🏆 Leaderboard', 'menu:leaderboard')
        .row()
        .text('⚔️ Active Battles', 'menu:battle');
      if (botUsername) {
        kb.url('💳 Open Wallet in DM', `https://t.me/${botUsername}?start=wallet`);
      }

      await ctx.reply(
        [
          `🪐 <b>Social Prediction</b>`,
          `<i>Trade live crypto, esports, sports &amp; community markets right inside this group — gasless on Solana.</i>`,
          ``,
          `💵 Your Balance: <b>$${profile.balanceUsdc.toLocaleString('en-US')} USDC</b>`,
          `📈 Stats: <b>${profile.totalTrades}</b> trades · <b>${profile.accuracyPercent}%</b> accuracy`,
          ``,
          `<b>What you can do here:</b>`,
          `• Tap <b>Browse Markets</b> to bet with 1 click (every bet settles on-chain with a Solscan link)`,
          `• Tip friends on-chain with <code>/tip @username 10</code>`,
          `• Compete together in <b>Cross-Community Battles</b> for USDC prizes`,
        ].join('\n'),
        {
          parse_mode: 'HTML',
          reply_markup: kb,
          link_preview_options: { is_disabled: true },
        },
      );
      return;
    }

    const quickBet = ctx.from ? getUserQuickBet(ctx.from.id) : DEFAULT_QUICK_BET_USDC;
    const kb = new InlineKeyboard()
      .text('💧 Claim 1,000 Test USDC', 'menu:faucet')
      .text('💳 Deposit USDC', 'menu:deposit')
      .row();

    if (botUsername) {
      kb.url('➕ Add Bot to Your Group', `https://t.me/${botUsername}?startgroup=true`).row();
    }

    kb.text(`⚙️ Quick Bet ($${quickBet})`, 'menu:setbet')
      .text('🔗 Link Discord', 'menu:link')
      .row()
      .text('🔐 Export Key', 'menu:export')
      .text('❓ How It Works', 'menu:help');

    if (isHttpsDashboard) {
      kb.row().url('📊 Open Owner Dashboard', dashboardUrl);
    }

    await ctx.reply(
      [
        `🪐 <b>Welcome to Social Prediction</b>`,
        `<i>Your gasless Solana prediction market wallet for Telegram &amp; Discord communities.</i>`,
        ``,
        `💵 Balance: <b>$${profile.balanceUsdc.toLocaleString('en-US')} USDC</b>`,
        `🔑 Wallet: <code>${profile.managedPubkey}</code> · <a href="${walletSolscanUrl}">Solscan</a>`,
        ``,
        `<b>Get started in 3 steps:</b>`,
        `1️⃣ Tap <b>Claim 1,000 Test USDC</b> (or <b>Deposit USDC</b>) below`,
        `2️⃣ Tap <b>Add Bot to Your Group</b> and run <code>/markets</code> inside any activated group`,
        `3️⃣ Bet in 1 tap, tip friends with <code>/tip @user 10</code>, and win Cross-Community Battles!`,
        ``,
        `<i>Need to withdraw? Run <code>/withdraw &lt;address&gt; &lt;amount&gt;</code> here in DM.</i>`,
      ].join('\n'),
      {
        parse_mode: 'HTML',
        reply_markup: kb,
        link_preview_options: { is_disabled: true },
      },
    );
  } catch (err) {
    await handleError(ctx, err);
  }
});

async function handleBalance(ctx: Context) {
  try {
    const actor = await extractActor(ctx);
    const p = await api.getProfile(actor);
    const inGroup = isGroupChat(ctx);
    const linked = p.linkedAccounts
      .map((a) => `${a.platform.toUpperCase()}: @${a.handle}`)
      .join(', ');

    await ctx.reply(
      [
        `👤 <b>${p.displayName}</b>`,
        `💵 Balance: <b>$${p.balanceUsdc.toLocaleString('en-US')} USDC</b>`,
        `📊 Trades: <b>${p.totalTrades}</b> · Wins: <b>${p.winCount}</b> (${p.accuracyPercent}%)`,
        ...(inGroup
          ? [`<i>Message me in DM for /deposit, /withdraw, or /export.</i>`]
          : [
              `🔑 Wallet: <code>${p.managedPubkey}</code>`,
              p.externalPubkey
                ? `🦊 Linked Wallet: <code>${p.externalPubkey}</code>`
                : '',
            ]),
        `🔗 Linked Socials: ${linked}`,
      ]
        .filter(Boolean)
        .join('\n'),
      { parse_mode: 'HTML' },
    );
  } catch (err) {
    await handleError(ctx, err);
  }
}

bot.command('balance', handleBalance);
bot.command('profile', handleBalance);

// ============================================================================
// DM-ONLY Wallet Commands (/deposit, /withdraw, /export)
// ============================================================================
bot.command('deposit', async (ctx) => {
  if (isGroupChat(ctx)) {
    await ctx.reply(
      '🔒 For your security, `/deposit` is only available in a private DM with me.',
      { parse_mode: 'Markdown' },
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const p = await api.getProfile(actor);
    await ctx.reply(
      [
        `💳 <b>Deposit Funds</b>`,
        ``,
        `Send Solana USDC (or SOL for gas) to your managed wallet:`,
        `<code>${p.managedPubkey}</code>`,
        ``,
        `💵 Current Balance: <b>$${p.balanceUsdc.toLocaleString('en-US')} USDC</b>`,
        `<i>Using paper-trading mode? Run /faucet for 1,000 Test USDC.</i>`,
      ].join('\n'),
      { parse_mode: 'HTML' },
    );
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('withdraw', async (ctx) => {
  if (isGroupChat(ctx)) {
    await ctx.reply(
      '🔒 For your security, `/withdraw` is only available in a private DM with me.',
      { parse_mode: 'Markdown' },
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const parts = (ctx.match || '').trim().split(/\s+/);
    const destinationAddress = parts[0];
    const amountUsdc = Number(parts[1]);

    if (!destinationAddress || !Number.isFinite(amountUsdc) || amountUsdc <= 0) {
      await ctx.reply(
        'Usage: `/withdraw <SOLANA_ADDRESS> <AMOUNT_USDC>`\nExample: `/withdraw 7xKX...9pQz 50`',
        { parse_mode: 'Markdown' },
      );
      return;
    }

    const res = await api.withdraw(actor, destinationAddress, amountUsdc);
    const txLine = res.explorerUrl
      ? `🔗 <a href="${res.explorerUrl}">View on Solscan</a>`
      : `🧾 Ref: <code>${res.txSignature}</code>`;
    await ctx.reply(
      [
        `✅ <b>Withdrawal Confirmed</b>`,
        `💸 Amount: <b>$${res.amountUsdc.toLocaleString('en-US')} USDC</b>`,
        `📬 To: <code>${res.destinationAddress}</code>`,
        `💵 New Balance: <b>$${res.newBalanceUsdc.toLocaleString('en-US')} USDC</b>`,
        txLine,
      ].join('\n'),
      { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
    );
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Withdrawal failed';
    await ctx.reply(`❌ <b>Withdrawal Failed:</b> ${escapeHtml(msg)}`, {
      parse_mode: 'HTML',
    });
  }
});

bot.command('export', async (ctx) => {
  if (isGroupChat(ctx)) {
    await ctx.reply(
      '🔒 For your security, `/export` is strictly disabled in group chats. Message me in private DM.',
      { parse_mode: 'Markdown' },
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const res = await api.exportPrivateKey(actor);
    const ttlSeconds = 30;
    const kb = new InlineKeyboard().text('Delete Now', 'delete_self');

    const sent = await ctx.reply(
      [
        `🔐 <b>Private Key Export (DM Only)</b>`,
        ``,
        `Public Key: <code>${res.publicKey}</code>`,
        `Private Key (tap to reveal, Phantom/Solflare compatible):`,
        `<tg-spoiler><code>${res.secretKeyBase58}</code></tg-spoiler>`,
        ``,
        `⚠️ <b>Never share your private key with anyone.</b>`,
        `⏳ This message will auto-delete in <b>${ttlSeconds} seconds</b>.`,
      ].join('\n'),
      { parse_mode: 'HTML', reply_markup: kb },
    );

    setTimeout(() => {
      ctx.api.deleteMessage(sent.chat.id, sent.message_id).catch(() => {
        // Ignore if user already deleted it via button or manually
      });
    }, ttlSeconds * 1000);
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('setbet', async (ctx) => {
  if (!ctx.from) return;
  const raw = (ctx.match || '').trim().replace(/^\$/, '');
  const amount = Number(raw);
  if (!raw) {
    const current = getUserQuickBet(ctx.from.id);
    await ctx.reply(
      `⚙️ Your current personal <b>Quick Bet</b> size is <b>$${current} USDC</b>.\n\nTo change it, run:\n<code>/setbet 25</code> (any amount from $1 to $10,000)`,
      { parse_mode: 'HTML' },
    );
    return;
  }
  if (!Number.isFinite(amount) || amount < 1 || amount > 10_000) {
    await ctx.reply(
      '⚠️ Please enter a valid amount between $1 and $10,000 USDC. Example: <code>/setbet 25</code>',
      { parse_mode: 'HTML' },
    );
    return;
  }
  const rounded = Math.round(amount * 100) / 100;
  setUserQuickBet(ctx.from.id, rounded);
  await ctx.reply(
    `✅ Saved! Your personal <b>Quick Bet</b> button will now trade <b>$${rounded} USDC</b>.`,
    { parse_mode: 'HTML' },
  );
});

bot.command('tip', async (ctx) => {
  const raw = (ctx.match || '').trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  const replyFrom = ctx.message?.reply_to_message?.from;

  let recipientHandle: string | undefined;
  let recipientPlatformUserId: string | undefined;
  let amountStr: string | undefined;

  if (parts.length >= 2) {
    recipientHandle = parts[0].replace(/^@/, '').trim();
    amountStr = parts[1];
  } else if (parts.length === 1 && replyFrom && !replyFrom.is_bot) {
    recipientPlatformUserId = String(replyFrom.id);
    recipientHandle = replyFrom.username || undefined;
    amountStr = parts[0];
  }

  const amountUsdc = Number((amountStr || '').replace(/^\$/, ''));
  if (
    (!recipientHandle && !recipientPlatformUserId) ||
    !Number.isFinite(amountUsdc) ||
    amountUsdc <= 0
  ) {
    await ctx.reply(
      'Usage: <code>/tip @username &lt;amount&gt;</code> (or reply to a user\'s message with <code>/tip &lt;amount&gt;</code>)\nExample: <code>/tip @PLOTBSC 10</code>',
      { parse_mode: 'HTML' },
    );
    return;
  }

  try {
    const actor = await extractActor(ctx);
    const res = await api.tip(actor, {
      recipientHandle,
      recipientPlatformUserId,
      amountUsdc,
    });
    const recipientLabel =
      res.recipientHandle && !res.recipientHandle.startsWith('tg_')
        ? `@${escapeHtml(res.recipientHandle)}`
        : escapeHtml(res.recipientDisplayName);
    const txNote = res.explorerUrl
      ? ` · <a href="${res.explorerUrl}">View on Solscan</a>`
      : '';
    await ctx.reply(
      `💸 ${mentionUser(ctx)} tipped <b>$${res.amountUsdc.toLocaleString('en-US')} USDC</b> to <b>${recipientLabel}</b>${txNote}`,
      { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
    );
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Tip failed';
    await ctx.reply(
      `❌ ${mentionUser(ctx)} <b>Tip Failed:</b> ${escapeHtml(msg)}`,
      { parse_mode: 'HTML' },
    );
  }
});

bot.command('faucet', async (ctx) => {
  try {
    const actor = await extractActor(ctx);
    const res = await api.claimFaucet(actor);
    const txNote = res.explorerUrl
      ? `\n🔗 <a href="${res.explorerUrl}">View on Solscan</a>`
      : '';
    await ctx.reply(
      `✅ Minted <b>$${res.creditedUsdc.toLocaleString('en-US')} Test USDC</b>!\n💵 New balance: <b>$${res.newBalanceUsdc.toLocaleString('en-US')} USDC</b>${txNote}`,
      { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
    );
  } catch (err) {
    if (
      err instanceof ProtocolApiError &&
      err.status === 429 &&
      err.retryAfterSeconds &&
      ctx.chat &&
      ctx.from
    ) {
      const unlockAt = Date.now() + err.retryAfterSeconds * 1000;
      const timerKey = `${ctx.chat.id}:${ctx.from.id}`;
      const existing = faucetCountdownTimers.get(timerKey);
      if (existing) {
        clearInterval(existing);
        faucetCountdownTimers.delete(timerKey);
      }

      const renderCooldown = (remSec: number) =>
        `❌ <b>Faucet Failed:</b> Faucet already claimed within the last 15 minutes.\n⏳ Try again in <b>${formatCountdown(remSec)}</b>`;

      const initialRem = Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000));
      const sent = await ctx.reply(renderCooldown(initialRem), {
        parse_mode: 'HTML',
      });

      if (isServerless) return;

      const interval = setInterval(async () => {
        const remSec = Math.ceil((unlockAt - Date.now()) / 1000);
        if (remSec <= 0) {
          clearInterval(interval);
          faucetCountdownTimers.delete(timerKey);
          await ctx.api
            .editMessageText(
              sent.chat.id,
              sent.message_id,
              `✅ <b>Faucet Ready!</b>\nYour 15-minute cooldown has ended — run /faucet to claim <b>$1,000 Test USDC</b>.`,
              { parse_mode: 'HTML' },
            )
            .catch(() => {});
          return;
        }
        try {
          await ctx.api.editMessageText(
            sent.chat.id,
            sent.message_id,
            renderCooldown(remSec),
            { parse_mode: 'HTML' },
          );
        } catch {
          clearInterval(interval);
          faucetCountdownTimers.delete(timerKey);
        }
      }, 5000);

      faucetCountdownTimers.set(timerKey, interval);
      return;
    }

    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Faucet failed';
    await ctx.reply(`❌ <b>Faucet Failed:</b> ${escapeHtml(msg)}`, {
      parse_mode: 'HTML',
    });
  }
});

// Group Owner Activation: binds this Telegram group to the owner's SaaS Dashboard
bot.command('activate', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      '⚠️ Add me to your Telegram group first, then run `/activate <CODE>` inside that group.',
      { parse_mode: 'Markdown' },
    );
    return;
  }

  try {
    const code = (ctx.match || '').trim();
    if (!code) {
      await ctx.reply(
        'Usage: `/activate <CODE>` (get your 6-character code from the Community Owner Dashboard).',
        { parse_mode: 'Markdown' },
      );
      return;
    }

    // Verify caller is a group admin/creator in Telegram
    const from = ctx.from;
    if (from) {
      try {
        const member = await ctx.getChatMember(from.id);
        const isAdmin =
          member.status === 'administrator' || member.status === 'creator';
        if (!isAdmin) {
          await ctx.reply('⚠️ Only group admins can activate this group.');
          return;
        }
      } catch {
        // Proceed if Telegram restricts member lookup
      }
    }

    const actor = await extractActor(ctx);
    actor.isCommunityAdmin = true;
    const res = await api.activateCommunity(actor, code);
    await ctx.reply(
      [
        `✅ <b>Group Activated & Linked to Dashboard!</b>`,
        `🏘️ Community: <b>${res.communityName}</b>`,
        ``,
        `Members who want to trade can DM me with <code>/start</code> to get their managed Solana wallet, then trade curated markets right here with <code>/markets</code>!`,
      ].join('\n'),
      { parse_mode: 'HTML' },
    );
  } catch (err) {
    await handleError(ctx, err);
  }
});

// ============================================================================
// Curated & Community Markets (Groups Only — DM is Wallet & Login Only)
// ============================================================================
bot.command('markets', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      'Trading is only available inside activated community groups. Use DM for /balance, /deposit, /withdraw, /export, or dashboard login.',
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const list = await getUserMarkets(ctx, actor, true);

    if (list.length === 0) {
      await ctx.reply(
        `No active markets in this community yet. Ask a community admin to curate markets from the dashboard.`,
      );
      return;
    }

    const ownerId = String(ctx.from?.id ?? '');
    await sendMarketCard(ctx, list[0], {
      index: 0,
      total: list.length,
      ownerId,
      ownerLabel: mentionUser(ctx),
    });
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('portfolio', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      'Portfolio and trading are only available inside community groups. Use DM for /balance, /deposit, /withdraw, or /export.',
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const { profile, positions } = await api.getPortfolio(actor);
    if (positions.length === 0) {
      await ctx.reply(
        `💼 Balance: <b>$${profile.balanceUsdc.toLocaleString('en-US')} USDC</b>\nNo open positions yet. Run /markets to trade!`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    const { text, keyboard } = buildPortfolioView(profile.balanceUsdc, positions);
    await ctx.reply(text, {
      parse_mode: 'HTML',
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('leaderboard', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      'Leaderboards are only available inside community groups.',
    );
    return;
  }
  try {
    const actor = await extractActor(ctx);
    const arg = (ctx.match || '').trim().toLowerCase();
    const scope =
      arg === 'global' || !isGroupChat(ctx) ? 'global' : 'community';
    const { entries } = await api.getLeaderboard(actor, scope);

    if (entries.length === 0) {
      await ctx.reply('No trades recorded yet on this leaderboard.');
      return;
    }

    const lines = [
      `🏆 <b>${scope === 'global' ? 'Global' : 'Community'} Leaderboard</b>`,
      ``,
      ...entries.map(
        (e) =>
          `${e.rank}. <b>${e.displayName}</b> — ${e.accuracyPercent}% accuracy · $${e.totalVolume.toLocaleString('en-US')} vol (${e.totalTrades} trades)`,
      ),
    ];
    await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('link', async (ctx) => {
  try {
    const actor = await extractActor(ctx);
    const code = (ctx.match || '').trim();
    const res = await api.linkAccount(actor, code || undefined);

    if (!res.linked) {
      await ctx.reply(
        `🔗 Your one-time link code: <code>${res.code}</code>\nRun <code>/link ${res.code}</code> on Discord within 15 minutes to unify your profile & wallet.`,
        { parse_mode: 'HTML' },
      );
    } else {
      await ctx.reply(
        `✅ Accounts linked! Your unified profile now connects ${res.profile.linkedAccounts.length} social accounts.`,
        { parse_mode: 'HTML' },
      );
    }
  } catch (err) {
    await handleError(ctx, err);
  }
});

bot.command('dispute', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      'Disputes can only be filed inside the community group where the market lives.',
    );
    return;
  }
  const raw = (ctx.match || '').trim();
  const firstSpace = raw.indexOf(' ');
  const shortId = (firstSpace === -1 ? raw : raw.slice(0, firstSpace))
    .replace(/^#/, '')
    .trim();
  const reason = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim();

  if (!shortId || reason.length < 5) {
    await ctx.reply(
      'Usage: <code>/dispute &lt;MARKET_ID&gt; &lt;reason&gt;</code>\nExample: <code>/dispute C12345 Official result was NO, see link</code>',
      { parse_mode: 'HTML' },
    );
    return;
  }

  try {
    const actor = await extractActor(ctx);
    const updated = await api.disputeMarket(actor, shortId, reason);
    const txNote = updated.explorerUrl
      ? ` · <a href="${updated.explorerUrl}">View on Solscan</a>`
      : '';
    await ctx.reply(
      `⚖️ ${mentionUser(ctx)} filed a dispute on <code>#${updated.shortId}</code> — payouts are frozen pending Council/Arbiter review${txNote}`,
      { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
    );
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Dispute failed';
    await ctx.reply(
      `❌ ${mentionUser(ctx)} <b>Dispute Failed:</b> ${escapeHtml(msg)}`,
      { parse_mode: 'HTML' },
    );
  }
});

bot.command('battle', async (ctx) => {
  if (!isGroupChat(ctx)) {
    await ctx.reply(
      'Community Battles are only available inside community groups.',
    );
    return;
  }
  try {
    const battles = await api.listBattles();
    if (battles.length === 0) {
      await ctx.reply('No active Cross-Community Battles yet.');
      return;
    }

    for (const battle of battles.slice(0, 3)) {
      await ctx.reply(formatBattleCard(battle), { parse_mode: 'HTML' });
    }
  } catch (err) {
    await handleError(ctx, err);
  }
});

// Inline keyboard callbacks (Trading, Refresh, Claim only)
bot.on('callback_query:data', async (ctx) => {
  const data = ctx.callbackQuery.data;
  if (data === 'mkt_noop') {
    await ctx.answerCallbackQuery().catch(() => {});
    return;
  }
  if (data === 'delete_self') {
    await ctx.answerCallbackQuery({ text: 'Message deleted' }).catch(() => {});
    await ctx.deleteMessage().catch(() => {});
    return;
  }
  try {
    const actor = await extractActor(ctx);

    if (data.startsWith('menu:')) {
      const action = data.slice('menu:'.length);
      await ctx.answerCallbackQuery().catch(() => {});

      if (action === 'help') {
        await ctx.reply(
          [
            `❓ <b>How Social Prediction Works</b>`,
            ``,
            `• <b>Gasless Solana Trading:</b> Every bet, claim, tip, and faucet mint settles on Solana Devnet with verifiable Solscan links — the protocol covers your SOL gas.`,
            `• <b>Group Trading:</b> Add me to a Telegram group (or join an activated group) and run <code>/markets</code> to browse &amp; bet with 1 tap.`,
            `• <b>Custom Bets:</b> Tap <b>Quick Bet</b> for instant trades or <b>Custom $</b> for any amount. Change your default size with <code>/setbet 25</code>.`,
            `• <b>On-Chain Tips:</b> Send USDC to anyone by running <code>/tip @username 10</code> (or replying to their message with <code>/tip 10</code>).`,
            `• <b>Community Battles:</b> Communities compete on accuracy &amp; volume across battle markets to split on-chain USDC prize pools.`,
            `• <b>Self-Custody Anytime:</b> Tap <b>Export Key</b> in private DM to import your wallet into Phantom or Solflare.`,
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (action === 'setbet') {
        const current = ctx.from
          ? getUserQuickBet(ctx.from.id)
          : DEFAULT_QUICK_BET_USDC;
        await ctx.reply(
          `⚙️ Your current personal <b>Quick Bet</b> size is <b>$${current} USDC</b>.\n\nTo change it, send:\n<code>/setbet 25</code> (any amount from $1 to $10,000)`,
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (action === 'deposit') {
        if (isGroupChat(ctx)) {
          await ctx.reply(
            '🔒 For your security, deposits are only shown in a private DM with me.',
          );
          return;
        }
        const p = await api.getProfile(actor);
        await ctx.reply(
          [
            `💳 <b>Deposit Funds</b>`,
            ``,
            `Send Solana USDC to your managed wallet:`,
            `<code>${p.managedPubkey}</code>`,
            ``,
            `💵 Current Balance: <b>$${p.balanceUsdc.toLocaleString('en-US')} USDC</b>`,
            `<i>Testing on Devnet? Tap Claim 1,000 Test USDC or run /faucet.</i>`,
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (action === 'export') {
        if (isGroupChat(ctx)) {
          await ctx.reply(
            '🔒 For your security, private key export is strictly disabled in group chats. Message me in private DM.',
          );
          return;
        }
        const res = await api.exportPrivateKey(actor);
        const ttlSeconds = 30;
        const kb = new InlineKeyboard().text('Delete Now', 'delete_self');
        const sent = await ctx.reply(
          [
            `🔐 <b>Private Key Export (DM Only)</b>`,
            ``,
            `Public Key: <code>${res.publicKey}</code>`,
            `Private Key (tap to reveal, Phantom/Solflare compatible):`,
            `<tg-spoiler><code>${res.secretKeyBase58}</code></tg-spoiler>`,
            ``,
            `⚠️ <b>Never share your private key with anyone.</b>`,
            `⏳ This message will auto-delete in <b>${ttlSeconds} seconds</b>.`,
          ].join('\n'),
          { parse_mode: 'HTML', reply_markup: kb },
        );
        setTimeout(() => {
          ctx.api.deleteMessage(sent.chat.id, sent.message_id).catch(() => {});
        }, ttlSeconds * 1000);
        return;
      }

      if (action === 'link') {
        const res = await api.linkAccount(actor);
        if (!res.linked) {
          await ctx.reply(
            `🔗 Your one-time link code: <code>${res.code}</code>\nRun <code>/link ${res.code}</code> on Discord within 15 minutes to unify your wallet &amp; stats across both platforms.`,
            { parse_mode: 'HTML' },
          );
        }
        return;
      }

      if (action === 'faucet') {
        try {
          const res = await api.claimFaucet(actor);
          const txNote = res.explorerUrl
            ? `\n🔗 <a href="${res.explorerUrl}">View on Solscan</a>`
            : '';
          await ctx.reply(
            `✅ Minted <b>$${res.creditedUsdc.toLocaleString('en-US')} Test USDC</b>!\n💵 New balance: <b>$${res.newBalanceUsdc.toLocaleString('en-US')} USDC</b>${txNote}`,
            { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
          );
        } catch (err) {
          if (
            err instanceof ProtocolApiError &&
            err.status === 429 &&
            err.retryAfterSeconds &&
            ctx.chat &&
            ctx.from
          ) {
            const unlockAt = Date.now() + err.retryAfterSeconds * 1000;
            const timerKey = `${ctx.chat.id}:${ctx.from.id}`;
            const existing = faucetCountdownTimers.get(timerKey);
            if (existing) {
              clearInterval(existing);
              faucetCountdownTimers.delete(timerKey);
            }
            const renderCooldown = (remSec: number) =>
              `❌ <b>Faucet Failed:</b> Faucet already claimed within the last 15 minutes.\n⏳ Try again in <b>${formatCountdown(remSec)}</b>`;
            const initialRem = Math.max(
              1,
              Math.ceil((unlockAt - Date.now()) / 1000),
            );
            const sent = await ctx.reply(renderCooldown(initialRem), {
              parse_mode: 'HTML',
            });
            if (isServerless) return;
            const interval = setInterval(async () => {
              const remSec = Math.ceil((unlockAt - Date.now()) / 1000);
              if (remSec <= 0) {
                clearInterval(interval);
                faucetCountdownTimers.delete(timerKey);
                await ctx.api
                  .editMessageText(
                    sent.chat.id,
                    sent.message_id,
                    `✅ <b>Faucet Ready!</b>\nYour 15-minute cooldown has ended — run /faucet to claim <b>$1,000 Test USDC</b>.`,
                    { parse_mode: 'HTML' },
                  )
                  .catch(() => {});
                return;
              }
              try {
                await ctx.api.editMessageText(
                  sent.chat.id,
                  sent.message_id,
                  renderCooldown(remSec),
                  { parse_mode: 'HTML' },
                );
              } catch {
                clearInterval(interval);
                faucetCountdownTimers.delete(timerKey);
              }
            }, 5000);
            faucetCountdownTimers.set(timerKey, interval);
            return;
          }
          const msg =
            err instanceof ProtocolApiError
              ? err.message
              : err instanceof Error
                ? err.message
                : 'Faucet failed';
          await ctx.reply(`❌ <b>Faucet Failed:</b> ${escapeHtml(msg)}`, {
            parse_mode: 'HTML',
          });
        }
        return;
      }

      if (action === 'markets') {
        if (!isGroupChat(ctx)) {
          await ctx.reply(
            'Trading is available inside activated community groups. Add me to a group and run /markets there!',
          );
          return;
        }
        const list = await getUserMarkets(ctx, actor, true);
        if (list.length === 0) {
          await ctx.reply(
            'No active markets in this community yet. Ask a community admin to curate markets from the dashboard.',
          );
          return;
        }
        const ownerId = String(ctx.from?.id ?? '');
        await sendMarketCard(ctx, list[0], {
          index: 0,
          total: list.length,
          ownerId,
          ownerLabel: mentionUser(ctx),
        });
        return;
      }

      if (action === 'portfolio') {
        const { profile, positions } = await api.getPortfolio(actor);
        if (positions.length === 0) {
          await ctx.reply(
            `💼 Balance: <b>$${profile.balanceUsdc.toLocaleString('en-US')} USDC</b>\nNo open positions yet. Tap Browse Markets or run /markets to trade!`,
            { parse_mode: 'HTML' },
          );
          return;
        }
        const { text, keyboard } = buildPortfolioView(
          profile.balanceUsdc,
          positions,
        );
        await ctx.reply(text, {
          parse_mode: 'HTML',
          ...(keyboard ? { reply_markup: keyboard } : {}),
        });
        return;
      }

      if (action === 'leaderboard') {
        const scope = isGroupChat(ctx) ? 'community' : 'global';
        const { entries } = await api.getLeaderboard(actor, scope);
        if (entries.length === 0) {
          await ctx.reply('No trades recorded yet on this leaderboard.');
          return;
        }
        const lines = [
          `🏆 <b>${scope === 'global' ? 'Global' : 'Community'} Leaderboard</b>`,
          ``,
          ...entries.map(
            (e) =>
              `${e.rank}. <b>${escapeHtml(e.displayName)}</b> — ${e.accuracyPercent}% accuracy · $${e.totalVolume.toLocaleString('en-US')} vol (${e.totalTrades} trades)`,
          ),
        ];
        await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
        return;
      }

      if (action === 'battle') {
        const battles = await api.listBattles();
        if (battles.length === 0) {
          await ctx.reply('No active Cross-Community Battles yet.');
          return;
        }
        for (const battle of battles.slice(0, 3)) {
          await ctx.reply(formatBattleCard(battle), { parse_mode: 'HTML' });
        }
        return;
      }

      return;
    }

    if (data.startsWith('mkt_nav:')) {
      if (!isGroupChat(ctx) || !ctx.from) {
        await ctx.answerCallbackQuery().catch(() => {});
        return;
      }
      const [, ownerId, idxStr] = data.split(':');
      const callerId = String(ctx.from.id);
      const list = await getUserMarkets(ctx, actor);
      if (list.length === 0) {
        await ctx
          .answerCallbackQuery({
            text: 'No active markets available.',
            show_alert: true,
          })
          .catch(() => {});
        return;
      }
      const rawIdx = Number(idxStr) || 0;
      const targetIdx = ((rawIdx % list.length) + list.length) % list.length;
      const market = list[targetIdx];
      const pagination: MarketPagination = {
        index: targetIdx,
        total: list.length,
        ownerId: callerId,
        ownerLabel: mentionUser(ctx),
      };

      if (callerId === ownerId) {
        await updateMarketCard(ctx, market, pagination);
        await ctx
          .answerCallbackQuery({
            text: `Market ${targetIdx + 1} / ${list.length}`,
          })
          .catch(() => {});
      } else {
        // Different user clicked Prev/Next: open their own personal browser without altering the original user's view
        await sendMarketCard(ctx, market, pagination);
        await ctx
          .answerCallbackQuery({
            text: `Opened your own market view (${targetIdx + 1}/${list.length})`,
          })
          .catch(() => {});
      }
      return;
    }

    if (data === 'my_bet_size') {
      const current = ctx.from ? getUserQuickBet(ctx.from.id) : DEFAULT_QUICK_BET_USDC;
      await ctx.answerCallbackQuery({
        text: `Your Quick Bet is $${current} USDC.\nRun /setbet <amount> (e.g. /setbet 25) to customize it.`,
        show_alert: true,
      });
      return;
    }

    if (data.startsWith('trade_custom:')) {
      if (!isGroupChat(ctx) || !ctx.from || !ctx.chat) {
        await ctx.answerCallbackQuery({
          text: 'Trading is only available inside community groups.',
          show_alert: true,
        });
        return;
      }
      const [, shortId, side] = data.split(':');
      const market = await api.getMarket(shortId);
      const sideLabel =
        side === 'yes' ? market.yesLabel || 'YES' : market.noLabel || 'NO';
      const key = `${ctx.chat.id}:${ctx.from.id}`;
      pendingCustomBets.set(key, {
        shortId,
        side: side as 'yes' | 'no',
        expiresAt: Date.now() + 2 * 60 * 1000,
      });
      await ctx.answerCallbackQuery({ text: `Enter your USD amount for ${sideLabel}` });
      await ctx.reply(
        `💵 @${actor.handle}, reply with the <b>USDC amount</b> you want to bet on <b>${sideLabel}</b> (<code>#${shortId}</code>):\n<i>Example: 25</i>`,
        {
          parse_mode: 'HTML',
          reply_markup: { force_reply: true, selective: true },
        },
      );
      return;
    }

    if (data.startsWith('trade_quick:') || data.startsWith('trade:')) {
      if (!isGroupChat(ctx)) {
        await ctx.answerCallbackQuery({
          text: 'Trading is only available inside community groups.',
          show_alert: true,
        });
        return;
      }
      const parts = data.split(':');
      const shortId = parts[1];
      const side = parts[2] as 'yes' | 'no';
      const amountUsdc = data.startsWith('trade_quick:')
        ? ctx.from
          ? getUserQuickBet(ctx.from.id)
          : DEFAULT_QUICK_BET_USDC
        : Number(parts[3]);

      const result = await api.trade(actor, shortId, side, amountUsdc);
      const sideLabel =
        side === 'yes'
          ? result.market.yesLabel || 'YES'
          : result.market.noLabel || 'NO';

      await ctx
        .answerCallbackQuery({
          text: `Bought ${result.sharesOut.toFixed(1)} ${sideLabel} shares for $${result.amountUsdc}!`,
        })
        .catch(() => {});

      if (result.market.source === 'community') {
        let pagination: MarketPagination | undefined;
        const msg = ctx.callbackQuery?.message;
        const markup =
          msg && 'reply_markup' in msg ? msg.reply_markup : undefined;
        const refreshBtn = markup?.inline_keyboard
          ?.flat()
          .find(
            (b): b is { text: string; callback_data: string } =>
              'callback_data' in b && b.callback_data.startsWith('refresh:'),
          );
        if (refreshBtn) {
          const rParts = refreshBtn.callback_data.split(':');
          const ownerId = rParts[2];
          const idx = rParts[3] !== undefined ? Number(rParts[3]) : undefined;
          if (ownerId && idx !== undefined && Number.isFinite(idx)) {
            const ownerCache = userMarketBrowser.get(
              `${ctx.chat?.id ?? 'dm'}:${ownerId}`,
            );
            if (ownerCache && ownerCache.markets.length > 0) {
              const safeIdx = Math.min(idx, ownerCache.markets.length - 1);
              ownerCache.markets[safeIdx] = result.market;
              pagination = {
                index: safeIdx,
                total: ownerCache.markets.length,
                ownerId,
                ownerLabel: ownerCache.ownerLabel,
              };
            }
          }
        }
        await updateMarketCard(ctx, result.market, pagination).catch(() => {});
      }

      const txNote = result.explorerUrl
        ? ` · <a href="${result.explorerUrl}">View on Solscan</a>`
        : '';
      const marketTitle = formatMarketTitle(result.market);
      await ctx.reply(
        `✅ ${mentionUser(ctx)} bought <b>${result.sharesOut.toFixed(1)} ${escapeHtml(sideLabel)}</b> on <b>${escapeHtml(marketTitle)}</b> for $${result.amountUsdc}${txNote}`,
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      );
      return;
    }

    if (data.startsWith('refresh:')) {
      const parts = data.split(':');
      const shortId = parts[1];
      const ownerId = parts[2];
      const index = parts[3] !== undefined ? Number(parts[3]) : undefined;
      const market = await api.getMarket(shortId);
      let pagination: MarketPagination | undefined;
      if (ownerId && index !== undefined && Number.isFinite(index)) {
        const ownerCache = userMarketBrowser.get(
          `${ctx.chat?.id ?? 'dm'}:${ownerId}`,
        );
        if (ownerCache && ownerCache.markets.length > 0) {
          const safeIdx = Math.min(index, ownerCache.markets.length - 1);
          ownerCache.markets[safeIdx] = market;
          pagination = {
            index: safeIdx,
            total: ownerCache.markets.length,
            ownerId,
            ownerLabel: ownerCache.ownerLabel,
          };
        }
      }
      await updateMarketCard(ctx, market, pagination).catch(() => {});
      await ctx.answerCallbackQuery({ text: 'Price refreshed' }).catch(() => {});
      return;
    }

    if (data.startsWith('dispute_start:')) {
      if (!isGroupChat(ctx) || !ctx.from || !ctx.chat) {
        await ctx
          .answerCallbackQuery({
            text: 'Disputes can only be filed inside community groups.',
            show_alert: true,
          })
          .catch(() => {});
        return;
      }
      const shortId = data.slice('dispute_start:'.length);
      const key = `${ctx.chat.id}:${ctx.from.id}`;
      pendingDisputes.set(key, {
        shortId,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      await ctx
        .answerCallbackQuery({ text: `Reply with your dispute reason for #${shortId}` })
        .catch(() => {});
      await ctx.reply(
        `⚖️ ${mentionUser(ctx)}, reply to this message with your brief <b>dispute reason</b> for <code>#${shortId}</code> (min 5 characters):\n<i>Only traders holding a position in this market can file a dispute.</i>`,
        {
          parse_mode: 'HTML',
          reply_markup: { force_reply: true, selective: true },
        },
      );
      return;
    }

    if (data.startsWith('approve:')) {
      const shortId = data.slice('approve:'.length);
      const res = await api.approveProposal(actor, shortId);
      if (res.graduated && res.market) {
        await ctx
          .answerCallbackQuery({
            text: `Quorum reached! Market #${res.market.shortId} is now LIVE!`,
            show_alert: true,
          })
          .catch(() => {});
        const txNote = res.market.explorerUrl
          ? `\n🔗 <a href="${res.market.explorerUrl}">View on Solscan</a>`
          : '';
        await ctx.reply(
          `🚀 <b>QUORUM REACHED (${res.proposal.approvalCount}/${res.proposal.requiredVotes})!</b>\n\n<b>${escapeHtml(res.market.question)}</b>\n\nMarket <code>#${res.market.shortId}</code> is now LIVE — tap below to bet!${txNote}`,
          {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: '🔵 YES · Quick Bet',
                    callback_data: `trade_quick:${res.market.shortId}:yes`,
                  },
                  {
                    text: '🔴 NO · Quick Bet',
                    callback_data: `trade_quick:${res.market.shortId}:no`,
                  },
                ],
              ],
            },
          },
        );
      } else {
        await ctx
          .answerCallbackQuery({
            text: `Vote recorded (${res.proposal.approvalCount}/${res.proposal.requiredVotes})`,
          })
          .catch(() => {});
        await ctx.reply(
          `👍 ${mentionUser(ctx)} voted to approve <code>#${res.proposal.shortId}</code> (<b>${res.proposal.approvalCount}/${res.proposal.requiredVotes}</b> votes)`,
          { parse_mode: 'HTML' },
        );
      }
      return;
    }

    if (data.startsWith('voteres:')) {
      const [, shortId, rawSide] = data.split(':');
      const side = rawSide === 'no' ? 'no' : 'yes';
      const res = await api.voteResolution(actor, shortId, side);
      const yesVotes = res.market.resolutionYesVotes ?? 0;
      const noVotes = res.market.resolutionNoVotes ?? 0;
      const total = yesVotes + noVotes;
      const req = res.market.resolutionRequiredVotes ?? 3;
      await ctx
        .answerCallbackQuery({
          text: `Voted ${side.toUpperCase()} ($${res.bondUsdc} USDC bond held) · Tally ${total}/${req}`,
          show_alert: true,
        })
        .catch(() => {});
      const txNote = res.explorerUrl
        ? ` · <a href="${res.explorerUrl}">View Bond Tx on Solscan</a>`
        : '';
      await ctx.reply(
        `🗳️ ${mentionUser(ctx)} voted <b>${side.toUpperCase()}</b> on <code>#${res.market.shortId}</code> (<b>$${res.bondUsdc} USDC</b> bond held)\n📊 Tally: <b>YES ${yesVotes}</b> · <b>NO ${noVotes}</b> (${total}/${req} quorum) · 🎁 Reward pool: <b>$${(res.market.voterRewardPoolUsdc ?? 0).toFixed(2)} USDC</b>${txNote}`,
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      );
      return;
    }

    if (data.startsWith('finalize:')) {
      const shortId = data.slice('finalize:'.length);
      const updated = await api.finalizeMarket(actor, shortId);
      await ctx
        .answerCallbackQuery({ text: `Market #${shortId} finalized!` })
        .catch(() => {});
      const txNote = updated.explorerUrl
        ? ` · <a href="${updated.explorerUrl}">View on Solscan</a>`
        : '';
      await ctx.reply(
        `🏁 ${mentionUser(ctx)} finalized <code>#${updated.shortId}</code> — Outcome: <b>${(updated.outcome || 'RESOLVED').toUpperCase()}</b>${txNote}`,
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      );
      return;
    }

    if (data.startsWith('claim:')) {
      const shortId = data.slice('claim:'.length);
      const res = await api.claimWinnings(actor, shortId);
      await ctx
        .answerCallbackQuery({
          text: `Claimed $${res.payoutUsdc} USDC!`,
          show_alert: true,
        })
        .catch(() => {});
      const txNote = res.explorerUrl
        ? ` · <a href="${res.explorerUrl}">View on Solscan</a>`
        : '';
      await ctx.reply(
        `✅ ${mentionUser(ctx)} claimed <b>$${res.payoutUsdc.toLocaleString('en-US')} USDC</b> on <code>#${shortId}</code>${txNote}`,
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      );
      return;
    }
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Action failed';
    const isAlreadyClaimed =
      data.startsWith('claim:') && msg.toLowerCase().includes('already claimed');
    const popupText = isAlreadyClaimed ? `✅ ${msg}` : msg;
    await ctx
      .answerCallbackQuery({ text: popupText.slice(0, 190), show_alert: true })
      .catch(() => {});
    if (
      data.startsWith('trade_quick:') ||
      data.startsWith('trade:') ||
      data.startsWith('finalize:') ||
      data.startsWith('voteres:')
    ) {
      const actionName = data.startsWith('finalize:')
        ? 'Finalize'
        : data.startsWith('voteres:')
          ? 'Result Vote'
          : 'Bet';
      await ctx
        .reply(
          `❌ ${mentionUser(ctx)} <b>${actionName} Failed:</b> ${escapeHtml(msg)}`,
          { parse_mode: 'HTML' },
        )
        .catch(() => {});
    }
  }
});

// Handle custom bet amount replies from users who clicked "Custom $"
bot.on('message:text', async (ctx) => {
  if (!ctx.from || !ctx.chat || !isGroupChat(ctx)) return;
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) return;

  const key = `${ctx.chat.id}:${ctx.from.id}`;

  // Check if the user is replying with a dispute reason
  const pendingDispute = pendingDisputes.get(key);
  if (pendingDispute) {
    if (Date.now() > pendingDispute.expiresAt) {
      pendingDisputes.delete(key);
    } else {
      if (text.length < 5) {
        await ctx.reply(
          '⚠️ Please provide a brief dispute reason (at least 5 characters).',
        );
        return;
      }
      pendingDisputes.delete(key);
      try {
        const actor = await extractActor(ctx);
        const updated = await api.disputeMarket(
          actor,
          pendingDispute.shortId,
          text,
        );
        const txNote = updated.explorerUrl
          ? ` · <a href="${updated.explorerUrl}">View on Solscan</a>`
          : '';
        await ctx.reply(
          `⚖️ ${mentionUser(ctx)} filed a dispute on <code>#${updated.shortId}</code> — payouts are frozen pending Council/Arbiter review${txNote}`,
          {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_parameters: { message_id: ctx.message.message_id },
          },
        );
      } catch (err) {
        const msg =
          err instanceof ProtocolApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Dispute failed';
        await ctx.reply(
          `❌ ${mentionUser(ctx)} <b>Dispute Failed:</b> ${escapeHtml(msg)}`,
          {
            parse_mode: 'HTML',
            reply_parameters: { message_id: ctx.message.message_id },
          },
        );
      }
      return;
    }
  }

  const pending = pendingCustomBets.get(key);
  if (!pending) return;

  if (Date.now() > pending.expiresAt) {
    pendingCustomBets.delete(key);
    return;
  }

  const amountUsdc = Number(text.replace(/^\$/, ''));
  if (!Number.isFinite(amountUsdc) || amountUsdc < 1 || amountUsdc > 10_000) {
    await ctx.reply(
      '⚠️ Enter a valid USDC amount between $1 and $10,000 (e.g. `25`).',
      { parse_mode: 'Markdown' },
    );
    return;
  }

  pendingCustomBets.delete(key);
  try {
    const actor = await extractActor(ctx);
    const result = await api.trade(
      actor,
      pending.shortId,
      pending.side,
      Math.round(amountUsdc * 100) / 100,
    );
    const sideLabel =
      pending.side === 'yes'
        ? result.market.yesLabel || 'YES'
        : result.market.noLabel || 'NO';
    const txNote = result.explorerUrl
      ? ` · <a href="${result.explorerUrl}">View on Solscan</a>`
      : '';
    const marketTitle = formatMarketTitle(result.market);
    await ctx.reply(
      `✅ ${mentionUser(ctx)} bought <b>${result.sharesOut.toFixed(1)} ${escapeHtml(sideLabel)}</b> on <b>${escapeHtml(marketTitle)}</b> for $${result.amountUsdc}${txNote}`,
      {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_parameters: { message_id: ctx.message.message_id },
      },
    );
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Bet failed';
    await ctx.reply(
      `❌ ${mentionUser(ctx)} <b>Bet Failed:</b> ${escapeHtml(msg)}`,
      {
        parse_mode: 'HTML',
        reply_parameters: { message_id: ctx.message.message_id },
      },
    );
  }
});

async function syncTelegramCommands() {
  try {
    // Private DM command menu: wallet & login only
    await bot.api.setMyCommands(
      [
        { command: 'start', description: 'Wallet overview & dashboard login' },
        { command: 'balance', description: 'Check balance & wallet address' },
        { command: 'deposit', description: 'View Solana deposit address' },
        { command: 'withdraw', description: 'Withdraw USDC to external wallet' },
        { command: 'export', description: 'Export private key (DM only)' },
        { command: 'link', description: 'Link Discord & Telegram accounts' },
        { command: 'setbet', description: 'Set your personal Quick Bet USD size' },
        { command: 'tip', description: 'Tip USDC on-chain to @username' },
        { command: 'faucet', description: 'Claim 1,000 Test USDC' },
      ],
      { scope: { type: 'all_private_chats' } },
    );

    // Group chat command menu: trading & social competition only
    await bot.api.setMyCommands(
      [
        { command: 'markets', description: 'View & trade curated community markets' },
        { command: 'setbet', description: 'Set your personal Quick Bet USD size' },
        { command: 'portfolio', description: 'View your open positions' },
        { command: 'balance', description: 'Check balance & trader stats' },
        { command: 'leaderboard', description: 'Top traders in this group' },
        { command: 'dispute', description: 'Dispute a proposed community market outcome' },
        { command: 'battle', description: 'Cross-Community Prediction Battles' },
        { command: 'tip', description: 'Tip USDC on-chain to @username' },
        { command: 'faucet', description: 'Claim 1,000 Test USDC' },
        { command: 'activate', description: 'Link this group to Owner Dashboard (admins)' },
      ],
      { scope: { type: 'all_group_chats' } },
    );
  } catch (err) {
    console.error('[bot-telegram] Failed to sync scoped commands:', err);
  }
}

export { bot, syncTelegramCommands };

let botInitPromise: Promise<void> | null = null;
export async function handleTelegramWebhook(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (!botInitPromise) {
    botInitPromise = bot.init().catch((err) => {
      botInitPromise = null;
      throw err;
    });
  }
  await botInitPromise;

  let update: unknown = req.body;
  if (update === undefined || update === null || update === '') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (raw) {
      update = JSON.parse(raw);
    }
  } else if (typeof update === 'string') {
    update = JSON.parse(update);
  }

  if (update && typeof update === 'object') {
    await bot.handleUpdate(update as Parameters<typeof bot.handleUpdate>[0]);
  }

  if (!res.headersSent) {
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  }
}

async function startLocalPolling() {
  process.once('SIGINT', () => bot.stop());
  process.once('SIGTERM', () => bot.stop());

  try {
    await bot.api.deleteWebhook({ drop_pending_updates: false });
  } catch (err) {
    console.warn('[bot-telegram] deleteWebhook warning:', err);
  }

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await bot.start({
        onStart: async (info) => {
          await syncTelegramCommands();
          console.log(
            `[bot-telegram] Running as @${info.username} (Trader Mode · local polling)`,
          );
        },
      });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('409') && attempt < 5) {
        console.warn(
          `[bot-telegram] Polling conflict (attempt ${attempt}/5), retrying in 2s...`,
        );
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      console.error('[bot-telegram] Fatal polling error:', err);
      return;
    }
  }
}

if (!isServerless) {
  void startLocalPolling();
}
