import { createHash, randomBytes } from 'node:crypto';
import type { MarketSide } from '@social-prediction/core';
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { decryptManagedWallet } from './walletVault.js';

export type SolanaMode = 'devnet' | 'simulated';

export interface SolanaSettlementConfig {
  mode: SolanaMode;
  rpcUrl: string;
  programId: string;
  encryptionKeyHex: string;
}

export interface SettlementReceipt {
  txSignature: string;
  explorerUrl: string | null;
  onchainPubkey?: string;
}

const MEMO_PROGRAM_ID = new PublicKey(
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
);

export class SolanaSettlementClient {
  private readonly connection: Connection | null;
  private readonly programId: PublicKey | null;

  constructor(private readonly config: SolanaSettlementConfig) {
    if (config.mode === 'devnet') {
      this.connection = new Connection(config.rpcUrl, 'confirmed');
      try {
        this.programId = new PublicKey(config.programId);
      } catch {
        this.programId = null;
      }
    } else {
      this.connection = null;
      this.programId = null;
    }
  }

  get mode(): SolanaMode {
    return this.config.mode;
  }

  /**
   * Derive the deterministic Market PDA for the Anchor program.
   */
  deriveMarketPda(marketShortId: string): string {
    if (this.programId) {
      const [pda] = PublicKey.findProgramAddressSync(
        [Buffer.from('market'), Buffer.from(marketShortId)],
        this.programId,
      );
      return pda.toBase58();
    }
    const digest = createHash('sha256')
      .update(`market:${marketShortId}`)
      .digest('hex')
      .slice(0, 38);
    return `mkt_${digest}`;
  }

  private createSimulatedSignature(prefix: string): string {
    return `sim_${prefix}_${randomBytes(16).toString('hex')}`;
  }

  private explorerUrl(signature: string): string | null {
    if (signature.startsWith('sim_')) return null;
    return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  }

  /**
   * Record market creation on Solana Devnet (or simulated ledger).
   */
  async initializeMarket(params: {
    creatorEncryptedKey: string;
    marketShortId: string;
    question: string;
  }): Promise<SettlementReceipt> {
    const onchainPubkey = this.deriveMarketPda(params.marketShortId);

    if (this.config.mode === 'simulated' || !this.connection) {
      const txSignature = this.createSimulatedSignature('init');
      return { txSignature, explorerUrl: null, onchainPubkey };
    }

    const txSignature = await this.submitMemoAttestation(
      params.creatorEncryptedKey,
      `SPP:INIT_MARKET:${params.marketShortId}:${params.question.slice(0, 80)}`,
    );
    return {
      txSignature,
      explorerUrl: this.explorerUrl(txSignature),
      onchainPubkey,
    };
  }

  /**
   * Record a trade execution on Solana Devnet signed by the user's managed wallet.
   */
  async executeTrade(params: {
    traderEncryptedKey: string;
    marketShortId: string;
    side: MarketSide;
    amountUsdc: number;
    sharesOut: number;
  }): Promise<SettlementReceipt> {
    if (this.config.mode === 'simulated' || !this.connection) {
      const txSignature = this.createSimulatedSignature('trade');
      return { txSignature, explorerUrl: null };
    }

    const txSignature = await this.submitMemoAttestation(
      params.traderEncryptedKey,
      `SPP:BUY:${params.marketShortId}:${params.side.toUpperCase()}:USDC=${params.amountUsdc}:SHARES=${params.sharesOut}`,
    );
    return {
      txSignature,
      explorerUrl: this.explorerUrl(txSignature),
    };
  }

  /**
   * Record market resolution on Solana Devnet.
   */
  async resolveMarket(params: {
    resolverEncryptedKey: string;
    marketShortId: string;
    outcome: MarketSide;
  }): Promise<SettlementReceipt> {
    if (this.config.mode === 'simulated' || !this.connection) {
      const txSignature = this.createSimulatedSignature('resolve');
      return { txSignature, explorerUrl: null };
    }

    const txSignature = await this.submitMemoAttestation(
      params.resolverEncryptedKey,
      `SPP:RESOLVE:${params.marketShortId}:${params.outcome.toUpperCase()}`,
    );
    return {
      txSignature,
      explorerUrl: this.explorerUrl(txSignature),
    };
  }

  /**
   * Request a small Devnet SOL airdrop for gas if the managed wallet has 0 SOL.
   */
  async ensureDevnetGas(publicKeyStr: string): Promise<void> {
    if (this.config.mode !== 'devnet' || !this.connection) return;
    try {
      const pubkey = new PublicKey(publicKeyStr);
      const balance = await this.connection.getBalance(pubkey);
      if (balance < 0.01 * LAMPORTS_PER_SOL) {
        const sig = await this.connection.requestAirdrop(
          pubkey,
          0.05 * LAMPORTS_PER_SOL,
        );
        await this.connection.confirmTransaction(sig, 'confirmed');
      }
    } catch {
      // Devnet faucets can rate-limit; fail gracefully and let caller fallback if needed
    }
  }

  /**
   * Submits a signed Solana Devnet transaction with an SPL Memo attestation
   * (used until the custom Anchor program is deployed and configured).
   * Falls back to a simulated signature if Devnet RPC or gas airdrop fails.
   */
  private async submitMemoAttestation(
    encryptedKey: string,
    memoText: string,
  ): Promise<string> {
    if (!this.connection) {
      return this.createSimulatedSignature('fallback');
    }

    try {
      const signer = decryptManagedWallet(
        encryptedKey,
        this.config.encryptionKeyHex,
      );
      await this.ensureDevnetGas(signer.publicKey.toBase58());

      const ix = new TransactionInstruction({
        keys: [{ pubkey: signer.publicKey, isSigner: true, isWritable: true }],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(memoText, 'utf8'),
      });

      const tx = new Transaction().add(ix);
      return await sendAndConfirmTransaction(this.connection, tx, [signer], {
        commitment: 'confirmed',
      });
    } catch {
      return this.createSimulatedSignature('devnet_fallback');
    }
  }
}
