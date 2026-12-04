import { SlashCommandBuilder } from 'discord.js';

export const slashCommands = [
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('View your unified profile, managed Solana wallet, and balance'),

  new SlashCommandBuilder()
    .setName('faucet')
    .setDescription('Claim 1,000 Test USDC (paper-trading mode)'),

  new SlashCommandBuilder()
    .setName('tip')
    .setDescription('Send an on-chain USDC tip to another member')
    .addUserOption((opt) =>
      opt
        .setName('user')
        .setDescription('Member to tip')
        .setRequired(true),
    )
    .addNumberOption((opt) =>
      opt
        .setName('amount')
        .setDescription('Amount in USDC (e.g. 10)')
        .setMinValue(0.01)
        .setMaxValue(100000)
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('markets')
    .setDescription('View your server curated Jupiter markets and approved community markets'),

  new SlashCommandBuilder()
    .setName('discover')
    .setDescription('Browse live Jupiter prediction markets to trade or curate')
    .addStringOption((opt) =>
      opt
        .setName('category')
        .setDescription('Filter by Jupiter category')
        .addChoices(
          { name: 'Crypto', value: 'crypto' },
          { name: 'Sports', value: 'sports' },
          { name: 'Politics', value: 'politics' },
          { name: 'Economics', value: 'economics' },
          { name: 'Tech', value: 'tech' },
          { name: 'Culture', value: 'culture' },
          { name: 'Esports', value: 'esports' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('search')
    .setDescription('Search live Jupiter prediction markets by keyword')
    .addStringOption((opt) =>
      opt
        .setName('query')
        .setDescription('Keyword (e.g. SOL, BTC, Fed)')
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('curate')
    .setDescription('Pin a Jupiter prediction market to this server feed')
    .addStringOption((opt) =>
      opt
        .setName('id')
        .setDescription('Jupiter market ID or short ID (e.g. SOL200)')
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('propose')
    .setDescription('Propose a community market (launches automatically at 10 approvals)')
    .addStringOption((opt) =>
      opt
        .setName('question')
        .setDescription('Yes/No prediction question')
        .setRequired(true),
    )
    .addStringOption((opt) =>
      opt
        .setName('image_url')
        .setDescription('Optional image URL (https://...) for the market card')
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName('proposals')
    .setDescription('View pending community market proposals awaiting votes'),

  new SlashCommandBuilder()
    .setName('resolve')
    .setDescription('Propose resolution for a community market (starts challenge window)')
    .addStringOption((opt) =>
      opt
        .setName('id')
        .setDescription('Community market short ID')
        .setRequired(true),
    )
    .addStringOption((opt) =>
      opt
        .setName('outcome')
        .setDescription('Proposed winning outcome')
        .setRequired(true)
        .addChoices(
          { name: 'YES', value: 'yes' },
          { name: 'NO', value: 'no' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('dispute')
    .setDescription('Dispute a proposed resolution during the challenge window (traders only)')
    .addStringOption((opt) =>
      opt.setName('id').setDescription('Market short ID').setRequired(true),
    )
    .addStringOption((opt) =>
      opt.setName('reason').setDescription('Why the proposed outcome is wrong').setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('finalize')
    .setDescription('Finalize an uncontested community market after its challenge window')
    .addStringOption((opt) =>
      opt.setName('id').setDescription('Market short ID').setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('rule')
    .setDescription('Council / Protocol Arbiter final ruling on a disputed market')
    .addStringOption((opt) =>
      opt.setName('id').setDescription('Market short ID').setRequired(true),
    )
    .addStringOption((opt) =>
      opt
        .setName('ruling')
        .setDescription('Final ruling')
        .setRequired(true)
        .addChoices(
          { name: 'YES', value: 'yes' },
          { name: 'NO', value: 'no' },
          { name: 'CANCEL (100% Refund)', value: 'cancel' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('portfolio')
    .setDescription('View your open positions and claimable payouts'),

  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('View top traders in this server or globally')
    .addStringOption((opt) =>
      opt
        .setName('scope')
        .setDescription('Leaderboard scope')
        .addChoices(
          { name: 'Community', value: 'community' },
          { name: 'Global', value: 'global' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('link')
    .setDescription('Link your Discord and Telegram accounts to one unified wallet')
    .addStringOption((opt) =>
      opt
        .setName('code')
        .setDescription('6-character code generated on Telegram (leave blank to generate one)'),
    ),

  new SlashCommandBuilder()
    .setName('battle')
    .setDescription('View active Cross-Community Prediction Battles'),

  new SlashCommandBuilder()
    .setName('activate')
    .setDescription('Link this Discord server to your Owner Dashboard (admins only)')
    .addStringOption((opt) =>
      opt
        .setName('code')
        .setDescription('6-character activation code from the Owner Dashboard')
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('deposit')
    .setDescription('View your managed Solana deposit address (private)'),

  new SlashCommandBuilder()
    .setName('withdraw')
    .setDescription('Withdraw USDC from your managed wallet to an external Solana address')
    .addStringOption((opt) =>
      opt
        .setName('address')
        .setDescription('Destination Solana wallet address')
        .setRequired(true),
    )
    .addNumberOption((opt) =>
      opt
        .setName('amount')
        .setDescription('Amount in USDC')
        .setMinValue(0.01)
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('export')
    .setDescription('Export your managed Solana private key (private, visible only to you)'),
].map((cmd) => cmd.toJSON());
