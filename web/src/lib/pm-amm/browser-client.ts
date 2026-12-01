// Browser-side pm-AMM client for a connected wallet. Pinned to the public
// devnet RPC and the devnet mock-USDC mint, and checked by genesis hash
// before the first trade — the same guard the server uses.
// Client-only module (no secrets here; users sign with their own wallet).

import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  DEVNET_MUSDC_MINT,
  DEVNET_RPC_URL,
  PM_AMM_PROGRAM_ID,
  assertDevnetGenesis,
} from "./config";
import type { ConnectedWallet } from "./wallet-standard";

const PROGRAM = new PublicKey(PM_AMM_PROGRAM_ID);
const MUSDC = new PublicKey(DEVNET_MUSDC_MINT);

let connection: Promise<Connection> | null = null;

export function devnetConnection(): Promise<Connection> {
  if (!connection) {
    connection = (async () => {
      const conn = new Connection(DEVNET_RPC_URL, "confirmed");
      assertDevnetGenesis(await conn.getGenesisHash());
      return conn;
    })().catch((error) => {
      connection = null;
      throw error;
    });
  }
  return connection;
}

export async function walletClient(wallet: ConnectedWallet): Promise<PmAmmClient> {
  const conn = await devnetConnection();
  const provider = new AnchorProvider(conn, wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PROGRAM, MUSDC);
}

export interface WalletBalances {
  sol: number;
  musdc: number;
  yes: number;
  no: number;
}

async function tokenBalance(conn: Connection, mint: PublicKey, owner: PublicKey): Promise<number> {
  try {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    const balance = await conn.getTokenAccountBalance(ata);
    return balance.value.uiAmount ?? 0;
  } catch {
    return 0; // no token account yet
  }
}

export async function readBalances(owner: PublicKey, marketPda: string): Promise<WalletBalances> {
  const conn = await devnetConnection();
  const reader = PmAmmClient.readOnly(conn, PROGRAM, MUSDC);
  const market = new PublicKey(marketPda);
  const [lamports, musdc, yes, no] = await Promise.all([
    conn.getBalance(owner),
    tokenBalance(conn, MUSDC, owner),
    tokenBalance(conn, reader.yesMint(market), owner),
    tokenBalance(conn, reader.noMint(market), owner),
  ]);
  return { sol: lamports / 1e9, musdc, yes, no };
}
