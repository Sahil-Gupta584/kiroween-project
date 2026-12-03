use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked,
};

// Replaced by `anchor keys sync` with the generated program id.
declare_id!("8mRjxKZa4E8aGNiRSaApNJJtGxB8d3g6h8yxfLwv9q5a");

pub const MAX_DAYS: u16 = 365;
pub const BITMAP_LEN: usize = 46; // ceil(365 / 8)
pub const SECONDS_PER_DAY: i64 = 86_400;
// Deadlines on-chain are Day 1's deadline plus whole days. Local midnight can drift from that by
// at most one hour across DST, so two hours of grace guarantees the program never forfeits a day
// that is still open in the user's timezone. The server enforces the exact local window.
pub const DEADLINE_GRACE_SECONDS: i64 = 7_200;
// Day 1 starts today or tomorrow, so its deadline is never more than ~48h away.
pub const MAX_DAY1_DEADLINE_AHEAD_SECONDS: i64 = 3 * SECONDS_PER_DAY;

// Each day ends in exactly one of three states:
//   completed - workout verified; the stake is claimable by the user
//   excused   - sick day (from wearable vitals); the workout was optional and the stake is
//               claimable by the user
//   forfeited - neither, after the deadline; the stake went to the treasury
// Sick days are capped so a challenge can't be excused away: one per started week, plus one.
pub fn max_excused_days(total_days: u16) -> u16 {
    1 + total_days / 7
}

// Stakes are SPL tokens (devnet USDC). Each challenge's stake sits in a vault token account
// owned by the challenge PDA. The verifier pays every fee and rent deposit, so users need only
// the token, not SOL; the rent goes back to whoever paid it when the challenge is closed.
#[program]
pub mod habit_stakes_escrow {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        verifier: Pubkey,
        treasury: Pubkey,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.verifier = verifier;
        config.treasury = treasury;
        config.mint = ctx.accounts.mint.key();
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn update_config(ctx: Context<UpdateConfig>, verifier: Pubkey, treasury: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.verifier = verifier;
        config.treasury = treasury;
        Ok(())
    }

    pub fn create_challenge(
        ctx: Context<CreateChallenge>,
        challenge_id: [u8; 16],
        daily_stake: u64,
        total_days: u16,
        day1_deadline: i64,
    ) -> Result<()> {
        require!(total_days >= 1 && total_days <= MAX_DAYS, EscrowError::InvalidDayCount);
        require!(daily_stake > 0, EscrowError::InvalidStake);

        let now = Clock::get()?.unix_timestamp;
        require!(day1_deadline > now, EscrowError::DeadlineInPast);
        require!(
            day1_deadline <= now + MAX_DAY1_DEADLINE_AHEAD_SECONDS,
            EscrowError::DeadlineTooFar
        );

        let total = daily_stake
            .checked_mul(total_days as u64)
            .ok_or(EscrowError::Overflow)?;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.user_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            total,
            ctx.accounts.mint.decimals,
        )?;

        let challenge = &mut ctx.accounts.challenge;
        challenge.user = ctx.accounts.user.key();
        challenge.challenge_id = challenge_id;
        challenge.mint = ctx.accounts.mint.key();
        challenge.rent_payer = ctx.accounts.verifier.key();
        challenge.daily_stake = daily_stake;
        challenge.total_days = total_days;
        challenge.day1_deadline = day1_deadline;
        challenge.completed = [0; BITMAP_LEN];
        challenge.claimed = [0; BITMAP_LEN];
        challenge.forfeited = [0; BITMAP_LEN];
        challenge.excused = [0; BITMAP_LEN];
        challenge.bump = ctx.bumps.challenge;
        challenge.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn record_completion(ctx: Context<RecordCompletion>, day: u16) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let index = challenge.index_of(day)?;
        challenge.require_unresolved(index)?;

        let now = Clock::get()?.unix_timestamp;
        let latest = challenge
            .deadline(day)?
            .checked_add(DEADLINE_GRACE_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        require!(now <= latest, EscrowError::DeadlinePassed);

        set_bit(&mut challenge.completed, index);
        Ok(())
    }

    // A sick day. Allowed after the deadline as long as the day isn't forfeited yet: the server
    // checks wearable data on a schedule, and last night's vitals can arrive after the day ends.
    pub fn excuse_day(ctx: Context<RecordCompletion>, day: u16) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let index = challenge.index_of(day)?;
        challenge.require_unresolved(index)?;
        require!(
            count_bits(&challenge.excused, challenge.total_days) < max_excused_days(challenge.total_days),
            EscrowError::TooManyExcusedDays
        );
        set_bit(&mut challenge.excused, index);
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let mut days: u64 = 0;
        for index in 0..challenge.total_days as usize {
            if challenge.is_paid_to_user(index) && !bit(&challenge.claimed, index) {
                set_bit(&mut challenge.claimed, index);
                days += 1;
            }
        }
        require!(days > 0, EscrowError::NothingToClaim);

        let amount = challenge
            .daily_stake
            .checked_mul(days)
            .ok_or(EscrowError::Overflow)?;
        let (user, challenge_id, bump) = (challenge.user, challenge.challenge_id, challenge.bump);
        let bump_seed = [bump];
        let seeds: &[&[u8]] = &[b"challenge", user.as_ref(), challenge_id.as_ref(), &bump_seed];

        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.challenge.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )
    }

    pub fn forfeit_day(ctx: Context<ForfeitDay>, day: u16) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let index = challenge.index_of(day)?;
        challenge.require_unresolved(index)?;

        let now = Clock::get()?.unix_timestamp;
        let earliest = challenge
            .deadline(day)?
            .checked_add(DEADLINE_GRACE_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        require!(now > earliest, EscrowError::DayStillOpen);

        set_bit(&mut challenge.forfeited, index);
        let amount = challenge.daily_stake;
        let (user, challenge_id, bump) = (challenge.user, challenge.challenge_id, challenge.bump);
        let bump_seed = [bump];
        let seeds: &[&[u8]] = &[b"challenge", user.as_ref(), challenge_id.as_ref(), &bump_seed];

        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.treasury_token.to_account_info(),
                    authority: ctx.accounts.challenge.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )
    }

    pub fn close_challenge(ctx: Context<CloseChallenge>) -> Result<()> {
        let challenge = &ctx.accounts.challenge;
        for index in 0..challenge.total_days as usize {
            let paid_out = challenge.is_paid_to_user(index) && bit(&challenge.claimed, index);
            require!(
                paid_out || bit(&challenge.forfeited, index),
                EscrowError::ChallengeNotFinished
            );
        }

        let (user, challenge_id, bump) = (challenge.user, challenge.challenge_id, challenge.bump);
        let bump_seed = [bump];
        let seeds: &[&[u8]] = &[b"challenge", user.as_ref(), challenge_id.as_ref(), &bump_seed];

        // Every day was paid out or forfeited, so the vault is empty and can be closed. Both rent
        // deposits go back to whoever paid them (`close = rent_payer` on the challenge).
        token_interface::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.vault.to_account_info(),
                destination: ctx.accounts.rent_payer.to_account_info(),
                authority: ctx.accounts.challenge.to_account_info(),
            },
            &[seeds],
        ))
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub verifier: Pubkey,
    pub treasury: Pubkey,
    pub mint: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Challenge {
    pub user: Pubkey,
    pub challenge_id: [u8; 16],
    pub mint: Pubkey,
    pub rent_payer: Pubkey,
    pub daily_stake: u64,
    pub total_days: u16,
    pub day1_deadline: i64,
    pub completed: [u8; BITMAP_LEN],
    pub claimed: [u8; BITMAP_LEN],
    pub forfeited: [u8; BITMAP_LEN],
    pub excused: [u8; BITMAP_LEN],
    pub bump: u8,
    pub vault_bump: u8,
}

impl Challenge {
    // Completed, excused and forfeited are mutually exclusive; each day settles once.
    fn require_unresolved(&self, index: usize) -> Result<()> {
        require!(!bit(&self.completed, index), EscrowError::AlreadyCompleted);
        require!(!bit(&self.excused, index), EscrowError::AlreadyExcused);
        require!(!bit(&self.forfeited, index), EscrowError::AlreadyForfeited);
        Ok(())
    }

    fn is_paid_to_user(&self, index: usize) -> bool {
        bit(&self.completed, index) || bit(&self.excused, index)
    }

    fn index_of(&self, day: u16) -> Result<usize> {
        require!(day >= 1 && day <= self.total_days, EscrowError::InvalidDay);
        Ok((day - 1) as usize)
    }

    fn deadline(&self, day: u16) -> Result<i64> {
        deadline_for(self.day1_deadline, day).ok_or_else(|| error!(EscrowError::Overflow))
    }
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(challenge_id: [u8; 16])]
pub struct CreateChallenge<'info> {
    #[account(
        init,
        payer = verifier,
        space = 8 + Challenge::INIT_SPACE,
        seeds = [b"challenge", user.key().as_ref(), challenge_id.as_ref()],
        bump
    )]
    pub challenge: Box<Account<'info, Challenge>>,
    #[account(
        init,
        payer = verifier,
        seeds = [b"vault", challenge.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = challenge,
        token::token_program = token_program
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub user: Signer<'info>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = user,
        token::token_program = token_program
    )]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = verifier @ EscrowError::WrongVerifier,
        has_one = mint @ EscrowError::WrongMint
    )]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub verifier: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordCompletion<'info> {
    #[account(
        mut,
        seeds = [b"challenge", challenge.user.as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump
    )]
    pub challenge: Account<'info, Challenge>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = verifier @ EscrowError::WrongVerifier)]
    pub config: Account<'info, Config>,
    pub verifier: Signer<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(
        mut,
        seeds = [b"challenge", user.key().as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump,
        has_one = user,
        has_one = mint @ EscrowError::WrongMint
    )]
    pub challenge: Box<Account<'info, Challenge>>,
    #[account(
        mut,
        seeds = [b"vault", challenge.key().as_ref()],
        bump = challenge.vault_bump
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub user: Signer<'info>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = user,
        token::token_program = token_program
    )]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ForfeitDay<'info> {
    #[account(
        mut,
        seeds = [b"challenge", challenge.user.as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump,
        has_one = mint @ EscrowError::WrongMint
    )]
    pub challenge: Box<Account<'info, Challenge>>,
    #[account(
        mut,
        seeds = [b"vault", challenge.key().as_ref()],
        bump = challenge.vault_bump
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    // Anyone may sweep a lapsed day; the stake can only go to the configured treasury.
    #[account(
        mut,
        token::mint = mint,
        token::authority = config.treasury,
        token::token_program = token_program
    )]
    pub treasury_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    pub caller: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct CloseChallenge<'info> {
    #[account(
        mut,
        close = rent_payer,
        seeds = [b"challenge", user.key().as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump,
        has_one = user,
        has_one = rent_payer @ EscrowError::WrongRentPayer
    )]
    pub challenge: Box<Account<'info, Challenge>>,
    #[account(
        mut,
        seeds = [b"vault", challenge.key().as_ref()],
        bump = challenge.vault_bump
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub user: Signer<'info>,
    /// CHECK: receives the rent deposits; must equal challenge.rent_payer (has_one above).
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[error_code]
pub enum EscrowError {
    #[msg("Total days must be between 1 and 365")]
    InvalidDayCount,
    #[msg("Daily stake must be greater than zero")]
    InvalidStake,
    #[msg("Day 1 deadline is in the past")]
    DeadlineInPast,
    #[msg("Day 1 deadline is too far in the future")]
    DeadlineTooFar,
    #[msg("Day number is out of range")]
    InvalidDay,
    #[msg("Day is already completed")]
    AlreadyCompleted,
    #[msg("Day is already forfeited")]
    AlreadyForfeited,
    #[msg("The day's deadline has passed")]
    DeadlinePassed,
    #[msg("The day is still open")]
    DayStillOpen,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Every day must be claimed or forfeited before closing")]
    ChallengeNotFinished,
    #[msg("Signer is not the configured verifier")]
    WrongVerifier,
    #[msg("Token mint is not the configured stake token")]
    WrongMint,
    #[msg("Account is not the challenge's rent payer")]
    WrongRentPayer,
    #[msg("Arithmetic overflow")]
    Overflow,
    // Appended so the codes above keep their numbers.
    #[msg("Day is already excused as a sick day")]
    AlreadyExcused,
    #[msg("This challenge has no sick days left")]
    TooManyExcusedDays,
}

fn deadline_for(day1_deadline: i64, day: u16) -> Option<i64> {
    let offset = (day as i64 - 1).checked_mul(SECONDS_PER_DAY)?;
    day1_deadline.checked_add(offset)
}

fn bit(bitmap: &[u8; BITMAP_LEN], index: usize) -> bool {
    bitmap[index / 8] & (1 << (index % 8)) != 0
}

fn set_bit(bitmap: &mut [u8; BITMAP_LEN], index: usize) {
    bitmap[index / 8] |= 1 << (index % 8);
}

fn count_bits(bitmap: &[u8; BITMAP_LEN], total_days: u16) -> u16 {
    (0..total_days as usize).filter(|&index| bit(bitmap, index)).count() as u16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bitmap_sets_and_reads_each_day() {
        let mut bitmap = [0u8; BITMAP_LEN];
        for index in [0usize, 7, 8, 200, 364] {
            assert!(!bit(&bitmap, index));
            set_bit(&mut bitmap, index);
            assert!(bit(&bitmap, index));
        }
        assert!(!bit(&bitmap, 1));
        assert!(!bit(&bitmap, 363));
    }

    #[test]
    fn deadlines_advance_one_day_at_a_time() {
        assert_eq!(deadline_for(1_000, 1), Some(1_000));
        assert_eq!(deadline_for(1_000, 2), Some(1_000 + SECONDS_PER_DAY));
        assert_eq!(deadline_for(1_000, 365), Some(1_000 + 364 * SECONDS_PER_DAY));
    }

    #[test]
    fn deadline_overflow_is_reported() {
        assert_eq!(deadline_for(i64::MAX, 2), None);
    }

    #[test]
    fn bitmaps_cover_the_maximum_challenge_length() {
        assert!(BITMAP_LEN * 8 >= MAX_DAYS as usize);
    }

    #[test]
    fn account_sizes_match_the_typescript_codec() {
        // src/lib/escrow/codec.ts hard-codes these; a mismatch breaks decoding in the app.
        assert_eq!(8 + Challenge::INIT_SPACE, 8 + 32 + 16 + 32 + 32 + 8 + 2 + 8 + BITMAP_LEN * 4 + 2);
        assert_eq!(8 + Config::INIT_SPACE, 8 + 32 * 4 + 1);
    }

    #[test]
    fn sick_day_cap_matches_the_typescript_codec() {
        // src/lib/escrow/codec.ts maxExcusedDays mirrors this.
        assert_eq!(max_excused_days(1), 1);
        assert_eq!(max_excused_days(7), 2);
        assert_eq!(max_excused_days(30), 5);
        assert_eq!(max_excused_days(365), 53);
    }

    #[test]
    fn count_bits_only_counts_days_in_the_challenge() {
        let mut bitmap = [0u8; BITMAP_LEN];
        set_bit(&mut bitmap, 0);
        set_bit(&mut bitmap, 2);
        set_bit(&mut bitmap, 9);
        assert_eq!(count_bits(&bitmap, 3), 2);
        assert_eq!(count_bits(&bitmap, 10), 3);
    }
}
