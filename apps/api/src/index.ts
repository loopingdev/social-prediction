import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDbClient } from '@social-prediction/db';
import {
  JupiterPredictionClient,
  SolanaProgramClient,
} from '@social-prediction/solana';
import dotenv from 'dotenv';
import { loadConfig } from './config.js';
import { buildServer } from './server.js';
import { MemoryProtocolService } from './store/memoryStore.js';
import { PostgresProtocolService } from './store/postgresStore.js';
import type { ProtocolService } from './store/types.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function main() {
  const config = loadConfig();

  const jupiter = new JupiterPredictionClient({
    mode: config.executionMode,
    apiBaseUrl: config.jupiterApiBaseUrl,
    apiKey: config.jupiterApiKey,
    depositMint: config.jupiterDepositMint,
    encryptionKeyHex: config.walletEncryptionKey,
  });

  let solana: SolanaProgramClient | undefined;
  if (
    config.solanaRpcUrl &&
    config.solanaProgramId &&
    config.solanaUsdcMint &&
    config.solanaAuthorityKeypairPath
  ) {
    const candidatePaths = [
      resolve(process.cwd(), config.solanaAuthorityKeypairPath),
      resolve(process.cwd(), '../..', config.solanaAuthorityKeypairPath),
    ];
    const resolvedKeypairPath = candidatePaths.find((p) => existsSync(p));
    if (resolvedKeypairPath) {
      solana = new SolanaProgramClient({
        rpcUrl: config.solanaRpcUrl,
        programId: config.solanaProgramId,
        usdcMint: config.solanaUsdcMint,
        authorityKeypairPath: resolvedKeypairPath,
        encryptionKeyHex: config.walletEncryptionKey,
      });
      console.log(
        `[api] On-chain Solana Anchor client ENABLED (program=${config.solanaProgramId}, mint=${config.solanaUsdcMint}, rpc=${config.solanaRpcUrl})`,
      );
    } else {
      console.warn(
        `[api] SOLANA_AUTHORITY_KEYPAIR_PATH not found at ${candidatePaths.join(' or ')} — on-chain execution disabled`,
      );
    }
  }

  let service: ProtocolService;
  let closePool: (() => Promise<void>) | null = null;

  const governance = {
    proposalMinVotes: config.proposalMinVotes,
    challengeWindowHours: config.challengeWindowHours,
    disputeBondUsdc: config.disputeBondUsdc,
    protocolArbiterIds: config.protocolArbiterIds,
  };

  const serviceOptions = {
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || undefined,
    discordBotToken: process.env.DISCORD_BOT_TOKEN || undefined,
    tokenSecret: config.internalApiKey,
    solana,
  };

  if (config.databaseUrl) {
    const { db, pool } = createDbClient(config.databaseUrl);
    service = new PostgresProtocolService(
      db,
      jupiter,
      config.walletEncryptionKey,
      governance,
      serviceOptions,
    );
    closePool = async () => {
      await pool.end();
    };
    console.log('[api] Connected to Lakebase Postgres (Neon)');
  } else {
    service = new MemoryProtocolService(
      jupiter,
      config.walletEncryptionKey,
      governance,
      serviceOptions,
    );
    console.log(
      '[api] DATABASE_URL not set — running with in-memory store (demo/dev mode)',
    );
  }

  // Background poller: checks curated Jupiter markets every 60s and broadcasts results to curating Telegram groups
  const poller = setInterval(() => {
    service.pollAndBroadcastResolvedCuratedMarkets().catch((err) => {
      console.error('[api] Result broadcaster poll error:', err);
    });
  }, 60_000);

  const app = buildServer({
    service,
    internalApiKey: config.internalApiKey,
    logger: true,
  });

  const shutdown = async () => {
    clearInterval(poller);
    await app.close();
    if (closePool) await closePool();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.port, host: config.host });
  console.log(
    `[api] Social Prediction Protocol API listening on http://${config.host}:${config.port} (source=jupiter+community-proposals, minVotes=${config.proposalMinVotes}, execution=${config.executionMode})`,
  );
}

main().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
