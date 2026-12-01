"use client";

// Trading panel for one Claim Ledger market: live price, wallet connection
// (Solana Wallet Standard — Solflare first, then Phantom), the devnet mUSDC
// faucet, buy YES / buy NO, and claiming after resolution.
// Devnet only, mock USDC. The pm-AMM SDK is loaded on first use.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Wallet } from "@wallet-standard/base";
import { explorerTxUrl } from "@/lib/pm-amm/config";
import { previewBuy } from "@/lib/pm-amm/price";
import type { ClaimMarketView } from "@/lib/pm-amm/service";
import type { WalletBalances } from "@/lib/pm-amm/browser-client";
import type { ConnectedWallet } from "@/lib/pm-amm/wallet-standard";
import { STATUS_LABEL, formatPercent, formatTimeLeft, shortAddress } from "./format";

type Side = "yes" | "no";
type Notice = { kind: "ok" | "error"; text: string; tx?: string | null };

const SLIPPAGE = 0.03; // minimum output is 3% under the preview
const POLL_MS = 15_000;

function friendlyError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/reject|denied|cancel/i.test(text)) return "The request was cancelled in the wallet.";
  if (/insufficient lamports|insufficient funds for (fee|rent)|Attempt to debit|may not be used to pay transaction fees/i.test(text)) {
    return "This wallet needs a little devnet SOL for network fees. Get some free at faucet.solana.com, then try again.";
  }
  if (/insufficient funds|0x1\b/i.test(text)) return "Not enough mUSDC. Use the faucet first.";
  if (/Slippage|InsufficientOutput/i.test(text)) return "The price moved before the trade landed. Try again.";
  if (/genesis hash|devnet/i.test(text)) return text;
  return `That did not go through. ${text.slice(0, 160)}`;
}

const btn =
  "border border-[var(--ink)] px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-[var(--ink)] transition-colors hover:bg-[var(--ink)] hover:text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-40";
const btnSolid =
  "border border-[var(--ink)] bg-[var(--ink)] px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-40";
const label =
  "font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]";

export function MarketTrade({ initial }: { initial: ClaimMarketView }) {
  const [view, setView] = useState(initial);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [side, setSide] = useState<Side>("yes");
  const [amount, setAmount] = useState("10");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const walletRef = useRef<ConnectedWallet | null>(null);
  walletRef.current = wallet;

  const { market, chain, status } = view;
  const marketPda = market.marketPda;

  // Live price: re-read the public API while the page is open.
  const refreshMarket = useCallback(async () => {
    try {
      const res = await fetch(`/api/ledger/markets/${view.claimId}`, { cache: "no-store" });
      if (res.ok) setView((await res.json()) as ClaimMarketView);
    } catch {
      /* keep the last known state */
    }
  }, [view.claimId]);

  const refreshBalances = useCallback(async () => {
    const current = walletRef.current;
    if (!current) return;
    try {
      const { readBalances } = await import("@/lib/pm-amm/browser-client");
      setBalances(await readBalances(current.publicKey, marketPda));
    } catch {
      /* balances are a convenience; trades still work */
    }
  }, [marketPda]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const poll = setInterval(() => {
      void refreshMarket();
      void refreshBalances();
    }, POLL_MS);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [refreshMarket, refreshBalances]);

  // Wallet discovery (wallets may register after load).
  useEffect(() => {
    let off = () => {};
    let cancelled = false;
    void import("@/lib/pm-amm/wallet-standard").then((ws) => {
      if (cancelled) return;
      const update = () => setWallets(ws.listSolanaWallets());
      update();
      off = ws.onWalletsChanged(update);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  useEffect(() => {
    void refreshBalances();
  }, [wallet, refreshBalances]);

  async function run(name: string, action: () => Promise<Notice>) {
    setBusy(name);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (error) {
      setNotice({ kind: "error", text: friendlyError(error) });
    } finally {
      setBusy(null);
      void refreshMarket();
      void refreshBalances();
    }
  }

  const connect = (w: Wallet) =>
    run("connect", async () => {
      const { connectWallet } = await import("@/lib/pm-amm/wallet-standard");
      const connected = await connectWallet(w);
      setWallet(connected);
      return { kind: "ok", text: `Connected ${connected.name}.` };
    });

  const disconnect = async () => {
    await wallet?.disconnect();
    setWallet(null);
    setBalances(null);
    setNotice(null);
  };

  const faucet = () =>
    run("faucet", async () => {
      const res = await fetch("/api/ledger/markets/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: wallet!.publicKey.toBase58() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        amount?: number;
        signature?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        return { kind: "error", text: data.error ?? "The faucet did not send funds." };
      }
      return {
        kind: "ok",
        text: `${data.amount ?? 1000} play-money mUSDC sent to your wallet.`,
        tx: data.signature,
      };
    });

  const usdc = Number(amount);
  const tradingOpen = status === "open" && (chain?.tradingOpen ?? true);
  const preview = useMemo(
    () => (chain && usdc > 0 ? previewBuy(chain, side, usdc) : null),
    [chain, side, usdc],
  );

  const buy = () =>
    run("buy", async () => {
      if (!wallet || !preview) throw new Error("Enter an amount first.");
      const { walletClient } = await import("@/lib/pm-amm/browser-client");
      const { PublicKey } = await import("@solana/web3.js");
      const client = await walletClient(wallet);
      const amountIn = Math.round(usdc * 1e6);
      const minOut = Math.floor(preview.tokensOut * (1 - SLIPPAGE) * 1e6);
      const signature = await client.send.swap(
        new PublicKey(marketPda),
        side === "yes" ? "usdcToYes" : "usdcToNo",
        amountIn,
        minOut,
      );
      return {
        kind: "ok",
        text: `Bought about ${preview.tokensOut.toFixed(2)} ${side.toUpperCase()} for ${usdc} mUSDC.`,
        tx: signature,
      };
    });

  const claim = () =>
    run("claim", async () => {
      if (!wallet) throw new Error("Connect a wallet first.");
      const { walletClient } = await import("@/lib/pm-amm/browser-client");
      const { PublicKey } = await import("@solana/web3.js");
      const client = await walletClient(wallet);
      const signature = await client.send.claimWinnings(new PublicKey(marketPda));
      return { kind: "ok", text: "Claimed. Winning tokens were paid 1 mUSDC each.", tx: signature };
    });

  const yesPrice = chain?.yesPrice ?? null;
  const resolved = status === "resolved-yes" || status === "resolved-no";
  const winningSide: Side | null = resolved ? (status === "resolved-yes" ? "yes" : "no") : null;
  const holdsTokens = Boolean(balances && (balances.yes > 0 || balances.no > 0));
  const winningBalance = balances && winningSide ? balances[winningSide] : 0;

  return (
    <section className="mt-8 border-2 border-[var(--rule)] p-5" aria-label="Market">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <p className={label}>Yes</p>
          <p className="font-headline text-4xl text-[var(--ink)]" data-testid="yes-price">
            {formatPercent(yesPrice)}
          </p>
        </div>
        <div>
          <p className={label}>No</p>
          <p className="font-headline text-4xl text-[var(--ink)]">
            {formatPercent(yesPrice === null ? null : 1 - yesPrice)}
          </p>
        </div>
      </div>
      <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-light)]" data-testid="market-status">
        {STATUS_LABEL[status]}
        {status === "open" && ` · ${formatTimeLeft(market.endTs, nowMs)} left`}
        {chain === null && " · live price unavailable"}
      </p>

      <div className="mt-5 border-t border-[var(--rule-light)] pt-4">
        {!wallet ? (
          <div>
            <p className={label}>Connect a Solana wallet (set it to devnet)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {wallets.map((w) => (
                <button
                  key={w.name}
                  type="button"
                  className={btn}
                  disabled={busy !== null}
                  onClick={() => void connect(w)}
                >
                  {w.name}
                </button>
              ))}
            </div>
            {wallets.length === 0 && (
              <p className="mt-2 font-body-serif text-sm text-[var(--ink-light)]">
                No Solana wallet found in this browser. Install{" "}
                <a
                  href="https://solflare.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-1 underline-offset-2"
                >
                  Solflare
                </a>{" "}
                or{" "}
                <a
                  href="https://phantom.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-1 underline-offset-2"
                >
                  Phantom
                </a>
                , then reload this page.
              </p>
            )}
          </div>
        ) : (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={label} data-testid="wallet-address">
                {wallet.name} · {shortAddress(wallet.publicKey.toBase58())}
              </p>
              <button
                type="button"
                className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)] underline decoration-1 underline-offset-2"
                onClick={() => void disconnect()}
              >
                Disconnect
              </button>
            </div>
            <p className="mt-2 font-body-serif text-sm text-[var(--ink-light)]" data-testid="balances">
              {balances
                ? `${balances.musdc.toFixed(2)} mUSDC · ${balances.yes.toFixed(2)} YES · ${balances.no.toFixed(2)} NO · ${balances.sol.toFixed(3)} devnet SOL`
                : "Reading balances…"}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" className={btn} disabled={busy !== null} onClick={() => void faucet()}>
                {busy === "faucet" ? "Sending…" : "Get 1,000 play-money mUSDC"}
              </button>
              {balances && balances.sol < 0.01 && (
                <span className="font-body-serif text-xs text-[var(--ink-light)]">
                  You also need a little devnet SOL for fees:{" "}
                  <a
                    href="https://faucet.solana.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-1 underline-offset-2"
                  >
                    faucet.solana.com
                  </a>
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {tradingOpen && (
        <form
          className="mt-5 border-t border-[var(--rule-light)] pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void buy();
          }}
        >
          <p className={label}>Buy</p>
          <div className="mt-2 grid grid-cols-2 gap-0">
            {(["yes", "no"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={side === s}
                onClick={() => setSide(s)}
                className={`${side === s ? btnSolid : btn} ${s === "no" ? "border-l-0" : ""}`}
              >
                {s === "yes" ? "Yes — rated true" : "No — anything else"}
              </button>
            ))}
          </div>
          <label className="mt-3 block">
            <span className={label}>Amount, mUSDC</span>
            <input
              type="number"
              inputMode="decimal"
              min="0.1"
              step="0.1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 w-full border border-[var(--rule)] bg-transparent px-3 py-2 font-mono text-base text-[var(--ink)]"
            />
          </label>
          <p className="mt-2 min-h-[2.5rem] font-body-serif text-sm text-[var(--ink-light)]" data-testid="preview">
            {preview
              ? `About ${preview.tokensOut.toFixed(2)} ${side.toUpperCase()} at ${preview.avgPrice.toFixed(2)} mUSDC each, 2% fee included. Each pays 1 mUSDC if ${side === "yes" ? "the verdict is TRUE" : "the verdict is anything other than TRUE"}.`
              : "Enter an amount to see what you would receive."}
          </p>
          <button
            type="submit"
            className={`${btnSolid} mt-2 w-full`}
            disabled={!wallet || !preview || busy !== null}
          >
            {busy === "buy"
              ? "Confirm in your wallet…"
              : wallet
                ? `Buy ${side.toUpperCase()}`
                : "Connect a wallet to trade"}
          </button>
        </form>
      )}

      {status === "awaiting-verdict" && (
        <p className="mt-5 border-t border-[var(--rule-light)] pt-4 font-body-serif text-sm text-[var(--ink-light)]">
          Trading has closed. This market resolves when the ledger publishes its
          reviewed verdict on the claim.
        </p>
      )}

      {resolved && (
        <div className="mt-5 border-t border-[var(--rule-light)] pt-4">
          <p className="font-body-serif text-sm text-[var(--ink-light)]">
            This market resolved {winningSide?.toUpperCase()}. Each{" "}
            {winningSide?.toUpperCase()} token pays 1 mUSDC.
            {wallet && balances && ` You hold ${winningBalance.toFixed(2)} winning tokens.`}
          </p>
          <button
            type="button"
            className={`${btnSolid} mt-3`}
            disabled={!wallet || !holdsTokens || busy !== null}
            onClick={() => void claim()}
          >
            {busy === "claim"
              ? "Confirm in your wallet…"
              : !wallet
                ? "Connect a wallet to claim"
                : holdsTokens
                  ? "Claim winnings"
                  : "Nothing to claim"}
          </button>
        </div>
      )}

      {notice && (
        <p
          role="status"
          data-testid="notice"
          className={`mt-4 border-l-2 pl-3 font-body-serif text-sm ${
            notice.kind === "error"
              ? "border-[var(--ink)] font-bold text-[var(--ink)]"
              : "border-[var(--rule-light)] text-[var(--ink-light)]"
          }`}
        >
          {notice.text}{" "}
          {notice.tx && (
            <a
              href={explorerTxUrl(notice.tx)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-1 underline-offset-2"
            >
              View transaction
            </a>
          )}
        </p>
      )}
    </section>
  );
}
