"use client";

import { useAccount } from "wagmi";
import type { Address } from "viem";
import { useFulfillOrder } from "@/hooks/useSeaport";

interface BuyButtonProps {
  orderHash: string;
  priceEth: string;
}

export function BuyButton({ orderHash, priceEth }: BuyButtonProps) {
  const { address } = useAccount();
  const { buy, status, error, reset } = useFulfillOrder(orderHash);

  if (!address) return null;

  if (status === "success") {
    return (
      <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink)]">
        Purchased
      </span>
    );
  }

  const isPending = status === "switching" || status === "confirming" || status === "signing";

  return (
    <span className="inline-flex flex-col">
      <button
        onClick={buy}
        disabled={isPending}
        className="bg-[var(--ink)] px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--paper)] transition-colors hover:bg-[var(--paper)] hover:text-[var(--ink)] disabled:opacity-50 rounded-full"
      >
        {status === "switching"
          ? "Switch Chain..."
          : status === "confirming"
            ? "Loading Order..."
            : status === "signing"
              ? "Sign Tx..."
              : `Buy ${parseFloat(priceEth).toFixed(4)} ETH`}
      </button>
      {status === "error" && error && (
        <button
          onClick={reset}
          className="mt-0.5 font-mono text-[7px] text-[var(--accent-red)] hover:underline"
        >
          {error.slice(0, 60)} — retry?
        </button>
      )}
    </span>
  );
}
