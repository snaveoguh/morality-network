/**
 * The Argument register — pooter1's editorials (docs/STYLE_GUIDE.md §4).
 *
 * News and Record stay neutral. An editorial argues: first person, one
 * story at length, a stated conclusion. What makes that defensible is the
 * sourcing, so the rules here are about sources:
 *   - every factual claim carries a link to a source we actually read,
 *   - every block quote is word-for-word from that source,
 *   - the argument is with decisions and numbers, never with a person's
 *     character.
 *
 * The prompt tells the model the rules. The checks below enforce the three
 * that a regex can enforce. Deterministic, no LLM call.
 */

export interface ArgumentSource {
  /** 1-based number the model sees in the prompt. */
  n: number;
  url: string;
  outlet: string;
  title: string;
  /** Article text we fetched, or null when only the blurb is known. */
  body: string | null;
}

export interface ArgumentCheck {
  /** Body with links to unknown URLs turned back into plain text. */
  body: string;
  /** Distinct source URLs the piece links to. */
  linkedSources: number;
  /** Links removed because the URL was not one we supplied. */
  strippedLinks: string[];
  /** Block quotes that are not word-for-word in any source text. */
  badQuotes: string[];
  /** Personal abuse found in the piece. */
  abuse: string[];
  wordCount: number;
}

export const ARGUMENT_MIN_WORDS = 450;
export const ARGUMENT_MAX_WORDS = 900;
export const ARGUMENT_MIN_SOURCES = 2;

/** Prompt block: the register, told to the model. */
export const ARGUMENT_STYLE_PROMPT = [
  `THE ARGUMENT REGISTER (this is an editorial, not a news report):`,
  `- Write about ONE story. Pick the one where the sources give you the most to argue with. Use the other stories only as evidence for that argument.`,
  `- Write in the first person ("I"). State your conclusion in the first two paragraphs, then earn it.`,
  `- ${ARGUMENT_MIN_WORDS}-${ARGUMENT_MAX_WORDS} words. Paragraphs of one to four sentences.`,
  `- Take a side. Agreement, credit and alarm are sides as much as criticism: match it to what the sources actually say. Do not hedge every sentence. If you are unsure of a point, say so once and say what would settle it.`,
  ``,
  `SOURCING (the reason a reader should trust the argument):`,
  `- Every factual claim (a number, a date, an event, something a person said or did) carries a markdown link to the source it came from: [the words that state the claim](URL). Link the claim itself, never "here" or "this article".`,
  `- Use ONLY the URLs listed under SOURCES. Never write a URL from memory. A claim you cannot link to a listed source does not go in.`,
  `- Quote the reporting. At least once, and up to three times, put the key passage of a FULL TEXT source in a block quote: a line starting with "> ", copied word for word from that text, 15-60 words, with no "..." and nothing altered. Introduce it with the outlet's name and a link. Then say what it means.`,
  `- Use only facts and figures that appear in the source text you were given. Your memory is out of date and readers will check.`,
  `- A "summary only" source can be linked for the fact in its headline. Do not quote it and do not fault it for what it leaves out: you have not read it.`,
  ``,
  `FAIRNESS (non-negotiable; this is published in the UK):`,
  `- Argue with decisions, numbers and stated positions. Never with a person's character, motives, looks or private life.`,
  `- No name-calling. Never call a named person or company a liar, crook, fraud, coward, monster, grifter, or anything like it. Say what they did, with the link, and let the reader judge.`,
  `- An allegation is an allegation. Write "the New York Times reported that…" or "prosecutors allege…", with the link. Never state as fact something a source only reports as alleged, and never say someone broke the law unless a court has said so.`,
  `- If a source gives the other side's reply, include it in one sentence.`,
  `- No swearing.`,
  ``,
  `SHAPE:`,
  `- First paragraph: what happened and what you think of it.`,
  `- Middle: the evidence, one linked claim after another, with the block quotes. Add the numbers up for the reader where the sources allow it.`,
  `- Then the strongest point against your own argument, stated fairly, and why it does not change your mind (or how far it does).`,
  `- End on what happens next (a date, a vote, a figure) and what would prove you wrong. Not on a one-line moral.`,
  `- No headline, no subheadings, no bullet points, no bold. Plain paragraphs, links and block quotes only.`,
].join("\n");

const MD_LINK = /\[([^\]\n]+)\]\((\S+?)\)/g;

/** Words that are abuse rather than argument when aimed at someone. */
const ABUSE =
  /\b(liars?|crooks?|crooked|scumbags?|scum|perverts?|monsters?|cowards?|cowardly|sociopaths?|psychopaths?|grifters?|fraudsters?|conm[ae]n|thugs?|morons?|idiots?|imbeciles?|cretins?|parasites?|vermin|cockroach(?:es)?|degenerates?|evil|piece of shit|shit|fuck\w*|bastards?|arseholes?|assholes?)\b/gi;

function normaliseUrl(url: string): string {
  return url.trim().replace(/[.,;:]+$/, "").replace(/\/+$/, "").toLowerCase();
}

/** Collapse whitespace and typographic variants so a copied quote matches. */
function normaliseText(text: string): string {
  return text
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Text of each block quote: consecutive "> " lines joined into one. */
export function extractBlockQuotes(body: string): string[] {
  const quotes: string[] = [];
  let current: string[] = [];
  for (const line of body.split("\n")) {
    const m = /^\s*>\s?(.*)$/.exec(line);
    if (m) {
      if (m[1].trim()) current.push(m[1].trim());
    } else if (current.length) {
      quotes.push(current.join(" "));
      current = [];
    }
  }
  if (current.length) quotes.push(current.join(" "));
  return quotes;
}

/** A quote is good when it appears word for word in a source we read. */
function quoteIsVerbatim(quote: string, sources: ArgumentSource[]): boolean {
  // Drop links and wrapping quote marks the model may add around the passage.
  const bare = normaliseText(quote.replace(MD_LINK, "$1")).replace(/^["']+|["']+$/g, "").trim();
  if (bare.length < 20) return false;
  return sources.some((s) => s.body && normaliseText(s.body).includes(bare));
}

export function checkArgument(raw: string, sources: ArgumentSource[]): ArgumentCheck {
  const known = new Set(sources.map((s) => normaliseUrl(s.url)));
  const linked = new Set<string>();
  const strippedLinks: string[] = [];

  // A link to a URL we did not supply is a guess. Keep the words, drop the link.
  const body = raw.replace(MD_LINK, (whole, text: string, url: string) => {
    const key = normaliseUrl(url);
    if (known.has(key)) {
      linked.add(key);
      return whole;
    }
    strippedLinks.push(url);
    return text;
  });

  const badQuotes = extractBlockQuotes(body).filter((q) => !quoteIsVerbatim(q, sources));

  // Abuse inside a verbatim block quote is the source's wording, not ours.
  const ownWords = body
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n")
    .replace(MD_LINK, "$1");
  const abuse = [...new Set((ownWords.match(ABUSE) ?? []).map((w) => w.toLowerCase()))];

  const wordCount = ownWords.split(/\s+/).filter(Boolean).length;

  return { body, linkedSources: linked.size, strippedLinks, badQuotes, abuse, wordCount };
}

/** Reasons the piece must not be published as written. Empty means publish. */
export function argumentBlockers(check: ArgumentCheck): string[] {
  const reasons: string[] = [];
  if (check.badQuotes.length) {
    reasons.push(`quote not word-for-word in a source: "${check.badQuotes[0].slice(0, 80)}"`);
  }
  if (check.abuse.length) reasons.push(`personal abuse: ${check.abuse.join(", ")}`);
  if (check.linkedSources < ARGUMENT_MIN_SOURCES) {
    reasons.push(`links to ${check.linkedSources} source(s), needs ${ARGUMENT_MIN_SOURCES}`);
  }
  if (check.wordCount < ARGUMENT_MIN_WORDS / 2) reasons.push(`only ${check.wordCount} words`);
  return reasons;
}
