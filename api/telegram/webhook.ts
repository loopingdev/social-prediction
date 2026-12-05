import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  bot,
  handleTelegramWebhook,
  syncTelegramCommands,
} from '../../apps/bot-telegram/dist/index.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const parsed = new URL(req.url || '/', 'http://localhost');

  // GET /api/telegram/setup?key=<API_INTERNAL_KEY>
  // Registers the Telegram webhook URL + scoped DM/group commands in one click!
  if (req.method === 'GET' && parsed.searchParams.get('setup') === '1') {
    const expectedKey =
      process.env.API_INTERNAL_KEY || 'dev-internal-adapter-key-change-me';
    const providedKey =
      parsed.searchParams.get('key') || String(req.headers['x-api-key'] || '');
    if (providedKey !== expectedKey) {
      res.statusCode = 401;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          error: 'Pass ?key=<API_INTERNAL_KEY> to register the Telegram webhook',
        }),
      );
      return;
    }

    const host =
      process.env.PUBLIC_APP_URL?.replace(/^https?:\/\//, '').replace(
        /\/$/,
        '',
      ) ||
      String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const webhookUrl = `https://${host}/api/telegram/webhook`;

    await bot.api.setWebhook(webhookUrl, {
      drop_pending_updates: false,
    });
    await syncTelegramCommands();

    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        ok: true,
        webhookUrl,
        message: 'Telegram webhook & bot commands registered successfully!',
      }),
    );
    return;
  }

  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        ok: true,
        mode: 'telegram-webhook',
        hint: 'POST Telegram updates here, or GET /api/telegram/setup?key=<API_INTERNAL_KEY> to register.',
      }),
    );
    return;
  }

  try {
    await handleTelegramWebhook(req, res);
  } catch (err) {
    console.error('[telegram-webhook] Error handling update:', err);
    if (!res.headersSent) {
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'error' }));
    }
  }
}
