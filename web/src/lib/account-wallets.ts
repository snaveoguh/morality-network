import "server-only";

import crypto from "node:crypto";
import { getAddress, isAddress, verifyMessage, type Address } from "viem";

import { sendPrimaryChangeNotice } from "@/lib/account-mail";
import { sql } from "@/lib/db";
import { buildLinkMessage } from "@/lib/wallet-link-message";

export { buildLinkMessage };

/**
 * Self-custody wallets linked to platform accounts (migrations 007, 021).
 *
 * The server never sees a private key or a mnemonic. A wallet is generated in
 * the browser (or is an existing wallet the user connects); all that arrives
 * here is an address and a signature proving the user controlled it.
 *
 * One account, many wallets: every linked wallet signs in to the same account
 * (identity contract v1). Exactly one is primary — the MO payout address.
 * The first wallet becomes primary at once. After that, changing the primary
 * is delayed by PRIMARY_CHANGE_DELAY_HOURS and the account email is told, so
 * a hijacked email session cannot silently redirect a payout.
 */

export interface LinkedWallet {
  id: string;
  address: Address;
  isPrimary: boolean;
  origin: "generated" | "connected";
  linkedAt: string;
  /** Set while this wallet is scheduled to become primary. ISO time. */
  promoteAfter: string | null;
}

const NONCE_TTL_MINUTES = 15;
export const PRIMARY_CHANGE_DELAY_HOURS = 72;

type WalletRow = {
  id: string;
  address: string;
  is_primary: boolean;
  origin: string;
  linked_at: Date;
  promote_after: Date | null;
};

function toLinkedWallet(r: WalletRow): LinkedWallet {
  return {
    id: r.id,
    address: getAddress(r.address),
    isPrimary: r.is_primary,
    origin: r.origin as LinkedWallet["origin"],
    linkedAt: r.linked_at.toISOString(),
    promoteAfter: r.promote_after ? r.promote_after.toISOString() : null,
  };
}

/**
 * The joining rule of identity contract v1: a wallet address that exists in
 * pooter.account_wallets resolves to that account — one identity whether the
 * user arrived via SIWE or via email login. Any linked wallet joins, primary
 * or not: being able to sign in is separate from being the payout address.
 */
export async function findAccountIdByAddress(address: string): Promise<string | null> {
  if (!isAddress(address)) return null;
  const rows = await sql<{ account_id: string }[]>`
    SELECT account_id::TEXT FROM pooter.account_wallets
    WHERE LOWER(address) = ${address.toLowerCase()}
    LIMIT 1
  `;
  return rows[0]?.account_id ?? null;
}

/**
 * Apply a scheduled primary change whose delay has run out. Lazy: called on
 * read, and the claim snapshot script does the same for every account before
 * it builds an epoch.
 */
export async function promoteDueWallets(accountId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const due = await tx<{ id: string }[]>`
      SELECT id::TEXT FROM pooter.account_wallets
      WHERE account_id = ${accountId}
        AND NOT is_primary
        AND promote_after IS NOT NULL
        AND promote_after <= NOW()
      FOR UPDATE
    `;
    if (due.length === 0) return;
    await tx`
      UPDATE pooter.account_wallets SET is_primary = FALSE
      WHERE account_id = ${accountId} AND is_primary
    `;
    await tx`
      UPDATE pooter.account_wallets SET is_primary = TRUE, promote_after = NULL
      WHERE id = ${due[0].id}
    `;
  });
}

export async function getLinkedWallets(accountId: string): Promise<LinkedWallet[]> {
  await promoteDueWallets(accountId);
  const rows = await sql<WalletRow[]>`
    SELECT id::TEXT, address, is_primary, origin, linked_at, promote_after
    FROM pooter.account_wallets
    WHERE account_id = ${accountId}
    ORDER BY is_primary DESC, linked_at DESC
  `;
  return rows.map(toLinkedWallet);
}

/** Mint a single-use challenge for the user to sign. */
export async function createLinkNonce(accountId: string): Promise<string> {
  const nonce = crypto.randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + NONCE_TTL_MINUTES * 60_000);
  await sql`
    INSERT INTO pooter.wallet_link_nonces (nonce, account_id, expires_at)
    VALUES (${nonce}, ${accountId}, ${expiresAt})
  `;
  return nonce;
}

export type LinkResult =
  | { ok: true; wallet: LinkedWallet }
  | { ok: false; error: string };

/**
 * Schedule `walletId` to become primary after the delay, replacing any other
 * pending change, and email the account. Runs inside the caller's transaction
 * when given one.
 */
async function schedulePrimary(
  tx: typeof sql,
  accountId: string,
  walletId: string,
): Promise<Date> {
  const effectiveAt = new Date(Date.now() + PRIMARY_CHANGE_DELAY_HOURS * 3_600_000);
  await tx`
    UPDATE pooter.account_wallets SET promote_after = NULL
    WHERE account_id = ${accountId} AND promote_after IS NOT NULL AND id <> ${walletId}
  `;
  await tx`
    UPDATE pooter.account_wallets SET promote_after = ${effectiveAt}
    WHERE id = ${walletId} AND account_id = ${accountId}
  `;
  return effectiveAt;
}

/**
 * Verify a signature and link the wallet.
 *
 * The nonce is consumed atomically (UPDATE ... WHERE used_at IS NULL) so a
 * replay loses the race rather than linking twice.
 *
 * If the account has no primary yet, the wallet becomes primary now.
 * Otherwise it is linked for sign-in, and if `makePrimary` is set it is
 * scheduled to take over as payout address after the delay.
 */
export async function linkWallet(params: {
  accountId: string;
  email: string;
  address: string;
  signature: string;
  nonce: string;
  origin: "generated" | "connected";
  makePrimary: boolean;
}): Promise<LinkResult> {
  const { accountId, email, address, signature, nonce, origin, makePrimary } = params;

  if (!isAddress(address)) return { ok: false, error: "That is not a valid Ethereum address" };
  const checksummed = getAddress(address);

  const consumed = await sql<{ nonce: string }[]>`
    UPDATE pooter.wallet_link_nonces
    SET used_at = NOW()
    WHERE nonce = ${nonce}
      AND account_id = ${accountId}
      AND used_at IS NULL
      AND expires_at > NOW()
    RETURNING nonce
  `;
  if (consumed.length === 0) {
    return { ok: false, error: "That link request expired. Start again." };
  }

  const message = buildLinkMessage({ email, address: checksummed, nonce });
  let valid = false;
  try {
    valid = await verifyMessage({ address: checksummed, message, signature: signature as `0x${string}` });
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, error: "Signature did not match that address" };

  // Claimed by someone else? Refuse — one address, one account, so a payout
  // can never be routed to a wallet two accounts both claim.
  const existing = await sql<{ account_id: string }[]>`
    SELECT account_id::TEXT FROM pooter.account_wallets WHERE LOWER(address) = ${checksummed.toLowerCase()}
  `;
  if (existing.length > 0 && existing[0].account_id !== accountId) {
    return { ok: false, error: "That wallet is already linked to another account" };
  }
  if (existing.length > 0) {
    return { ok: false, error: "That wallet is already linked to your account" };
  }

  const { row, scheduledAt } = await sql.begin(async (tx) => {
    const [primary] = await tx<{ id: string }[]>`
      SELECT id::TEXT FROM pooter.account_wallets
      WHERE account_id = ${accountId} AND is_primary
      FOR UPDATE
    `;
    const [inserted] = await tx<WalletRow[]>`
      INSERT INTO pooter.account_wallets
        (account_id, address, is_primary, origin, proof_message, proof_signature)
      VALUES
        (${accountId}, ${checksummed}, ${!primary}, ${origin}, ${message}, ${signature})
      RETURNING id::TEXT, address, is_primary, origin, linked_at, promote_after
    `;
    let at: Date | null = null;
    if (primary && makePrimary) {
      at = await schedulePrimary(tx as unknown as typeof sql, accountId, inserted.id);
      inserted.promote_after = at;
    }
    return { row: inserted, scheduledAt: at };
  });

  if (scheduledAt) {
    await sendPrimaryChangeNotice({ to: email, address: checksummed, effectiveAt: scheduledAt });
  }

  return { ok: true, wallet: toLinkedWallet(row) };
}

export type PrimaryChangeResult =
  | { ok: true; wallets: LinkedWallet[] }
  | { ok: false; error: string };

/** Schedule an already-linked wallet to become the payout address. */
export async function requestPrimaryChange(params: {
  accountId: string;
  email: string;
  walletId: string;
}): Promise<PrimaryChangeResult> {
  const { accountId, email, walletId } = params;
  const result = await sql.begin(async (tx) => {
    const [w] = await tx<{ address: string; is_primary: boolean }[]>`
      SELECT address, is_primary FROM pooter.account_wallets
      WHERE id = ${walletId} AND account_id = ${accountId}
      FOR UPDATE
    `;
    if (!w) return { error: "Wallet not found on your account" } as const;
    if (w.is_primary) return { error: "That wallet is already your payout wallet" } as const;
    const effectiveAt = await schedulePrimary(tx as unknown as typeof sql, accountId, walletId);
    return { address: getAddress(w.address), effectiveAt } as const;
  });
  if ("error" in result) return { ok: false, error: result.error };

  await sendPrimaryChangeNotice({ to: email, address: result.address, effectiveAt: result.effectiveAt });
  return { ok: true, wallets: await getLinkedWallets(accountId) };
}

/** Cancel a pending payout-wallet change. The wallet stays linked. */
export async function cancelPrimaryChange(params: {
  accountId: string;
  walletId: string;
}): Promise<PrimaryChangeResult> {
  const rows = await sql`
    UPDATE pooter.account_wallets SET promote_after = NULL
    WHERE id = ${params.walletId}
      AND account_id = ${params.accountId}
      AND promote_after IS NOT NULL
      AND promote_after > NOW()
    RETURNING id
  `;
  if (rows.length === 0) return { ok: false, error: "No pending change to cancel" };
  return { ok: true, wallets: await getLinkedWallets(params.accountId) };
}
