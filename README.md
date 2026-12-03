# Social Prediction Protocol (Powered by Jupiter Prediction Markets)

**Prediction Markets as a Social Layer** — trade live **Jupiter Prediction Markets** natively inside Telegram and Discord with unified cross-platform identity, community leaderboards, and Cross-Community Prediction Battles.

## Architecture

```text
social-prediction/
├── packages/
│   ├── core/                  # Shared types, Zod schemas, Battle scoring, Adapter SDK
│   ├── db/                    # Drizzle ORM schema & Lakebase Postgres (Neon) client + seed
│   └── solana/                # Jupiter Prediction Market API client + AES-256-GCM managed wallets
├── apps/
│   ├── api/                   # Core Protocol API (Fastify) — Identity, Communities, Jupiter Trading, Battles
│   ├── bot-telegram/          # Telegram Adapter (grammY: /markets, /search, inline trade buttons)
│   └── bot-discord/           # Discord Adapter (discord.js: slash commands, embeds, buttons)
└── programs/
    └── prediction-market/     # Solana Anchor program — On-Chain Community Registry & Battle Prize Escrow
```

### Core Capabilities
- **100% Jupiter Prediction Markets**: Live discovery (`/markets [category]`, `/search <query>`), real-time YES/NO pricing, and signed `VersionedTransaction` execution via `https://api.jup.ag/prediction/v1`.
- **Two Execution Modes**:
  - `EXECUTION_MODE=simulated` (default): Paper-trade on live Jupiter market odds with 1,000 Test USDC + `/faucet` (ideal for demos & hackathons).
  - `EXECUTION_MODE=jupiter`: Builds, signs with the user's managed Solana wallet, and executes live orders via Jupiter `/orders` → `/execute`.
- **Unified Cross-Platform Identity**: Link Telegram and Discord via a 6-character `/link` code to share one Solana wallet, portfolio, and reputation.
- **Cross-Community Prediction Battles**: Pit Discord servers and Telegram groups head-to-head on Jupiter markets, backed by an Anchor **Battle Prize Escrow & Community Registry** program.

---

## Quick Start

```bash
pnpm install
cp .env.example .env
# Add DATABASE_URL (Neon), JUPITER_API_KEY (developers.jup.ag), and bot tokens in .env
pnpm db:push
pnpm db:seed
```

Run the Core Protocol API and bots in separate terminals:
```bash
pnpm dev:api
pnpm dev:telegram
pnpm dev:discord
```

Run build & tests:
```bash
pnpm build
pnpm test
```
