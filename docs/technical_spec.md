# Technical Specification & Implementation Plan
## Multi-Social Prediction Market Protocol ("Prediction Markets as a Social Layer")

---

## 1. System Architecture

The protocol separates **social presentation** from **market logic and settlement**. Telegram, Discord, and the multi-tenant SaaS Web Dashboard are thin adapters communicating with a single TypeScript API backed by **Lakebase Postgres (Neon)**, **Jupiter Prediction Markets (`https://api.jup.ag/prediction/v1`)**, and a live **Solana Devnet** Anchor program (`5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ`).

```mermaid
flowchart TD
    WEB["SaaS Web Dashboard (React / Vite)"] --> GW["Protocol API (Fastify / TypeScript)"]
    TG["Telegram Adapter (grammY)"] --> GW
    DC["Discord Adapter (discord.js)"] --> GW

    GW --> ID["Identity & Wallet Vault (AES-256-GCM)"]
    GW --> COMM["Community, Governance & Battle Engine"]
    GW --> PRED["Dual Market Engine (Jupiter H2H + Community CPMM)"]

    ID --> DB[("Lakebase Postgres (Neon)")]
    COMM --> DB
    PRED --> DB

    PRED --> JUP["Jupiter Prediction API (v1)"]
    ID --> SOL["Solana Devnet Client (@solana/web3.js + spl-token)"]
    PRED --> SOL
    COMM --> SOL
    SOL --> ANCHOR["Anchor Program 5kyHMC...5wwQ (Devnet)"]
```

### Key Architectural Principles
1. **Thin Adapters**: Adapters never touch Postgres or Solana directly. They translate native chat events (slash commands, inline buttons, modals) into normalized protocol actions and render API responses into platform-native cards.
2. **Unified Identity**: A single `user_id` owns one managed Solana Devnet wallet and can link multiple social accounts (Telegram + Discord) via a one-time `/link` code.
3. **Community Scoping**: Every market is either `global` (shared liquidity across all communities, trades attributed to the trader's originating community) or `community` (exclusive to a single Discord server or Telegram group with admin-configurable creation permissions).
4. **Managed Devnet Wallets**: On first interaction, each user receives an encrypted Solana Devnet keypair and a test USDC faucet balance, enabling 1-click chat trading with real Devnet transactions and Explorer links. External wallet linking (Phantom/Solflare) is supported for identity/withdrawals.

---

## 2. Monorepo Layout (`pnpm` Workspaces)

```text
social-prediction/
├── packages/
│   ├── core/                  # Shared TS types, Zod schemas, CPMM AMM math, Battle scoring
│   ├── db/                    # Drizzle ORM schema, Neon Postgres client, migrations
│   └── solana/                # Managed wallet encryption, Devnet faucet, Anchor TS client
├── apps/
│   ├── api/                   # Core Protocol HTTP API (Fastify) + Adapter Gateway + Result Broadcaster
│   ├── web/                   # Multi-Tenant SaaS Owner & Platform Admin Dashboard (React + Vite)
│   ├── bot-telegram/          # Telegram Trader Bot (grammY: DM/Group scopes, /setbet, Custom $, 30s auto-destruct /export)
│   └── bot-discord/           # Discord Adapter (discord.js: slash commands + embeds + buttons + modals)
├── programs/
│   └── prediction-market/     # Solana Anchor program (Rust) deployed on Devnet (5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ)
├── package.json
├── pnpm-workspace.yaml
└── .env.example
```

---

## 3. Data Model (Lakebase Postgres via Neon)

We will use **Drizzle ORM** with Neon's pooled `DATABASE_URL` for application queries and direct URL for schema migrations.

| Table | Purpose & Key Columns |
| :--- | :--- |
| `users` | `id (uuid)`, `display_name`, `managed_pubkey`, `encrypted_secret_key`, `external_pubkey`, `total_trades`, `win_count`, `created_at` |
| `social_accounts` | `id`, `user_id (fk)`, `platform ('telegram' \| 'discord')`, `platform_user_id`, `handle`. Unique on `(platform, platform_user_id)`. |
| `account_link_tokens` | `code (6-char)`, `user_id (fk)`, `expires_at`, `used_at`. Powers cross-platform account merging. |
| `communities` | `id (uuid)`, `platform`, `platform_community_id`, `name`, `creation_policy ('admin_only' \| 'trusted' \| 'anyone')`, `created_at`. Unique on `(platform, platform_community_id)`. |
| `community_members` | `community_id (fk)`, `user_id (fk)`, `role ('admin' \| 'trusted' \| 'member')`, `joined_at`. |
| `markets` | `id (uuid)`, `onchain_pubkey`, `scope ('global' \| 'community')`, `community_id (nullable fk)`, `creator_user_id (fk)`, `question`, `yes_pool`, `no_pool`, `total_volume`, `status ('open' \| 'resolved' \| 'cancelled')`, `outcome ('yes' \| 'no' \| null)`, `closes_at`, `resolved_at` |
| `positions` | `id`, `market_id (fk)`, `user_id (fk)`, `community_id (fk)`, `side ('yes' \| 'no')`, `shares`, `cost_basis`, `claimed (bool)` |
| `trades` | `id`, `market_id (fk)`, `user_id (fk)`, `community_id (fk)`, `side`, `amount_usdc`, `shares_out`, `price_after`, `tx_signature`, `created_at` |
| `battles` | `id`, `title`, `description`, `status ('upcoming' \| 'active' \| 'completed')`, `starts_at`, `ends_at` |
| `battle_communities` | `battle_id (fk)`, `community_id (fk)`, `accuracy_score`, `total_volume`, `active_traders` |
| `battle_markets` | `battle_id (fk)`, `market_id (fk)` |

---

## 4. Prediction Engine & CPMM Math (`packages/core`)

Markets use a **Constant Product Market Maker (CPMM)** where $R_Y \cdot R_N = k$:

- **Initial Seed**: Each new market initializes with virtual/seeded liquidity (e.g., $R_Y = 100$, $R_N = 100$, $k = 10{,}000$) giving a 50% / 50% starting probability.
- **Implied Odds**:
  $$P(\text{YES}) = \frac{R_N}{R_Y + R_N}, \qquad P(\text{NO}) = \frac{R_Y}{R_Y + R_N}$$
- **Buy YES with $\Delta$ USDC**:
  1. Mint $\Delta$ YES + $\Delta$ NO shares into the pool ($R_Y' = R_Y + \Delta$, $R_N' = R_N + \Delta$).
  2. Swap the $\Delta$ NO shares for YES shares maintaining $k$:
     $$R_{Y,\text{new}} = \frac{R_Y \cdot R_N}{R_N + \Delta}$$
  3. Shares received by trader: $\text{shares}_{\text{out}} = (R_Y + \Delta) - R_{Y,\text{new}}$.
- **Payout**: When resolved to `YES`, each winning `YES` share redeems for `1.00` test USDC (pro-rata from the market vault).

> [!NOTE]
> The exact same fixed-point CPMM formula will be implemented in `packages/core` (TypeScript, for instant quote previews and tests) and `programs/prediction-market` (Rust/Anchor, for on-chain Devnet execution).

---

## 5. Solana Devnet & Managed Wallet Layer (`packages/solana` + `programs/prediction-market`)

### Managed Devnet Wallets
- **Key Generation**: `Keypair.generate()` on first user interaction.
- **Encryption at Rest**: Secret key encrypted with **AES-256-GCM** using a 32-byte server `WALLET_ENCRYPTION_KEY` + random IV per user.
- **Test Faucet**: New users receive a starter balance of **1,000 Test USDC** (custom SPL token mint on Devnet controlled by the protocol authority) plus a small Devnet SOL subsidy for transaction fees.
- **Execution Mode Flag**: `SOLANA_MODE=devnet | simulated`
  - `devnet`: Signs and submits transactions to the deployed Anchor program on Solana Devnet and stores real `tx_signature`s.
  - `simulated`: Runs the identical AMM ledger in Postgres with deterministic mock signatures so local development and CI tests work offline without Devnet RPC rate limits.

### Anchor Program Instructions (`programs/prediction-market`)
1. `initialize_market(market_id, question_hash, closes_at, initial_liquidity)` — Creates the Market PDA and USDC Vault PDA.
2. `buy_shares(side, amount_usdc, min_shares_out)` — Transfers test USDC from user ATA to Market Vault, updates CPMM reserves, and updates the User Position PDA.
3. `resolve_market(outcome)` — Authority/creator resolves the market after close.
4. `claim_winnings()` — Transfers winning payout from Market Vault to the trader's ATA and marks the position claimed.

---

## 6. Normalized Social Adapter Contract

Every adapter sends authenticated requests with a standardized `ActorContext`:

```ts
interface ActorContext {
  platform: 'telegram' | 'discord';
  platformUserId: string;
  handle: string;
  platformCommunityId?: string;
  communityName?: string;
  isCommunityAdmin?: boolean;
}
```

### Core Commands (Consistent Across Telegram & Discord)
| Action | Telegram | Discord | Description |
| :--- | :--- | :--- | :--- |
| `START / PROFILE` | `/start`, `/profile` | `/profile` | Provision managed wallet, show balance, stats, linked accounts |
| `FAUCET` | `/faucet` | `/faucet` | Claim 1,000 Devnet Test USDC (rate-limited) |
| `CREATE_MARKET` | `/create` | `/market create` | Create a community or global market (checks community policy) |
| `LIST_MARKETS` | `/markets` | `/markets` | Browse active community & global markets with live odds |
| `TRADE (YES/NO)` | Inline buttons (`YES $10`, `NO $10`, custom) | Buttons + amount modal | 1-click trade, returns updated odds + Solana Explorer tx link |
| `PORTFOLIO` | `/portfolio` | `/portfolio` | Open positions, unrealized value, claimable winnings |
| `CLAIM` | Inline `Claim` button | `Claim` button | Redeem winning shares |
| `LINK_ACCOUNT` | `/link` / `/link <CODE>` | `/link` / `/link <CODE>` | Link Telegram & Discord to one unified profile & wallet |
| `LEADERBOARD` | `/leaderboard` | `/leaderboard` | Top traders in this community or globally |
| `BATTLE` | `/battle` | `/battle` | View active Cross-Community Prediction Battle standings & join |

---

## 7. Cross-Community Prediction Battles

- **Structure**: A Battle links 2+ communities (e.g., *Discord: Solana Degens* vs. *Telegram: Crypto Indonesia*) over a shared slate of `global` markets.
- **Scoring**:
  - **Accuracy Score (%)**: Share-weighted accuracy across resolved battle markets (fraction of winning shares held by community members over total resolved shares).
  - **Activity Tie-Breaker**: Total community volume and unique active traders.
- **Cross-Platform Sharing**: Both bots render a unified Battle Card showing live head-to-head scores and deep-links/market IDs so communities can rally members directly in chat.

---

## 8. Phased Implementation Plan

1. **Phase 1 — Workspace, Core Math & Database**
   - Initialize `pnpm` monorepo, TypeScript configs, and `.env.example`.
   - Build `packages/core` (CPMM AMM, battle scoring, Zod schemas) with Vitest unit tests.
   - Build `packages/db` (Drizzle schema, Neon Postgres client, seed script).
2. **Phase 2 — Solana Layer & Managed Wallets**
   - Build `packages/solana` (AES-256-GCM wallet vault, Devnet SPL faucet, `devnet`/`simulated` executor).
   - Scaffold `programs/prediction-market` Anchor program (Rust) + TypeScript client bindings.
3. **Phase 3 — Core Protocol API (`apps/api`)**
   - Fastify server implementing Identity & Account Linking, Communities & Permissions, Markets & CPMM Trading, Leaderboards, and Battles.
   - Integration tests covering the full lifecycle (create -> trade -> cross-platform link -> resolve -> claim -> battle scoring).
4. **Phase 4 — Telegram & Discord Adapters**
   - `apps/bot-telegram` (`grammY`): commands, inline keyboards for 1-click YES/NO trades, portfolio & battle cards.
   - `apps/bot-discord` (`discord.js`): slash commands, rich embeds, interactive buttons & modals.
5. **Phase 5 — Verification & Demo Readiness**
   - Run full test suite (`core`, `api`, `solana`).
   - Provide `README.md` with step-by-step setup for Neon `DATABASE_URL`, Telegram/Discord bot tokens, and Solana Devnet deployment.
