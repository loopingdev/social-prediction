import { resolve } from 'node:path';
import {
  type ActorContext,
  type MarketCategory,
  type MarketSummary,
  ProtocolApiClient,
  ProtocolApiError,
} from '@social-prediction/core';
import {
  ActionRowBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  Client,
  Events,
  GatewayIntentBits,
  ModalBuilder,
  type ModalSubmitInteraction,
  PermissionsBitField,
  REST,
  Routes,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import dotenv from 'dotenv';
import { slashCommands } from './commands.js';
import {
  buildBattleButtons,
  buildBattleEmbed,
  buildMarketButtons,
  buildMarketEmbed,
  buildProposalButtons,
  buildProposalEmbed,
} from './embeds.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

const token = process.env.DISCORD_BOT_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const devGuildId = process.env.DISCORD_DEV_GUILD_ID;

if (!token || !clientId) {
  console.error(
    '[bot-discord] DISCORD_BOT_TOKEN and DISCORD_CLIENT_ID are required in .env',
  );
  process.exit(1);
}

const api = new ProtocolApiClient(
  process.env.API_BASE_URL || 'http://localhost:3001',
  process.env.API_INTERNAL_KEY || 'dev-internal-adapter-key-change-me',
);

const faucetCountdownTimers = new Map<string, ReturnType<typeof setInterval>>();

// Per-user market browser cache keyed by `${guildId}:${userId}` so each user navigates independently
const userMarketBrowser = new Map<
  string,
  { markets: MarketSummary[]; fetchedAt: number }
>();
const MARKET_BROWSER_TTL_MS = 5 * 60 * 1000;

async function getUserMarkets(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  actor: ActorContext,
  forceRefresh = false,
): Promise<MarketSummary[]> {
  const key = `${interaction.guildId ?? 'dm'}:${interaction.user.id}`;
  const cached = userMarketBrowser.get(key);
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < MARKET_BROWSER_TTL_MS
  ) {
    return cached.markets;
  }
  const list = await api.listMarkets(actor, { filter: 'curated', limit: 20 });
  userMarketBrowser.set(key, { markets: list, fetchedAt: Date.now() });
  return list;
}

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

function solscanLink(explorerUrl?: string | null): string {
  return explorerUrl ? ` · [View on Solscan](<${explorerUrl}>)` : '';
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
  return full.length > 88 ? `${full.slice(0, 87).trimEnd()}…` : full;
}

function extractActor(
  interaction:
    | ChatInputCommandInteraction
    | ButtonInteraction
    | ModalSubmitInteraction,
): ActorContext {
  const isAdmin = Boolean(
    interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild) ||
      interaction.memberPermissions?.has(
        PermissionsBitField.Flags.Administrator,
      ),
  );

  return {
    platform: 'discord',
    platformUserId: interaction.user.id,
    handle: interaction.user.username,
    displayName: interaction.user.displayName || interaction.user.username,
    platformCommunityId: interaction.guildId ?? undefined,
    communityName: interaction.guild?.name ?? undefined,
    isCommunityAdmin: isAdmin,
  };
}

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(token!);
  if (devGuildId) {
    await rest.put(Routes.applicationGuildCommands(clientId!, devGuildId), {
      body: slashCommands,
    });
    console.log(`[bot-discord] Registered guild slash commands (${devGuildId})`);
  } else {
    await rest.put(Routes.applicationCommands(clientId!), {
      body: slashCommands,
    });
    console.log('[bot-discord] Registered global slash commands');
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async (c) => {
  console.log(
    `[bot-discord] Logged in as ${c.user.tag} (Curated Jupiter + 10-Vote Proposals)`,
  );
  await registerCommands();
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      await handleSlashCommand(interaction);
      return;
    }
    if (interaction.isButton()) {
      await handleButton(interaction);
      return;
    }
    if (interaction.isModalSubmit()) {
      await handleModalSubmit(interaction);
      return;
    }
  } catch (err) {
    const msg =
      err instanceof ProtocolApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Unexpected error';

    if (interaction.isRepliable()) {
      const prefix =
        interaction.isButton() && interaction.customId.startsWith('trade:')
          ? '❌ **Bet Failed:**'
          : interaction.isButton() && interaction.customId.startsWith('claim:')
            ? '❌ **Claim Failed:**'
            : interaction.isModalSubmit() &&
                interaction.customId.startsWith('dispute_modal:')
              ? '❌ **Dispute Failed:**'
              : interaction.isChatInputCommand() &&
                  interaction.commandName === 'faucet'
                ? '❌ **Faucet Failed:**'
                : interaction.isChatInputCommand() &&
                    interaction.commandName === 'tip'
                  ? '❌ **Tip Failed:**'
                  : '❌ **Action Failed:**';
      const content = `${prefix} ${msg}`;
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ content }).catch(async () => {
          await interaction.followUp({ content, ephemeral: true }).catch(() => {});
        });
      } else if (interaction.replied) {
        await interaction.followUp({ content, ephemeral: true }).catch(() => {});
      } else {
        await interaction.reply({ content, ephemeral: true }).catch(() => {});
      }
    }
  }
});

async function handleSlashCommand(interaction: ChatInputCommandInteraction) {
  const actor = extractActor(interaction);

  switch (interaction.commandName) {
    case 'profile': {
      const p = await api.getProfile(actor);
      const linked = p.linkedAccounts
        .map((a) => `${a.platform.toUpperCase()}: @${a.handle}`)
        .join(', ');
      await interaction.reply({
        ephemeral: true,
        content: [
          `👤 **${p.displayName}**`,
          `💵 Balance: **$${p.balanceUsdc.toLocaleString('en-US')} USDC**`,
          `📊 Trades: **${p.totalTrades}** · Wins: **${p.winCount}** (${p.accuracyPercent}%)`,
          `🔑 Managed Wallet: \`${p.managedPubkey}\``,
          p.externalPubkey ? `🦊 Linked Wallet: \`${p.externalPubkey}\`` : '',
          `🔗 Linked Socials: ${linked}`,
        ]
          .filter(Boolean)
          .join('\n'),
      });
      return;
    }

    case 'tip': {
      await interaction.deferReply();
      const targetUser = interaction.options.getUser('user', true);
      const amountUsdc = interaction.options.getNumber('amount', true);
      if (targetUser.bot) {
        await interaction.editReply('❌ **Tip Failed:** You cannot tip a bot.');
        return;
      }
      const res = await api.tip(actor, {
        recipientPlatformUserId: targetUser.id,
        recipientHandle: targetUser.username,
        amountUsdc,
      });
      await interaction.editReply({
        content: `💸 <@${interaction.user.id}> tipped **$${res.amountUsdc.toLocaleString('en-US')} USDC** to <@${targetUser.id}>${solscanLink(res.explorerUrl)}`,
      });
      return;
    }

    case 'faucet': {
      await interaction.deferReply({ ephemeral: true });
      try {
        const res = await api.claimFaucet(actor);
        await interaction.editReply({
          content: `✅ Minted **$${res.creditedUsdc.toLocaleString('en-US')} Test USDC**! New balance: **$${res.newBalanceUsdc.toLocaleString('en-US')} USDC**${solscanLink(res.explorerUrl)}`,
        });
      } catch (err) {
        if (
          err instanceof ProtocolApiError &&
          err.status === 429 &&
          err.retryAfterSeconds
        ) {
          const unlockAt = Date.now() + err.retryAfterSeconds * 1000;
          const timerKey = interaction.user.id;
          const existing = faucetCountdownTimers.get(timerKey);
          if (existing) {
            clearInterval(existing);
            faucetCountdownTimers.delete(timerKey);
          }

          const renderCooldown = (remSec: number) =>
            `❌ **Faucet Failed:** Faucet already claimed within the last 15 minutes.\n⏳ Try again in **${formatCountdown(remSec)}**`;

          const initialRem = Math.max(
            1,
            Math.ceil((unlockAt - Date.now()) / 1000),
          );
          await interaction.editReply({ content: renderCooldown(initialRem) });

          const interval = setInterval(async () => {
            const remSec = Math.ceil((unlockAt - Date.now()) / 1000);
            if (remSec <= 0) {
              clearInterval(interval);
              faucetCountdownTimers.delete(timerKey);
              await interaction
                .editReply({
                  content: `✅ **Faucet Ready!** Your 15-minute cooldown has ended — run \`/faucet\` to claim **$1,000 Test USDC**.`,
                })
                .catch(() => {});
              return;
            }
            try {
              await interaction.editReply({ content: renderCooldown(remSec) });
            } catch {
              clearInterval(interval);
              faucetCountdownTimers.delete(timerKey);
            }
          }, 5000);

          faucetCountdownTimers.set(timerKey, interval);
          return;
        }
        throw err;
      }
      return;
    }

    case 'markets': {
      await interaction.deferReply({ ephemeral: true });
      const list = await getUserMarkets(interaction, actor, true);
      if (list.length === 0) {
        await interaction.editReply(
          '📭 No curated or community markets yet! Run `/discover` or `/search` to curate Jupiter markets, or `/propose` to propose a 10-vote community market.',
        );
        return;
      }

      const pagination = { index: 0, total: list.length };
      await interaction.editReply({
        embeds: [buildMarketEmbed(list[0], pagination)],
        components: buildMarketButtons(list[0], { pagination }),
      });
      return;
    }

    case 'discover': {
      const category =
        (interaction.options.getString('category') as MarketCategory | null) ??
        undefined;
      const list = await api.listMarkets(actor, {
        category,
        filter: 'trending',
        limit: 4,
      });
      if (list.length === 0) {
        await interaction.reply('No live Jupiter markets found right now.');
        return;
      }

      const showCurate = Boolean(actor.isCommunityAdmin);
      const first = list[0];
      await interaction.reply({
        embeds: [buildMarketEmbed(first)],
        components: buildMarketButtons(first, { showCurate }),
      });

      for (const market of list.slice(1)) {
        await interaction.followUp({
          embeds: [buildMarketEmbed(market)],
          components: buildMarketButtons(market, { showCurate }),
        });
      }
      return;
    }

    case 'search': {
      const query = interaction.options.getString('query', true);
      const list = await api.listMarkets(actor, { query, limit: 4 });
      if (list.length === 0) {
        await interaction.reply(`No Jupiter markets matching "${query}".`);
        return;
      }

      const showCurate = Boolean(actor.isCommunityAdmin);
      const first = list[0];
      await interaction.reply({
        embeds: [buildMarketEmbed(first)],
        components: buildMarketButtons(first, { showCurate }),
      });

      for (const market of list.slice(1)) {
        await interaction.followUp({
          embeds: [buildMarketEmbed(market)],
          components: buildMarketButtons(market, { showCurate }),
        });
      }
      return;
    }

    case 'curate': {
      const id = interaction.options.getString('id', true);
      const market = await api.curateMarket(actor, id);
      await interaction.reply({
        content: '⭐ Curated into this server’s featured feed!',
        embeds: [buildMarketEmbed(market)],
        components: buildMarketButtons(market),
      });
      return;
    }

    case 'propose': {
      await interaction.deferReply();
      const question = interaction.options.getString('question', true);
      const imageUrl =
        interaction.options.getString('image_url')?.trim() || undefined;
      const res = await api.proposeMarket({ actor, question, imageUrl });
      if (res.graduated && res.market) {
        await interaction.editReply({
          content: `🚀 **Proposal Approved! Market is now LIVE**${solscanLink(res.market.explorerUrl)}`,
          embeds: [buildMarketEmbed(res.market)],
          components: buildMarketButtons(res.market),
        });
      } else {
        await interaction.editReply({
          embeds: [buildProposalEmbed(res.proposal)],
          components: buildProposalButtons(res.proposal),
        });
      }
      return;
    }

    case 'proposals': {
      const list = await api.listProposals(actor);
      if (list.length === 0) {
        await interaction.reply(
          'No pending proposals in this server. Start one with `/propose`!',
        );
        return;
      }
      const first = list[0];
      await interaction.reply({
        embeds: [buildProposalEmbed(first)],
        components: buildProposalButtons(first),
      });
      for (const prop of list.slice(1, 4)) {
        await interaction.followUp({
          embeds: [buildProposalEmbed(prop)],
          components: buildProposalButtons(prop),
        });
      }
      return;
    }

    case 'resolve': {
      await interaction.deferReply();
      const id = interaction.options.getString('id', true);
      const outcome = interaction.options.getString('outcome', true) as
        | 'yes'
        | 'no';
      const market = await api.resolveMarket(actor, id, outcome);
      await interaction.editReply({
        content: `✅ Resolution submitted for \`#${market.shortId}\`${solscanLink(market.explorerUrl)}`,
        embeds: [buildMarketEmbed(market)],
        components: buildMarketButtons(market),
      });
      return;
    }

    case 'dispute': {
      await interaction.deferReply();
      const id = interaction.options.getString('id', true);
      const reason = interaction.options.getString('reason', true);
      const market = await api.disputeMarket(actor, id, reason);
      await interaction.editReply({
        content: `⚖️ Dispute filed for \`#${market.shortId}\`${solscanLink(market.explorerUrl)}`,
        embeds: [buildMarketEmbed(market)],
        components: buildMarketButtons(market),
      });
      return;
    }

    case 'finalize': {
      await interaction.deferReply();
      const id = interaction.options.getString('id', true);
      const market = await api.finalizeMarket(actor, id);
      await interaction.editReply({
        content: `🏁 Market \`#${market.shortId}\` finalized${solscanLink(market.explorerUrl)}`,
        embeds: [buildMarketEmbed(market)],
        components: buildMarketButtons(market),
      });
      return;
    }

    case 'rule': {
      await interaction.deferReply();
      const id = interaction.options.getString('id', true);
      const ruling = interaction.options.getString('ruling', true) as
        | 'yes'
        | 'no'
        | 'cancel';
      const market = await api.ruleDispute(actor, id, ruling);
      await interaction.editReply({
        content: `⚖️ Dispute ruling recorded for \`#${market.shortId}\`${solscanLink(market.explorerUrl)}`,
        embeds: [buildMarketEmbed(market)],
        components: buildMarketButtons(market),
      });
      return;
    }

    case 'portfolio': {
      const { profile, positions } = await api.getPortfolio(actor);
      if (positions.length === 0) {
        await interaction.reply({
          ephemeral: true,
          content: `💼 Balance: **$${profile.balanceUsdc.toLocaleString('en-US')} USDC**\nNo open positions yet. Run \`/markets\` to trade!`,
        });
        return;
      }

      const lines = positions.map((p) => {
        const badge = p.side === 'yes' ? '✅ YES' : '❌ NO';
        const claimTag =
          p.claimablePayout > 0 ? ` · 💸 Claimable: $${p.claimablePayout}` : '';
        return `• \`#${p.marketShortId}\` ${badge} — ${p.shares} shares ($${p.estimatedValue} est.)${claimTag}`;
      });
      await interaction.reply({
        ephemeral: true,
        content: [
          `💼 **Portfolio** — Balance: **$${profile.balanceUsdc.toLocaleString('en-US')} USDC**`,
          '',
          ...lines,
        ].join('\n'),
      });
      return;
    }

    case 'leaderboard': {
      const scope =
        (interaction.options.getString('scope') as
          | 'community'
          | 'global'
          | null) ?? (actor.platformCommunityId ? 'community' : 'global');
      const { entries } = await api.getLeaderboard(actor, scope);
      if (entries.length === 0) {
        await interaction.reply('No trades recorded yet on this leaderboard.');
        return;
      }
      const lines = entries.map(
        (e) =>
          `${e.rank}. **${e.displayName}** — ${e.accuracyPercent}% accuracy · $${e.totalVolume.toLocaleString('en-US')} vol (${e.totalTrades} trades)`,
      );
      await interaction.reply(
        `🏆 **${scope === 'global' ? 'Global' : 'Community'} Leaderboard**\n\n${lines.join('\n')}`,
      );
      return;
    }

    case 'link': {
      const code = interaction.options.getString('code') ?? undefined;
      const res = await api.linkAccount(actor, code);
      if (!res.linked) {
        await interaction.reply({
          ephemeral: true,
          content: `🔗 Your one-time link code: \`${res.code}\`\nRun \`/link ${res.code}\` in Telegram within 15 minutes to unify your profile & wallet.`,
        });
      } else {
        await interaction.reply({
          ephemeral: true,
          content: `✅ Accounts linked! Your unified wallet \`${res.profile.managedPubkey}\` now connects ${res.profile.linkedAccounts.length} social accounts.`,
        });
      }
      return;
    }

    case 'battle': {
      const battles = await api.listBattles();
      if (battles.length === 0) {
        await interaction.reply('No active Cross-Community Battles yet.');
        return;
      }
      const first = battles[0];
      await interaction.reply({
        embeds: [buildBattleEmbed(first)],
        components: buildBattleButtons(first),
      });
      return;
    }

    case 'activate': {
      if (!interaction.guildId) {
        await interaction.reply({
          ephemeral: true,
          content:
            '⚠️ Run `/activate` inside your Discord server (not in a DM).',
        });
        return;
      }
      if (!actor.isCommunityAdmin) {
        await interaction.reply({
          ephemeral: true,
          content:
            '⚠️ Only server admins (Manage Server or Administrator permission) can activate this server.',
        });
        return;
      }
      await interaction.deferReply();
      const code = interaction.options.getString('code', true).trim();
      const res = await api.activateCommunity(actor, code);
      await interaction.editReply({
        content: [
          `✅ **Server Activated & Linked to Dashboard!**`,
          `🏘️ Community: **${res.communityName}**`,
          ``,
          `Members can now run \`/faucet\`, \`/markets\`, \`/portfolio\`, \`/tip\`, and \`/battle\` right here!`,
        ].join('\n'),
      });
      return;
    }

    case 'deposit': {
      const p = await api.getProfile(actor);
      await interaction.reply({
        ephemeral: true,
        content: [
          `💳 **Deposit Funds (Private)**`,
          ``,
          `Send Solana USDC to your managed wallet:`,
          `\`${p.managedPubkey}\``,
          ``,
          `💵 Current Balance: **$${p.balanceUsdc.toLocaleString('en-US')} USDC**`,
          `*On Devnet? Run \`/faucet\` for 1,000 Test USDC.*`,
        ].join('\n'),
      });
      return;
    }

    case 'withdraw': {
      await interaction.deferReply({ ephemeral: true });
      const destinationAddress = interaction.options
        .getString('address', true)
        .trim();
      const amountUsdc = interaction.options.getNumber('amount', true);
      const res = await api.withdraw(actor, destinationAddress, amountUsdc);
      await interaction.editReply({
        content: [
          `✅ **Withdrawal Confirmed**`,
          `💸 Amount: **$${res.amountUsdc.toLocaleString('en-US')} USDC**`,
          `📬 To: \`${res.destinationAddress}\``,
          `💵 New Balance: **$${res.newBalanceUsdc.toLocaleString('en-US')} USDC**${solscanLink(res.explorerUrl)}`,
        ].join('\n'),
      });
      return;
    }

    case 'export': {
      const res = await api.exportPrivateKey(actor);
      await interaction.reply({
        ephemeral: true,
        content: [
          `🔐 **Private Key Export (Only Visible to You)**`,
          ``,
          `Public Key: \`${res.publicKey}\``,
          `Private Key (click spoiler to reveal, Phantom/Solflare compatible):`,
          `||\`${res.secretKeyBase58}\`||`,
          ``,
          `⚠️ **Never share your private key with anyone.**`,
        ].join('\n'),
      });
      return;
    }
  }
}

async function handleButton(interaction: ButtonInteraction) {
  const actor = extractActor(interaction);
  const data = interaction.customId;

  if (data === 'mkt_noop') {
    await interaction.deferUpdate().catch(() => {});
    return;
  }

  if (data.startsWith('mkt_nav:')) {
    await interaction.deferUpdate();
    const list = await getUserMarkets(interaction, actor);
    if (list.length === 0) {
      await interaction.editReply({
        content: '📭 No active markets available right now.',
        embeds: [],
        components: [],
      });
      return;
    }
    const rawIdx = Number(data.split(':').pop()) || 0;
    const targetIdx = ((rawIdx % list.length) + list.length) % list.length;
    const pagination = { index: targetIdx, total: list.length };
    await interaction.editReply({
      embeds: [buildMarketEmbed(list[targetIdx], pagination)],
      components: buildMarketButtons(list[targetIdx], { pagination }),
    });
    return;
  }

  if (data.startsWith('curate:')) {
    const shortId = data.slice('curate:'.length);
    const curated = await api.curateMarket(actor, shortId);
    await interaction.update({
      embeds: [buildMarketEmbed(curated)],
      components: buildMarketButtons(curated),
    });
    await interaction.followUp({
      ephemeral: true,
      content: `⭐ Curated \`#${shortId}\` into \`/markets\`!`,
    });
    return;
  }

  if (data.startsWith('approve:')) {
    await interaction.deferUpdate();
    const shortId = data.slice('approve:'.length);
    const res = await api.approveProposal(actor, shortId);

    if (res.graduated && res.market) {
      await interaction.editReply({
        content: `🚀 **Quorum Reached (${res.proposal.approvalCount}/${res.proposal.requiredVotes})! Market is now LIVE**${solscanLink(res.market.explorerUrl)}`,
        embeds: [buildMarketEmbed(res.market)],
        components: buildMarketButtons(res.market),
      });
    } else {
      await interaction.editReply({
        embeds: [buildProposalEmbed(res.proposal)],
        components: buildProposalButtons(res.proposal),
      });
    }
    return;
  }

  if (data.startsWith('trade:')) {
    await interaction.deferUpdate();
    const [, shortId, side, amountStr] = data.split(':');
    const result = await api.trade(
      actor,
      shortId,
      side as 'yes' | 'no',
      Number(amountStr),
    );
    const sideLabel =
      side === 'yes'
        ? result.market.yesLabel || 'YES'
        : result.market.noLabel || 'NO';
    const txNote = solscanLink(result.explorerUrl);

    if (result.market.source === 'community') {
      await interaction.editReply({
        embeds: [buildMarketEmbed(result.market)],
        components: buildMarketButtons(result.market),
      });
    }
    const marketTitle = formatMarketTitle(result.market);
    await interaction.followUp({
      content: `✅ <@${interaction.user.id}> bought **${result.sharesOut.toFixed(1)} ${sideLabel}** on **${marketTitle}** for $${result.amountUsdc} (Balance: $${result.newBalanceUsdc.toLocaleString('en-US')} USDC)${txNote}`,
    });
    return;
  }

  if (data.startsWith('refresh:')) {
    const parts = data.split(':');
    const shortId = parts[1];
    const idx = parts[2] !== undefined ? Number(parts[2]) : undefined;
    const market = await api.getMarket(shortId);
    const cache = userMarketBrowser.get(
      `${interaction.guildId ?? 'dm'}:${interaction.user.id}`,
    );
    const pagination =
      idx !== undefined && Number.isFinite(idx) && cache && cache.markets.length > 0
        ? { index: Math.min(idx, cache.markets.length - 1), total: cache.markets.length }
        : undefined;
    if (pagination && cache) {
      cache.markets[pagination.index] = market;
    }
    await interaction.update({
      embeds: [buildMarketEmbed(market, pagination)],
      components: buildMarketButtons(market, { pagination }),
    });
    return;
  }

  if (data.startsWith('dispute_hint:')) {
    const shortId = data.slice('dispute_hint:'.length);
    const modal = new ModalBuilder()
      .setCustomId(`dispute_modal:${shortId}`)
      .setTitle(`Dispute Market #${shortId}`.slice(0, 45));
    const reasonInput = new TextInputBuilder()
      .setCustomId('dispute_reason')
      .setLabel('Why is the proposed outcome wrong? (min 5 chars)')
      .setStyle(TextInputStyle.Paragraph)
      .setMinLength(5)
      .setMaxLength(500)
      .setRequired(true);
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput),
    );
    await interaction.showModal(modal);
    return;
  }

  if (data.startsWith('voteres:')) {
    await interaction.deferReply();
    const [, shortId, rawSide] = data.split(':');
    const side = rawSide === 'no' ? 'no' : 'yes';
    const res = await api.voteResolution(actor, shortId, side);
    const yesVotes = res.market.resolutionYesVotes ?? 0;
    const noVotes = res.market.resolutionNoVotes ?? 0;
    const total = yesVotes + noVotes;
    const req = res.market.resolutionRequiredVotes ?? 3;
    await interaction.editReply({
      content: `🗳️ <@${interaction.user.id}> voted **${side.toUpperCase()}** on \`#${res.market.shortId}\` (**$${res.bondUsdc} USDC** bond held)\n📊 Tally: **YES ${yesVotes}** · **NO ${noVotes}** (${total}/${req} quorum) · 🎁 Reward pool: **$${(res.market.voterRewardPoolUsdc ?? 0).toFixed(2)} USDC**${solscanLink(res.explorerUrl)}`,
    });
    return;
  }

  if (data.startsWith('finalize:')) {
    await interaction.deferUpdate();
    const shortId = data.slice('finalize:'.length);
    const market = await api.finalizeMarket(actor, shortId);
    await interaction.editReply({
      content: `🏁 Market \`#${market.shortId}\` finalized${solscanLink(market.explorerUrl)}`,
      embeds: [buildMarketEmbed(market)],
      components: buildMarketButtons(market),
    });
    return;
  }

  if (data.startsWith('claim:')) {
    await interaction.deferReply({ ephemeral: true });
    const shortId = data.slice('claim:'.length);
    const res = await api.claimWinnings(actor, shortId);
    await interaction.editReply({
      content: `✅ Claimed **$${res.payoutUsdc.toLocaleString('en-US')} USDC** on \`#${shortId}\`! New balance: **$${res.newBalanceUsdc.toLocaleString('en-US')} USDC**${solscanLink(res.explorerUrl)}`,
    });
    return;
  }

  if (data.startsWith('battle_join:')) {
    const battleId = data.slice('battle_join:'.length);
    const updated = await api.joinBattle(actor, battleId);
    await interaction.update({
      embeds: [buildBattleEmbed(updated)],
      components: buildBattleButtons(updated),
    });
    return;
  }
}

async function handleModalSubmit(interaction: ModalSubmitInteraction) {
  const actor = extractActor(interaction);
  const data = interaction.customId;

  if (data.startsWith('dispute_modal:')) {
    await interaction.deferReply();
    const shortId = data.slice('dispute_modal:'.length);
    const reason = interaction.fields
      .getTextInputValue('dispute_reason')
      .trim();
    const market = await api.disputeMarket(actor, shortId, reason);
    await interaction.editReply({
      content: `⚖️ <@${interaction.user.id}> filed a dispute on \`#${market.shortId}\` — payouts are frozen pending Council/Arbiter review${solscanLink(market.explorerUrl)}`,
      embeds: [buildMarketEmbed(market)],
      components: buildMarketButtons(market),
    });
    return;
  }
}

client.login(token);
