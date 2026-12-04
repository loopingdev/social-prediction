import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  createTransferInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from '@solana/spl-token';
import type { DisputeRuling, MarketSide } from '@social-prediction/core';
import { decryptManagedWallet } from './walletVault.js';

export const USDC_DECIMALS = 6;
const USDC_SCALE = 10 ** USDC_DECIMALS;

export interface SolanaProgramClientConfig {
  rpcUrl: string;
  programId: string;
  usdcMint: string;
  authorityKeypairPath?: string;
  authorityKeypairJson?: string;
  encryptionKeyHex: string;
  cluster?: 'devnet' | 'mainnet-beta' | 'testnet';
}

export interface OnchainTxResult {
  signature: string;
  explorerUrl: string;
}

export interface InitializeMarketOnchainResult extends OnchainTxResult {
  marketPubkey: string;
  vaultPubkey: string;
}

function anchorDiscriminator(instructionName: string): Buffer {
  return createHash('sha256')
    .update(`global:${instructionName}`)
    .digest()
    .subarray(0, 8);
}

function encodeBorshString(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length, 0);
  return Buffer.concat([len, bytes]);
}

function encodeU64(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value, 0);
  return buf;
}

function encodeI64(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigInt64LE(value, 0);
  return buf;
}

function encodeU16(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value, 0);
  return buf;
}

export function usdcToAtomic(amountUsdc: number): bigint {
  return BigInt(Math.max(0, Math.round(amountUsdc * USDC_SCALE)));
}

export function atomicToUsdc(amountAtomic: bigint): number {
  return Number(amountAtomic) / USDC_SCALE;
}

export class SolanaProgramClient {
  public readonly connection: Connection;
  public readonly programId: PublicKey;
  public readonly usdcMint: PublicKey;
  public readonly authority: Keypair;
  public readonly cluster: 'devnet' | 'mainnet-beta' | 'testnet';
  private readonly encryptionKeyHex: string;

  constructor(config: SolanaProgramClientConfig) {
    this.connection = new Connection(config.rpcUrl, 'confirmed');
    this.programId = new PublicKey(config.programId);
    this.usdcMint = new PublicKey(config.usdcMint);
    this.encryptionKeyHex = config.encryptionKeyHex;
    this.cluster =
      config.cluster ??
      (config.rpcUrl.includes('mainnet') ? 'mainnet-beta' : 'devnet');

    let rawSecret: number[];
    if (config.authorityKeypairJson?.trim()) {
      const trimmed = config.authorityKeypairJson.trim();
      const jsonText = trimmed.startsWith('[')
        ? trimmed
        : Buffer.from(trimmed, 'base64').toString('utf8');
      rawSecret = JSON.parse(jsonText) as number[];
    } else if (config.authorityKeypairPath) {
      rawSecret = JSON.parse(
        readFileSync(config.authorityKeypairPath, 'utf8'),
      ) as number[];
    } else {
      throw new Error(
        'Either authorityKeypairJson or authorityKeypairPath is required for SolanaProgramClient',
      );
    }
    this.authority = Keypair.fromSecretKey(Uint8Array.from(rawSecret));
  }

  public txExplorerUrl(signature: string): string {
    return this.cluster === 'mainnet-beta'
      ? `https://solscan.io/tx/${signature}`
      : `https://solscan.io/tx/${signature}?cluster=${this.cluster}`;
  }

  public addressExplorerUrl(address: string): string {
    return this.cluster === 'mainnet-beta'
      ? `https://solscan.io/account/${address}`
      : `https://solscan.io/account/${address}?cluster=${this.cluster}`;
  }

  public deriveMarketPda(marketShortId: string): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('market'), Buffer.from(marketShortId, 'utf8')],
      this.programId,
    );
    return pda;
  }

  public deriveVaultPda(marketPda: PublicKey): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('vault'), marketPda.toBuffer()],
      this.programId,
    );
    return pda;
  }

  public derivePositionPda(
    marketPda: PublicKey,
    traderPubkey: PublicKey,
  ): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('position'), marketPda.toBuffer(), traderPubkey.toBuffer()],
      this.programId,
    );
    return pda;
  }

  public deriveCommunityPda(communityId: string): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('community'), Buffer.from(communityId, 'utf8')],
      this.programId,
    );
    return pda;
  }

  public deriveBattlePda(battleId: string): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('battle'), Buffer.from(battleId, 'utf8')],
      this.programId,
    );
    return pda;
  }

  public derivePrizeVaultPda(battlePda: PublicKey): PublicKey {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from('prize_vault'), battlePda.toBuffer()],
      this.programId,
    );
    return pda;
  }

  private async sendTx(
    instructions: TransactionInstruction[],
    signers: Keypair[],
  ): Promise<OnchainTxResult> {
    const tx = new Transaction();
    tx.feePayer = this.authority.publicKey;
    for (const ix of instructions) {
      tx.add(ix);
    }

    const uniqueSigners: Keypair[] = [this.authority];
    for (const s of signers) {
      if (!uniqueSigners.some((u) => u.publicKey.equals(s.publicKey))) {
        uniqueSigners.push(s);
      }
    }

    const signature = await sendAndConfirmTransaction(
      this.connection,
      tx,
      uniqueSigners,
      { commitment: 'confirmed' },
    );

    return {
      signature,
      explorerUrl: this.txExplorerUrl(signature),
    };
  }

  /**
   * Ensures a user's managed Solana wallet has enough Devnet SOL for PDA rent
   * (e.g., Position PDA ~0.0016 SOL) and has an initialized SPL USDC ATA.
   * Never mints free USDC — callers must fund via /faucet or deposit.
   */
  public async ensureUserWalletReady(
    ownerPubkey: PublicKey,
  ): Promise<PublicKey> {
    const solBalance = await this.connection.getBalance(ownerPubkey, 'confirmed');
    const minSolLamports = Math.round(0.005 * LAMPORTS_PER_SOL);
    if (solBalance < minSolLamports) {
      const topUpLamports = Math.round(0.01 * LAMPORTS_PER_SOL);
      const ix = SystemProgram.transfer({
        fromPubkey: this.authority.publicKey,
        toPubkey: ownerPubkey,
        lamports: topUpLamports,
      });
      await this.sendTx([ix], [this.authority]);
    }

    const ata = await getOrCreateAssociatedTokenAccount(
      this.connection,
      this.authority,
      this.usdcMint,
      ownerPubkey,
      false,
      'confirmed',
    );

    return ata.address;
  }

  /**
   * Mints real Devnet Test-USDC to a user's managed wallet ATA (used by /faucet).
   */
  public async mintFaucetUsdc(
    recipientAddress: string,
    amountUsdc: number,
  ): Promise<OnchainTxResult> {
    const owner = new PublicKey(recipientAddress);
    const ataAddress = await this.ensureUserWalletReady(owner);
    const amountAtomic = usdcToAtomic(amountUsdc);
    const signature = await mintTo(
      this.connection,
      this.authority,
      this.usdcMint,
      ataAddress,
      this.authority,
      amountAtomic,
      [],
      { commitment: 'confirmed' },
    );
    return {
      signature,
      explorerUrl: this.txExplorerUrl(signature),
    };
  }

  /**
   * Returns the live SPL Test-USDC balance for a wallet on Devnet.
   */
  public async getOnchainUsdcBalance(ownerAddress: string): Promise<number> {
    try {
      const owner = new PublicKey(ownerAddress);
      const ata = getAssociatedTokenAddressSync(this.usdcMint, owner);
      const account = await getAccount(this.connection, ata, 'confirmed');
      return atomicToUsdc(account.amount);
    } catch {
      return 0;
    }
  }

  /**
   * Transfers real SPL Test-USDC from a user's managed wallet to an external Solana address.
   */
  public async transferUsdc(params: {
    senderEncryptedKey: string;
    destinationAddress: string;
    amountUsdc: number;
  }): Promise<OnchainTxResult> {
    const sender = decryptManagedWallet(
      params.senderEncryptedKey,
      this.encryptionKeyHex,
    );
    const destination = new PublicKey(params.destinationAddress);
    const amountAtomic = usdcToAtomic(params.amountUsdc);

    const senderAta = await this.ensureUserWalletReady(sender.publicKey);
    const destAta = await getOrCreateAssociatedTokenAccount(
      this.connection,
      this.authority,
      this.usdcMint,
      destination,
      true,
      'confirmed',
    );

    const ix = createTransferInstruction(
      senderAta,
      destAta.address,
      sender.publicKey,
      amountAtomic,
    );

    return this.sendTx([ix], [this.authority, sender]);
  }

  /**
   * Calls `initialize_market` on the Anchor program, creating the Market PDA & SPL Vault PDA.
   */
  public async initializeMarket(params: {
    marketShortId: string;
    question: string;
    closesAtUnix: number;
    initialLiquidityUsdc: number;
    challengeWindowSecs: number;
    disputeBondUsdc: number;
  }): Promise<InitializeMarketOnchainResult> {
    const shortId = params.marketShortId.slice(0, 16);
    const marketPda = this.deriveMarketPda(shortId);
    const vaultPda = this.deriveVaultPda(marketPda);
    const questionHash = createHash('sha256')
      .update(params.question, 'utf8')
      .digest();

    const data = Buffer.concat([
      anchorDiscriminator('initialize_market'),
      encodeBorshString(shortId),
      questionHash,
      encodeI64(BigInt(Math.floor(params.closesAtUnix))),
      encodeU64(usdcToAtomic(params.initialLiquidityUsdc)),
      encodeI64(BigInt(Math.max(0, Math.floor(params.challengeWindowSecs)))),
      encodeU64(usdcToAtomic(params.disputeBondUsdc)),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: this.authority.publicKey, isSigner: false, isWritable: false },
        { pubkey: this.usdcMint, isSigner: false, isWritable: false },
        { pubkey: marketPda, isSigner: false, isWritable: true },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      ],
      data,
    });

    const res = await this.sendTx([ix], [this.authority]);
    return {
      ...res,
      marketPubkey: marketPda.toBase58(),
      vaultPubkey: vaultPda.toBase58(),
    };
  }

  /**
   * Calls `buy_shares` on the Anchor program, transferring real SPL USDC into the market vault
   * and updating the CPMM reserves & trader's on-chain Position PDA.
   */
  public async buyShares(params: {
    traderEncryptedKey: string;
    marketShortId: string;
    side: MarketSide;
    amountUsdc: number;
    minSharesOutUsdc?: number;
    communityFeeUsdc?: number;
    communityTreasuryAddress?: string | null;
    platformFeeUsdc?: number;
  }): Promise<OnchainTxResult> {
    const trader = decryptManagedWallet(
      params.traderEncryptedKey,
      this.encryptionKeyHex,
    );
    const marketPda = this.deriveMarketPda(params.marketShortId);
    const vaultPda = this.deriveVaultPda(marketPda);
    const positionPda = this.derivePositionPda(marketPda, trader.publicKey);
    const amountAtomic = usdcToAtomic(params.amountUsdc);
    const minSharesAtomic = usdcToAtomic(params.minSharesOutUsdc ?? 0);

    const traderAta = await this.ensureUserWalletReady(trader.publicKey);

    const instructions: TransactionInstruction[] = [];

    // Atomic on-chain SPL USDC fee transfers (1% Community Owner + 1% Platform Protocol)
    const commFee = params.communityFeeUsdc ?? 0;
    const platFee = params.platformFeeUsdc ?? 0;
    const authorityAta =
      commFee > 0 || platFee > 0
        ? await this.ensureUserWalletReady(this.authority.publicKey)
        : null;

    if (commFee > 0) {
      let commDestAta = authorityAta!;
      if (params.communityTreasuryAddress) {
        try {
          const commOwner = new PublicKey(params.communityTreasuryAddress);
          const ata = await getOrCreateAssociatedTokenAccount(
            this.connection,
            this.authority,
            this.usdcMint,
            commOwner,
            true,
            'confirmed',
          );
          commDestAta = ata.address;
        } catch {
          // Fallback to authority fee escrow if custom treasury address is invalid
        }
      }
      if (!commDestAta.equals(traderAta)) {
        instructions.push(
          createTransferInstruction(
            traderAta,
            commDestAta,
            trader.publicKey,
            usdcToAtomic(commFee),
          ),
        );
      }
    }

    if (platFee > 0 && authorityAta && !authorityAta.equals(traderAta)) {
      instructions.push(
        createTransferInstruction(
          traderAta,
          authorityAta,
          trader.publicKey,
          usdcToAtomic(platFee),
        ),
      );
    }

    const sideByte = Buffer.from([params.side === 'yes' ? 0 : 1]);
    const data = Buffer.concat([
      anchorDiscriminator('buy_shares'),
      sideByte,
      encodeU64(amountAtomic),
      encodeU64(minSharesAtomic),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: trader.publicKey, isSigner: true, isWritable: true },
        { pubkey: marketPda, isSigner: false, isWritable: true },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: traderAta, isSigner: false, isWritable: true },
        { pubkey: positionPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data,
    });
    instructions.push(ix);

    return this.sendTx(instructions, [this.authority, trader]);
  }

  /**
   * Calls `propose_resolution` on the Anchor program.
   */
  public async proposeResolution(params: {
    marketShortId: string;
    outcome: MarketSide;
  }): Promise<OnchainTxResult> {
    const marketPda = this.deriveMarketPda(params.marketShortId);
    const data = Buffer.concat([
      anchorDiscriminator('propose_resolution'),
      Buffer.from([params.outcome === 'yes' ? 0 : 1]),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: false },
        { pubkey: marketPda, isSigner: false, isWritable: true },
      ],
      data,
    });

    return this.sendTx([ix], [this.authority]);
  }

  /**
   * Calls `dispute_resolution` on the Anchor program (transfers real SPL dispute bond into vault).
   */
  public async disputeResolution(params: {
    disputerEncryptedKey: string;
    marketShortId: string;
    bondUsdc: number;
  }): Promise<OnchainTxResult> {
    const disputer = decryptManagedWallet(
      params.disputerEncryptedKey,
      this.encryptionKeyHex,
    );
    const marketPda = this.deriveMarketPda(params.marketShortId);
    const vaultPda = this.deriveVaultPda(marketPda);
    const positionPda = this.derivePositionPda(marketPda, disputer.publicKey);
    const bondAtomic = usdcToAtomic(params.bondUsdc);

    const disputerAta = await this.ensureUserWalletReady(disputer.publicKey);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: disputer.publicKey, isSigner: true, isWritable: true },
        { pubkey: marketPda, isSigner: false, isWritable: true },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: disputerAta, isSigner: false, isWritable: true },
        { pubkey: positionPda, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: anchorDiscriminator('dispute_resolution'),
    });

    return this.sendTx([ix], [this.authority, disputer]);
  }

  /**
   * Calls `finalize_market` on the Anchor program after the challenge window ends.
   */
  public async finalizeMarket(marketShortId: string): Promise<OnchainTxResult> {
    const marketPda = this.deriveMarketPda(marketShortId);
    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: false },
        { pubkey: marketPda, isSigner: false, isWritable: true },
      ],
      data: anchorDiscriminator('finalize_market'),
    });

    return this.sendTx([ix], [this.authority]);
  }

  /**
   * Calls `rule_dispute` on the Anchor program (Protocol Arbiter ruling + bond refund if overturned).
   */
  public async ruleDispute(params: {
    marketShortId: string;
    disputerAddress: string;
    ruling: DisputeRuling;
  }): Promise<OnchainTxResult> {
    const marketPda = this.deriveMarketPda(params.marketShortId);
    const vaultPda = this.deriveVaultPda(marketPda);
    const disputer = new PublicKey(params.disputerAddress);
    const disputerAta = await this.ensureUserWalletReady(disputer);

    const rulingCode =
      params.ruling === 'yes' ? 0 : params.ruling === 'no' ? 1 : 2;
    const data = Buffer.concat([
      anchorDiscriminator('rule_dispute'),
      Buffer.from([rulingCode]),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: false },
        { pubkey: marketPda, isSigner: false, isWritable: true },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: disputerAta, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data,
    });

    return this.sendTx([ix], [this.authority]);
  }

  /**
   * Calls `claim_winnings` on the Anchor program, transferring real SPL USDC from vault -> trader.
   */
  public async claimWinnings(params: {
    traderEncryptedKey: string;
    marketShortId: string;
  }): Promise<OnchainTxResult> {
    const trader = decryptManagedWallet(
      params.traderEncryptedKey,
      this.encryptionKeyHex,
    );
    const marketPda = this.deriveMarketPda(params.marketShortId);
    const vaultPda = this.deriveVaultPda(marketPda);
    const positionPda = this.derivePositionPda(marketPda, trader.publicKey);
    const traderAta = await this.ensureUserWalletReady(trader.publicKey);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: trader.publicKey, isSigner: true, isWritable: true },
        { pubkey: marketPda, isSigner: false, isWritable: false },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: traderAta, isSigner: false, isWritable: true },
        { pubkey: positionPda, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: anchorDiscriminator('claim_winnings'),
    });

    return this.sendTx([ix], [this.authority, trader]);
  }

  /**
   * Calls `register_community` on the Anchor program (idempotent if already registered).
   */
  public async registerCommunity(params: {
    communityId: string;
    platform: string;
    treasuryAddress?: string;
  }): Promise<OnchainTxResult | null> {
    const cid = params.communityId.slice(0, 32);
    const communityPda = this.deriveCommunityPda(cid);
    const existing = await this.connection.getAccountInfo(
      communityPda,
      'confirmed',
    );
    if (existing) return null;

    const treasury = params.treasuryAddress
      ? new PublicKey(params.treasuryAddress)
      : this.authority.publicKey;

    const data = Buffer.concat([
      anchorDiscriminator('register_community'),
      encodeBorshString(cid),
      encodeBorshString(params.platform.slice(0, 16)),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: treasury, isSigner: false, isWritable: false },
        { pubkey: communityPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });

    return this.sendTx([ix], [this.authority]);
  }

  /**
   * Calls `create_battle` + optional `fund_prize_pool` on the Anchor program.
   */
  public async createAndFundBattle(params: {
    battleId: string;
    endsAtUnix: number;
    prizePoolUsdc: number;
  }): Promise<OnchainTxResult> {
    const bid = params.battleId.slice(0, 32);
    const battlePda = this.deriveBattlePda(bid);
    const prizeVaultPda = this.derivePrizeVaultPda(battlePda);

    const createData = Buffer.concat([
      anchorDiscriminator('create_battle'),
      encodeBorshString(bid),
      encodeI64(BigInt(Math.floor(params.endsAtUnix))),
    ]);

    const createIx = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: this.usdcMint, isSigner: false, isWritable: false },
        { pubkey: battlePda, isSigner: false, isWritable: true },
        { pubkey: prizeVaultPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      ],
      data: createData,
    });

    const instructions: TransactionInstruction[] = [createIx];

    if (params.prizePoolUsdc > 0) {
      const amountAtomic = usdcToAtomic(params.prizePoolUsdc);
      const sponsorAta = await this.ensureUserWalletReady(
        this.authority.publicKey,
      );
      if (this.cluster !== 'mainnet-beta') {
        const currentBal = await this.getOnchainUsdcBalance(
          this.authority.publicKey.toBase58(),
        );
        if (currentBal < params.prizePoolUsdc) {
          await mintTo(
            this.connection,
            this.authority,
            this.usdcMint,
            sponsorAta,
            this.authority,
            usdcToAtomic(params.prizePoolUsdc - currentBal),
            [],
            { commitment: 'confirmed' },
          );
        }
      }
      const fundData = Buffer.concat([
        anchorDiscriminator('fund_prize_pool'),
        encodeU64(amountAtomic),
      ]);
      instructions.push(
        new TransactionInstruction({
          programId: this.programId,
          keys: [
            { pubkey: this.authority.publicKey, isSigner: true, isWritable: true },
            { pubkey: battlePda, isSigner: false, isWritable: true },
            { pubkey: prizeVaultPda, isSigner: false, isWritable: true },
            { pubkey: sponsorAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: fundData,
        }),
      );
    }

    return this.sendTx(instructions, [this.authority]);
  }

  /**
   * Distributes real SPL USDC from the authority treasury ATA to multiple winners
   * in batched on-chain transactions (used for weighted battle prize payouts).
   */
  public async distributeUsdcFromAuthority(
    payouts: Array<{ recipientAddress: string; amountUsdc: number }>,
  ): Promise<OnchainTxResult | null> {
    const valid = payouts.filter((p) => p.amountUsdc > 0);
    if (valid.length === 0) return null;

    const totalUsdc = valid.reduce((sum, p) => sum + p.amountUsdc, 0);
    const authorityAta = await this.ensureUserWalletReady(
      this.authority.publicKey,
    );

    if (this.cluster !== 'mainnet-beta') {
      const currentBal = await this.getOnchainUsdcBalance(
        this.authority.publicKey.toBase58(),
      );
      if (currentBal < totalUsdc) {
        await mintTo(
          this.connection,
          this.authority,
          this.usdcMint,
          authorityAta,
          this.authority,
          usdcToAtomic(totalUsdc - currentBal),
          [],
          { commitment: 'confirmed' },
        );
      }
    }

    const CHUNK_SIZE = 6;
    let lastResult: OnchainTxResult | null = null;
    for (let i = 0; i < valid.length; i += CHUNK_SIZE) {
      const chunk = valid.slice(i, i + CHUNK_SIZE);
      const ixs: TransactionInstruction[] = [];
      for (const p of chunk) {
        const destOwner = new PublicKey(p.recipientAddress);
        const destAta = await this.ensureUserWalletReady(destOwner);
        ixs.push(
          createTransferInstruction(
            authorityAta,
            destAta,
            this.authority.publicKey,
            usdcToAtomic(p.amountUsdc),
          ),
        );
      }
      lastResult = await this.sendTx(ixs, [this.authority]);
    }

    return lastResult;
  }

  /**
   * Calls `settle_battle` on the Anchor program, releasing escrowed SPL USDC to the winning community treasury.
   */
  public async settleBattle(params: {
    battleId: string;
    winnerCommunityId: string;
    winnerTreasuryAddress?: string;
    winnerAccuracyBps: number;
  }): Promise<OnchainTxResult> {
    const bid = params.battleId.slice(0, 32);
    const cid = params.winnerCommunityId.slice(0, 32);
    const battlePda = this.deriveBattlePda(bid);
    const prizeVaultPda = this.derivePrizeVaultPda(battlePda);
    const winnerCommunityPda = this.deriveCommunityPda(cid);
    const treasuryOwner = params.winnerTreasuryAddress
      ? new PublicKey(params.winnerTreasuryAddress)
      : this.authority.publicKey;
    const winnerTreasuryAta = await this.ensureUserWalletReady(treasuryOwner);

    const data = Buffer.concat([
      anchorDiscriminator('settle_battle'),
      encodeU16(Math.min(10_000, Math.max(0, Math.round(params.winnerAccuracyBps)))),
    ]);

    const ix = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: this.authority.publicKey, isSigner: true, isWritable: false },
        { pubkey: battlePda, isSigner: false, isWritable: true },
        { pubkey: winnerCommunityPda, isSigner: false, isWritable: true },
        { pubkey: prizeVaultPda, isSigner: false, isWritable: true },
        { pubkey: winnerTreasuryAta, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data,
    });

    return this.sendTx([ix], [this.authority]);
  }
}
