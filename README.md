<p align="center">
  <img src="apps/web/public/og-image.png" alt="Social Prediction Protocol — Prediction Markets Inside Your Group Chat on Solana" width="100%" />
</p>

# Social Prediction Protocol

**Prediction Markets as a Social Layer on Solana** — trade live **Jupiter Prediction Markets** and **on-chain Community Markets** natively inside **Telegram** and **Discord**, powered by a gasless Solana Anchor program, atomic `1% + 1%` revenue sharing, Optimistic Resolution + Protocol Arbiter Council disputes, and Cross-Community Prediction Battles.

> **Built for the Solana Perps & Prediction Markets Hackathon** (*Consumer Track: "markets inside the apps people already use"*).
> Runs **live on Solana Devnet** with real Anchor PDAs and SPL Test-USDC so judges can claim free Test USDC with `/faucet` and verify every single transaction on **Solscan** without risking Mainnet funds. Ready for Mainnet by swapping `SOLANA_RPC_URL` and `SOLANA_USDC_MINT` to Circle USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).

---

## Live Solana Devnet Deployment

| Resource | Address / Solscan Link |
| :--- | :--- |
| **Anchor Program ID** | `5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ` ([View on Solscan](https://solscan.io/account/5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ?cluster=devnet)) |
| **Devnet Test-USDC Mint (6 dec)** | `EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69` ([View on Solscan](https://solscan.io/token/EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69?cluster=devnet)) |
| **Program Deploy Tx** | [3B3U5L...uYbQq](https://solscan.io/tx/3B3U5LrksaFH4bm7iScUL13tN5BfZkcZEkyGNBk8aMMcSYN7Gwp4nUWcmgyUd1dk1MVve7vKomMQC5Bjb7KuYbQq?cluster=devnet) |

---

## Why This Belongs on Solana

1. **Gasless Consumer UX**: Chat users never touch a seed phrase or buy SOL to start trading. On first interaction, the protocol creates an AES-256-GCM encrypted Solana wallet (exportable to Phantom/Solflare anytime), sponsors SOL gas & PDA rent via the platform authority wallet, and settles every trade on-chain in <1 second.
2. **Atomic On-Chain Revenue Split (`1% Community + 1% Platform`)**: Every bet executes in a **single atomic Solana transaction** that splits SPL USDC simultaneously: `98%` to the Market Vault PDA, `1%` directly to the Community Owner's Solana treasury wallet, and `1%` to the Platform Protocol treasury (which covers SOL gas).
3. **Verifiable Transparency**: Every bet, tip, faucet mint, withdrawal, resolution proposal, dispute bond, Arbiter ruling, and battle payout includes a clickable **Solscan** transaction link directly in Telegram, Discord, and the Web Dashboard.

---

## Architecture

```text
social-prediction/
├── programs/
│   └── prediction-market/     # Unified Rust/Anchor Program (CPMM Markets, Optimistic Disputes, Community Registry, Battle Escrows)
├── packages/
│   ├── core/                  # Shared TS types, Zod schemas, CPMM AMM + Fee Split math, Battle ranking, API SDK
│   ├── db/                    # Drizzle ORM schema, Neon Postgres client, and idempotent SQL migrations
│   └── solana/                # AES-256-GCM wallet vault, Jupiter Prediction client (H2H + event hydration), Anchor TS client
├── apps/
│   ├── api/                   # Fastify Protocol API — Auth, Curated & Community Markets, Tips, Disputes, Battles, Multi-Platform Broadcaster
│   ├── web/                   # Multi-Tenant SaaS Owner & Platform Admin Dashboard (React + Vite, Obsidian & Off-White UI)
│   ├── bot-telegram/          # Telegram Bot (grammY) — Interactive /start, per-user paginated /markets, /tip, 1-tap Disputes, 5s faucet countdown
│   └── bot-discord/           # Discord Bot (discord.js) — Slash commands, ephemeral paginated /markets, 1-click Dispute Modal, /tip, /activate
└── docs/
    └── technical_spec.md      # Full protocol specification, schema, CPMM math, and Anchor instructions
```

---

## Key Features

### 1. Dual Prediction Markets & Auto-Hydrated Jupiter H2H Cards
- **Curated Prediction Markets (Jupiter v1 API)**: Browse & search live Crypto, Esports, Sports, Politics, Economics, Tech, and Culture markets. Automatically hydrates parent event metadata and merges 2-team head-to-head contracts (`<id>-0` / `<id>-1`) into clear match questions (e.g. *Who will win: Counter-Strike: MOUZ vs Nemiga (BO3) - PGL Major Singapore Stage 3?*) with team-labeled odds & buttons.
- **Devnet On-Chain Mirroring**: When running on Devnet (`EXECUTION_MODE=simulated`), curated Jupiter bets lazily mirror onto your Devnet Anchor program so every bet transfers real Devnet SPL Test-USDC and produces a real Solscan tx link.
- **Community-Proposed Markets (with Images)**: Community members or admins propose custom markets with optional **image URLs** and resolution dates; proposals auto-graduate onto Solana Devnet once they reach the community's configurable vote quorum.

### 2. Sustainable Monetization (`1% Community + 1% Platform`)
- **2% Total Trading Fee** split atomically on-chain:
  - **1% → Community Owner Treasury** (configurable Solana wallet in Dashboard → Settings; streams SPL USDC automatically on every trade in their group).
  - **1% → Platform Protocol Treasury** (funds gasless Solana transactions & protocol operations).
  - **98% → Market Vault PDA** (backs winning shares).
- **Live Revenue Analytics**: Both Community Owners (**Settings**) and Platform Admins (**All Communities**) see live volume, trade count, and earned USDC fees.

### 3. Optimistic Resolution, Dispute Bonds & Protocol Arbiter Council
- **Anti-Self-Ruling Governance**: When a community admin proposes `YES` or `NO`, the bot immediately announces it in the Telegram group / Discord server with a challenge window and **`⚠️ Dispute Outcome`** + **`✅ Finalize`** buttons.
- **1-Click Disputes**: Any trader holding a position can dispute via Telegram force-reply (`/dispute`) or Discord native Modal, escrowing an anti-spam USDC bond on-chain and freezing payouts.
- **Arbiter Council Panel**: Community owners **cannot** rule on their own disputed markets (they see a read-only *"Dispute ongoing — awaiting Protocol Arbiter Council"* banner). Only authenticated Platform Admins in **Platform Admin → Dispute Cases** can issue binding `Rule YES`, `Rule NO`, or `Cancel & Refund` rulings (automatically refunding the disputer's bond if overturned and announcing the final outcome to the group).

### 4. Cross-Community Prediction Battles
- **Custom & Searchable Battle Markets**: Platform Admins create battles with USDC prize pools, search & pick exact Jupiter markets by category/keyword, and/or create **custom battle markets** (`#B...`) that work across all joining servers.
- **Auto-Broadcast & Auto-Curate**: New battles are automatically announced to every registered Telegram group and Discord server. When a community owner clicks **Enter Battle** on the dashboard, all battle markets are automatically added to that community's `/markets` feed.
- **Strict Weighted On-Chain Payouts**: Communities are ranked by share-weighted prediction accuracy (%) on eligible battle markets (tie-breakers: volume → active traders). Upon settlement, rewards are strictly distributed **only to winning-community members who traded eligible battle markets**, weighted by winning shares (fallback: eligible battle volume), via batched on-chain SPL USDC transfers with **Solscan links and per-member payout breakdowns** announced to every group.

### 5. Native Social Bot UX (Telegram & Discord)
- **Interactive `/start` Onboarding**: Explains the protocol with 1-tap buttons (`Claim 1,000 Test USDC`, `Deposit USDC`, `Add Bot to Your Group`, `Quick Bet`, `Link Discord`, `Export Key`, `How It Works`).
- **Per-User Paginated `/markets`**: Renders as **1 clean message** with `◀️ Prev` / `Next ▶️` navigation. In Discord, `/markets` is ephemeral; in Telegram groups, clicking Prev/Next on someone else's card spawns your own personal browser without disrupting theirs.
- **On-Chain Social Tipping (`/tip`)**: Tip USDC on-chain by mentioning `@username` (`/tip @alice 10`) or replying to a message (`/tip 10`) in Telegram, or `/tip user:@Member amount:10` in Discord — with instant Solscan links.
- **15-Minute Faucet with Live 5s Countdown**: `/faucet` mints `$1,000` real Devnet SPL Test-USDC and shows a live-editing 5-second countdown if claimed during cooldown.
- **Unified Cross-Platform Wallet (`/link`)**: Link Telegram and Discord accounts via a 6-character code to share one Solana wallet, balance, positions, and leaderboard profile.

---

## Anchor Smart Contract Overview (`programs/prediction-market`)

| Instruction | Purpose |
| :--- | :--- |
| `initialize_market` | Creates a deterministic Market PDA (`["market", short_id]`) and SPL USDC Vault PDA (`["vault", market]`) with virtual CPMM seed liquidity (`100 YES / 100 NO`). |
| `buy_shares` | Transfers net SPL USDC into the Market Vault, updates CPMM reserves ($R_Y \cdot R_N = k$), and creates/updates the trader's Position PDA (`["position", market, trader]`). Batched atomically with `1% + 1%` SPL fee transfers. |
| `propose_resolution` | Starts the optimistic challenge window with a proposed outcome (`YES` / `NO`). |
| `dispute_resolution` | Escrows the disputer's SPL USDC bond into the vault and freezes payouts pending Arbiter ruling. |
| `finalize_market` | Finalizes an uncontested market after the challenge window closes. |
| `rule_dispute` | Protocol Arbiter issues binding ruling (`YES` / `NO` / `Cancel`), refunding the bond if overturned. |
| `claim_winnings` | Transfers winning SPL USDC payout (or 100% cost-basis refund if cancelled) from the Market Vault to the trader's ATA. |
| `register_community` | Registers a verified community PDA (`["community", id]`) with its treasury wallet. |
| `create_battle` / `fund_prize_pool` / `settle_battle` | Creates a Battle PDA + Prize Vault PDA, escrows SPL USDC prize pool, and releases winnings on settlement. |

---

## Local Setup & Installation Guide

### Prerequisites
- **Node.js** `>= 20` and **pnpm** `>= 9` (`npm i -g pnpm`)
- A **PostgreSQL** database (e.g. free [Neon](https://neon.tech) database) — *optional: omit `DATABASE_URL` to run in-memory demo mode*
- A **Telegram Bot Token** from [@BotFather](https://t.me/BotFather)
- *(Optional)* A **Discord Bot Token & Client ID** from the [Discord Developer Portal](https://discord.com/developers/applications)
- *(Optional)* A **Jupiter API Key** from [developers.jup.ag](https://developers.jup.ag/)
- A Solana Devnet authority keypair JSON (`solana-keygen new -o authority.json` + `solana airdrop 2 <pubkey> --url devnet`)

### 1. Clone & Install
```bash
git clone <your-repo-url>
cd social-prediction
pnpm install
cp .env.example .env
```

### 2. Configure `.env`
```env
# Database (Neon Postgres — leave empty for in-memory dev mode)
DATABASE_URL=postgresql://...
DIRECT_DATABASE_URL=postgresql://...

# Core API & Security
PORT=3001
API_BASE_URL=http://localhost:3001
API_INTERNAL_KEY=change-me-in-prod
WALLET_ENCRYPTION_KEY=<64-hex-char-32-byte-key>

# Solana Devnet (Deployed Anchor Program + Test-USDC Mint)
SOLANA_RPC_URL=https://api.devnet.solana.com
SOLANA_PROGRAM_ID=5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ
SOLANA_USDC_MINT=EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69
SOLANA_AUTHORITY_KEYPAIR_PATH=./authority.json

# Jupiter Prediction Markets
EXECUTION_MODE=simulated
JUPITER_API_KEY=your_jupiter_api_key

# Telegram Bot
TELEGRAM_BOT_TOKEN=your_telegram_bot_token

# Discord Bot (optional)
DISCORD_BOT_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_application_id
DISCORD_DEV_GUILD_ID=your_test_server_id

# Platform Admin & Arbiter Council (comma-separated Telegram user IDs or owner emails)
PLATFORM_ADMIN_IDS=your_telegram_user_id
PROTOCOL_ARBITER_IDS=your_telegram_user_id
```

### 3. Push Database Schema & Run Migrations
```bash
pnpm db:push
pnpm --filter @social-prediction/db exec tsx src/migrate-proposal-images.ts
pnpm --filter @social-prediction/db exec tsx src/migrate-revenue-fees.ts
```

### 4. Build & Start Everything
```bash
# Build shared workspace packages
pnpm build

# Start API (3001) + Web Dashboard (5173) + Telegram Bot together:
pnpm dev

# In a second terminal, start the Discord Bot (optional):
pnpm dev:discord
```

### 5. Run Automated Tests & Typecheck
```bash
pnpm typecheck
pnpm test
```

---

## 5-Minute Judge Demo Walkthrough

1. **Wallet & Faucet (Telegram DM)**: Open the bot → tap `/start` → click **`💧 Claim 1,000 Test USDC`** → click the **Solscan** link to verify real Devnet SPL Test-USDC minted to your managed wallet.
2. **Activate a Group & Dashboard**: Open the Dashboard (`http://localhost:5173`) → sign in via 1-click Telegram login → generate an activation code → add the bot to a Telegram group (or Discord server) and run `/activate <CODE>`.
3. **Curate & Propose Markets**: In the Dashboard, open **Curate Prediction Markets** → click **`Curate to Group`** on any live market, or go to **Feed & Proposals** to create a custom community market with an image URL.
4. **1-Tap Group Betting & On-Chain Fee Split**: In the group, run `/markets` → browse with **`◀️ Prev` / `Next ▶️`** → click **`Quick Bet`** or **`Custom $`** → open the **Solscan** link to inspect the atomic **98% Market Vault + 1% Community Fee + 1% Platform Fee** SPL transfers. Check **Dashboard → Settings** to see live **Community Revenue Share** accrue!
5. **Social Tipping**: Run `/tip @username 10` in the group → verify the direct wallet-to-wallet SPL transfer on Solscan.
6. **Optimistic Resolution → Dispute → Arbiter Ruling**: In **Dashboard → Resolution & Disputes**, click **`Propose YES`** → the bot announces the proposal in the group with **`⚠️ Dispute Outcome`** → a trader disputes → Community Owner sees a locked read-only banner while **Platform Admin → Dispute Cases** rules `YES` / `NO` / `Cancel & Refund` on-chain!
7. **Cross-Community Battles**: In **Platform Admin → Battle Manager**, search & pick eligible markets (or create a custom `#B...` battle market), launch the battle → bot broadcasts to all registered communities → owners click **Enter Battle** (auto-curating battle markets into their feed) → settle to watch weighted on-chain SPL USDC payouts & Solscan links broadcast to the winning group!

---

## Building & Deploying the Anchor Program (Optional — Already Live on Devnet)

```bash
cd programs/prediction-market
cargo-build-sbf --sbf-out-dir ../target/deploy
solana program deploy ../target/deploy/prediction_market.so \
  --program-id ../program-keypair.json \
  --keypair ../deployer-keypair.json \
  --url devnet
```

See [docs/technical_spec.md](docs/technical_spec.md) for the complete system architecture, data model, CPMM math, and API contract.
