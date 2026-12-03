use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ");

/// Social Prediction Protocol — Unified On-Chain Solana Program
///
/// Combines:
///   1. Community Markets (CPMM AMM + Optimistic Resolution + Dispute Bonds + 100% Cancel Refunds)
///   2. Verified Community Registry & Cross-Community Battle Prize Pool Escrows
#[program]
pub mod prediction_market {
    use super::*;

    // =========================================================================
    // 1. COMMUNITY REGISTRY & CROSS-COMMUNITY BATTLES
    // =========================================================================

    pub fn register_community(
        ctx: Context<RegisterCommunity>,
        community_id: String,
        platform: String,
    ) -> Result<()> {
        require!(
            !community_id.is_empty() && community_id.len() <= 32,
            ProtocolError::InvalidIdentifier
        );
        require!(
            !platform.is_empty() && platform.len() <= 16,
            ProtocolError::InvalidIdentifier
        );

        let community = &mut ctx.accounts.community;
        community.admin = ctx.accounts.admin.key();
        community.treasury = ctx.accounts.treasury.key();
        community.community_id = community_id;
        community.platform = platform;
        community.battles_won = 0;
        community.total_prize_won = 0;
        community.bump = ctx.bumps.community;

        emit!(CommunityRegistered {
            community: community.key(),
            admin: community.admin,
            treasury: community.treasury,
        });
        Ok(())
    }

    pub fn create_battle(
        ctx: Context<CreateBattle>,
        battle_id: String,
        ends_at: i64,
    ) -> Result<()> {
        require!(
            !battle_id.is_empty() && battle_id.len() <= 32,
            ProtocolError::InvalidIdentifier
        );

        let battle = &mut ctx.accounts.battle;
        battle.authority = ctx.accounts.authority.key();
        battle.usdc_mint = ctx.accounts.usdc_mint.key();
        battle.prize_vault = ctx.accounts.prize_vault.key();
        battle.battle_id = battle_id;
        battle.ends_at = ends_at;
        battle.prize_pool = 0;
        battle.settled = false;
        battle.winner_community = None;
        battle.winner_accuracy_bps = 0;
        battle.bump = ctx.bumps.battle;

        emit!(BattleCreated {
            battle: battle.key(),
            authority: battle.authority,
            ends_at,
        });
        Ok(())
    }

    pub fn fund_prize_pool(ctx: Context<FundPrizePool>, amount_usdc: u64) -> Result<()> {
        let battle = &mut ctx.accounts.battle;
        require!(!battle.settled, ProtocolError::BattleAlreadySettled);
        require!(amount_usdc > 0, ProtocolError::InvalidAmount);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.sponsor_usdc.to_account_info(),
                    to: ctx.accounts.prize_vault.to_account_info(),
                    authority: ctx.accounts.sponsor.to_account_info(),
                },
            ),
            amount_usdc,
        )?;

        battle.prize_pool = battle
            .prize_pool
            .checked_add(amount_usdc)
            .ok_or(ProtocolError::MathOverflow)?;

        emit!(PrizePoolFunded {
            battle: battle.key(),
            sponsor: ctx.accounts.sponsor.key(),
            amount_usdc,
            total_prize_pool: battle.prize_pool,
        });
        Ok(())
    }

    pub fn settle_battle(
        ctx: Context<SettleBattle>,
        winner_accuracy_bps: u16,
    ) -> Result<()> {
        let battle = &mut ctx.accounts.battle;
        require!(!battle.settled, ProtocolError::BattleAlreadySettled);
        require_keys_eq!(
            battle.authority,
            ctx.accounts.authority.key(),
            ProtocolError::Unauthorized
        );
        require!(winner_accuracy_bps <= 10_000, ProtocolError::InvalidAccuracy);

        let payout = ctx.accounts.prize_vault.amount;
        battle.settled = true;
        battle.winner_community = Some(ctx.accounts.winner_community.key());
        battle.winner_accuracy_bps = winner_accuracy_bps;

        if payout > 0 {
            let id_bytes = battle.battle_id.as_bytes();
            let seeds: &[&[u8]] = &[b"battle", id_bytes, &[battle.bump]];
            let signer = &[seeds];

            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.prize_vault.to_account_info(),
                        to: ctx.accounts.winner_treasury_usdc.to_account_info(),
                        authority: battle.to_account_info(),
                    },
                    signer,
                ),
                payout,
            )?;
        }

        let winner = &mut ctx.accounts.winner_community;
        winner.battles_won = winner
            .battles_won
            .checked_add(1)
            .ok_or(ProtocolError::MathOverflow)?;
        winner.total_prize_won = winner
            .total_prize_won
            .checked_add(payout)
            .ok_or(ProtocolError::MathOverflow)?;

        emit!(BattleSettled {
            battle: battle.key(),
            winner_community: winner.key(),
            winner_accuracy_bps,
            payout,
        });
        Ok(())
    }

    // =========================================================================
    // 2. ON-CHAIN COMMUNITY MARKETS (CPMM + OPTIMISTIC RESOLUTION & DISPUTES)
    // =========================================================================

    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        market_short_id: String,
        question_hash: [u8; 32],
        closes_at: i64,
        initial_liquidity: u64,
        challenge_window_secs: i64,
        dispute_bond_usdc: u64,
    ) -> Result<()> {
        require!(
            !market_short_id.is_empty() && market_short_id.len() <= 16,
            ProtocolError::InvalidIdentifier
        );
        require!(initial_liquidity > 0, ProtocolError::InvalidAmount);

        let market = &mut ctx.accounts.market;
        market.authority = ctx.accounts.creator.key();
        market.arbiter = ctx.accounts.arbiter.key();
        market.usdc_mint = ctx.accounts.usdc_mint.key();
        market.vault = ctx.accounts.vault.key();
        market.market_short_id = market_short_id;
        market.question_hash = question_hash;
        market.yes_pool = initial_liquidity;
        market.no_pool = initial_liquidity;
        market.total_volume = 0;
        market.closes_at = closes_at;
        market.challenge_window_secs = challenge_window_secs;
        market.dispute_bond_usdc = dispute_bond_usdc;
        market.status = MarketStatus::Open;
        market.outcome = None;
        market.proposed_outcome = None;
        market.proposed_by = Pubkey::default();
        market.challenge_ends_at = 0;
        market.disputed_by = Pubkey::default();
        market.bump = ctx.bumps.market;

        emit!(MarketInitialized {
            market: market.key(),
            authority: market.authority,
            closes_at,
            initial_liquidity,
        });
        Ok(())
    }

    pub fn buy_shares(
        ctx: Context<BuyShares>,
        side: MarketSide,
        amount_usdc: u64,
        min_shares_out: u64,
    ) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.status == MarketStatus::Open, ProtocolError::MarketNotOpen);
        require!(amount_usdc > 0, ProtocolError::InvalidAmount);

        let clock = Clock::get()?;
        require!(clock.unix_timestamp < market.closes_at, ProtocolError::MarketClosed);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.trader_usdc.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.trader.to_account_info(),
                },
            ),
            amount_usdc,
        )?;

        let y = market.yes_pool as u128;
        let n = market.no_pool as u128;
        let d = amount_usdc as u128;
        let k = y.checked_mul(n).ok_or(ProtocolError::MathOverflow)?;

        let (new_y, new_n, shares_out) = match side {
            MarketSide::Yes => {
                let next_n = n.checked_add(d).ok_or(ProtocolError::MathOverflow)?;
                let next_y = k.checked_div(next_n).ok_or(ProtocolError::MathOverflow)?;
                let out = y
                    .checked_add(d)
                    .ok_or(ProtocolError::MathOverflow)?
                    .checked_sub(next_y)
                    .ok_or(ProtocolError::MathOverflow)?;
                (next_y, next_n, out)
            }
            MarketSide::No => {
                let next_y = y.checked_add(d).ok_or(ProtocolError::MathOverflow)?;
                let next_n = k.checked_div(next_y).ok_or(ProtocolError::MathOverflow)?;
                let out = n
                    .checked_add(d)
                    .ok_or(ProtocolError::MathOverflow)?
                    .checked_sub(next_n)
                    .ok_or(ProtocolError::MathOverflow)?;
                (next_y, next_n, out)
            }
        };

        let shares_u64 = u64::try_from(shares_out).map_err(|_| ProtocolError::MathOverflow)?;
        require!(shares_u64 >= min_shares_out, ProtocolError::SlippageExceeded);

        market.yes_pool = u64::try_from(new_y).map_err(|_| ProtocolError::MathOverflow)?;
        market.no_pool = u64::try_from(new_n).map_err(|_| ProtocolError::MathOverflow)?;
        market.total_volume = market
            .total_volume
            .checked_add(amount_usdc)
            .ok_or(ProtocolError::MathOverflow)?;

        let position = &mut ctx.accounts.position;
        if position.owner == Pubkey::default() {
            position.owner = ctx.accounts.trader.key();
            position.market = market.key();
            position.bump = ctx.bumps.position;
        }
        match side {
            MarketSide::Yes => {
                position.yes_shares = position
                    .yes_shares
                    .checked_add(shares_u64)
                    .ok_or(ProtocolError::MathOverflow)?;
            }
            MarketSide::No => {
                position.no_shares = position
                    .no_shares
                    .checked_add(shares_u64)
                    .ok_or(ProtocolError::MathOverflow)?;
            }
        }
        position.cost_basis = position
            .cost_basis
            .checked_add(amount_usdc)
            .ok_or(ProtocolError::MathOverflow)?;

        emit!(SharesPurchased {
            market: market.key(),
            trader: ctx.accounts.trader.key(),
            side,
            amount_usdc,
            shares_out: shares_u64,
        });
        Ok(())
    }

    pub fn propose_resolution(
        ctx: Context<ProposeResolution>,
        outcome: MarketSide,
    ) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.status == MarketStatus::Open, ProtocolError::MarketNotOpen);
        require_keys_eq!(
            market.authority,
            ctx.accounts.authority.key(),
            ProtocolError::Unauthorized
        );

        let clock = Clock::get()?;
        market.proposed_outcome = Some(outcome);
        market.proposed_by = ctx.accounts.authority.key();

        if market.challenge_window_secs <= 0 {
            market.status = MarketStatus::Resolved;
            market.outcome = Some(outcome);
        } else {
            market.status = MarketStatus::Proposed;
            market.challenge_ends_at = clock
                .unix_timestamp
                .checked_add(market.challenge_window_secs)
                .ok_or(ProtocolError::MathOverflow)?;
        }

        emit!(ResolutionProposed {
            market: market.key(),
            outcome,
            challenge_ends_at: market.challenge_ends_at,
        });
        Ok(())
    }

    pub fn dispute_resolution(ctx: Context<DisputeResolution>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        let position = &ctx.accounts.position;
        let clock = Clock::get()?;

        require!(
            market.status == MarketStatus::Proposed,
            ProtocolError::MarketNotProposed
        );
        require!(
            clock.unix_timestamp < market.challenge_ends_at,
            ProtocolError::ChallengeWindowEnded
        );
        require!(
            position.yes_shares > 0 || position.no_shares > 0,
            ProtocolError::Unauthorized
        );

        if market.dispute_bond_usdc > 0 {
            token::transfer(
                CpiContext::new(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.disputer_usdc.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                        authority: ctx.accounts.disputer.to_account_info(),
                    },
                ),
                market.dispute_bond_usdc,
            )?;
        }

        market.status = MarketStatus::Disputed;
        market.disputed_by = ctx.accounts.disputer.key();

        emit!(MarketDisputed {
            market: market.key(),
            disputer: ctx.accounts.disputer.key(),
            bond: market.dispute_bond_usdc,
        });
        Ok(())
    }

    pub fn finalize_market(ctx: Context<FinalizeMarket>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        let clock = Clock::get()?;

        require!(
            market.status == MarketStatus::Proposed,
            ProtocolError::MarketNotProposed
        );
        require!(
            clock.unix_timestamp >= market.challenge_ends_at,
            ProtocolError::ChallengeWindowActive
        );

        market.status = MarketStatus::Resolved;
        market.outcome = market.proposed_outcome;

        emit!(MarketFinalized {
            market: market.key(),
            status: market.status,
            outcome: market.outcome,
        });
        Ok(())
    }

    pub fn rule_dispute(
        ctx: Context<RuleDispute>,
        ruling: DisputeRuling,
    ) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(
            market.status == MarketStatus::Disputed,
            ProtocolError::MarketNotDisputed
        );
        require_keys_eq!(
            market.arbiter,
            ctx.accounts.arbiter.key(),
            ProtocolError::Unauthorized
        );

        let overturned = match ruling {
            DisputeRuling::Cancel => true,
            DisputeRuling::Yes => market.proposed_outcome != Some(MarketSide::Yes),
            DisputeRuling::No => market.proposed_outcome != Some(MarketSide::No),
        };

        if overturned && market.dispute_bond_usdc > 0 {
            let short_id_bytes = market.market_short_id.as_bytes();
            let seeds: &[&[u8]] = &[b"market", short_id_bytes, &[market.bump]];
            let signer = &[seeds];
            let refund = market.dispute_bond_usdc.min(ctx.accounts.vault.amount);

            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.disputer_usdc.to_account_info(),
                        authority: market.to_account_info(),
                    },
                    signer,
                ),
                refund,
            )?;
        }

        match ruling {
            DisputeRuling::Cancel => {
                market.status = MarketStatus::Cancelled;
                market.outcome = None;
            }
            DisputeRuling::Yes => {
                market.status = MarketStatus::Resolved;
                market.outcome = Some(MarketSide::Yes);
            }
            DisputeRuling::No => {
                market.status = MarketStatus::Resolved;
                market.outcome = Some(MarketSide::No);
            }
        }

        emit!(MarketFinalized {
            market: market.key(),
            status: market.status,
            outcome: market.outcome,
        });
        Ok(())
    }

    pub fn claim_winnings(ctx: Context<ClaimWinnings>) -> Result<()> {
        let market = &ctx.accounts.market;
        let position = &mut ctx.accounts.position;

        require!(!position.claimed, ProtocolError::AlreadyClaimed);
        require!(
            market.status == MarketStatus::Resolved
                || market.status == MarketStatus::Cancelled,
            ProtocolError::MarketNotResolved
        );

        let owed = if market.status == MarketStatus::Cancelled {
            position.cost_basis
        } else {
            match market.outcome {
                Some(MarketSide::Yes) => position.yes_shares,
                Some(MarketSide::No) => position.no_shares,
                None => 0,
            }
        };
        require!(owed > 0, ProtocolError::NothingToClaim);

        let payout = owed.min(ctx.accounts.vault.amount);
        position.claimed = true;

        let short_id_bytes = market.market_short_id.as_bytes();
        let seeds: &[&[u8]] = &[b"market", short_id_bytes, &[market.bump]];
        let signer = &[seeds];

        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.trader_usdc.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                signer,
            ),
            payout,
        )?;

        emit!(WinningsClaimed {
            market: market.key(),
            trader: ctx.accounts.trader.key(),
            payout,
        });
        Ok(())
    }
}

// =============================================================================
// ACCOUNTS
// =============================================================================

#[derive(Accounts)]
#[instruction(community_id: String)]
pub struct RegisterCommunity<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    /// CHECK: Treasury wallet receiving battle winnings
    pub treasury: UncheckedAccount<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Community::INIT_SPACE,
        seeds = [b"community", community_id.as_bytes()],
        bump
    )]
    pub community: Account<'info, Community>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(battle_id: String)]
pub struct CreateBattle<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = 8 + Battle::INIT_SPACE,
        seeds = [b"battle", battle_id.as_bytes()],
        bump
    )]
    pub battle: Account<'info, Battle>,
    #[account(
        init,
        payer = authority,
        token::mint = usdc_mint,
        token::authority = battle,
        seeds = [b"prize_vault", battle.key().as_ref()],
        bump
    )]
    pub prize_vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct FundPrizePool<'info> {
    #[account(mut)]
    pub sponsor: Signer<'info>,
    #[account(mut)]
    pub battle: Account<'info, Battle>,
    #[account(mut, constraint = prize_vault.key() == battle.prize_vault)]
    pub prize_vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = sponsor_usdc.owner == sponsor.key(),
        constraint = sponsor_usdc.mint == battle.usdc_mint
    )]
    pub sponsor_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SettleBattle<'info> {
    pub authority: Signer<'info>,
    #[account(mut)]
    pub battle: Account<'info, Battle>,
    #[account(mut)]
    pub winner_community: Account<'info, Community>,
    #[account(mut, constraint = prize_vault.key() == battle.prize_vault)]
    pub prize_vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = winner_treasury_usdc.owner == winner_community.treasury,
        constraint = winner_treasury_usdc.mint == battle.usdc_mint
    )]
    pub winner_treasury_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(market_short_id: String)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: Protocol arbiter pubkey for disputed markets
    pub arbiter: UncheckedAccount<'info>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [b"market", market_short_id.as_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = creator,
        token::mint = usdc_mint,
        token::authority = market,
        seeds = [b"vault", market.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct BuyShares<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, constraint = vault.key() == market.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = trader_usdc.owner == trader.key(),
        constraint = trader_usdc.mint == market.usdc_mint
    )]
    pub trader_usdc: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = trader,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), trader.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ProposeResolution<'info> {
    pub authority: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct DisputeResolution<'info> {
    #[account(mut)]
    pub disputer: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, constraint = vault.key() == market.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = disputer_usdc.owner == disputer.key(),
        constraint = disputer_usdc.mint == market.usdc_mint
    )]
    pub disputer_usdc: Account<'info, TokenAccount>,
    #[account(
        seeds = [b"position", market.key().as_ref(), disputer.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == disputer.key()
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct FinalizeMarket<'info> {
    pub caller: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct RuleDispute<'info> {
    pub arbiter: Signer<'info>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, constraint = vault.key() == market.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = disputer_usdc.owner == market.disputed_by,
        constraint = disputer_usdc.mint == market.usdc_mint
    )]
    pub disputer_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClaimWinnings<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    pub market: Account<'info, Market>,
    #[account(mut, constraint = vault.key() == market.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = trader_usdc.owner == trader.key(),
        constraint = trader_usdc.mint == market.usdc_mint
    )]
    pub trader_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", market.key().as_ref(), trader.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == trader.key()
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
}

// =============================================================================
// STATE & TYPES
// =============================================================================

#[account]
#[derive(InitSpace)]
pub struct Community {
    pub admin: Pubkey,
    pub treasury: Pubkey,
    #[max_len(32)]
    pub community_id: String,
    #[max_len(16)]
    pub platform: String,
    pub battles_won: u32,
    pub total_prize_won: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Battle {
    pub authority: Pubkey,
    pub usdc_mint: Pubkey,
    pub prize_vault: Pubkey,
    #[max_len(32)]
    pub battle_id: String,
    pub ends_at: i64,
    pub prize_pool: u64,
    pub settled: bool,
    pub winner_community: Option<Pubkey>,
    pub winner_accuracy_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub authority: Pubkey,
    pub arbiter: Pubkey,
    pub usdc_mint: Pubkey,
    pub vault: Pubkey,
    #[max_len(16)]
    pub market_short_id: String,
    pub question_hash: [u8; 32],
    pub yes_pool: u64,
    pub no_pool: u64,
    pub total_volume: u64,
    pub closes_at: i64,
    pub challenge_window_secs: i64,
    pub dispute_bond_usdc: u64,
    pub status: MarketStatus,
    pub outcome: Option<MarketSide>,
    pub proposed_outcome: Option<MarketSide>,
    pub proposed_by: Pubkey,
    pub challenge_ends_at: i64,
    pub disputed_by: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub cost_basis: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketSide {
    Yes,
    No,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum DisputeRuling {
    Yes,
    No,
    Cancel,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Open,
    Proposed,
    Disputed,
    Resolved,
    Cancelled,
}

// =============================================================================
// EVENTS & ERRORS
// =============================================================================

#[event]
pub struct CommunityRegistered {
    pub community: Pubkey,
    pub admin: Pubkey,
    pub treasury: Pubkey,
}

#[event]
pub struct BattleCreated {
    pub battle: Pubkey,
    pub authority: Pubkey,
    pub ends_at: i64,
}

#[event]
pub struct PrizePoolFunded {
    pub battle: Pubkey,
    pub sponsor: Pubkey,
    pub amount_usdc: u64,
    pub total_prize_pool: u64,
}

#[event]
pub struct BattleSettled {
    pub battle: Pubkey,
    pub winner_community: Pubkey,
    pub winner_accuracy_bps: u16,
    pub payout: u64,
}

#[event]
pub struct MarketInitialized {
    pub market: Pubkey,
    pub authority: Pubkey,
    pub closes_at: i64,
    pub initial_liquidity: u64,
}

#[event]
pub struct SharesPurchased {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub side: MarketSide,
    pub amount_usdc: u64,
    pub shares_out: u64,
}

#[event]
pub struct ResolutionProposed {
    pub market: Pubkey,
    pub outcome: MarketSide,
    pub challenge_ends_at: i64,
}

#[event]
pub struct MarketDisputed {
    pub market: Pubkey,
    pub disputer: Pubkey,
    pub bond: u64,
}

#[event]
pub struct MarketFinalized {
    pub market: Pubkey,
    pub status: MarketStatus,
    pub outcome: Option<MarketSide>,
}

#[event]
pub struct WinningsClaimed {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub payout: u64,
}

#[error_code]
pub enum ProtocolError {
    #[msg("Invalid identifier length")]
    InvalidIdentifier,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Battle is already settled")]
    BattleAlreadySettled,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Market closing time has passed")]
    MarketClosed,
    #[msg("Market is not in proposed state")]
    MarketNotProposed,
    #[msg("Market is not disputed")]
    MarketNotDisputed,
    #[msg("Market is not resolved yet")]
    MarketNotResolved,
    #[msg("Challenge window is still active")]
    ChallengeWindowActive,
    #[msg("Challenge window has already ended")]
    ChallengeWindowEnded,
    #[msg("Slippage tolerance exceeded")]
    SlippageExceeded,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Invalid accuracy basis points")]
    InvalidAccuracy,
    #[msg("Winnings already claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim")]
    NothingToClaim,
}
