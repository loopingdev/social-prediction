import { JupiterPredictionClient } from '@social-prediction/solana';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../server.js';
import { MemoryProtocolService } from '../store/memoryStore.js';

const API_KEY = 'test-key';
const ENC_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function createTestApp() {
  const jupiter = new JupiterPredictionClient({
    mode: 'simulated',
    apiBaseUrl: 'https://api.jup.ag/prediction/v1',
    encryptionKeyHex: ENC_KEY,
  });
  const service = new MemoryProtocolService(jupiter, ENC_KEY, {
    proposalMinVotes: 10,
    challengeWindowHours: 6,
    disputeBondUsdc: 25,
    protocolArbiterIds: new Set(['dc-arbiter-1']),
  });
  return buildServer({ service, internalApiKey: API_KEY });
}

function makeDiscordMember(index: number, isAdmin = false) {
  return {
    platform: 'discord' as const,
    platformUserId: `dc-user-${index}`,
    handle: `trader_${index}`,
    displayName: `Trader ${index}`,
    platformCommunityId: 'dc-guild-degens',
    communityName: 'Solana Degens',
    isCommunityAdmin: isAdmin,
  };
}

const protocolArbiter = {
  platform: 'discord' as const,
  platformUserId: 'dc-arbiter-1',
  handle: 'protocol_arbiter',
  displayName: 'Protocol Arbiter',
  platformCommunityId: 'dc-guild-degens',
  communityName: 'Solana Degens',
  isCommunityAdmin: false,
};

describe('Admin Curation, 10-Vote Proposals & Optimistic Dispute Flow E2E', () => {
  it('enforces admin-only curation, 10-vote graduation, challenge window disputes, anti-self-ruling, and arbiter settlement', async () => {
    const app = createTestApp();
    const headers = { 'x-api-key': API_KEY };

    const admin = makeDiscordMember(1, true);
    const regularMember = makeDiscordMember(2, false);
    const nonTrader = makeDiscordMember(3, false);

    // 1. Non-admin cannot curate Jupiter markets (403); admin succeeds
    const blockedCurate = await app.inject({
      method: 'POST',
      url: '/v1/markets/curate',
      headers,
      payload: { actor: regularMember, jupiterMarketId: 'SOL200' },
    });
    expect(blockedCurate.statusCode).toBe(403);

    const curateRes = await app.inject({
      method: 'POST',
      url: '/v1/markets/curate',
      headers,
      payload: { actor: admin, jupiterMarketId: 'SOL200' },
    });
    expect(curateRes.statusCode).toBe(200);
    expect(curateRes.json().curated).toBe(true);

    // 2. Propose community market & graduate on 10th unique vote
    const proposeRes = await app.inject({
      method: 'POST',
      url: '/v1/proposals',
      headers,
      payload: {
        actor: admin,
        question: 'Will Solana Degens ship v2 before Friday?',
      },
    });
    expect(proposeRes.statusCode).toBe(201);
    const proposalShortId = proposeRes.json().proposal.shortId;

    // Duplicate vote rejected
    const dup = await app.inject({
      method: 'POST',
      url: `/v1/proposals/${proposalShortId}/approve`,
      headers,
      payload: { actor: admin },
    });
    expect(dup.statusCode).toBe(409);

    for (let i = 2; i <= 9; i++) {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/proposals/${proposalShortId}/approve`,
        headers,
        payload: { actor: makeDiscordMember(i) },
      });
      expect(r.json().graduated).toBe(false);
    }

    const tenth = await app.inject({
      method: 'POST',
      url: `/v1/proposals/${proposalShortId}/approve`,
      headers,
      payload: { actor: makeDiscordMember(10) },
    });
    expect(tenth.json().graduated).toBe(true);
    const commMarketId = tenth.json().market.shortId;

    // 3. Admin bets YES ($50), regularMember bets NO ($50)
    await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/trade`,
      headers,
      payload: { actor: admin, side: 'yes', amountUsdc: 50 },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/trade`,
      headers,
      payload: { actor: regularMember, side: 'no', amountUsdc: 50 },
    });

    // 4. Rogue admin proposes YES -> market enters 'proposed' challenge window
    const proposeOutcome = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/resolve`,
      headers,
      payload: { actor: admin, outcome: 'yes' },
    });
    expect(proposeOutcome.statusCode).toBe(200);
    expect(proposeOutcome.json().status).toBe('proposed');
    expect(proposeOutcome.json().proposedOutcome).toBe('yes');

    // Early claim is blocked while in challenge window
    const earlyClaim = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/claim`,
      headers,
      payload: { actor: admin },
    });
    expect(earlyClaim.statusCode).toBe(400);

    // 5. Non-trader cannot dispute (403); regularMember (NO holder) disputes!
    const nonTraderDispute = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/dispute`,
      headers,
      payload: { actor: nonTrader, reason: 'I have no stake here' },
    });
    expect(nonTraderDispute.statusCode).toBe(403);

    const disputeRes = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/dispute`,
      headers,
      payload: {
        actor: regularMember,
        reason: 'v2 was not shipped before Friday 00:00 UTC',
      },
    });
    expect(disputeRes.statusCode).toBe(200);
    expect(disputeRes.json().status).toBe('disputed');

    // 6. Rogue admin CANNOT rule on their own dispute (403)
    const selfRule = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/rule`,
      headers,
      payload: { actor: admin, ruling: 'yes' },
    });
    expect(selfRule.statusCode).toBe(403);

    // 7. Protocol Arbiter rules NO -> overturns rogue admin & refunds disputer's $25 bond
    const arbiterRule = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/rule`,
      headers,
      payload: { actor: protocolArbiter, ruling: 'no' },
    });
    expect(arbiterRule.statusCode).toBe(200);
    expect(arbiterRule.json().status).toBe('resolved');
    expect(arbiterRule.json().outcome).toBe('no');

    // 8. regularMember claims winning NO payout
    const claim = await app.inject({
      method: 'POST',
      url: `/v1/markets/${commMarketId}/claim`,
      headers,
      payload: { actor: regularMember },
    });
    expect(claim.statusCode).toBe(200);
    expect(claim.json().payoutUsdc).toBeGreaterThan(50);

    await app.close();
  });
});
