"use client";

import { useMemo } from "react";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { mainnet } from "viem/chains";
import { NOUNS_CONTRACT, NOUNS_TOKEN_ABI } from "@/lib/nouns-marketplace";
import { NounCard } from "./NounCard";
import type { NounMarketItem } from "@/lib/nouns-marketplace";

/**
 * Shows Nouns owned by the connected wallet.
 * Uses ERC721Enumerable: balanceOf → tokenOfOwnerByIndex for each index.
 */
export function YourNouns() {
  const { address, isConnected } = useAccount();

  // 1. Get balance (how many Nouns does this wallet own?)
  const { data: balanceData } = useReadContract({
    address: NOUNS_CONTRACT,
    abi: NOUNS_TOKEN_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: mainnet.id,
    query: { enabled: isConnected && !!address },
  });

  const balance = balanceData ? Number(balanceData) : 0;

  // 2. Build multicall to get tokenOfOwnerByIndex for each index
  const tokenCalls = useMemo(() => {
    if (!address || balance === 0) return [];
    return Array.from({ length: balance }, (_, i) => ({
      address: NOUNS_CONTRACT,
      abi: NOUNS_TOKEN_ABI,
      functionName: "tokenOfOwnerByIndex" as const,
      args: [address, BigInt(i)] as const,
      chainId: mainnet.id,
    }));
  }, [address, balance]);

  const { data: tokenResults } = useReadContracts({
    contracts: tokenCalls,
    query: { enabled: tokenCalls.length > 0 },
  });

  // 3. Convert to NounMarketItem[]
  const ownedNouns: NounMarketItem[] = useMemo(() => {
    if (!tokenResults || !address) return [];
    return tokenResults
      .filter((r) => r.status === "success" && r.result !== undefined)
      .map((r) => ({
        nounId: Number(r.result),
        owner: address,
        seed: null,
        traits: null,
        listedPriceEth: null,
        orderHash: null,
      }))
      .sort((a, b) => b.nounId - a.nounId);
  }, [tokenResults, address]);

  if (!isConnected || !address) return null;
  if (balance === 0 && balanceData !== undefined) return null;

  return (
    <div className="mb-8">
      <div className="mb-3 px-1">
        <h2 className="news-label text-[22px] leading-tight text-[var(--ink)]">
          Your Nouns
        </h2>
        <p className="mt-0.5 text-[12px] text-[var(--ink-faint)]">
          {balance > 0
            ? `${balance} Noun${balance !== 1 ? "s" : ""} in your wallet — click to list for sale`
            : "Loading..."}
        </p>
      </div>

      {ownedNouns.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {ownedNouns.map((item) => (
            <NounCard key={item.nounId} noun={item} />
          ))}
        </div>
      ) : balance > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: Math.min(balance, 5) }).map((_, i) => (
            <div key={i} className="card">
              <span aria-hidden className="skel block aspect-square w-full" />
              <div className="card-pad">
                <span aria-hidden className="skel block h-3.5 w-3/4 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
