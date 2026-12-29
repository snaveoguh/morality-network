import { NextResponse } from "next/server";
import {
  getOperatorAuthState,
} from "@/lib/operator-auth";
import { getMoHolderAccessState } from "@/lib/holder-access";
import { getTraderPerformanceByRunner, redactedConfigSummary } from "@/lib/trading/engine";
import { isWorkerTraderRuntime } from "@/lib/runtime-mode";
import { getIndexerBackendUrl } from "@/lib/server/indexer-backend";
import { fetchPersistedTraderState } from "@/lib/server/runtime-backend";
import { getParallelBaseConfig, getTraderConfig } from "@/lib/trading/config";
import { fetchVaultRailOverview } from "@/lib/trading/vault-rail";
import { fetchVaultOverview } from "@/lib/vault";
import { OPERATOR_VARYING_HEADERS, restrictedMetricsBody } from "@/lib/trading/account-visibility";
import { isAddress, type Address } from "viem";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function fetchVaultRails(options: {
  account?: Address | null;
  includeAccount: boolean;
}) {
  try {
    const primary = getTraderConfig();
    const parallel = getParallelBaseConfig();
    const runners = [
      { runnerId: "primary", label: "primary", config: primary },
      ...(parallel ? [{ runnerId: "base-parallel", label: "base-parallel", config: parallel }] : []),
    ];

    const rails = await Promise.all(
      runners
        .filter((runner) => runner.config.vaultRail?.enabled)
        .map((runner) =>
          fetchVaultRailOverview(runner.config, {
            runnerId: runner.runnerId,
            label: runner.label,
            executionVenue: runner.config.executionVenue,
            account: options.includeAccount ? options.account ?? null : null,
            includeAccount: options.includeAccount,
          }).catch(() => null)
        )
    );

    return rails.filter((rail): rail is NonNullable<typeof rail> => rail !== null);
  } catch {
    return [];
  }
}

/** Operator only (Hugo, 2026-12-29); see restrictedMetricsBody for everyone else. */
export async function GET(request: Request) {
  try {
    const authState = await getOperatorAuthState(request);
    if (!authState.authorized) {
      return NextResponse.json(restrictedMetricsBody(authState), {
        headers: OPERATOR_VARYING_HEADERS,
      });
    }

    const { searchParams } = new URL(request.url);
    const accountParam = searchParams.get("account");
    const account =
      accountParam && isAddress(accountParam)
        ? (accountParam as Address)
        : null;
    const holderAccess = await getMoHolderAccessState(request);
    const accountMatched =
      Boolean(account) &&
      Boolean(holderAccess.sessionAddress) &&
      account!.toLowerCase() === holderAccess.sessionAddress!.toLowerCase();

    if (isWorkerTraderRuntime()) {
      const backendUrl = getIndexerBackendUrl();
      if (!backendUrl) {
        return NextResponse.json(
          { error: "TRADER_EXECUTION_MODE=worker requires INDEXER_BACKEND_URL" },
          { status: 503 }
        );
      }

      const [state, vault, vaultRails] = await Promise.all([
        fetchPersistedTraderState(),
        fetchVaultOverview({
          limit: 50,
          account,
          includeFunders: true,
          includeAccount: true,
        }),
        fetchVaultRails({
          account,
          includeAccount: true,
        }),
      ]);

      return NextResponse.json(
        {
          performance: state.performance,
          parallel: state.parallelPerformance,
          vaultRails,
          vault,
          config: state.config,
          updatedAt: state.updatedAt,
          backend: "indexer",
          access: {
            operator: authState.authorized,
            holder: holderAccess.holder,
            fullAccess: holderAccess.fullAccess,
            via: authState.via,
            accountMatched,
          },
        },
        {
          headers: OPERATOR_VARYING_HEADERS,
        }
      );
    }

    const [performanceByRunner, vault, vaultRails] = await Promise.all([
      getTraderPerformanceByRunner(),
      fetchVaultOverview({
        limit: 50,
        account,
        includeFunders: true,
        includeAccount: true,
      }),
      fetchVaultRails({
        account,
        includeAccount: true,
      }),
    ]);

    return NextResponse.json(
      {
        performance: performanceByRunner.primary,
        parallel: performanceByRunner.parallel,
        vaultRails,
        vault,
        config: redactedConfigSummary(),
        access: {
          operator: authState.authorized,
          holder: holderAccess.holder,
          fullAccess: holderAccess.fullAccess,
          via: authState.via,
          accountMatched,
        },
      },
      {
        headers: OPERATOR_VARYING_HEADERS,
      }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "metrics failed",
      },
      { status: 500 }
    );
  }
}
