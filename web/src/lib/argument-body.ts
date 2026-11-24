/**
 * Parse a published article body into paragraphs, block quotes and links.
 *
 * Editorials in the Argument register (docs/STYLE_GUIDE.md §4) link every
 * claim with `[words](https://…)` and quote sources on lines starting `> `.
 * Nothing else is interpreted: no HTML, no headings, no bold. Only http(s)
 * links become links; anything else stays as the text the writer typed.
 */

export interface InlineSpan {
  text: string;
  href?: string;
}

export interface BodyBlock {
  type: "paragraph" | "quote";
  spans: InlineSpan[];
}

const MD_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function parseInline(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let cursor = 0;
  for (const m of text.matchAll(MD_LINK)) {
    const start = m.index ?? 0;
    if (start > cursor) spans.push({ text: text.slice(cursor, start) });
    spans.push({ text: m[1], href: m[2] });
    cursor = start + m[0].length;
  }
  if (cursor < text.length) spans.push({ text: text.slice(cursor) });
  return spans;
}

export function parseArticleBody(body: string): BodyBlock[] {
  const blocks: BodyBlock[] = [];
  let lines: string[] = [];
  let type: BodyBlock["type"] = "paragraph";

  const flush = () => {
    // Single newlines inside a paragraph are kept, as the plain-text
    // rendering did before; quote lines are joined into one passage.
    const text = type === "quote" ? lines.join(" ").trim() : lines.join("\n").trim();
    if (text) blocks.push({ type, spans: parseInline(text) });
    lines = [];
  };

  for (const line of (body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (!line.trim()) {
      flush();
      type = "paragraph";
    } else if (quote) {
      if (type !== "quote") flush();
      type = "quote";
      lines.push(quote[1]);
    } else {
      if (type !== "paragraph") flush();
      type = "paragraph";
      lines.push(line);
    }
  }
  flush();
  return blocks;
}

/** Outlet hostnames linked in the body, in order of first appearance. */
export function linkedHosts(blocks: BodyBlock[]): string[] {
  const hosts: string[] = [];
  for (const block of blocks) {
    for (const span of block.spans) {
      if (!span.href) continue;
      try {
        const host = new URL(span.href).hostname.replace(/^www\./, "");
        if (!hosts.includes(host)) hosts.push(host);
      } catch {
        // Not a URL after all: ignore.
      }
    }
  }
  return hosts;
}
