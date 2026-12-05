import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiRuntime } from '../apps/api/dist/runtime.js';

let cachedRuntime: ApiRuntime | null = null;
let readyPromise: Promise<void> | null = null;

async function getRuntime(): Promise<ApiRuntime> {
  if (!cachedRuntime) {
    const mod = await import('../apps/api/dist/runtime.js');
    cachedRuntime = mod.createApiRuntime({ logger: false });
  }
  return cachedRuntime;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const runtime = await getRuntime();
    if (!readyPromise) {
      readyPromise = Promise.resolve(runtime.app.ready()).then(() => undefined);
    }
    await readyPromise;

    const rawUrl = req.url || '/';
    const parsed = new URL(rawUrl, 'http://localhost');

    // Reconstruct Fastify route from Vercel rewrite (/api/index?path=v1/...) or direct /api/...
    let targetPath = parsed.pathname;
    if (targetPath === '/api/index' || targetPath === '/api/index.ts') {
      const rewrittenPath = parsed.searchParams.get('path') || '';
      parsed.searchParams.delete('path');
      const qs = parsed.searchParams.toString();
      targetPath = `/${rewrittenPath.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
    } else if (targetPath.startsWith('/api/')) {
      const qs = parsed.searchParams.toString();
      targetPath = `${targetPath.slice('/api'.length)}${qs ? `?${qs}` : ''}`;
    } else if (targetPath === '/api') {
      targetPath = '/health';
    }

    // Optional Vercel Cron / manual trigger to broadcast resolved curated markets
    if (targetPath.startsWith('/cron/poll')) {
      const providedKey =
        req.headers['x-api-key'] || parsed.searchParams.get('key') || '';
      if (
        providedKey !== runtime.config.internalApiKey &&
        req.headers['x-vercel-cron'] !== '1'
      ) {
        res.statusCode = 401;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      const result = await runtime.service.pollAndBroadcastResolvedCuratedMarkets();
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
      return;
    }

    req.url = targetPath;

    // Inject internal adapter key for same-origin web dashboard requests (mirrors Vite dev proxy)
    if (!req.headers['x-api-key']) {
      req.headers['x-api-key'] = runtime.config.internalApiKey;
    }

    await new Promise<void>((resolve) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      runtime.app.server.emit('request', req, res);
    });
  } catch (err) {
    console.error('[vercel-api] Unhandled error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Internal server error',
        }),
      );
    }
  }
}
