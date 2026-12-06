import "server-only";

import { after } from "next/server";
import {
  AI_MODEL_POLICY,
  analystHandlesTask,
  getAnalystBaseUrl,
  getConfiguredProvidersForTask,
  type AIModelTask,
  type AIProviderId,
} from "./ai-models";
import {
  getAIProviderBudgetState,
  recordAIUsage,
} from "./server/ai-telemetry";
import {
  budgetFailsOpen,
  estimateAIInvocationCostMicrousd,
  hasBudgetConfigured,
} from "./ai-budget";

export interface AITextRequest {
  task: AIModelTask;
  system?: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
  /** Max provider attempts before giving up (default: all configured). */
  maxAttempts?: number;
  /** Anthropic only: let the model run up to `maxUses` web searches. Other providers ignore it. */
  webSearch?: { maxUses: number };
  /** Anthropic only, current models only: thinking/effort level. */
  effort?: "low" | "medium" | "high";
  /**
   * The caller keeps its own persistent spend cap for this request and has
   * checked it. The shared meter is still respected when it answers, but an
   * unreachable meter no longer blocks paid providers for this request.
   */
  callerEnforcesBudget?: boolean;
}

export interface AIWebRef {
  url: string;
  title: string;
}

export interface AITextResult {
  provider: AIProviderId;
  model: string;
  text: string;
  /** Estimated cost of the call in USD millionths (0 for the free hub). */
  costMicrousd?: number;
  /** Present when the web search tool was offered (Anthropic). */
  web?: {
    searches: number;
    /** Every result the searches returned. */
    results: AIWebRef[];
    /** Results the model cited inline. */
    citations: AIWebRef[];
  };
}

interface AIUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

interface AIProviderResult extends AITextResult {
  usage: AIUsageMetrics;
  meta?: Record<string, unknown>;
}

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

function getProviderModel(task: AIModelTask, provider: AIProviderId): string {
  return AI_MODEL_POLICY[task].models[provider];
}

type OpenAICompatibleProvider = "openai" | "venice" | "ollama" | "analyst";

function getOpenAICompatibleBaseUrl(provider: OpenAICompatibleProvider, task: AIModelTask): string {
  if (provider === "analyst") {
    const url = getAnalystBaseUrl(task);
    if (!url) throw new Error(`analyst has no endpoint for task "${task}"`);
    return url;
  }
  if (provider === "openai") {
    return (readEnv("OPENAI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, "");
  }
  if (provider === "venice") {
    return (readEnv("VENICE_BASE_URL") || "https://api.venice.ai/api/v1").replace(/\/$/, "");
  }
  return (readEnv("OLLAMA_BASE_URL") || "http://127.0.0.1:11434/v1").replace(/\/$/, "");
}

function getProviderApiKey(provider: OpenAICompatibleProvider): string | null {
  if (provider === "analyst") return readEnv("ANALYST_API_KEY");
  if (provider === "openai") return readEnv("OPENAI_API_KEY");
  if (provider === "venice") return readEnv("VENICE_API_KEY");
  return readEnv("OLLAMA_API_KEY");
}

function coerceMessageContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (!entry || typeof entry !== "object") return "";
        const block = entry as Record<string, unknown>;
        if (typeof block.text === "string") return block.text;
        return "";
      })
      .filter((entry) => entry.length > 0)
      .join("\n\n");
  }
  return "";
}

/**
 * Current Claude models (Haiku 5.5, Sonnet 5.x, Opus 4.7+, Fable, Mythos)
 * reject sampling parameters and take `output_config.effort` and the newer
 * web search tool; older ones (Haiku 4.5, Sonnet 4.6) are the reverse.
 */
export function isCurrentClaudeModel(model: string): boolean {
  return /haiku-5|sonnet-5|opus-4-[78]|opus-5|fable|mythos/i.test(model);
}

interface AnthropicBlock {
  type?: string;
  text?: string;
  citations?: Array<{ type?: string; url?: string; title?: string | null }> | null;
  content?: unknown;
  [key: string]: unknown;
}

interface AnthropicPayload {
  id?: string;
  content?: AnthropicBlock[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    server_tool_use?: { web_search_requests?: number } | null;
  };
  stop_reason?: string | null;
}

function pushWebRef(list: AIWebRef[], url: unknown, title: unknown): void {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
  if (list.some((ref) => ref.url === url)) return;
  list.push({ url, title: typeof title === "string" ? title : "" });
}

/** Web results and inline citations from a Messages API reply. Exported for tests. */
export function extractAnthropicWeb(content: AnthropicBlock[]): { results: AIWebRef[]; citations: AIWebRef[] } {
  const results: AIWebRef[] = [];
  const citations: AIWebRef[] = [];
  for (const block of content) {
    // A failed search returns an error object here, not a list.
    if (block?.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content as Array<{ type?: string; url?: string; title?: string }>) {
        if (r?.type === "web_search_result") pushWebRef(results, r.url, r.title);
      }
    }
    if (block?.type === "text" && Array.isArray(block.citations)) {
      for (const c of block.citations) {
        if (c?.type === "web_search_result_location") pushWebRef(citations, c.url, c.title);
      }
    }
  }
  return { results, citations };
}

async function generateAnthropicText(
  task: AIModelTask,
  request: AITextRequest,
): Promise<AIProviderResult> {
  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY is not configured");
  }

  const model = getProviderModel(task, "anthropic");
  const current = isCurrentClaudeModel(model);
  const webSearch = request.webSearch && request.webSearch.maxUses > 0 ? request.webSearch : null;
  const deadline = Date.now() + (request.timeoutMs ?? 120_000); // long-form tasks need > 30s non-streaming

  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [
    { role: "user", content: request.user },
  ];
  const content: AnthropicBlock[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreation = 0;
  let cacheRead = 0;
  let searches = 0;
  let payload: AnthropicPayload = {};

  // A server tool turn can come back as `pause_turn`; send it back to let
  // the model finish. Two continuations at most.
  for (let round = 0; round < 3; round++) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: request.maxTokens,
        ...(current ? {} : { temperature: request.temperature ?? 0 }),
        ...(current && request.effort ? { output_config: { effort: request.effort } } : {}),
        system: request.system,
        messages,
        ...(webSearch
          ? {
              tools: [
                {
                  type: current ? "web_search_20260318" : "web_search_20250305",
                  name: "web_search",
                  max_uses: webSearch.maxUses,
                },
              ],
            }
          : {}),
      }),
      signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`anthropic ${response.status}${body ? `: ${body.slice(0, 240)}` : ""}`);
    }

    payload = (await response.json()) as AnthropicPayload;
    const blocks = Array.isArray(payload.content) ? payload.content : [];
    content.push(...blocks);
    inputTokens += Math.max(0, Number(payload.usage?.input_tokens ?? 0));
    outputTokens += Math.max(0, Number(payload.usage?.output_tokens ?? 0));
    cacheCreation += payload.usage?.cache_creation_input_tokens ?? 0;
    cacheRead += payload.usage?.cache_read_input_tokens ?? 0;
    searches += Math.max(0, Number(payload.usage?.server_tool_use?.web_search_requests ?? 0));

    if (payload.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: blocks });
  }

  if (payload.stop_reason === "refusal") {
    throw new Error("anthropic declined the request (refusal)");
  }

  // With web search the reply is split into text blocks around citations;
  // join them as written so a JSON reply stays whole.
  const text = content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text || "")
    .join(webSearch ? "" : "\n\n")
    .trim();

  if (!text) {
    throw new Error("anthropic returned no text");
  }

  return {
    provider: "anthropic",
    model,
    text,
    ...(webSearch ? { web: { searches, ...extractAnthropicWeb(content) } } : {}),
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: Math.max(0, inputTokens + outputTokens),
    },
    meta: {
      responseId: payload.id ?? null,
      stopReason: payload.stop_reason ?? null,
      cacheCreationInputTokens: cacheCreation,
      cacheReadInputTokens: cacheRead,
      webSearchRequests: searches,
    },
  };
}

async function generateOpenAICompatibleText(
  provider: OpenAICompatibleProvider,
  task: AIModelTask,
  request: AITextRequest,
): Promise<AIProviderResult> {
  const model = getProviderModel(task, provider);
  const apiKey = getProviderApiKey(provider);
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(`${getOpenAICompatibleBaseUrl(provider, task)}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      max_tokens: request.maxTokens,
      temperature: request.temperature ?? 0,
      stream: false,
      messages: [
        ...(request.system ? [{ role: "system", content: request.system }] : []),
        { role: "user", content: request.user },
      ],
    }),
    signal: AbortSignal.timeout(request.timeoutMs ?? 120_000), // long-form tasks need > 30s non-streaming
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`${provider} ${response.status}${body ? `: ${body.slice(0, 240)}` : ""}`);
  }

  const payload = (await response.json()) as {
    id?: string;
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      prompt_eval_count?: number;
      eval_count?: number;
    };
  };

  let text = coerceMessageContent(payload.choices?.[0]?.message?.content).trim();
  // Open-weight reasoning models (Qwen3, DeepSeek) may emit <think> blocks.
  if (provider === "analyst") {
    text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }
  if (!text) {
    throw new Error(`${provider} returned no text`);
  }

  const inputTokens = Math.max(
    0,
    Number(payload.usage?.prompt_tokens ?? payload.usage?.prompt_eval_count ?? 0),
  );
  const outputTokens = Math.max(
    0,
    Number(payload.usage?.completion_tokens ?? payload.usage?.eval_count ?? 0),
  );
  const totalTokens = Math.max(
    0,
    Number(payload.usage?.total_tokens ?? inputTokens + outputTokens),
  );

  return {
    provider,
    model,
    text,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens,
    },
    meta: {
      responseId: payload.id ?? null,
    },
  };
}

function recordAIUsageSafely(input: Parameters<typeof recordAIUsage>[0]): void {
  const persist = () => {
    recordAIUsage(input).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[ai-provider] failed to persist AI usage: ${message}`);
    });
  };
  // Next's after() defers the write past the response, but it throws
  // outside a request scope — i.e. in the trader worker. Until 2026-09-15
  // that throw fired on the SUCCESS path too, so every worker LLM call was
  // billed, then discarded as a "failure", and never reached the meter.
  try {
    after(persist);
  } catch {
    persist();
  }
}

// ─── Agent Hub (Groq free tier via centralized proxy) ────────────────────────

async function tryAgentHub(request: AITextRequest): Promise<AITextResult | null> {
  const hubUrl = readEnv("AGENT_HUB_URL");
  if (!hubUrl) return null;

  const hubSecret = readEnv("AGENT_HUB_SECRET");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (hubSecret) headers.authorization = `Bearer ${hubSecret}`;

  try {
    const response = await fetch(`${hubUrl.replace(/\/$/, "")}/v1/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        system: request.system,
        user: request.user,
        maxTokens: request.maxTokens,
        temperature: request.temperature ?? 0,
        task: request.task,
      }),
      signal: AbortSignal.timeout(request.timeoutMs ?? 60_000),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.warn(`[ai-provider] hub ${response.status}: ${body.slice(0, 200)}`);
      return null;
    }

    const payload = (await response.json()) as {
      text?: string;
      model?: string;
      provider?: string;
      usage?: { totalTokens?: number };
    };

    let text = typeof payload.text === "string" ? payload.text.trim() : "";
    // Strip <think> tags from reasoning models (Qwen, DeepSeek)
    text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!text) {
      // Reasoning models can spend the whole maxTokens thinking and return
      // nothing; say so instead of falling through silently.
      console.warn(`[ai-provider] hub returned no text for ${request.task} (${payload.provider}/${payload.model}, maxTokens ${request.maxTokens})`);
      return null;
    }

    console.log(`[ai-provider] hub success for ${request.task} (${payload.provider}/${payload.model})`);
    // Stamp the provider the hub actually used so the inference meter prices
    // it (AI_PRICE_ANTHROPIC_* etc.). Everything was recorded as "ollama"
    // (priced at $0), which made hub-routed Claude calls free on /markets.
    // Providers outside our id union (groq, together…) stay "ollama" = free tier.
    const hubProvider = (payload.provider ?? "").toLowerCase();
    const KNOWN: ReadonlyArray<AIProviderId> = ["anthropic", "openai", "venice", "ollama"];
    const provider = (KNOWN as ReadonlyArray<string>).includes(hubProvider)
      ? (hubProvider as AIProviderId)
      : ("ollama" as AIProviderId);
    return {
      provider,
      model: payload.model ?? "hub",
      text,
    };
  } catch (err) {
    console.warn(`[ai-provider] hub failed: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/* ── Per-provider failure cooldown ───────────────────────────────────────
 * A provider that has just thrown 3 times in a row (bad key, retired model
 * id, outage) is skipped for a while instead of being retried on every
 * single call. Budget refusals are not failures and do not count. */
const PROVIDER_COOLDOWN_AFTER = Number(process.env.AI_PROVIDER_COOLDOWN_AFTER ?? 3);
const PROVIDER_COOLDOWN_MS = Number(process.env.AI_PROVIDER_COOLDOWN_MS ?? 10 * 60 * 1000);
const providerHealth = new Map<AIProviderId, { consecutiveFailures: number; coolingUntil: number }>();

function providerCoolingDown(provider: AIProviderId): number {
  const h = providerHealth.get(provider);
  if (!h) return 0;
  return h.coolingUntil > Date.now() ? h.coolingUntil - Date.now() : 0;
}

function noteProviderFailure(provider: AIProviderId): void {
  const h = providerHealth.get(provider) ?? { consecutiveFailures: 0, coolingUntil: 0 };
  h.consecutiveFailures += 1;
  if (h.consecutiveFailures >= PROVIDER_COOLDOWN_AFTER) {
    h.coolingUntil = Date.now() + PROVIDER_COOLDOWN_MS;
    console.warn(`[ai-provider] ${provider} failed ${h.consecutiveFailures}x in a row — cooling down ${Math.round(PROVIDER_COOLDOWN_MS / 60000)}m`);
  }
  providerHealth.set(provider, h);
}

function noteProviderSuccess(provider: AIProviderId): void {
  providerHealth.set(provider, { consecutiveFailures: 0, coolingUntil: 0 });
}

export async function generateTextForTask(request: AITextRequest): Promise<AITextResult> {
  // Try Agent Hub first (free Groq tier) — unless one of our own analysts
  // is enabled for this task, in which case the analyst goes first and the
  // hub would only shadow it.
  // Some tasks (briefChat) put a paid provider first and try the hub only
  // after it fails.
  const deferHub = AI_MODEL_POLICY[request.task].deferHub === true;
  let hubTried = false;
  if (!analystHandlesTask(request.task) && !deferHub) {
    hubTried = true;
    const hubResult = await tryAgentHub(request);
    if (hubResult) return hubResult;
  }

  const providers = getConfiguredProvidersForTask(request.task);
  if (providers.length === 0) {
    throw new Error(`No AI providers configured for task "${request.task}"`);
  }

  const maxAttempts = request.maxAttempts ?? providers.length;
  let lastError: Error | null = null;
  for (const [index, provider] of providers.entries()) {
    if (index >= maxAttempts) break;
    // The analyst went first and failed: the free hub comes before any paid
    // provider, exactly as it would have without the analyst.
    if (provider !== "analyst" && !hubTried && !(deferHub && index === 0)) {
      hubTried = true;
      const hubResult = await tryAgentHub(request);
      if (hubResult) return hubResult;
    }
    const coolingMs = providerCoolingDown(provider);
    if (coolingMs > 0) {
      lastError = lastError ?? new Error(`${provider} cooling down after repeated failures`);
      console.warn(`[ai-provider] ${provider} skipped for ${request.task}: cooling down ${Math.round(coolingMs / 1000)}s`);
      continue;
    }
    const budgetState = await getAIProviderBudgetState(provider, request.task).catch((error) => {
      console.warn(
        `[ai-provider] budget check failed for ${provider}/${request.task}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    });

    // Fail closed: a paid provider with a configured cap is not called while
    // the meter cannot answer. Until 2026-09-19 an unreachable indexer meant
    // "no budget state" meant "allowed", i.e. the cap silently vanished.
    // Analysts count as paid: serverless endpoints bill per token.
    const PAID: ReadonlyArray<AIProviderId> = ["anthropic", "openai", "analyst"];
    if (
      budgetState === null &&
      PAID.includes(provider) &&
      hasBudgetConfigured(provider, request.task) &&
      !budgetFailsOpen() &&
      !request.callerEnforcesBudget
    ) {
      lastError = new Error(`${provider} skipped: budget meter unavailable (set AI_BUDGET_FAIL_OPEN=true to override)`);
      console.warn(`[ai-provider] ${lastError.message}`);
      continue;
    }

    if (budgetState && !budgetState.allowed) {
      const model = getProviderModel(request.task, provider);
      const reason = budgetState.providerExceeded
        ? `${provider} budget exhausted for ${budgetState.windowHours}h window`
        : budgetState.taskExceeded
          ? `${request.task} budget exhausted for ${budgetState.windowHours}h window`
          : `global AI budget exhausted for ${budgetState.windowHours}h window`;
      recordAIUsageSafely({
        task: request.task,
        provider,
        model,
        status: "budget-blocked",
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: 0,
        estimatedCostMicrousd: 0,
        error: reason,
        meta: {
          attempt: index + 1,
          totalProviders: providers.length,
          maxTokens: request.maxTokens,
          temperature: request.temperature ?? 0,
          budgetState,
        },
      });
      lastError = new Error(reason);
      console.warn(`[ai-provider] ${provider} skipped for ${request.task}: ${reason}`);
      continue;
    }

    const startedAt = Date.now();
    try {
      let result: AIProviderResult;
      if (provider === "anthropic") {
        result = await generateAnthropicText(request.task, request);
      } else {
        result = await generateOpenAICompatibleText(provider, request.task, request);
      }

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const costMicrousd = estimateAIInvocationCostMicrousd({
        provider: result.provider,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        webSearches: result.web?.searches ?? 0,
      });
      recordAIUsageSafely({
        task: request.task,
        provider: result.provider,
        model: result.model,
        status: "success",
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
        latencyMs,
        estimatedCostMicrousd: costMicrousd,
        meta: {
          attempt: index + 1,
          totalProviders: providers.length,
          maxTokens: request.maxTokens,
          temperature: request.temperature ?? 0,
          systemChars: request.system?.length ?? 0,
          userChars: request.user.length,
          providerMeta: result.meta ?? null,
        },
      });

      noteProviderSuccess(provider);
      return {
        provider: result.provider,
        model: result.model,
        text: result.text,
        costMicrousd,
        ...(result.web ? { web: result.web } : {}),
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      noteProviderFailure(provider);
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const model = getProviderModel(request.task, provider);
      recordAIUsageSafely({
        task: request.task,
        provider,
        model,
        status: "error",
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs,
        estimatedCostMicrousd: 0,
        error: lastError.message,
        meta: {
          attempt: index + 1,
          totalProviders: providers.length,
          maxTokens: request.maxTokens,
          temperature: request.temperature ?? 0,
          systemChars: request.system?.length ?? 0,
          userChars: request.user.length,
        },
      });
      console.warn(`[ai-provider] ${provider} failed for ${request.task}: ${lastError.message}`);
    }
  }

  // A deferred hub still gets its turn when every paid provider failed.
  if (deferHub && !hubTried && !analystHandlesTask(request.task)) {
    const hubResult = await tryAgentHub(request);
    if (hubResult) return hubResult;
  }

  throw lastError ?? new Error(`All AI providers failed for task "${request.task}"`);
}
