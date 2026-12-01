import "server-only";

// Claim Ledger markets — pm-AMM client factory (server side).
//
// Every client is built from the pinned devnet constants in ./config and
// checked against the cluster's genesis hash before it is handed out, so a
// misconfigured RPC fails loudly instead of signing on another cluster.
//
// The market authority key is read only from PM_AMM_AUTHORITY_KEY (base58
// secret key). It is never logged, returned or written anywhere.

import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  DEVNET_MUSDC_MINT,
  PM_AMM_PROGRAM_ID,
  assertDevnetGenesis,
  configuredRpcUrl,
} from "./config";

const PROGRAM = new PublicKey(PM_AMM_PROGRAM_ID);
const MUSDC = new PublicKey(DEVNET_MUSDC_MINT);

let verified: Promise<Connection> | null = null;

/** A devnet connection, verified once per process by genesis hash. */
export function getDevnetConnection(): Promise<Connection> {
  if (!verified) {
    verified = (async () => {
      const connection = new Connection(configuredRpcUrl(), "confirmed");
      assertDevnetGenesis(await connection.getGenesisHash());
      return connection;
    })().catch((error) => {
      verified = null; // allow a retry after a transient RPC failure
      throw error;
    });
  }
  return verified;
}

/** Read-only client: account reads and instruction building, no signing. */
export async function getReadClient(): Promise<PmAmmClient> {
  return PmAmmClient.readOnly(await getDevnetConnection(), PROGRAM, MUSDC);
}

export function isAuthorityConfigured(): boolean {
  return Boolean(process.env.PM_AMM_AUTHORITY_KEY?.trim());
}

/** Parse a base58 secret key. Errors never include the key material. */
export function keypairFromBase58(secret: string): Keypair {
  let bytes: Uint8Array;
  try {
    bytes = bs58.decode(secret.trim());
  } catch {
    throw new Error("PM_AMM_AUTHORITY_KEY is not valid base58");
  }
  if (bytes.length !== 64) {
    throw new Error("PM_AMM_AUTHORITY_KEY must be a 64-byte base58 secret key");
  }
  return Keypair.fromSecretKey(bytes);
}

function loadAuthority(): Keypair {
  const secret = process.env.PM_AMM_AUTHORITY_KEY?.trim();
  if (!secret) throw new Error("PM_AMM_AUTHORITY_KEY is not set");
  return keypairFromBase58(secret);
}

/** Minimal Anchor wallet over a Keypair (Anchor's own Wallet is Node-only). */
function keypairWallet(payer: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([payer]);
    else tx.partialSign(payer);
    return tx;
  };
  return {
    publicKey: payer.publicKey,
    payer,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) =>
      sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(
      txs: T[],
    ) => txs.map(sign),
  };
}

/** Signing client for an explicit keypair (used by the devnet proof script). */
export async function getSigningClient(payer: Keypair): Promise<PmAmmClient> {
  const connection = await getDevnetConnection();
  const provider = new AnchorProvider(connection, keypairWallet(payer), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PROGRAM, MUSDC);
}

/** Signing client for the market authority (PM_AMM_AUTHORITY_KEY). */
export async function getAuthorityClient(): Promise<PmAmmClient> {
  return getSigningClient(loadAuthority());
}
