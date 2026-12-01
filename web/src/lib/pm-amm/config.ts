// Claim Ledger markets — pm-AMM deployment constants and the devnet guard.
//
// The pm-AMM program has the SAME program id on devnet and mainnet, so the
// only thing keeping this code off mainnet is the RPC it talks to and the
// collateral mint it passes. Both are pinned here. The RPC may be overridden
// (a private devnet endpoint), but never to anything that is not devnet:
//   1. assertDevnetRpcUrl — a cheap check on the configured URL, and
//   2. assertDevnetGenesis — the authoritative check against the cluster's
//      genesis hash, made before anything is signed.
// Pure module: safe to import from client components and tests.

export const PM_AMM_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

/** Devnet mock USDC (6 decimals). Play money: no value. */
export const DEVNET_MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MUSDC_DECIMALS = 6;

export const DEVNET_RPC_URL = "https://api.devnet.solana.com";

/** Genesis hash of the Solana devnet cluster. */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Wallet-standard chain id used for every signing request. */
export const SOLANA_DEVNET_CHAIN = "solana:devnet";

/** Devnet mUSDC faucet run by the pm-AMM team (1,000 mUSDC per wallet per hour). */
export const DEVNET_FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

/** Program floor for a market's lifetime. */
export const MIN_MARKET_DURATION_SECS = 300;

export class NotDevnetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotDevnetError";
  }
}

const OTHER_CLUSTERS = /mainnet|testnet/i;

/**
 * Validate a configured RPC URL. Accepts the public devnet endpoint and
 * provider endpoints that name devnet in their hostname (for example
 * `devnet.helius-rpc.com`). Rejects everything else, including localhost:
 * an unlabelled endpoint could be a mainnet proxy.
 */
export function assertDevnetRpcUrl(raw: string | undefined | null): string {
  const value = (raw ?? "").trim() || DEVNET_RPC_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NotDevnetError("pm-AMM RPC URL is not a valid URL");
  }
  if (url.protocol !== "https:") {
    throw new NotDevnetError("pm-AMM RPC URL must be https");
  }
  const host = url.hostname.toLowerCase();
  if (OTHER_CLUSTERS.test(host) || !/(^|[.-])devnet([.-]|$)/.test(host)) {
    throw new NotDevnetError(
      `pm-AMM RPC host "${host}" is not a Solana devnet endpoint — Claim Ledger markets run on devnet only`,
    );
  }
  return url.toString().replace(/\/$/, "");
}

/** Authoritative cluster check: compare the RPC's genesis hash to devnet's. */
export function assertDevnetGenesis(genesisHash: string): void {
  if (genesisHash !== DEVNET_GENESIS_HASH) {
    throw new NotDevnetError(
      "pm-AMM RPC is not serving Solana devnet (genesis hash mismatch) — refusing to continue",
    );
  }
}

/** The RPC the site uses, validated. `PM_AMM_RPC_URL` is optional. */
export function configuredRpcUrl(): string {
  return assertDevnetRpcUrl(process.env.PM_AMM_RPC_URL);
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function explorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}
