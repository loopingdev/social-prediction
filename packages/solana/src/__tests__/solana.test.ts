import { describe, expect, it } from 'vitest';
import { JupiterPredictionClient } from '../jupiterClient.js';
import {
  decryptManagedWallet,
  generateManagedWallet,
  isValidSolanaAddress,
} from '../walletVault.js';

const TEST_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Managed Wallet Vault', () => {
  it('generates, encrypts, and decrypts a Solana keypair round-trip', () => {
    const wallet = generateManagedWallet(TEST_KEY);
    expect(isValidSolanaAddress(wallet.publicKey)).toBe(true);
    expect(wallet.encryptedSecretKey.split(':')).toHaveLength(3);

    const restored = decryptManagedWallet(wallet.encryptedSecretKey, TEST_KEY);
    expect(restored.publicKey.toBase58()).toBe(wallet.publicKey);
  });

  it('rejects wrong encryption key', () => {
    const wallet = generateManagedWallet(TEST_KEY);
    const wrongKey =
      'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    expect(() =>
      decryptManagedWallet(wallet.encryptedSecretKey, wrongKey),
    ).toThrow();
  });
});

describe('JupiterPredictionClient (simulated mode)', () => {
  it('lists, searches, and executes paper trades against Jupiter markets', async () => {
    const wallet = generateManagedWallet(TEST_KEY);
    const client = new JupiterPredictionClient({
      mode: 'simulated',
      apiBaseUrl: 'https://api.jup.ag/prediction/v1',
      encryptionKeyHex: TEST_KEY,
    });

    const markets = await client.listMarkets({ category: 'crypto' });
    expect(markets.length).toBeGreaterThanOrEqual(2);
    expect(markets[0].source).toBe('jupiter');

    const searched = await client.searchMarkets('BTC');
    expect(searched[0].shortId).toBe('BTC100K');

    const exec = await client.executeOrder({
      traderEncryptedKey: wallet.encryptedSecretKey,
      market: markets[0],
      side: 'yes',
      amountUsdc: 50,
    });
    expect(exec.sharesOut).toBeGreaterThan(50);
    expect(exec.txSignature).toMatch(/^sim_jup_/);
  });
});
