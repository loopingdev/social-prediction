<p align="center">
  <img src="apps/web/public/og-image.png" alt="Social Prediction Protocol — Prediction Markets Inside Your Group Chat on Solana" width="100%" />
</p>

# Social Prediction Protocol

**Prediction Markets as a Social Layer on Solana** — trade live **Global Prediction Markets** and **on-chain Community Markets** natively inside **Telegram** and **Discord**, powered by a gasless Solana Anchor program, atomic `98% / 0.5% / 0.5% / 1%` revenue sharing, **Bonded Member Result Voting** with 50% slashing + Protocol Arbiter Council disputes, and Cross-Community Prediction Battles.

> **Built for the Solana Perps & Prediction Markets Hackathon** (*Consumer Track: "markets inside the apps people already use"*).
> Runs **live on Solana Devnet** with real Anchor PDAs and SPL Test-USDC so judges can claim free Test USDC with `/faucet` and verify every single transaction on **Solscan** without risking Mainnet funds. Ready for Mainnet by swapping `SOLANA_RPC_URL` and `SOLANA_USDC_MINT` to Circle USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).

---

## Live Solana Devnet Deployment

| Resource | Address / Solscan Link |
| :--- | :--- |
| **Anchor Program ID** | `5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ` ([View on Solscan](https://solscan.io/account/5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ?cluster=devnet)) |
| **On-Chain Program IDL** | `4omvzhKbcqkBbYP9Yv6bet3VJqEupQCB1A4ZmG6EP3Nd` ([View IDL Account on Solscan](https://solscan.io/account/4omvzhKbcqkBbYP9Yv6bet3VJqEupQCB1A4ZmG6EP3Nd?cluster=devnet)) |
| **Devnet Test-USDC Mint (6 dec)** | `EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69` ([View on Solscan](https://solscan.io/token/EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69?cluster=devnet)) |
| **Program Deploy Tx** | [3B3U5L...uYbQq](https://solscan.io/tx/3B3U5LrksaFH4bm7iScUL13tN5BfZkcZEkyGNBk8aMMcSYN7Gwp4nUWcmgyUd1dk1MVve7vKomMQC5Bjb7KuYbQq?cluster=devnet) |

---

## Product Walkthrough & Screenshots

### A. Landing Homepage & Interactive Telegram Chat Demo

#### 1. Homepage Hero & Live `/markets` Betting Simulator
The landing page introduces the protocol's gasless Solana UX (`0 SOL` needed, `1% + 1%` atomic fee split, `100%` Solscan-verifiable) alongside an **interactive Telegram group chat simulator** where visitors can click `Quick Bet` and `Prev / Next` directly on live H2H odds cards.

![Homepage Hero & Interactive /markets Chat Demo](docs/screenshots/homepage-hero.png)

#### 2. In-Chat Demo: `/start` Onboarding & Devnet Test-USDC Faucet
Shows how new users onboard in 1 tap inside Telegram: an AES-256-GCM encrypted Solana wallet is created automatically, and users claim `$1,000` Devnet Test-USDC with instant Solscan verification—no seed phrases or SOL gas required.

![Telegram Chat Demo — /start & Faucet](docs/screenshots/homepage-chat-start.png)

#### 3. In-Chat Demo: On-Chain Social Tipping (`/tip`)
Demonstrates peer-to-peer SPL USDC tipping right inside group conversations (`/tip @username 10` or replying `/tip 10`), settling directly from wallet to wallet on Solana with a clickable Solscan receipt.

![Telegram Chat Demo — On-Chain /tip](docs/screenshots/homepage-chat-tip.png)

#### 4. In-Chat Demo: Cross-Community Battle Payout Broadcast
Shows how settled Cross-Community Battles automatically announce the winning group, weighted accuracy score, Solscan payout links, and per-member USDC reward breakdown directly into the group chat.

![Telegram Chat Demo — Battle Payout](docs/screenshots/homepage-chat-battle.png)

#### 5. How It Works & Atomic `98% / 1% / 1%` Fee Split
Visualizes the 4-step end-to-end flow (Connect Group → Curate & Propose → 1-Tap Gasless Bets → Optimistic Resolution & Battles) and the transparent on-chain SPL USDC fee split (`98%` Market Vault PDA, `1%` Community Owner Treasury, `1%` Platform Treasury).

![How It Works & Atomic Fee Split](docs/screenshots/homepage-how-it-works.png)

#### 6. Interactive FAQ & Live On-Chain Verification Links
Answers the most common judge and community owner questions in an expandable accordion alongside direct Solscan links to the Anchor Program, Test-USDC Mint, and deployment transaction.

![Homepage FAQ Section](docs/screenshots/homepage-faq.png)

---

### B. Community App — Workspace Menus (1-by-1)

#### 1. Communities (Group Activation & Multi-Group Workspace)
Community owners sign in with 1-click Telegram authentication, generate one-time activation codes (`/activate <CODE>`), connect multiple Telegram groups, and switch active communities from the bottom-left selector.

![App — Communities](docs/screenshots/app-communities.png)

#### 2. Curate Prediction Markets (Live Global Odds Directory)
Browse and search real-time global prediction markets across Crypto, Esports, Sports, Politics, Economics, Tech, and Culture with hydrated H2H odds, volume, and 1-click **`Curate to Group`** buttons to publish them straight to the group's `/markets` feed.

![App — Curate Prediction Markets](docs/screenshots/app-curate.png)

#### 3. Feed & Proposals (Custom Community Markets + Active Feed)
Create custom community prediction markets with optional image URLs and resolution dates, vote on member proposals to auto-graduate them onto Solana Devnet PDAs, and manage or pin active markets in the group's live feed.

![App — Feed & Proposals](docs/screenshots/app-feed-proposals.png)

#### 4. Resolution & Disputes (Optimistic Settlement Panel)
Community owners propose outcomes (`YES` / `NO`) to start the optimistic challenge window or finalize uncontested markets on-chain with Solscan links. If a trader files a dispute, self-ruling is locked out and the owner sees a read-only banner while the Protocol Arbiter Council reviews the case.

![App — Resolution & Disputes](docs/screenshots/app-disputes.png)

#### 5. Battles & Rankings (Cross-Community Battles + Group Leaderboard)
View active and completed Cross-Community Battles, inspect prize pools, win criteria, and eligible battle markets, click **`Enter Battle`** (auto-curating battle markets into the group's `/markets`), and track the community's trader leaderboard.

![App — Battles & Rankings](docs/screenshots/app-battles.png)

#### 6. Settings (1% Community Revenue Analytics, Governance & Treasury)
Displays live **Community Revenue Share (1% of Volume)** analytics (earned USDC, group volume, total trades) alongside per-community governance controls: proposal approval quorum, resolution challenge window, anti-spam dispute bond, and the Community Owner's Solana treasury wallet address.

![App — Settings & Revenue Share](docs/screenshots/app-settings.png)

---

### C. Platform Admin & Protocol Arbiter Council (1-by-1)

#### 7. Platform Admin → All Communities
Protocol-wide command center showing total **Platform Protocol Fees (1%)** and **Community Fees (1%)**, registered groups, active users, and administrative controls.

![Platform Admin — All Communities](docs/screenshots/admin-communities.png)

#### 8. Platform Admin → Battle Manager
Launch new Cross-Community Battles with USDC prize pools, search and select eligible global markets by category/keyword, create custom cross-community battle markets (`#B...`), broadcast announcements to all groups, and trigger weighted on-chain settlement payouts.

![Platform Admin — Battle Manager](docs/screenshots/admin-battles.png)

#### 9. Platform Admin → Dispute Cases (Protocol Arbiter Council)
Dedicated governance queue where authenticated Protocol Arbiters inspect disputed community markets, review the disputer's reason and escrowed bond, and execute binding on-chain rulings (**`Rule YES`**, **`Rule NO`**, or **`Cancel & Refund`**).

![Platform Admin — Dispute Cases](docs/screenshots/admin-disputes.png)

---

## Why This Belongs on Solana

1. **Gasless Consumer UX**: Chat users never touch a seed phrase or buy SOL to start trading. On first interaction, the protocol creates an AES-256-GCM encrypted Solana wallet (exportable to Phantom/Solflare anytime), sponsors SOL gas & PDA rent via the platform authority wallet, and settles every trade on-chain in <1 second.
2. **Atomic On-Chain Revenue Split (`0.5% Community + 0.5% Correct Voters + 1% Platform`)**: Every community market bet splits SPL USDC on-chain: `98%` to the Market Vault PDA, `0.5%` directly to the Community Owner's Solana wallet (or automatically to their generated wallet if no external address is set), `0.5%` to the **Resolution Voter Reward Pool** (shared equally among correct bonded voters), and `1%` to the Platform Protocol treasury (which covers SOL gas). Auto-resolved curated global markets stream the full `1%` to the Community Owner.
3. **Verifiable Transparency**: Every bet, tip, faucet mint, withdrawal, resolution proposal, dispute bond, Arbiter ruling, and battle payout includes a clickable **Solscan** transaction link directly in Telegram, Discord, and the Web App.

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
│   └── bot-discord/           # Discord Bot (discord.js) — Slash commands, ephemeral paginated /markets, 1-click Dispute Modal, /tip, /activate, /link
└── docs/
    └── technical_spec.md      # Full protocol specification, schema, CPMM math, and Anchor instructions
```

---

## Key Features

### 1. Dual Prediction Markets & Auto-Hydrated Jupiter H2H Cards
- **Curated Prediction Markets (Jupiter v1 API)**: Browse & search live Crypto, Esports, Sports, Politics, Economics, Tech, and Culture markets. Automatically hydrates parent event metadata and merges 2-team head-to-head contracts (`<id>-0` / `<id>-1`) into clear match questions (e.g. *Who will win: Counter-Strike: MOUZ vs Nemiga (BO3) - PGL Major Singapore Stage 3?*) with team-labeled odds & buttons.
- **Devnet On-Chain Mirroring**: When running on Devnet (`EXECUTION_MODE=simulated`), curated Jupiter bets lazily mirror onto your Devnet Anchor program so every bet transfers real Devnet SPL Test-USDC and produces a real Solscan tx link.
- **Community-Proposed Markets (with Images)**: Community members or admins propose custom markets with optional **image URLs** and resolution dates; proposals auto-graduate onto Solana Devnet once they reach the community's configurable vote quorum.

### 2. Sustainable Monetization (`0.5% Community + 0.5% Voters + 1% Platform`)
- **2% Total Trading Fee** split atomically on-chain:
  - **98% → Market Vault PDA** (backs winning shares).
  - **0.5% → Community Owner Wallet** (configurable Solana wallet in Dashboard → Settings; if left blank, automatically streams on-chain to the owner's generated managed wallet visible in `/wallet` & `/portfolio`). *(Curated Jupiter markets that auto-resolve stream the full **1%** to the Community Owner.)*
  - **0.5% → Resolution Voter Reward Pool** (accumulates per community market and is distributed equally on-chain to members who voted for the correct final outcome).
  - **1% → Platform Protocol Treasury** (funds gasless Solana transactions & protocol operations).
- **Live Revenue Analytics**: Both Community Owners (**Settings**) and Platform Admins (**All Communities**) see live volume, trade count, and earned USDC fees.

### 3. Bonded Member Result Voting, 50% Slashing & Protocol Arbiter Council
- **Credibility-Bonded Result Voting**: When a community admin proposes `YES` or `NO`, the bot announces it in Telegram and Discord with **`🗳️ Vote YES ($25 bond)`**, **`🗳️ Vote NO ($25 bond)`**, **`⚠️ Dispute Outcome`**, and **`✅ Finalize`** buttons.
  - Every voter must stake a configurable **USDC credibility bond** (default **$25 USDC**, transferred on-chain to the platform escrow wallet) so low-credibility or spam accounts cannot manipulate outcomes.
  - Finalization requires both the challenge window to pass **and** the community's bonded vote quorum (default **3 votes**) to support the proposed outcome.
- **Rewards & 50% Slashing**:
  - **Correct voters** receive **100% of their $25 bond refunded + an equal share of the 0.5% market fee pool** via batched on-chain SPL USDC transfers.
  - **Wrong voters** are **slashed by 50%** ($12.50 refunded, $12.50 kept in the **Protocol Treasury wallet**).
  - **Cancelled markets** refund 100% of every voter's bond.
- **Post-Vote Disputes → Protocol Arbiter Council**: Even **after** member votes pass quorum, any trader holding a position can still click **`⚠️ Dispute Outcome`** during the challenge window (posting a dispute bond) to freeze payouts and lock out the community owner. Only authenticated Platform Admins in **Platform Admin → Dispute Cases** can issue binding `Rule YES`, `Rule NO`, or `Cancel & Refund` rulings — rewarding honest voters, slashing colluding voters by 50%, refunding the disputer's bond if overturned, and broadcasting the final result to the group.
- **Trade-Lock & Auto-Broadcast Safeguards**: Custom market proposals created in the Web Dashboard automatically broadcast to the community's Discord server or Telegram group with a 1-tap **`👍 Vote to Approve`** button; curated markets cannot be removed once any member in the community has traded on them.

#### Worked Examples: Bonded Voting, Fee Rewards & 50% Slashing

Assume a community market *"Will SOL close above $250 before Friday 23:59 UTC?"* reaches **$10,000 USDC** total volume (`$9,800` Market Vault · `$100` Protocol Treasury · `$50` Community Owner · **`$50` Resolution Voter Reward Pool**), with a **$25 USDC** voter bond, **3-vote** quorum, and **6-hour** challenge window:

- **Scenario A — Honest Resolution (No Dispute)**
  - SOL closes at **$262** (`YES`). Admin proposes `YES`.
  - `@alex`, `@maya`, and `@kaito` vote `YES` (`$25` bond each); `@troll` votes `NO` (`$25` bond). Anyone with `< $25` USDC is blocked from voting.
  - Challenge window ends with no dispute → market finalizes as `YES`:
    - **Correct voters (`@alex`, `@maya`, `@kaito`)**: each receives **`$25.00` bond refund + `$16.67` (1/3 of `$50` pool) = `$41.67` USDC** (`+$16.67` profit) on-chain.
    - **Wrong voter (`@troll`)**: **slashed 50%** → receives **`$12.50` USDC** back; the remaining **`$12.50` USDC** stays in the **Protocol Treasury**.
- **Scenario B — Collusion Attempt → Post-Vote Dispute → Protocol Arbiter Steps In**
  - SOL closes at **$240** (`NO`), but a rogue admin proposes `YES` and 2 friends (`@friend1`, `@friend2`) vote `YES` while `@honest_member` votes `NO` (`2 YES vs 1 NO`, quorum `3/3` met).
  - Even after quorum is met, a `NO` trader clicks **`⚠️ Dispute Outcome`** during the challenge window (posting a `$25` dispute bond) → payouts freeze, the rogue admin is locked out, and the case escalates to the **Protocol Arbiter Council**.
  - Arbiter rules **`NO`**:
    - **Disputer**: `$25` dispute bond refunded + claims winning `NO` payout.
    - **Honest voter (`@honest_member`)**: receives **`$25.00` bond refund + `$50.00` (100% of voter fee pool) = `$75.00` USDC** (`+$50.00` profit) on-chain.
    - **Colluding wrong voters (`@friend1`, `@friend2`)**: both **slashed 50%** → each loses **`$12.50`** (**`$25.00` total** kept in the **Protocol Treasury**) and only receives `$12.50` back.
- **Scenario C — Ambiguous / Void Market (Arbiter Rules `Cancel & Refund`)**
  - If the Arbiter cancels the market, all traders can claim a **100% cost-basis refund**, the disputer's bond is refunded, and **every voter receives 100% of their `$25` bond back** with zero slashing.

### 4. Cross-Community Prediction Battles
- **Custom & Searchable Battle Markets**: Platform Admins create battles with USDC prize pools, search & pick exact global markets by category/keyword, and/or create **custom battle markets** (`#B...`) that work across all joining communities.
- **Auto-Broadcast & Auto-Curate**: New battles are automatically announced to every registered Telegram group. When a community owner clicks **Enter Battle** in the App, all battle markets are automatically added to that community's `/markets` feed.
- **Strict Weighted On-Chain Payouts**: Communities are ranked by share-weighted prediction accuracy (%) on eligible battle markets (tie-breakers: volume → active traders). Upon settlement, rewards are strictly distributed **only to winning-community members who traded eligible battle markets**, weighted by winning shares (fallback: eligible battle volume), via batched on-chain SPL USDC transfers with **Solscan links and per-member payout breakdowns** announced to every group.

### 5. Native Social Bot UX (Telegram & Discord — Feature Parity)
- **1-Click Login & Bot Invites**: Community owners can sign into the Web App with **Telegram** or **Discord (OAuth2)**, invite the bot to their Telegram group or Discord server in 1 click, and run `/activate <CODE>`.
- **Interactive Onboarding**: Telegram `/start` provides 1-tap onboarding buttons (`Claim 1,000 Test USDC`, `Deposit USDC`, `Add Bot to Your Group`, `Quick Bet`, `Export Key`, `How It Works`); Discord provides full native slash commands (`/faucet`, `/markets`, `/portfolio`, `/tip`, `/deposit`, `/withdraw`, `/export`, `/activate`, `/link`).
- **Per-User Paginated `/markets`**: Renders as **1 clean message** with `◀️ Prev` / `Next ▶️` navigation (ephemeral in Discord; per-user isolated cards in Telegram groups so browsing never disrupts other members).
- **On-Chain Social Tipping (`/tip`)**: Tip USDC on-chain in Telegram (`/tip @alice 10` or reply `/tip 10`) or Discord (`/tip user:@Member amount:10`) — with instant Solscan links.
- **15-Minute Faucet with Live 5s Countdown**: `/faucet` mints `$1,000` real Devnet SPL Test-USDC and shows a live-editing 5-second countdown if claimed during cooldown.
- **Unified Cross-Platform Wallet (`/link`)**: Link your Telegram and Discord accounts via a 6-character code to share one Solana wallet, balance, positions, and leaderboard profile across both apps.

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

# Discord Bot & "Continue with Discord" OAuth2 Login
DISCORD_BOT_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_application_id
DISCORD_CLIENT_SECRET=your_discord_oauth2_client_secret
DISCORD_DEV_GUILD_ID=your_test_server_id

# Platform Admin & Arbiter Council (comma-separated Telegram/Discord user IDs or owner emails)
PLATFORM_ADMIN_IDS=your_telegram_user_id
PROTOCOL_ARBITER_IDS=your_telegram_user_id
```

### 3. Push Database Schema & Run Migrations
```bash
pnpm db:push
pnpm --filter @social-prediction/db exec tsx src/migrate-proposal-images.ts
pnpm --filter @social-prediction/db exec tsx src/migrate-revenue-fees.ts
pnpm --filter @social-prediction/db exec tsx src/migrate-resolution-votes.ts
```

### 4. Build & Start Everything
```bash
# Build shared workspace packages
pnpm build

# Start API (3001) + Web App (3000) + Telegram Bot together:
pnpm dev

# In a second terminal, start the Discord Bot:
pnpm dev:discord
```

### 5. Run Automated Tests & Typecheck
```bash
pnpm typecheck
pnpm test
```

---

## Deploy 100% Free on Vercel (Zero VPS Required)

The entire stack (**Web App** + **Fastify API** + **Telegram Bot Webhook**) deploys as a single Vercel project using [`vercel.json`](vercel.json), [`api/index.ts`](api/index.ts), and [`api/telegram/webhook.ts`](api/telegram/webhook.ts):

1. **Import your GitHub repo into Vercel** (Vercel auto-detects `vercel.json`: builds all packages via `pnpm build` and serves `apps/web/dist`).
2. **Add Environment Variables in Vercel → Project Settings → Environment Variables**:
   - `DATABASE_URL` — your Neon Postgres connection string
   - `API_INTERNAL_KEY` — any strong random secret
   - `WALLET_ENCRYPTION_KEY` — 64-character hex string (32-byte AES-256-GCM key)
   - `SOLANA_RPC_URL` — `https://api.devnet.solana.com`
   - `SOLANA_PROGRAM_ID` — `5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ`
   - `SOLANA_USDC_MINT` — `EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69`
   - `SOLANA_AUTHORITY_KEYPAIR_JSON` — paste the full JSON array `[12,34,...]` from your `authority.json` file
   - `EXECUTION_MODE` — `simulated`
   - `JUPITER_API_KEY` — *(optional)* your Jupiter API key
   - `TELEGRAM_BOT_TOKEN` — your `@BotFather` token
   - `PUBLIC_APP_URL` — your deployed Vercel URL (e.g. `https://your-app.vercel.app`)
   - `PLATFORM_ADMIN_IDS` & `PROTOCOL_ARBITER_IDS` — your Telegram user ID(s)
3. **Register the Telegram Webhook (1 click!)**:
   After deploy finishes, open this URL once in your browser:
   ```text
   https://<your-app>.vercel.app/api/telegram/setup?key=<YOUR_API_INTERNAL_KEY>
   ```
   This registers `/api/telegram/webhook` with Telegram and syncs all scoped DM/group commands automatically! *(Note: stop any local `pnpm dev` bot first so local polling doesn't conflict with the webhook.)*

---

## 5-Minute Judge Demo Walkthrough

1. **Wallet & Faucet (Telegram DM)**: Open the bot → tap `/start` → click **`💧 Claim 1,000 Test USDC`** → click the **Solscan** link to verify real Devnet SPL Test-USDC minted to your managed wallet.
2. **Activate a Group & Web App**: Open the App (`http://localhost:3000`) → click **Launch App** → sign in via 1-click Telegram login → generate an activation code → add the bot to a Telegram group and run `/activate <CODE>`.
3. **Curate & Propose Markets**: In the Dashboard, open **Curate Prediction Markets** → click **`Curate to Group`** on any live market, or go to **Feed & Proposals** to create a custom community market with an image URL.
4. **1-Tap Group Betting & On-Chain Fee Split**: In the group, run `/markets` → browse with **`◀️ Prev` / `Next ▶️`** → click **`Quick Bet`** or **`Custom $`** → open the **Solscan** link to inspect the atomic **98% Market Vault + 1% Community Fee + 1% Platform Fee** SPL transfers. Check **Dashboard → Settings** to see live **Community Revenue Share** accrue!
5. **Social Tipping**: Run `/tip @username 10` in the group → verify the direct wallet-to-wallet SPL transfer on Solscan.
6. **Optimistic Resolution → Dispute → Arbiter Ruling**: In **Dashboard → Resolution & Disputes**, click **`Propose YES`** → the bot announces the proposal in the group with **`⚠️ Dispute Outcome`** → a trader disputes → Community Owner sees a locked read-only banner while **Platform Admin → Dispute Cases** rules `YES` / `NO` / `Cancel & Refund` on-chain!
7. **Cross-Community Battles**: In **Platform Admin → Battle Manager**, search & pick eligible markets (or create a custom `#B...` battle market), launch the battle → bot broadcasts to all registered communities → owners click **Enter Battle** (auto-curating battle markets into their feed) → settle to watch weighted on-chain SPL USDC payouts & Solscan links broadcast to the winning group!

---

## Frequently Asked Questions (FAQ)

<details open>
<summary><strong>Do users need a Solana wallet or SOL for gas to start betting?</strong></summary>
<br />
No. On first interaction in Telegram, the protocol creates an AES-256-GCM encrypted Solana wallet automatically and sponsors SOL gas &amp; PDA rent via the platform authority wallet. Users can claim free Devnet Test-USDC via <code>/faucet</code> and export their private key to Phantom or Solflare anytime using <code>/export</code> (auto-destructs in 30 seconds).
</details>

<details>
<summary><strong>How do communities and bonded result voters earn revenue?</strong></summary>
<br />
Every trade executes an atomic on-chain SPL USDC split: <strong>98%</strong> goes into the Market Vault PDA (backing winning shares) and <strong>1%</strong> goes to the Platform Treasury to cover SOL gas &amp; operations. On community markets, the remaining 1% splits <strong>0.5% to the Community Owner</strong> (streaming to their configured Solana wallet, or automatically to their generated wallet if left blank) and <strong>0.5% to the Resolution Voter Reward Pool</strong> — shared equally among members who stake a <strong>$25 USDC credibility bond</strong> and vote on the correct result. Curated global markets (auto-resolved) stream the full <strong>1%</strong> to the Community Owner.
</details>

<details>
<summary><strong>How does Bonded Member Result Voting, 50% Slashing, and Arbiter Escalation work?</strong></summary>
<br />
When a community owner proposes <code>YES</code> or <code>NO</code>, the bot broadcasts it to Telegram/Discord with <code>🗳️ Vote YES ($25 bond)</code> and <code>🗳️ Vote NO ($25 bond)</code> buttons. Members must stake a <strong>$25 USDC credibility bond</strong> (held by the platform on-chain) to vote until quorum is reached (default 3 votes): <strong>correct voters</strong> get 100% of their bond back + an equal share of the 0.5% market fee pool, while <strong>wrong voters</strong> are <strong>slashed by 50%</strong> ($12.50 refunded, $12.50 kept in the Protocol Treasury). Even after member votes pass quorum, any trader holding a position can still click <code>⚠️ Dispute Outcome</code> during the challenge window to post a dispute bond, freeze payouts, and escalate to the independent <strong>Protocol Arbiter Council</strong>.
</details>

<details>
<summary><strong>How are Cross-Community Battle winners ranked and paid?</strong></summary>
<br />
Communities enter battles from the Web App, which automatically curates all eligible battle markets into their group's <code>/markets</code> feed. Communities are ranked by share-weighted prediction accuracy (%) on eligible markets (tie-breakers: volume → active traders). On settlement, the USDC prize pool is distributed via batched on-chain SPL transfers strictly to winning-community members who traded eligible battle markets, weighted by winning shares, with Solscan links posted in chat.
</details>

<details>
<summary><strong>Can every bet, tip, and payout be verified on-chain?</strong></summary>
<br />
Yes. Every bet, <code>/tip</code>, <code>/faucet</code> mint, withdrawal, resolution proposal, dispute bond, Arbiter ruling, and battle payout includes a clickable <strong>Solscan</strong> transaction link directly in Telegram and the Web App.
</details>

<details>
<summary><strong>Is this deployed on Solana Devnet or Mainnet?</strong></summary>
<br />
It is live on <strong>Solana Devnet</strong> (<code>5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ</code>) with real Anchor PDAs and SPL Test-USDC (<code>EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69</code>) so judges and users can test the full lifecycle for free via <code>/faucet</code>. Mainnet deployment requires only switching <code>SOLANA_RPC_URL</code> and <code>SOLANA_USDC_MINT</code> to Circle USDC.
</details>

<details>
<summary><strong>Which chat platforms are supported?</strong></summary>
<br />
<strong>Both Telegram and Discord are live!</strong> Community owners can sign into the Web App with either <strong>Telegram</strong> or <strong>Discord (OAuth2)</strong>, invite the bot in 1 click, run identical commands (<code>/markets</code>, <code>/faucet</code>, <code>/tip</code>, <code>/dispute</code>, <code>/portfolio</code>, <code>/activate</code>), and link both accounts via <code>/link</code> to share one Solana wallet.
</details>

---

## Roadmap & Upcoming Updates

- **Solana Mainnet Launch**: Switch `SOLANA_RPC_URL` and `SOLANA_USDC_MINT` to Mainnet Circle USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) with live liquidity routing.
- **Telegram Mini App & Social Copy-Trading**: In-chat portfolio & PnL views plus 1-tap copy-betting on top group predictors.
- **Serverless Discord HTTP Interactions**: Optional HTTP webhook mode for `apps/bot-discord` to deploy alongside Telegram on Vercel.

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
