import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  actorContextSchema,
  approveProposalSchema,
  claimWinningsSchema,
  createBattleSchema,
  curateMarketSchema,
  disputeMarketSchema,
  finalizeMarketSchema,
  joinBattleSchema,
  linkAccountSchema,
  linkExternalWalletSchema,
  listMarketsSchema,
  proposeMarketSchema,
  resolveMarketSchema,
  ruleDisputeSchema,
  tipSchema,
  tradeSchema,
  voteResolutionSchema,
  withdrawSchema,
} from '@social-prediction/core';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError, z } from 'zod';
import { type OwnerSessionPayload, verifyOwnerToken } from './auth.js';
import { ProtocolError, type ProtocolService } from './store/types.js';

export interface PgQueryPool {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
}

export interface BuildServerOptions {
  service: ProtocolService;
  internalApiKey: string;
  logger?: boolean;
  pool?: PgQueryPool;
}

export function buildServer(options: BuildServerOptions): FastifyInstance {
  const { service, internalApiKey, pool } = options;
  const app = Fastify({ logger: options.logger ?? false });

  // Short-lived Telegram deep-link login sessions (5-minute TTL).
  // Persisted in Postgres when pool is provided (serverless-safe across Vercel instances),
  // with an in-memory Map fallback for no-DB local dev mode.
  interface TgLoginSession {
    status: 'pending' | 'confirmed';
    expiresAt: number;
    owner?: { id: string; email: string; displayName: string };
    token?: string;
  }
  const tgLoginSessions = new Map<string, TgLoginSession>();
  let tgLoginTableReady = false;

  async function ensureTgLoginTable(): Promise<void> {
    if (!pool || tgLoginTableReady) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS tg_login_sessions (
        code TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at BIGINT NOT NULL,
        owner_json TEXT,
        token TEXT
      )
    `);
    tgLoginTableReady = true;
  }

  async function saveTgLoginSession(
    code: string,
    session: TgLoginSession,
  ): Promise<void> {
    if (!pool) {
      tgLoginSessions.set(code, session);
      return;
    }
    await ensureTgLoginTable();
    await pool.query(
      `INSERT INTO tg_login_sessions (code, status, expires_at, owner_json, token)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET
         status = EXCLUDED.status,
         expires_at = EXCLUDED.expires_at,
         owner_json = EXCLUDED.owner_json,
         token = EXCLUDED.token`,
      [
        code,
        session.status,
        session.expiresAt,
        session.owner ? JSON.stringify(session.owner) : null,
        session.token ?? null,
      ],
    );
  }

  async function loadTgLoginSession(
    code: string,
  ): Promise<TgLoginSession | null> {
    if (!pool) {
      return tgLoginSessions.get(code) ?? null;
    }
    await ensureTgLoginTable();
    const res = await pool.query(
      `SELECT status, expires_at, owner_json, token FROM tg_login_sessions WHERE code = $1`,
      [code],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      status: row.status === 'confirmed' ? 'confirmed' : 'pending',
      expiresAt: Number(row.expires_at),
      owner: row.owner_json
        ? (JSON.parse(String(row.owner_json)) as TgLoginSession['owner'])
        : undefined,
      token: row.token ? String(row.token) : undefined,
    };
  }

  async function deleteTgLoginSession(code: string): Promise<void> {
    if (!pool) {
      tgLoginSessions.delete(code);
      return;
    }
    await ensureTgLoginTable();
    await pool.query(`DELETE FROM tg_login_sessions WHERE code = $1`, [code]);
  }
  let cachedBotUsername: string | null = process.env.TELEGRAM_BOT_USERNAME || null;

  async function resolveTelegramBotUsername(): Promise<string> {
    if (cachedBotUsername) return cachedBotUsername;
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (botToken) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
        const json = (await res.json()) as {
          ok?: boolean;
          result?: { username?: string };
        };
        if (json.ok && json.result?.username) {
          cachedBotUsername = json.result.username;
          return cachedBotUsername;
        }
      } catch {
        // fallback below
      }
    }
    return 'socialprediction_bot';
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return;
    if (
      req.url.startsWith('/v1/auth/discord/start') ||
      req.url.startsWith('/v1/auth/discord/callback')
    ) {
      return;
    }
    const provided = req.headers['x-api-key'];
    if (provided !== internalApiKey) {
      return reply.status(401).send({ error: 'Unauthorized adapter key' });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ProtocolError) {
      return reply
        .status(err.statusCode)
        .send({ error: err.message, ...(err.meta ?? {}) });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: 'Validation failed',
        details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }
    app.log.error(err);
    return reply.status(500).send({ error: 'Internal server error' });
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'social-prediction-api',
    marketSource: 'jupiter+community-proposals',
    timestamp: new Date().toISOString(),
  }));

  app.get('/v1/stats', async () => {
    return service.getPublicStats();
  });

  app.get('/v1/onchain/status', async () => {
    const programId = process.env.SOLANA_PROGRAM_ID || null;
    const usdcMint = process.env.SOLANA_USDC_MINT || null;
    const rpcUrl = process.env.SOLANA_RPC_URL || null;
    const cluster = rpcUrl?.includes('mainnet') ? 'mainnet-beta' : 'devnet';
    const suffix = cluster === 'mainnet-beta' ? '' : `?cluster=${cluster}`;
    const telegramBotUsername = await resolveTelegramBotUsername();
    const discordClientId = process.env.DISCORD_CLIENT_ID || null;
    return {
      enabled: Boolean(programId && usdcMint && rpcUrl),
      cluster,
      programId,
      usdcMint,
      telegramBotUsername,
      discordClientId,
      programExplorerUrl: programId
        ? `https://solscan.io/account/${programId}${suffix}`
        : null,
      mintExplorerUrl: usdcMint
        ? `https://solscan.io/token/${usdcMint}${suffix}`
        : null,
    };
  });

  function requireOwner(req: FastifyRequest): OwnerSessionPayload {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) {
      throw new ProtocolError(401, 'Missing dashboard owner session token');
    }
    const token = auth.slice('Bearer '.length).trim();
    const payload = verifyOwnerToken(token, internalApiKey);
    if (!payload) {
      throw new ProtocolError(401, 'Invalid or expired session token');
    }
    return payload;
  }

  function isPlatformAdmin(owner: { email: string }): boolean {
    const raw = (process.env.PLATFORM_ADMIN_IDS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (raw.length === 0) return true; // Local dev fallback when unset
    const emailLower = owner.email.toLowerCase();
    return raw.some(
      (entry) =>
        entry === emailLower ||
        emailLower === `tg_${entry}@telegram.local` ||
        emailLower === `dc_${entry}@discord.local` ||
        emailLower === `dc_${entry.replace(/^discord:/, '')}@discord.local`,
    );
  }

  function requirePlatformAdmin(req: FastifyRequest): OwnerSessionPayload {
    const session = requireOwner(req);
    if (!isPlatformAdmin(session)) {
      throw new ProtocolError(403, 'Platform admin access required');
    }
    return session;
  }

  // ============================================================================
  // SaaS Community Owner Auth & Group Activation
  // ============================================================================
  app.post('/v1/auth/register', async (req, reply) => {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(6, 'Password must be at least 6 characters'),
        displayName: z.string().min(2).max(80),
      })
      .parse(req.body);
    const res = await service.registerOwner(body);
    return reply.status(201).send({
      ...res,
      owner: { ...res.owner, isPlatformAdmin: isPlatformAdmin(res.owner) },
    });
  });

  app.post('/v1/auth/login', async (req) => {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
      })
      .parse(req.body);
    const res = await service.loginOwner(body);
    return {
      ...res,
      owner: { ...res.owner, isPlatformAdmin: isPlatformAdmin(res.owner) },
    };
  });

  app.post('/v1/auth/telegram/start', async () => {
    const code = randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    await saveTgLoginSession(code, { status: 'pending', expiresAt });
    const botUsername = await resolveTelegramBotUsername();
    return {
      code,
      botUsername,
      deepLinkUrl: `https://t.me/${botUsername}?start=login_${code}`,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  });

  app.post('/v1/auth/telegram/confirm', async (req) => {
    const body = z
      .object({
        code: z.string().min(4).max(32),
        telegramUserId: z.string().min(1),
        handle: z.string().min(1),
        displayName: z.string().min(1),
      })
      .parse(req.body);

    const normalized = body.code.trim().toUpperCase();
    const session = await loadTgLoginSession(normalized);
    if (!session || session.expiresAt < Date.now()) {
      throw new ProtocolError(400, 'Login code expired or invalid');
    }

    const result = await service.loginOrRegisterTelegramOwner({
      telegramUserId: body.telegramUserId,
      handle: body.handle,
      displayName: body.displayName,
    });

    await saveTgLoginSession(normalized, {
      ...session,
      status: 'confirmed',
      owner: result.owner,
      token: result.token,
    });

    return { confirmed: true, displayName: result.owner.displayName };
  });

  app.get<{ Params: { code: string } }>(
    '/v1/auth/telegram/status/:code',
    async (req) => {
      const normalized = req.params.code.trim().toUpperCase();
      const session = await loadTgLoginSession(normalized);
      if (!session || session.expiresAt < Date.now()) {
        await deleteTgLoginSession(normalized);
        return { status: 'expired' };
      }
      if (session.status === 'confirmed' && session.token && session.owner) {
        const { owner, token } = session;
        await deleteTgLoginSession(normalized);
        return {
          status: 'confirmed',
          owner: { ...owner, isPlatformAdmin: isPlatformAdmin(owner) },
          token,
        };
      }
      return { status: 'pending' };
    },
  );

  // Stateless HMAC-signed Discord OAuth2 (works on localhost & Vercel Serverless)
  function signDiscordState(payload: {
    appOrigin: string;
    redirectUri: string;
    exp: number;
  }): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = createHmac('sha256', internalApiKey)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  function verifyDiscordState(
    state: string,
  ): { appOrigin: string; redirectUri: string; exp: number } | null {
    const [body, sig] = state.split('.');
    if (!body || !sig) return null;
    const expected = createHmac('sha256', internalApiKey)
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as { appOrigin: string; redirectUri: string; exp: number };
      if (!parsed.exp || parsed.exp < Date.now()) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function resolveAppOrigin(req: FastifyRequest): string {
    if (process.env.PUBLIC_APP_URL) {
      return process.env.PUBLIC_APP_URL.replace(/\/$/, '');
    }
    const xfHost = req.headers['x-forwarded-host'];
    const xfProto = req.headers['x-forwarded-proto'];
    if (xfHost) {
      const host = Array.isArray(xfHost) ? xfHost[0] : xfHost;
      const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto || 'https';
      return `${proto}://${host}`;
    }
    const host = req.headers.host || 'localhost:3000';
    if (host.startsWith('localhost:3001') || host.startsWith('127.0.0.1:3001')) {
      return 'http://localhost:3000';
    }
    const proto = host.startsWith('localhost') || host.startsWith('127.0.0.1')
      ? 'http'
      : 'https';
    return `${proto}://${host}`;
  }

  app.get('/v1/auth/discord/start', async (req, reply) => {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET;
    const appOrigin = resolveAppOrigin(req);

    if (!clientId || !clientSecret) {
      return reply.redirect(
        `${appOrigin}/?auth_error=${encodeURIComponent('Discord login is not configured yet (set DISCORD_CLIENT_ID & DISCORD_CLIENT_SECRET).')}`,
      );
    }

    const redirectUri = `${appOrigin}/api/v1/auth/discord/callback`;
    const state = signDiscordState({
      appOrigin,
      redirectUri,
      exp: Date.now() + 5 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'identify',
      state,
    });
    return reply.redirect(
      `https://discord.com/oauth2/authorize?${params.toString()}`,
    );
  });

  app.get<{
    Querystring: { code?: string; state?: string; error?: string };
  }>('/v1/auth/discord/callback', async (req, reply) => {
    const fallbackOrigin = resolveAppOrigin(req);
    const { code, state, error } = req.query;

    if (error || !code || !state) {
      return reply.redirect(
        `${fallbackOrigin}/?auth_error=${encodeURIComponent(error || 'Discord authorization was cancelled')}`,
      );
    }

    const verified = verifyDiscordState(state);
    if (!verified) {
      return reply.redirect(
        `${fallbackOrigin}/?auth_error=${encodeURIComponent('Discord login session expired. Please try again.')}`,
      );
    }

    const clientId = process.env.DISCORD_CLIENT_ID;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return reply.redirect(
        `${verified.appOrigin}/?auth_error=${encodeURIComponent('Discord OAuth credentials are missing on the server.')}`,
      );
    }

    try {
      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: verified.redirectUri,
        }).toString(),
      });
      if (!tokenRes.ok) {
        const errBody = await tokenRes.text().catch(() => '');
        app.log.error({ status: tokenRes.status, errBody }, 'Discord token exchange failed');
        return reply.redirect(
          `${verified.appOrigin}/?auth_error=${encodeURIComponent('Discord login failed — check your Redirect URI in Discord Developer Portal.')}`,
        );
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenJson.access_token) {
        return reply.redirect(
          `${verified.appOrigin}/?auth_error=${encodeURIComponent('Discord did not return an access token.')}`,
        );
      }

      const userRes = await fetch('https://discord.com/api/users/@me', {
        headers: { authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (!userRes.ok) {
        return reply.redirect(
          `${verified.appOrigin}/?auth_error=${encodeURIComponent('Failed to fetch Discord user profile.')}`,
        );
      }
      const discordUser = (await userRes.json()) as {
        id: string;
        username: string;
        global_name?: string | null;
      };

      const { token } = await service.loginOrRegisterDiscordOwner({
        discordUserId: discordUser.id,
        username: discordUser.username,
        displayName: discordUser.global_name || discordUser.username,
      });

      return reply.redirect(
        `${verified.appOrigin}/?discord_token=${encodeURIComponent(token)}`,
      );
    } catch (err) {
      app.log.error(err, 'Discord OAuth callback error');
      return reply.redirect(
        `${verified.appOrigin}/?auth_error=${encodeURIComponent('Unexpected error during Discord login.')}`,
      );
    }
  });

  app.get('/v1/auth/me', async (req) => {
    const session = requireOwner(req);
    const communities = await service.listOwnerCommunities(session.ownerId);
    return {
      owner: {
        id: session.ownerId,
        email: session.email,
        displayName: session.displayName,
        isPlatformAdmin: isPlatformAdmin(session),
      },
      communities,
    };
  });

  // ============================================================================
  // Platform Admin: Cross-Community Battle Management & Winner Rewards
  // ============================================================================
  app.get('/v1/admin/markets', async (req) => {
    const session = requirePlatformAdmin(req);
    const q = req.query as {
      query?: string;
      category?: string;
      limit?: string;
    };
    const allowedCategories = new Set([
      'crypto',
      'sports',
      'politics',
      'economics',
      'tech',
      'culture',
      'esports',
    ]);
    const category =
      q.category && allowedCategories.has(q.category.toLowerCase())
        ? (q.category.toLowerCase() as
            | 'crypto'
            | 'sports'
            | 'politics'
            | 'economics'
            | 'tech'
            | 'culture'
            | 'esports')
        : undefined;
    const limit = Math.min(30, Math.max(1, Number(q.limit) || 12));
    return service.listMarkets({
      actor: {
        platform: 'telegram',
        platformUserId: `admin:${session.ownerId}`,
        handle: session.email,
        displayName: session.displayName,
        isCommunityAdmin: true,
      },
      category,
      filter: 'trending',
      query: q.query?.trim() || undefined,
      limit,
    });
  });

  app.get('/v1/admin/disputes', async (req) => {
    requirePlatformAdmin(req);
    return service.adminListDisputes();
  });

  app.get('/v1/admin/revenue', async (req) => {
    requirePlatformAdmin(req);
    return service.adminGetPlatformRevenue();
  });

  app.post<{ Params: { id: string } }>(
    '/v1/admin/disputes/:id/rule',
    async (req) => {
      requirePlatformAdmin(req);
      const body = z
        .object({ ruling: z.enum(['yes', 'no', 'cancel']) })
        .parse(req.body);
      return service.adminRuleDispute({
        marketIdOrShortId: req.params.id,
        ruling: body.ruling,
      });
    },
  );

  app.post('/v1/admin/battles', async (req, reply) => {
    requirePlatformAdmin(req);
    const body = z
      .object({
        title: z.string().min(4).max(120),
        description: z.string().max(500).optional(),
        durationDays: z.number().min(1).max(90).default(7),
        prizePoolUsdc: z.number().min(0).max(1_000_000).default(0),
        communityIds: z.array(z.string().uuid()).default([]),
        jupiterMarketIds: z.array(z.string().min(1)).optional(),
        customMarkets: z
          .array(
            z.object({
              question: z.string().min(10).max(240),
              imageUrl: z
                .string()
                .trim()
                .url()
                .max(2048)
                .optional()
                .or(z.literal('').transform(() => undefined)),
            }),
          )
          .optional(),
      })
      .parse(req.body);
    const battle = await service.adminCreateBattle(body);
    return reply.status(201).send(battle);
  });

  app.post<{ Params: { id: string } }>(
    '/v1/admin/battles/:id/add-community',
    async (req) => {
      requirePlatformAdmin(req);
      const body = z.object({ communityId: z.string().uuid() }).parse(req.body);
      return service.adminAddCommunityToBattle({
        battleId: req.params.id,
        communityId: body.communityId,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/battles/:id/settle',
    async (req) => {
      requirePlatformAdmin(req);
      const body = z
        .object({ winnerCommunityId: z.string().uuid().optional() })
        .parse(req.body ?? {});
      return service.adminSettleBattle({
        battleId: req.params.id,
        winnerCommunityId: body.winnerCommunityId,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/communities/:id/toggle',
    async (req) => {
      requirePlatformAdmin(req);
      const body = z.object({ isActive: z.boolean() }).parse(req.body);
      return service.adminSetCommunityActive({
        communityId: req.params.id,
        isActive: body.isActive,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/communities/:id/moderate',
    async (req) => {
      requirePlatformAdmin(req);
      const body = z
        .object({
          status: z.enum(['active', 'paused', 'suspended', 'banned']),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);
      return service.adminModerateCommunity({
        communityId: req.params.id,
        status: body.status,
        reason: body.reason,
      });
    },
  );

  app.get('/v1/owner/communities', async (req) => {
    const session = requireOwner(req);
    return service.listOwnerCommunities(session.ownerId);
  });

  app.post('/v1/owner/communities/activation-code', async (req) => {
    const session = requireOwner(req);
    const body = z
      .object({
        platform: z.enum(['telegram', 'discord']).default('telegram'),
      })
      .parse(req.body ?? {});
    return service.createActivationCode({
      ownerId: session.ownerId,
      platform: body.platform,
    });
  });

  app.post<{ Params: { id: string } }>(
    '/v1/owner/communities/:id/toggle',
    async (req) => {
      const session = requireOwner(req);
      const body = z.object({ isActive: z.boolean() }).parse(req.body);
      return service.setCommunityActive({
        ownerId: session.ownerId,
        communityId: req.params.id,
        isActive: body.isActive,
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/v1/owner/communities/:id',
    async (req) => {
      const session = requireOwner(req);
      return service.deleteCommunity({
        ownerId: session.ownerId,
        communityId: req.params.id,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/owner/communities/:id/settings',
    async (req) => {
      const session = requireOwner(req);
      const body = z
        .object({
          proposalMinVotes: z.number().int().min(1).max(1000),
          challengeWindowHours: z.number().min(0).max(168),
          disputeBondUsdc: z.number().min(0).max(10_000),
          resolutionMinVotes: z.number().int().min(0).max(1000).optional(),
          voterBondUsdc: z.number().min(0).max(10_000).optional(),
          treasuryPubkey: z
            .string()
            .trim()
            .min(32)
            .max(64)
            .nullable()
            .optional()
            .or(z.literal('').transform(() => null)),
        })
        .parse(req.body);
      return service.updateCommunitySettings({
        ownerId: session.ownerId,
        communityId: req.params.id,
        ...body,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/v1/owner/communities/:id/revenue',
    async (req) => {
      const session = requireOwner(req);
      return service.getCommunityRevenue({
        ownerId: session.ownerId,
        communityId: req.params.id,
      });
    },
  );

  app.post('/v1/communities/activate', async (req) => {
    const body = z
      .object({
        actor: actorContextSchema,
        code: z.string().min(4).max(16),
      })
      .parse(req.body);
    return service.activateCommunity(body);
  });

  // ============================================================================
  // Identity & Wallets
  // ============================================================================
  app.post('/v1/identity/profile', async (req) => {
    const body = z.object({ actor: actorContextSchema }).parse(req.body);
    return service.getOrCreateProfile(body.actor);
  });

  app.post('/v1/identity/faucet', async (req) => {
    const body = z.object({ actor: actorContextSchema }).parse(req.body);
    return service.claimFaucet(body.actor);
  });

  app.post('/v1/identity/link', async (req) => {
    const body = linkAccountSchema.parse(req.body);
    if (body.code) {
      const profile = await service.redeemLinkCode(body.actor, body.code);
      return { linked: true, profile };
    }
    const token = await service.createLinkCode(body.actor);
    return { linked: false, ...token };
  });

  app.post('/v1/identity/wallet', async (req) => {
    const body = linkExternalWalletSchema.parse(req.body);
    return service.linkExternalWallet(body.actor, body.externalPubkey);
  });

  app.post('/v1/identity/withdraw', async (req) => {
    const body = withdrawSchema.parse(req.body);
    return service.withdraw(body);
  });

  app.post('/v1/identity/tip', async (req) => {
    const body = tipSchema.parse(req.body);
    return service.tip(body);
  });

  app.post('/v1/identity/export-key', async (req) => {
    const body = z.object({ actor: actorContextSchema }).parse(req.body);
    return service.exportPrivateKey(body.actor);
  });

  // ============================================================================
  // Curated Jupiter Markets & Graduated Community Markets
  // ============================================================================
  app.post('/v1/markets/list', async (req) => {
    const body = listMarketsSchema.parse(req.body);
    return service.listMarkets(body);
  });

  app.post('/v1/markets/curate', async (req) => {
    const body = curateMarketSchema.parse(req.body);
    return service.curateMarket(body);
  });

  app.post('/v1/markets/uncurate', async (req) => {
    const body = curateMarketSchema.parse(req.body);
    return service.uncurateMarket(body);
  });

  app.post<{ Params: { id: string } }>(
    '/v1/markets/:id/broadcast',
    async (req) => {
      return service.broadcastMarketResult(req.params.id);
    },
  );

  app.get<{ Params: { id: string } }>('/v1/markets/:id', async (req) => {
    return service.getMarket(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/v1/markets/:id/trade', async (req) => {
    const body = tradeSchema.parse(req.body);
    return service.trade({
      actor: body.actor,
      marketIdOrShortId: req.params.id,
      side: body.side,
      amountUsdc: body.amountUsdc,
    });
  });

  app.post<{ Params: { id: string } }>(
    '/v1/markets/:id/resolve',
    async (req) => {
      const body = resolveMarketSchema.parse(req.body);
      return service.resolveMarket({
        actor: body.actor,
        marketIdOrShortId: req.params.id,
        outcome: body.outcome,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/markets/:id/vote-resolution',
    async (req) => {
      const body = voteResolutionSchema.parse(req.body);
      return service.voteMarketResolution({
        actor: body.actor,
        marketIdOrShortId: req.params.id,
        side: body.side,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/markets/:id/finalize',
    async (req) => {
      const body = finalizeMarketSchema.parse(req.body);
      return service.finalizeMarket({
        actor: body.actor,
        marketIdOrShortId: req.params.id,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/markets/:id/dispute',
    async (req) => {
      const body = disputeMarketSchema.parse(req.body);
      return service.disputeMarket({
        actor: body.actor,
        marketIdOrShortId: req.params.id,
        reason: body.reason,
      });
    },
  );

  app.post<{ Params: { id: string } }>('/v1/markets/:id/rule', async (req) => {
    const body = ruleDisputeSchema.parse(req.body);
    return service.ruleDispute({
      actor: body.actor,
      marketIdOrShortId: req.params.id,
      ruling: body.ruling,
    });
  });

  app.post<{ Params: { id: string } }>('/v1/markets/:id/claim', async (req) => {
    const body = claimWinningsSchema.parse(req.body);
    return service.claimWinnings({
      actor: body.actor,
      marketIdOrShortId: req.params.id,
    });
  });

  // ============================================================================
  // Community 10-Vote Market Proposals
  // ============================================================================
  app.post('/v1/proposals', async (req, reply) => {
    const body = proposeMarketSchema.parse(req.body);
    const result = await service.proposeMarket(body);
    return reply.status(201).send(result);
  });

  app.post('/v1/proposals/list', async (req) => {
    const body = z.object({ actor: actorContextSchema }).parse(req.body);
    return service.listProposals(body.actor);
  });

  app.post<{ Params: { id: string } }>(
    '/v1/proposals/:id/approve',
    async (req) => {
      const body = approveProposalSchema.parse(req.body);
      return service.approveProposal({
        actor: body.actor,
        proposalIdOrShortId: req.params.id,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/proposals/:id/delete',
    async (req) => {
      const body = z
        .object({
          actor: actorContextSchema,
          reason: z.string().min(3, 'Please provide a reason (min 3 characters)').max(500),
        })
        .parse(req.body);
      return service.deleteProposal({
        actor: body.actor,
        proposalIdOrShortId: req.params.id,
        reason: body.reason,
      });
    },
  );

  // ============================================================================
  // Portfolio & Leaderboards
  // ============================================================================
  app.post('/v1/portfolio', async (req) => {
    const body = z.object({ actor: actorContextSchema }).parse(req.body);
    return service.getPortfolio(body.actor);
  });

  app.post('/v1/leaderboard', async (req) => {
    const body = z
      .object({
        actor: actorContextSchema,
        scope: z.enum(['community', 'global']).default('community'),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .parse(req.body);
    return service.getLeaderboard(body);
  });

  app.get('/v1/communities', async () => {
    return service.listCommunities();
  });

  // ============================================================================
  // Cross-Community Prediction Battles
  // ============================================================================
  app.get('/v1/battles', async () => {
    return service.listBattles();
  });

  app.get<{ Params: { id: string } }>('/v1/battles/:id', async (req) => {
    return service.getBattle(req.params.id);
  });

  app.post('/v1/battles', async (req, reply) => {
    const body = createBattleSchema.parse(req.body);
    const battle = await service.createBattle(body);
    return reply.status(201).send(battle);
  });

  app.post<{ Params: { id: string } }>('/v1/battles/:id/join', async (req) => {
    const body = joinBattleSchema.parse(req.body);
    return service.joinBattle({
      actor: body.actor,
      battleId: req.params.id,
    });
  });

  return app;
}
