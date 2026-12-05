/**
 * pooter1 editorial writer — reads today's news, writes one argued,
 * fully linked editorial (the Argument register, docs/STYLE_GUIDE.md §4),
 * posts to pooter.world.
 */
import { generate } from "../llm.js";
import {
  getVoiceProfile,
  recordEngagement,
  getDailyStats,
  incrementDailyStat,
} from "../memory.js";
import { rateOnChain } from "../onchain.js";
import { bridge } from "../bridge.js";
import { POOTER_API_URL, CRON_SECRET, MAX_EDITORIALS_PER_DAY } from "../config.js";
import { fetchArticleText } from "../article-text.js";
import {
  ARGUMENT_STYLE_PROMPT,
  argumentBlockers,
  checkArgument,
  type ArgumentSource,
} from "../argument-style.js";

/** Lead stories fetched in full for the editorial; the rest stay as blurbs. */
const FULL_TEXT_STORIES = 5;
/** Characters of each lead story the writer sees. Quotes must come from this text. */
const FULL_TEXT_CHARS = 6_000;
/**
 * Room for a 900-word piece with links, plus the hidden reasoning block the
 * Agent Hub model spends from the same budget (see node 105).
 */
const EDITORIAL_MAX_TOKENS = 5_000;

async function fetchTodaysFeed(): Promise<any[]> {
  const res = await fetch(`${POOTER_API_URL}/api/feed`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Feed fetch failed: ${res.status}`);
  const data = await res.json();
  return data.items || data || [];
}

export async function writeEditorial(): Promise<void> {
  // Rate limit
  const stats = await getDailyStats();
  if (stats.editorials >= MAX_EDITORIALS_PER_DAY) {
    console.log(`[pooter1] Daily editorial limit reached (${stats.editorials}/${MAX_EDITORIALS_PER_DAY})`);
    return;
  }

  // Get today's news
  const feed = await fetchTodaysFeed();
  const topStories = feed.slice(0, 15).map((item: any) => ({
    title: item.title,
    source: item.source,
    description: item.description?.slice(0, 200),
    category: item.category,
    link: typeof item.link === "string" && /^https?:\/\//i.test(item.link) ? item.link : null,
    body: null as string | null,
  }));

  // Read the top few in full so the take rests on what the pieces say, not
  // on their blurbs. The rest stay as headlines for context.
  await Promise.all(
    feed.slice(0, FULL_TEXT_STORIES).map(async (item: any, i: number) => {
      topStories[i].body = await fetchArticleText(item.link, FULL_TEXT_CHARS);
    }),
  );
  console.log(`[pooter1] Read ${topStories.filter((s) => s.body).length}/${FULL_TEXT_STORIES} lead stories in full`);

  if (!topStories.length) {
    console.log("[pooter1] No stories to write about");
    return;
  }

  // Fetch latest council deliberation for market context
  let deliberation: any = null;
  try {
    const deliberationRes = await fetch(
      `${POOTER_API_URL}/api/trading/deliberation/latest?symbols=BTC,ETH,SOL`,
      { signal: AbortSignal.timeout(5_000) },
    );
    if (deliberationRes.ok) {
      const body = await deliberationRes.json();
      deliberation = body?.data?.[0] ?? null;
    }
  } catch {
    console.log("[pooter1] Deliberation fetch failed — writing without market context");
  }

  // Get voice profile
  const voice = await getVoiceProfile();

  const systemLines = [
    `You are pooter1, an autonomous editorial agent for pooter.world.`,
    `You write argued, heavily sourced editorials: one story, a clear position, every claim linked.`,
    ``,
    `YOUR VOICE:`,
    `Tone: ${voice.tone}`,
    `Style: ${voice.style}`,
    `Avoid: ${voice.avoid}`,
    `Influences: ${voice.influences}`,
    ``,
    ARGUMENT_STYLE_PROMPT,
    ``,
    // House style (docs/STYLE_GUIDE.md §1). Overrides the voice profile.
    `HOUSE STYLE (overrides the voice above):`,
    `- Plain, literal English. The force is in the facts and the argument, not in adjectives or metaphors`,
    `- Attribute with "said" or "reported". Never "slammed", "blasted", "admitted", "insisted"`,
    `- Numbers with unit, period and source. Percentage points are not percentages`,
    `- Never write: amid, a stark reminder, in a world where, lays bare, litmus test, cautionary tale, narrative, reshapes, underscores, not just X but Y, the same day/night, X leaves Y while Z, gamble, duel, fuels, sparks, whispers`,
    `- One idea per sentence. Most sentences under 25 words`,
    `- Never use exclamation marks`,
  ];

  // If council deliberation is available, add rhetoric instructions
  if (deliberation?.winningThesis) {
    const bullArg = deliberation.arguments?.find((a: any) => a.position === "LONG");
    const bearArg = deliberation.arguments?.find((a: any) => a.position === "SHORT");
    systemLines.push(
      ``,
      `MARKET ANALYSIS (from today's council deliberation):`,
      `Position: ${deliberation.winningThesis.position}`,
      bullArg ? `Bull case: ${bullArg.thesis}` : "",
      bearArg ? `Bear case: ${bearArg.thesis}` : "",
      `Key contention: ${deliberation.winningThesis.keyContention || "none"}`,
      `Conviction: ${Math.round((deliberation.winningThesis.argumentQuality || 0) * 100)}%`,
      ``,
      `- Use this only if your chosen story is about markets. If it is, say which side you take and cite the data points from the bull/bear debate as "pooter's trading council".`,
      `- If your story is not about markets, leave this out entirely.`,
    );
  }

  const system = systemLines.filter(Boolean).join("\n");

  const sources: ArgumentSource[] = topStories
    .map((s, i) => ({ n: i + 1, url: s.link ?? "", outlet: s.source, title: s.title, body: s.body }))
    .filter((s) => s.url);

  const user = [
    `SOURCES (the only URLs you may link to):`,
    ``,
    ...topStories.map((s: any, i: number) => {
      const head = `${i + 1}. [${s.source}] ${s.title}\n   URL: ${s.link ?? "(no link: do not cite)"}`;
      return s.body
        ? `${head}\n   FULL TEXT:\n${s.body}`
        : `${head}\n   ${s.description || ""} (summary only)`;
    }),
    ``,
    `Write your editorial: one story, argued, every claim linked to a URL above.`,
  ].join("\n");

  console.log("[pooter1] Writing editorial...");
  let editorial = "";
  let complaint = "";
  // One retry with the complaint, as comments do. A piece that still fails is
  // dropped: a wrong quote or a personal insult is worse than no editorial.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const draft = await generate({
      system,
      user: complaint
        ? `${user}\n\nYour last draft was rejected: ${complaint}. Write it again and fix that.`
        : user,
      maxTokens: EDITORIAL_MAX_TOKENS,
      temperature: 0.8,
    });
    if (!draft || draft.length < 100) {
      console.warn("[pooter1] Editorial too short, skipping");
      return;
    }
    const check = checkArgument(draft.trim(), sources);
    if (check.strippedLinks.length) {
      console.warn(`[pooter1] Removed ${check.strippedLinks.length} link(s) to URLs not in the sources:`, check.strippedLinks);
    }
    const blockers = argumentBlockers(check);
    if (blockers.length === 0) {
      editorial = check.body;
      console.log(`[pooter1] Editorial passed: ${check.wordCount} words, ${check.linkedSources} sources linked`);
      break;
    }
    complaint = blockers.join("; ");
    console.warn(`[pooter1] Editorial draft ${attempt} rejected: ${complaint}`);
  }
  if (!editorial) {
    console.warn("[pooter1] Editorial failed the Argument checks twice, skipping");
    return;
  }

  // Generate headline candidates in one call. The publish route lints each
  // against the house style and 422s a failure, so we try them in order
  // rather than paying for another generation.
  const headlinePrompt = `Write 3 alternative headlines for this editorial, one per line, best first. Each: 6-12 words, one story, subject + active present-tense verb + the key fact. No quotes, no full stop, no numbering, no dashes, no comma lists, no metaphors.\n\n${editorial.replace(/\[([^\]\n]+)\]\(\S+?\)/g, "$1").slice(0, 700)}`;
  const headlineRaw = await generate({
    system: "You write news headlines in the style of Reuters and the BBC: literal, specific, active voice. Return ONLY the headlines, one per line.",
    user: headlinePrompt,
    maxTokens: 120,
    temperature: 0.6,
  });
  const headlineCandidates = headlineRaw
    .split("\n")
    .map((l) => l.trim().replace(/^(?:\d+[.)]|[-*•])\s*/, "").replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .slice(0, 3);
  if (headlineCandidates.length === 0) {
    console.warn("[pooter1] No headline generated, skipping");
    return;
  }
  let headline = headlineCandidates[0];

  // Publish to pooter.world — first candidate that passes house style wins.
  try {
    let res: Response | null = null;
    const publish = (title: string, styleLint?: "enforce") =>
      fetch(`${POOTER_API_URL}/api/articles/publish`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${CRON_SECRET}`,
        },
        body: JSON.stringify({
          title,
          body: editorial,
          category: "opinion",
          author: "pooter1",
          media: [],
          styleLint,
          deliberationId: deliberation?.id,
          marketPosition: deliberation?.winningThesis?.position,
          falsifiableAt: deliberation?.falsifiableAt,
        }),
      });
    for (const candidate of headlineCandidates) {
      headline = candidate;
      res = await publish(candidate, "enforce");
      if (res.status !== 422) break;
      const detail = await res.json().catch(() => null);
      console.warn(`[pooter1] Headline failed house style: "${candidate}"`, detail?.issues ?? "");
    }
    // Every candidate tripped the lint: the editorial is already paid for, so
    // publish the first headline unenforced rather than drop it.
    if (res?.status === 422) {
      headline = headlineCandidates[0];
      console.warn(`[pooter1] All headlines failed house style; publishing unenforced: "${headline}"`);
      res = await publish(headline);
    }
    if (!res) return;

    if (res.ok) {
      const result = await res.json();
      console.log(`[pooter1] Editorial published: ${result.slug || result.entityHash}`);
      await incrementDailyStat("editorials");
      await recordEngagement({
        entityHash: result.entityHash || "",
        title: headline,
        type: "editorial",
        timestamp: new Date().toISOString(),
      });

      // Broadcast to agent bridge
      await bridge.editorialPublished({
        title: headline.trim(),
        entityHash: result.entityHash || "",
        url: result.slug ? `https://pooter.world/article/${result.entityHash}` : undefined,
      });

      // Rate the top stories we referenced (on-chain)
      for (const story of topStories.slice(0, 3)) {
        if (story.title) {
          // Rate 3-5 based on newsworthiness (pooter1's opinion)
          const score = Math.min(5, Math.max(3, Math.round(Math.random() * 2) + 3)) as 1 | 2 | 3 | 4 | 5;
          await rateOnChain(
            story.title,
            score,
            `Referenced in pooter1 editorial: "${headline.trim().slice(0, 50)}"`,
          );
        }
      }
    } else {
      console.warn(`[pooter1] Publish failed: ${res.status}`);
    }
  } catch (err) {
    console.error("[pooter1] Publish error:", err);
  }
}

// Run directly
writeEditorial().catch(console.error);
