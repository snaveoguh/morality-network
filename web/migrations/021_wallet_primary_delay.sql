-- Delay before a new wallet becomes the payout (primary) wallet.
--
-- Before this, linking a second wallet made it primary immediately. Anyone
-- who got into a user's email could sign in, link their own wallet and
-- silently redirect that user's MO claim. Now a primary change is scheduled:
-- the wallet is linked as non-primary with promote_after set, the account
-- email is told, and the owner can cancel before it takes effect.
--
-- promote_after IS NULL     -> no change pending for this wallet
-- promote_after > NOW()     -> pending; still not the payout address
-- promote_after <= NOW()    -> due; promoted lazily by promoteDueWallets()
--                              and by scripts/build-claim-snapshot.mjs --write

ALTER TABLE pooter.account_wallets
  ADD COLUMN IF NOT EXISTS promote_after TIMESTAMPTZ;

-- At most one pending primary change per account.
CREATE UNIQUE INDEX IF NOT EXISTS account_wallets_one_pending_idx
  ON pooter.account_wallets (account_id)
  WHERE promote_after IS NOT NULL;
