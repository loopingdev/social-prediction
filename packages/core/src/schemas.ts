import { z } from 'zod';
import { MAX_TRADE_USDC, MIN_TRADE_USDC } from './amm.js';

export const socialPlatformSchema = z.enum([
  'telegram',
  'discord',
  'slack',
  'whatsapp',
  'x',
]);

export const marketCategorySchema = z.enum([
  'crypto',
  'sports',
  'politics',
  'economics',
  'tech',
  'culture',
  'esports',
  'community',
]);

export const actorContextSchema = z.object({
  platform: socialPlatformSchema,
  platformUserId: z.string().min(1).max(128),
  handle: z.string().min(1).max(128),
  displayName: z.string().min(1).max(128).optional(),
  platformCommunityId: z.string().min(1).max(128).optional(),
  communityName: z.string().min(1).max(128).optional(),
  isCommunityAdmin: z.boolean().optional(),
});

export const listMarketsSchema = z.object({
  actor: actorContextSchema,
  category: marketCategorySchema.optional(),
  filter: z.enum(['trending', 'live', 'new', 'upcoming', 'curated']).optional(),
  query: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const curateMarketSchema = z.object({
  actor: actorContextSchema,
  jupiterMarketId: z.string().min(1).max(128),
});

export const proposeMarketSchema = z.object({
  actor: actorContextSchema,
  question: z.string().min(10, 'Question must be at least 10 characters').max(240),
  description: z.string().max(1000).optional(),
  imageUrl: z
    .string()
    .trim()
    .url('Image URL must be a valid http(s) URL')
    .max(2048)
    .refine(
      (u) => u.startsWith('https://') || u.startsWith('http://'),
      'Image URL must start with http:// or https://',
    )
    .optional()
    .or(z.literal('').transform(() => undefined)),
  closesInHours: z.number().min(1).max(24 * 365).default(24 * 7),
  requiredVotes: z.number().int().min(1).max(1000).optional(),
});

export const approveProposalSchema = z.object({
  actor: actorContextSchema,
});

export const tradeSchema = z.object({
  actor: actorContextSchema,
  side: z.enum(['yes', 'no']),
  amountUsdc: z.number().min(MIN_TRADE_USDC).max(MAX_TRADE_USDC),
});

export const resolveMarketSchema = z.object({
  actor: actorContextSchema,
  outcome: z.enum(['yes', 'no']),
});

export const voteResolutionSchema = z.object({
  actor: actorContextSchema,
  side: z.enum(['yes', 'no']),
});

export const finalizeMarketSchema = z.object({
  actor: actorContextSchema,
});

export const disputeMarketSchema = z.object({
  actor: actorContextSchema,
  reason: z.string().min(5, 'Please provide a brief dispute reason').max(500),
});

export const ruleDisputeSchema = z.object({
  actor: actorContextSchema,
  ruling: z.enum(['yes', 'no', 'cancel']),
});

export const claimWinningsSchema = z.object({
  actor: actorContextSchema,
});

export const linkAccountSchema = z.object({
  actor: actorContextSchema,
  code: z.string().length(6).optional(),
});

export const linkExternalWalletSchema = z.object({
  actor: actorContextSchema,
  externalPubkey: z.string().min(32).max(64),
});

export const withdrawSchema = z.object({
  actor: actorContextSchema,
  destinationAddress: z.string().min(32).max(64),
  amountUsdc: z.number().positive().max(1_000_000),
});

export const tipSchema = z
  .object({
    actor: actorContextSchema,
    recipientHandle: z.string().trim().min(1).max(64).optional(),
    recipientPlatformUserId: z.string().trim().min(1).max(128).optional(),
    amountUsdc: z.number().min(0.01).max(100_000),
  })
  .refine(
    (d) => Boolean(d.recipientHandle || d.recipientPlatformUserId),
    'Specify a recipient @username or reply to their message',
  );

export const createBattleSchema = z.object({
  actor: actorContextSchema,
  title: z.string().min(4).max(120),
  description: z.string().max(500).optional(),
  durationDays: z.number().min(1).max(90).default(7),
  jupiterMarketIds: z.array(z.string().min(1)).optional(),
});

export const joinBattleSchema = z.object({
  actor: actorContextSchema,
});
