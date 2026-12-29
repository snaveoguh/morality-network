"use client";

import { useCallback, useEffect, useState } from "react";
import { ReviewerSignIn, type SignInCopy } from "@/components/ledger/ReviewerSignIn";
import { AgentMarketDashboard, MarketsHeroSkeleton } from "@/components/markets/AgentMarketDashboard";
import { HyperstructurePanel } from "@/components/markets/HyperstructurePanel";

type Access =
  | { state: "loading" | "operator" | "error" }
  | { state: "signin" | "forbidden"; address: string | null };

const SIGN_IN_COPY: SignInCopy = {
  eyebrow: "Operator access",
  title: "Sign in to see the trading account.",
  forbiddenTitle: "This wallet is not on the operator list.",
  body: "This page is for the site operator. Sign in with the operator wallet. Signing costs nothing and moves no money.",
  statement: "Sign in to pooter world as the site operator.",
  fallbackName: "operator",
};

/**
 * Chooses between the sign-in prompt and the dashboard. This is only the
 * display choice: the figures are withheld by the API, not by this component.
 */
export function OperatorTradingView() {
  const [access, setAccess] = useState<Access>({ state: "loading" });

  const check = useCallback(async () => {
    try {
      const res = await fetch("/api/operator/session", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { operator: boolean; address: string | null };
      if (body.operator) setAccess({ state: "operator" });
      else setAccess({ state: body.address ? "forbidden" : "signin", address: body.address });
    } catch {
      setAccess({ state: "error" });
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  if (access.state === "loading") return <MarketsHeroSkeleton />;
  if (access.state === "error") {
    return (
      <div className="card card-pad">
        <p className="text-sm text-[var(--ink)]">Could not check your access. Reload the page to try again.</p>
      </div>
    );
  }
  if (access.state !== "operator") {
    return (
      <ReviewerSignIn
        reason={access.state === "forbidden" ? "forbidden" : "signin"}
        sessionAddress={"address" in access ? access.address : null}
        onSignedIn={check}
        copy={SIGN_IN_COPY}
      />
    );
  }
  return (
    <>
      <AgentMarketDashboard onAccessLost={check} />
      <section className="card card-pad">
        <HyperstructurePanel showTrading />
      </section>
    </>
  );
}
