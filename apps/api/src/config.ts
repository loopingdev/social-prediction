import {
  DEFAULT_CHALLENGE_WINDOW_HOURS,
  DEFAULT_DISPUTE_BOND_USDC,
  DEFAULT_PROPOSAL_QUORUM,
} from '@social-prediction/core';
import type { ExecutionMode } from '@social-prediction/solana';

export interface GovernanceConfig {
  proposalMinVotes: number;
  challengeWindowHours: number;
  disputeBondUsdc: number;
  protocolArbiterIds: Set<string>;
}

export interface ApiConfig extends GovernanceConfig {
  port: number;
  host: string;
  internalApiKey: string;
  databaseUrl?: string;
  executionMode: ExecutionMode;
  jupiterApiBaseUrl: string;
  jupiterApiKey?: string;
  jupiterDepositMint?: string;
  walletEncryptionKey: string;
  solanaRpcUrl?: string;
  solanaProgramId?: string;
  solanaUsdcMint?: string;
  solanaAuthorityKeypairPath?: string;
  solanaAuthorityKeypairJson?: string;
}

const DEFAULT_DEV_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export function loadConfig(): ApiConfig {
  const minVotes = Number(process.env.PROPOSAL_MIN_VOTES);
  const challengeHours = Number(process.env.CHALLENGE_WINDOW_HOURS);
  const disputeBond = Number(process.env.DISPUTE_BOND_USDC);
  const arbiterList = (process.env.PROTOCOL_ARBITER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port: Number(process.env.PORT || 3001),
    host: process.env.HOST || '0.0.0.0',
    internalApiKey:
      process.env.API_INTERNAL_KEY || 'dev-internal-adapter-key-change-me',
    databaseUrl: process.env.DATABASE_URL || undefined,
    executionMode:
      process.env.EXECUTION_MODE === 'jupiter' ? 'jupiter' : 'simulated',
    jupiterApiBaseUrl:
      process.env.JUPITER_PREDICTION_API_URL ||
      'https://api.jup.ag/prediction/v1',
    jupiterApiKey: process.env.JUPITER_API_KEY || undefined,
    jupiterDepositMint: process.env.JUPITER_DEPOSIT_MINT || undefined,
    walletEncryptionKey:
      process.env.WALLET_ENCRYPTION_KEY || DEFAULT_DEV_ENCRYPTION_KEY,
    solanaRpcUrl: process.env.SOLANA_RPC_URL || undefined,
    solanaProgramId: process.env.SOLANA_PROGRAM_ID || undefined,
    solanaUsdcMint: process.env.SOLANA_USDC_MINT || undefined,
    solanaAuthorityKeypairPath:
      process.env.SOLANA_AUTHORITY_KEYPAIR_PATH || undefined,
    solanaAuthorityKeypairJson:
      process.env.SOLANA_AUTHORITY_KEYPAIR_JSON || undefined,
    proposalMinVotes:
      Number.isInteger(minVotes) && minVotes >= 1
        ? minVotes
        : DEFAULT_PROPOSAL_QUORUM,
    challengeWindowHours:
      Number.isFinite(challengeHours) && challengeHours >= 0
        ? challengeHours
        : DEFAULT_CHALLENGE_WINDOW_HOURS,
    disputeBondUsdc:
      Number.isFinite(disputeBond) && disputeBond >= 0
        ? disputeBond
        : DEFAULT_DISPUTE_BOND_USDC,
    protocolArbiterIds: new Set(arbiterList),
  };
}
