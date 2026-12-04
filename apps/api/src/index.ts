import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createApiRuntime } from './runtime.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config();

async function main() {
  const { app, service, config, closePool } = createApiRuntime({
    logger: true,
  });

  // Background poller: checks curated markets every 60s and broadcasts results to curating Telegram groups
  const poller = setInterval(() => {
    service.pollAndBroadcastResolvedCuratedMarkets().catch((err) => {
      console.error('[api] Result broadcaster poll error:', err);
    });
  }, 60_000);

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
