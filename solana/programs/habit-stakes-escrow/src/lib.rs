use anchor_lang::prelude::*;
use anchor_lang::system_program;

// Placeholder. `anchor keys sync` replaces it with the generated program id.
declare_id!("6yHA9JEt5Udwf8VH8hvSLUEkAf23pKP313m4uvtR8Btt");

pub const MAX_DAYS: u16 = 365;
pub const BITMAP_LEN: usize = 46; // ceil(365 / 8)
pub const SECONDS_PER_DAY: i64 = 86_400;
// Deadlines on-chain are Day 1's deadline plus whole days. Local midnight can drift from that by
// at most one hour across DST, so two hours of grace guarantees the program never forfeits a day
// that is still open in the user's timezone. The server enforces the exact local window.
pub const DEADLINE_GRACE_SECONDS: i64 = 7_200;
// Day 1 starts today or tomorrow, so its deadline is never more than ~48h away.
pub const MAX_DAY1_DEADLINE_AHEAD_SECONDS: i64 = 3 * SECONDS_PER_DAY;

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

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.challenge.to_account_info(),
                },
            ),
            total,
        )?;

        let challenge = &mut ctx.accounts.challenge;
        challenge.user = ctx.accounts.user.key();
        challenge.challenge_id = challenge_id;
        challenge.daily_stake = daily_stake;
        challenge.total_days = total_days;
        challenge.day1_deadline = day1_deadline;
        challenge.completed = [0; BITMAP_LEN];
        challenge.claimed = [0; BITMAP_LEN];
        challenge.forfeited = [0; BITMAP_LEN];
        challenge.bump = ctx.bumps.challenge;
        Ok(())
    }

    pub fn record_completion(ctx: Context<RecordCompletion>, day: u16) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let index = challenge.index_of(day)?;
        require!(!bit(&challenge.completed, index), EscrowError::AlreadyCompleted);
        require!(!bit(&challenge.forfeited, index), EscrowError::AlreadyForfeited);

        let now = Clock::get()?.unix_timestamp;
        let latest = challenge
            .deadline(day)?
            .checked_add(DEADLINE_GRACE_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        require!(now <= latest, EscrowError::DeadlinePassed);

        set_bit(&mut challenge.completed, index);
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let mut days: u64 = 0;
        for index in 0..challenge.total_days as usize {
            if bit(&challenge.completed, index) && !bit(&challenge.claimed, index) {
                set_bit(&mut challenge.claimed, index);
                days += 1;
            }
        }
        require!(days > 0, EscrowError::NothingToClaim);

        let amount = challenge
            .daily_stake
            .checked_mul(days)
            .ok_or(EscrowError::Overflow)?;
        move_lamports(
            &challenge.to_account_info(),
            &ctx.accounts.user.to_account_info(),
            amount,
        )
    }

    pub fn forfeit_day(ctx: Context<ForfeitDay>, day: u16) -> Result<()> {
        let challenge = &mut ctx.accounts.challenge;
        let index = challenge.index_of(day)?;
        require!(!bit(&challenge.completed, index), EscrowError::AlreadyCompleted);
        require!(!bit(&challenge.forfeited, index), EscrowError::AlreadyForfeited);

        let now = Clock::get()?.unix_timestamp;
        let earliest = challenge
            .deadline(day)?
            .checked_add(DEADLINE_GRACE_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        require!(now > earliest, EscrowError::DayStillOpen);

        set_bit(&mut challenge.forfeited, index);
        let amount = challenge.daily_stake;
        move_lamports(
            &challenge.to_account_info(),
            &ctx.accounts.treasury.to_account_info(),
            amount,
        )
    }

    pub fn close_challenge(ctx: Context<CloseChallenge>) -> Result<()> {
        let challenge = &ctx.accounts.challenge;
        for index in 0..challenge.total_days as usize {
            let paid_out = bit(&challenge.completed, index) && bit(&challenge.claimed, index);
            require!(
                paid_out || bit(&challenge.forfeited, index),
                EscrowError::ChallengeNotFinished
            );
        }
        // `close = user` returns the remaining rent deposit to the user.
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub verifier: Pubkey,
    pub treasury: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Challenge {
    pub user: Pubkey,
    pub challenge_id: [u8; 16],
    pub daily_stake: u64,
    pub total_days: u16,
    pub day1_deadline: i64,
    pub completed: [u8; BITMAP_LEN],
    pub claimed: [u8; BITMAP_LEN],
    pub forfeited: [u8; BITMAP_LEN],
    pub bump: u8,
}

impl Challenge {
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
        payer = user,
        space = 8 + Challenge::INIT_SPACE,
        seeds = [b"challenge", user.key().as_ref(), challenge_id.as_ref()],
        bump
    )]
    pub challenge: Account<'info, Challenge>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = verifier @ EscrowError::WrongVerifier)]
    pub config: Account<'info, Config>,
    pub verifier: Signer<'info>,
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
        has_one = user
    )]
    pub challenge: Account<'info, Challenge>,
    #[account(mut)]
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct ForfeitDay<'info> {
    #[account(
        mut,
        seeds = [b"challenge", challenge.user.as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump
    )]
    pub challenge: Account<'info, Challenge>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.treasury @ EscrowError::WrongTreasury)]
    pub treasury: SystemAccount<'info>,
    // Anyone may sweep a lapsed day; the stake can only go to the configured treasury.
    pub caller: Signer<'info>,
}

#[derive(Accounts)]
pub struct CloseChallenge<'info> {
    #[account(
        mut,
        close = user,
        seeds = [b"challenge", user.key().as_ref(), challenge.challenge_id.as_ref()],
        bump = challenge.bump,
        has_one = user
    )]
    pub challenge: Account<'info, Challenge>,
    #[account(mut)]
    pub user: Signer<'info>,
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
    #[msg("Account is not the configured treasury")]
    WrongTreasury,
    #[msg("Escrow balance would drop below its rent deposit")]
    InsufficientEscrow,
    #[msg("Arithmetic overflow")]
    Overflow,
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

// The challenge account is owned by this program, so it can debit lamports directly. The rent
// deposit must stay behind or the runtime rejects the transaction.
fn move_lamports<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    let from_balance = from
        .lamports()
        .checked_sub(amount)
        .ok_or(EscrowError::InsufficientEscrow)?;
    let rent_floor = Rent::get()?.minimum_balance(from.data_len());
    require!(from_balance >= rent_floor, EscrowError::InsufficientEscrow);
    let to_balance = to.lamports().checked_add(amount).ok_or(EscrowError::Overflow)?;

    **from.try_borrow_mut_lamports()? = from_balance;
    **to.try_borrow_mut_lamports()? = to_balance;
    Ok(())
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
}
