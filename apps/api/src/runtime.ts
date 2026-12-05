import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDbClient } from '@social-prediction/db';
import {
  JupiterPredictionClient,
  SolanaProgramClient,
} from '@social-prediction/solana';
import type { FastifyInstance } from 'fastify';
import { type ApiConfig, loadConfig } from './config.js';
import { type PgQueryPool, buildServer } from './server.js';
import { MemoryProtocolService } from './store/memoryStore.js';
import { PostgresProtocolService } from './store/postgresStore.js';
import type { ProtocolService } from './store/types.js';

export interface ApiRuntime {
  app: FastifyInstance;
  service: ProtocolService;
  config: ApiConfig;
  closePool: (() => Promise<void>) | null;
}

export function createApiRuntime(options?: { logger?: boolean }): ApiRuntime {
  const config = loadConfig();

  const jupiter = new JupiterPredictionClient({
    mode: config.executionMode,
    apiBaseUrl: config.jupiterApiBaseUrl,
    apiKey: config.jupiterApiKey,
    depositMint: config.jupiterDepositMint,
    encryptionKeyHex: config.walletEncryptionKey,
  });

  let solana: SolanaProgramClient | undefined;
  if (config.solanaRpcUrl && config.solanaProgramId && config.solanaUsdcMint) {
    try {
      if (config.solanaAuthorityKeypairJson) {
        solana = new SolanaProgramClient({
          rpcUrl: config.solanaRpcUrl,
          programId: config.solanaProgramId,
          usdcMint: config.solanaUsdcMint,
          authorityKeypairJson: config.solanaAuthorityKeypairJson,
          encryptionKeyHex: config.walletEncryptionKey,
        });
        console.log(
          `[api] On-chain Solana Anchor client ENABLED via SOLANA_AUTHORITY_KEYPAIR_JSON (program=${config.solanaProgramId})`,
        );
      } else if (config.solanaAuthorityKeypairPath) {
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
    } catch (err) {
      console.error(
        '[api] Failed to initialize SolanaProgramClient (continuing without on-chain client):',
        err,
      );
    }
  }

  let service: ProtocolService;
  let closePool: (() => Promise<void>) | null = null;
  let queryPool: PgQueryPool | undefined;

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
    queryPool = pool as unknown as PgQueryPool;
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

  const app = buildServer({
    service,
    internalApiKey: config.internalApiKey,
    logger: options?.logger ?? false,
    pool: queryPool,
  });

  return { app, service, config, closePool };
}
