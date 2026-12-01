// Solana Wallet Standard — discovery and a signing adapter for the browser.
//
// Wallets announce themselves through the Wallet Standard; we list the ones
// that can sign Solana transactions, Solflare first, then Phantom, then the
// rest. Transactions are signed by the wallet and sent by OUR devnet
// connection, so the wallet's own network setting cannot route a trade to
// another cluster (a devnet blockhash is not valid anywhere else).
// Client-only module.

import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { SOLANA_DEVNET_CHAIN } from "./config";

const CONNECT = "standard:connect";
const DISCONNECT = "standard:disconnect";
const SIGN_TRANSACTION = "solana:signTransaction";

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }>;
}
interface DisconnectFeature {
  disconnect(): Promise<void>;
}
interface SignTransactionFeature {
  signTransaction(
    ...inputs: Array<{ account: WalletAccount; transaction: Uint8Array; chain?: string }>
  ): Promise<ReadonlyArray<{ signedTransaction: Uint8Array }>>;
}

function feature<T>(wallet: Wallet, name: string): T | undefined {
  return (wallet.features as Record<string, unknown>)[name] as T | undefined;
}

/** Solflare first, Phantom second, everything else alphabetically. */
export function walletRank(name: string): number {
  const n = name.toLowerCase();
  if (n.includes("solflare")) return 0;
  if (n.includes("phantom")) return 1;
  return 2;
}

export function sortWallets<T extends { name: string }>(wallets: readonly T[]): T[] {
  return [...wallets].sort(
    (a, b) => walletRank(a.name) - walletRank(b.name) || a.name.localeCompare(b.name),
  );
}

function canSignSolana(wallet: Wallet): boolean {
  return (
    wallet.chains.some((c) => c.startsWith("solana:")) &&
    Boolean(feature(wallet, CONNECT)) &&
    Boolean(feature(wallet, SIGN_TRANSACTION))
  );
}

export function listSolanaWallets(): Wallet[] {
  return sortWallets(getWallets().get().filter(canSignSolana));
}

/** Subscribe to wallets registering after page load. Returns an unsubscribe. */
export function onWalletsChanged(listener: () => void): () => void {
  const api = getWallets();
  const offRegister = api.on("register", listener);
  const offUnregister = api.on("unregister", listener);
  return () => {
    offRegister();
    offUnregister();
  };
}

export interface ConnectedWallet {
  name: string;
  icon: string;
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
  disconnect(): Promise<void>;
}

export async function connectWallet(wallet: Wallet): Promise<ConnectedWallet> {
  const connect = feature<ConnectFeature>(wallet, CONNECT);
  const signer = feature<SignTransactionFeature>(wallet, SIGN_TRANSACTION);
  if (!connect || !signer) throw new Error(`${wallet.name} cannot sign Solana transactions`);

  const { accounts } = await connect.connect();
  const account =
    accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
  if (!account) throw new Error("The wallet did not share an account");

  const publicKey = new PublicKey(account.address);
  // Name the chain when the account supports it; older builds omit devnet
  // from the list but still sign.
  const chain = account.chains.includes(SOLANA_DEVNET_CHAIN as `${string}:${string}`)
    ? SOLANA_DEVNET_CHAIN
    : undefined;

  async function signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    const versioned = tx instanceof VersionedTransaction;
    const bytes = versioned
      ? tx.serialize()
      : tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    const [result] = await signer!.signTransaction({
      account,
      transaction: new Uint8Array(bytes),
      ...(chain ? { chain } : {}),
    });
    if (!result) throw new Error("The wallet returned no signature");
    return (
      versioned
        ? VersionedTransaction.deserialize(result.signedTransaction)
        : Transaction.from(result.signedTransaction)
    ) as T;
  }

  return {
    name: wallet.name,
    icon: wallet.icon,
    publicKey,
    signTransaction,
    async signAllTransactions(txs) {
      const out = [];
      for (const tx of txs) out.push(await signTransaction(tx));
      return out;
    },
    async disconnect() {
      await feature<DisconnectFeature>(wallet, DISCONNECT)?.disconnect().catch(() => {});
    },
  };
}
