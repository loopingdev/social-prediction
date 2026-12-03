import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export interface EncryptedWallet {
  publicKey: string;
  encryptedSecretKey: string;
}

function parseEncryptionKey(hexKey: string): Buffer {
  const cleaned = hexKey.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    throw new Error(
      'WALLET_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)',
    );
  }
  return Buffer.from(cleaned, 'hex');
}

/**
 * Generate a fresh Solana Devnet keypair and encrypt its 64-byte secret key
 * using AES-256-GCM. Stored format: `<ivHex>:<authTagHex>:<cipherHex>`.
 */
export function generateManagedWallet(encryptionKeyHex: string): EncryptedWallet {
  const key = parseEncryptionKey(encryptionKeyHex);
  const keypair = Keypair.generate();
  const iv = randomBytes(IV_LENGTH);

  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(keypair.secretKey)),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    publicKey: keypair.publicKey.toBase58(),
    encryptedSecretKey: `${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`,
  };
}

/**
 * Decrypt a stored managed wallet back into a Solana Keypair for signing.
 */
export function decryptManagedWallet(
  encryptedSecretKey: string,
  encryptionKeyHex: string,
): Keypair {
  const key = parseEncryptionKey(encryptionKeyHex);
  const parts = encryptedSecretKey.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret key');
  }

  const [ivHex, authTagHex, cipherHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(cipherHex, 'hex');

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);

  const secretKey = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return Keypair.fromSecretKey(new Uint8Array(secretKey));
}

export function isValidSolanaAddress(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

const BASE58_ALPHABET =
  '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const digits = [0];
  for (let i = 0; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let output = '';
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) {
    output += BASE58_ALPHABET[0];
  }
  for (let i = digits.length - 1; i >= 0; i--) {
    output += BASE58_ALPHABET[digits[i]];
  }
  return output;
}

/**
 * Decrypt a managed wallet and return its Base58-encoded secret key
 * (compatible with Phantom / Solflare import).
 */
export function exportManagedWalletBase58(
  encryptedSecretKey: string,
  encryptionKeyHex: string,
): { publicKey: string; secretKeyBase58: string } {
  const keypair = decryptManagedWallet(encryptedSecretKey, encryptionKeyHex);
  return {
    publicKey: keypair.publicKey.toBase58(),
    secretKeyBase58: encodeBase58(keypair.secretKey),
  };
}
