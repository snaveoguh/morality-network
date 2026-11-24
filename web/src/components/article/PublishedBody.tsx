import { linkedHosts, parseArticleBody, type InlineSpan } from "@/lib/argument-body";

function Spans({ spans }: { spans: InlineSpan[] }) {
  return (
    <>
      {spans.map((span, i) =>
        span.href ? (
          <a
            key={i}
            href={span.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="underline decoration-[var(--ink-faint)] underline-offset-2 hover:decoration-[var(--ink)]"
          >
            {span.text}
          </a>
        ) : (
          <span key={i}>{span.text}</span>
        ),
      )}
    </>
  );
}

/**
 * Body of a published article: paragraphs, block quotes and source links.
 * Editorials link every claim, so the outlets cited are listed underneath.
 */
export function PublishedBody({ body }: { body: string }) {
  const blocks = parseArticleBody(body);
  const hosts = linkedHosts(blocks);

  return (
    <article className="prose-pooter mt-6 article-body">
      {blocks.map((block, i) =>
        block.type === "quote" ? (
          <blockquote
            key={i}
            className="my-5 border-l-4 border-[var(--ink)] pl-4 font-body-serif text-[var(--ink-light)]"
          >
            <Spans spans={block.spans} />
          </blockquote>
        ) : (
          <p key={i} className="my-4 whitespace-pre-wrap">
            <Spans spans={block.spans} />
          </p>
        ),
      )}
      {hosts.length > 0 && (
        <p className="mt-8 border-t border-[var(--rule)] pt-3 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
          Sources linked in this piece: {hosts.join(" · ")}
        </p>
      )}
    </article>
  );
}
