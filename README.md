# Social Prediction Protocol

**Prediction Markets as a Social Layer on Solana** — trade live **Jupiter Prediction Markets** and **on-chain Community-Proposed Markets** natively inside Telegram and Discord, backed by a multi-tenant SaaS Web Dashboard, unified cross-platform identity, and Cross-Community Prediction Battles.

---

## Live Solana Devnet Deployment

| Resource | Address / Link |
| --- | --- |
| **Anchor Program ID** | `5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ` ([Solscan](https://solscan.io/account/5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ?cluster=devnet)) |
| **Devnet Test-USDC Mint (6 dec)** | `EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69` ([Solscan](https://solscan.io/token/EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69?cluster=devnet)) |
| **Deploy Transaction** | [3B3U5L...uYbQq](https://solscan.io/tx/3B3U5LrksaFH4bm7iScUL13tN5BfZkcZEkyGNBk8aMMcSYN7Gwp4nUWcmgyUd1dk1MVve7vKomMQC5Bjb7KuYbQq?cluster=devnet) |

---

## Architecture

```text
social-prediction/
├── packages/
│   ├── core/                  # Shared TS types, Zod schemas, CPMM AMM math, Battle scoring, API SDK
│   ├── db/                    # Drizzle ORM schema, Lakebase Postgres (Neon) client & SQL migrations
│   └── solana/                # AES-256-GCM wallet vault, Jupiter Prediction client, native Anchor TS client
├── apps/
│   ├── api/                   # Core Protocol API (Fastify) — Auth, Communities, Jupiter + On-Chain Markets, Battles, Poller
│   ├── web/                   # Multi-Tenant SaaS Owner & Platform Admin Dashboard (React + Vite)
│   ├── bot-telegram/          # Telegram Trader Bot (grammY) — DM/Group separation, customizable Quick Bet, auto-destruct export
│   └── bot-discord/           # Discord Adapter (discord.js) — Slash commands, embeds, buttons
├── programs/
│   └── prediction-market/     # Unified Solana Anchor Program (CPMM Markets, Optimistic Resolution, Disputes, Battle Escrows)
└── docs/
    └── technical_spec.md      # Detailed system architecture & protocol specification
```

---

## Core Capabilities

### 1. Dual Market Sources
- **Curated Jupiter Prediction Markets (`https://api.jup.ag/prediction/v1`)**:
  - Live discovery across Trending, Crypto, Sports, Politics, Economics, and Tech with real-time odds, images, volume, and UTC resolution dates.
  - **Automatic 2-Team Sports H2H Pairing**: Detects paired Jupiter head-to-head contracts (`<id>-0` / `<id>-1`) and merges them into a single two-team match card (e.g., *Chiefs vs. Rams*) with per-team odds, combined volume, and team-labeled trade buttons.
  - Supports both `EXECUTION_MODE=simulated` (paper-trading on live Jupiter odds) and `EXECUTION_MODE=jupiter` (live signed `VersionedTransaction` execution via `/orders` → `/execute`).
- **On-Chain Community-Proposed Markets (Solana Devnet)**:
  - Members propose markets with custom questions and resolution dates; proposals auto-graduate into live on-chain CPMM markets once they hit the community's configurable vote quorum (default `10`).
  - Every lifecycle action submits real Solana Devnet transactions to `5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ` via [programClient.ts](packages/solana/src/programClient.ts): `initialize_market`, `buy_shares`, `propose_resolution`, `dispute_resolution` (with SPL dispute bond escrow), `finalize_market`, `rule_dispute`, and `claim_winnings`.
  - Automatic authority fee sponsorship and `0.01 SOL` rent top-ups so chat users can trade on-chain immediately.

### 2. Multi-Tenant SaaS Web Dashboard (`apps/web`)
- **1-Click Telegram Deep-Link Login** (zero passwords required).
- **Community Owner Console**:
  - Generate one-time `/activate <CODE>` tokens to bind Telegram groups to the dashboard.
  - Browse, search, curate, and uncurate Jupiter markets with live resolution dates.
  - Create & approve community market proposals (with optional Resolution Date picker), manage Optimistic Resolutions & Disputes, and customize per-community governance (`proposalMinVotes`, `challengeWindowHours`, `disputeBondUsdc`).
  - Live **Solana Devnet** sidebar status widget and clickable Explorer PDA/Tx links on community markets and toast confirmations.
- **Platform Admin Console**:
  - **All Communities**: Inspect, filter, search, suspend, ban (with required reason), or reinstate any Telegram/Discord community.
  - **Battle Manager**: Create Cross-Community Prediction Battles with SPL USDC prize pools, assign participating communities, settle winners, and broadcast results to Telegram groups.

### 3. Telegram Bot — Pure Trader Mode (`apps/bot-telegram`)
Strict **Private DM vs. Group Chat** command separation enforced via Telegram `setMyCommands` scopes:
- **Private DM (Wallet & Login Only):** `/start`, `/balance`, `/deposit`, `/withdraw <address> <amount>`, `/export` (AES-256-GCM decrypted Base58 key with **30-second auto-destruct** + manual *Delete Now* button), `/setbet <amount>`, `/link [code]`, `/faucet`.
- **Group Chats (Trading & Social Competition):** `/markets` (photo cards with odds bar, resolution date, 2-team H2H labels, per-user **Quick Bet**, **Custom `$`** prompt, and **My Bet Size**), `/setbet <amount>`, `/portfolio`, `/balance`, `/leaderboard`, `/battle`, `/faucet`, `/activate <CODE>`.
- **Automatic Result Broadcaster:** Background 60-second API poller announces resolved curated Jupiter markets and settled Community/Battle results directly into connected Telegram groups.

---

## Quick Start

### 1. Install & Configure
```bash
pnpm install
cp .env.example .env
```

Fill in `.env` with:
- `DATABASE_URL` & `DIRECT_DATABASE_URL` — Lakebase Postgres (Neon) connection strings
- `JUPITER_API_KEY` — API key from `https://developers.jup.ag/`
- `SOLANA_RPC_URL`, `SOLANA_PROGRAM_ID`, `SOLANA_USDC_MINT`, `SOLANA_AUTHORITY_KEYPAIR_PATH` — Solana Devnet program & SPL Test-USDC mint settings
- `TELEGRAM_BOT_TOKEN` (and optionally `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`)
- `PLATFORM_ADMIN_IDS` & `PROTOCOL_ARBITER_IDS` — Telegram user IDs or emails with Platform Admin / Arbiter permissions

### 2. Run Database Migrations
```bash
pnpm db:push
```

### 3. Start Services
Run the API, Web Dashboard, and Telegram Bot together in a single command:
```bash
pnpm dev
```

Or run individual services separately:
```bash
pnpm dev:api        # Core Protocol API (http://localhost:3001)
pnpm dev:web        # SaaS Web Dashboard (http://localhost:3000)
pnpm dev:telegram   # Telegram Trader Bot
pnpm dev:discord    # Discord Bot (optional)
```

### 4. Build & Test
```bash
pnpm build
pnpm test
```

---

## Building & Deploying the Solana Anchor Program (WSL2 / Linux)

```bash
cd programs/prediction-market
cargo-build-sbf --sbf-out-dir ../target/deploy
solana program deploy ../target/deploy/prediction_market.so \
  --program-id ../program-keypair.json \
  --keypair ../deployer-keypair.json \
  --url devnet
```

See [docs/technical_spec.md](docs/technical_spec.md) for full schema, API, and on-chain instruction details.
