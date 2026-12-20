use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{
    anchor::{vrf, vrf_callback},
    vrf::{
        self,
        instructions::{create_request_scoped_randomness_ix, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};

declare_id!("CP1Pfe71wboM1BBwhx9YFb5PhmCz4zhZEGWRVf1QfbCZ");

pub const ARENA: &[u8] = b"arena";
pub const ASSET_COUNT: u8 = 6;

/// Ticker Arena — a 60-second "play the market" duel.
///
/// The market itself ticks in the client for instant feedback, but the one
/// event no player may predict or fake — the mid-round market shock — is
/// requested from MagicBlock's Solana VRF. The VRF oracle answers through
/// `callback_shock`, which derives (asset, direction, magnitude) from the
/// verified random bytes with exactly the same rules as `engine.js`
/// (`shockFromBytes`), so every client replaying the callback transaction
/// sees the identical shock. Final scores are settled back into the arena
/// account, keeping a tamper-evident best score per player on Solana devnet.
#[program]
pub mod ticker_arena {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        arena.player = ctx.accounts.payer.key();
        arena.best_score = 0;
        arena.rounds_played = 0;
        arena.shock_count = 0;
        arena.last_asset = 0;
        arena.last_up = false;
        arena.last_magnitude_bps = 0;
        arena.last_randomness = [0u8; 32];
        Ok(())
    }

    /// Ask MagicBlock VRF for a market shock. `client_seed` lets the client
    /// correlate the asynchronous callback with the round that asked for it.
    pub fn request_shock(ctx: Context<RequestShock>, client_seed: u8) -> Result<()> {
        let ix = create_request_scoped_randomness_ix(RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: ID,
            callback_discriminator: instruction::CallbackShock::DISCRIMINATOR.to_vec(),
            caller_seed: [client_seed; 32],
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: ctx.accounts.arena.key(),
                is_signer: false,
                is_writable: true,
            }]),
            callback_args: Some(vec![client_seed]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback. Only callable by the MagicBlock VRF program identity
    /// (enforced by `#[vrf_callback]`), so the shock cannot be forged.
    /// Derivation mirrors `shockFromBytes` in engine.js:
    /// asset = b[0] % 6, up = b[1] % 2 == 0, magnitude = 300 + (b[2] % 12) * 100 bps.
    pub fn callback_shock(
        ctx: Context<CallbackShockCtx>,
        randomness: [u8; 32],
        _client_seed: u8,
    ) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        arena.last_asset = randomness[0] % ASSET_COUNT;
        arena.last_up = randomness[1] % 2 == 0;
        arena.last_magnitude_bps = 300 + (randomness[2] % 12) as u16 * 100;
        arena.last_randomness = randomness;
        arena.shock_count = arena.shock_count.saturating_add(1);
        msg!(
            "VRF shock #{}: asset={} up={} magnitude_bps={}",
            arena.shock_count,
            arena.last_asset,
            arena.last_up,
            arena.last_magnitude_bps
        );
        Ok(())
    }

    /// Settle a finished round: record rounds played and best final equity
    /// (in whole play-USDC) for the player.
    pub fn settle_round(ctx: Context<SettleRound>, final_equity: u64) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        require_keys_eq!(arena.player, ctx.accounts.payer.key(), ArenaError::NotYourArena);
        arena.rounds_played = arena.rounds_played.saturating_add(1);
        if final_equity > arena.best_score {
            arena.best_score = final_equity;
        }
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + Arena::INIT_SPACE,
        seeds = [ARENA, payer.key().to_bytes().as_slice()],
        bump
    )]
    pub arena: Account<'info, Arena>,
    pub system_program: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestShock<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [ARENA, payer.key().to_bytes().as_slice()], bump)]
    pub arena: Account<'info, Arena>,
    /// CHECK: the MagicBlock VRF oracle queue (base layer or local test queue)
    #[account(
        mut,
        constraint =
            oracle_queue.key() == vrf::consts::DEFAULT_QUEUE ||
            oracle_queue.key() == vrf::consts::DEFAULT_TEST_QUEUE
    )]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackShockCtx<'info> {
    #[account(mut)]
    pub arena: Account<'info, Arena>,
}

#[derive(Accounts)]
pub struct SettleRound<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ARENA, payer.key().to_bytes().as_slice()], bump)]
    pub arena: Account<'info, Arena>,
}

#[account]
#[derive(InitSpace)]
pub struct Arena {
    pub player: Pubkey,
    pub best_score: u64,
    pub rounds_played: u32,
    pub shock_count: u32,
    pub last_asset: u8,
    pub last_up: bool,
    pub last_magnitude_bps: u16,
    pub last_randomness: [u8; 32],
}

#[error_code]
pub enum ArenaError {
    #[msg("This arena account belongs to a different player")]
    NotYourArena,
}
