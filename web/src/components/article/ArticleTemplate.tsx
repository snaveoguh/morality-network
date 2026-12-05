"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useAccount } from "wagmi";
import type { ArticleContent } from "@/lib/article";
import { ISO_TO_LABEL, detectStoryCountries, normalizeBiasCountry } from "@/lib/countries";
import { BiasPill } from "@/components/feed/BiasBar";
import { TipButton } from "@/components/entity/TipButton";
import { RatingWidget } from "@/components/entity/RatingWidget";
import { CommentThread } from "@/components/entity/CommentThread";
import { computeEntityHash } from "@/lib/entity";
import { stripMd } from "@/lib/strip-md";
import type { FeedItem } from "@/lib/rss";
import type { EntityMention } from "@/lib/types/entities";
import { EntityPopover } from "./EntityPopover";
import { ArchiveStatus } from "./ArchiveStatus";
import { MarketImpactSection } from "./MarketImpactSection";
import { YouTubeEmbed } from "./YouTubeEmbed";
import { SpotifyEmbed } from "./SpotifyEmbed";
import { PodcastEmbed } from "./PodcastEmbed";
import { ParallelWorldFooter } from "./ParallelWorldFooter";
import { MintEditionButton } from "./MintEditionButton";
import { buildFundingGraph } from "@/lib/funding-tree";

const FundingTree = dynamic(
  () => import("./FundingTree").then((m) => ({ default: m.FundingTree })),
  { ssr: false },
);

interface ArchivedRelatedItem extends FeedItem {
  hash: string;
}

interface ArchiveStatusData {
  generatedBy: "claude-ai" | "template-fallback";
  generatedAt: string;
  contentHash: string;
  onchainTxHash?: string;
}

interface ArticleTemplateProps {
  article: ArticleContent;
  dateline: string;
  readTime: number;
  entityHash: string;
  entities?: EntityMention[];
  archivedRelated?: ArchivedRelatedItem[];
  archiveStatus?: ArchiveStatusData;
  editionNumber?: number;
}

/**
 * Strip AI section header artifacts from editorial paragraphs.
 * Removes patterns like "**MARKET PULSE** —", "**Synthesis:** ", etc.
 * that the LLM sometimes inserts despite prompt instructions.
 */
function stripSectionHeaders(text: string): string {
  // Remove **HEADER** — or **HEADER:** at the start of a paragraph
  let cleaned = text.replace(/^\*{1,2}[A-Z][A-Za-z &/']+\*{1,2}\s*[—–:\-]\s*/u, "");
  // Remove any remaining bold markdown wrapping (** or __)
  cleaned = cleaned.replace(/\*{2}([^*]+)\*{2}/g, "$1");
  cleaned = cleaned.replace(/_{2}([^_]+)_{2}/g, "$1");
  return cleaned;
}

function renderParagraphWithEntities(
  paragraph: string,
  paragraphIndex: number,
  entities: EntityMention[],
): React.ReactNode {
  paragraph = stripSectionHeaders(paragraph);
  // Find all occurrences in this paragraph, sorted by startChar
  const occurrences: Array<{ entity: EntityMention; start: number; end: number }> = [];
  for (const entity of entities) {
    for (const occ of entity.occurrences) {
      if (occ.paragraphIndex === paragraphIndex) {
        occurrences.push({ entity, start: occ.startChar, end: occ.endChar });
      }
    }
  }

  if (occurrences.length === 0) return paragraph;

  // Sort by position and remove overlaps
  occurrences.sort((a, b) => a.start - b.start);
  const deduped: typeof occurrences = [];
  let lastEnd = -1;
  for (const occ of occurrences) {
    if (occ.start >= lastEnd) {
      deduped.push(occ);
      lastEnd = occ.end;
    }
  }

  // Build fragments
  const fragments: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < deduped.length; i++) {
    const { entity, start, end } = deduped[i];
    // Text before this entity
    if (start > cursor) {
      fragments.push(paragraph.slice(cursor, start));
    }
    // Entity with popover
    fragments.push(
      <EntityPopover key={`${paragraphIndex}-${i}`} entity={entity}>
        {paragraph.slice(start, end)}
      </EntityPopover>,
    );
    cursor = end;
  }
  // Remaining text
  if (cursor < paragraph.length) {
    fragments.push(paragraph.slice(cursor));
  }

  return <>{fragments}</>;
}

export function ArticleTemplate({
  article,
  dateline,
  readTime,
  entityHash,
  entities,
  archivedRelated = [],
  archiveStatus,
  editionNumber,
}: ArticleTemplateProps) {
  const { isConnected, address } = useAccount();

  // ── God Mode: editorial editing ──
  const GOD_MODE_ADDRESSES = useMemo(() => new Set(
    (process.env.NEXT_PUBLIC_GOD_MODE_ADDRESSES || "")
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  ), []);
  const isGodMode = address ? GOD_MODE_ADDRESSES.has(address.toLowerCase()) : false;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const subheadlineRef = useRef<HTMLParagraphElement>(null);
  const bodyRefs = useRef<(HTMLParagraphElement | null)[]>([]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const handleImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Validate: PNG or JPEG, max 4MB
    if (!file.type.match(/^image\/(png|jpeg|webp)$/)) {
      setSaveMsg("Only PNG, JPEG, or WebP images");
      setTimeout(() => setSaveMsg(null), 3000);
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setSaveMsg("Image must be under 4MB");
      setTimeout(() => setSaveMsg(null), 3000);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // Extract base64 without the data:image/... prefix for PNG storage
      setImagePreview(dataUrl);
    };
    reader.readAsDataURL(file);
  }, []);

  const handleSaveEdits = useCallback(async () => {
    if (!address || !entityHash) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const editedHeadline = headlineRef.current?.innerText?.trim();
      const editedSubheadline = subheadlineRef.current?.innerText?.trim();
      const editedBody = bodyRefs.current
        .map((ref) => ref?.innerText?.trim() ?? "")
        .filter((p) => p.length > 0);

      // If there's a new image, extract the base64 data
      let illustrationBase64: string | undefined;
      if (imagePreview) {
        // Convert to PNG base64 via canvas for consistency
        const img = new Image();
        const loaded = new Promise<string>((resolve) => {
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            ctx?.drawImage(img, 0, 0);
            // Get base64 without prefix
            const pngBase64 = canvas.toDataURL("image/png").split(",")[1];
            resolve(pngBase64);
          };
        });
        img.src = imagePreview;
        illustrationBase64 = await loaded;
      }

      // Auth uses SIWE session cookie — no client-side secret needed
      const res = await fetch("/api/editorial/edit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          hash: entityHash,
          wallet: address,
          edits: {
            headline: editedHeadline,
            subheadline: editedSubheadline,
            editorialBody: editedBody.length > 0 ? editedBody : undefined,
            illustrationBase64,
          },
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSaveMsg("Saved ✓");
        setEditing(false);
        setImagePreview(null);
        // Reload to show new illustration
        if (illustrationBase64) {
          window.location.reload();
        }
      } else {
        setSaveMsg(data.error || "Save failed");
      }
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
      setTimeout(() => setSaveMsg(null), 3000);
    }
  }, [address, entityHash, imagePreview]);

  // Broadcast context to extension when on pooter.world
  useEffect(() => {
    window.postMessage({
      type: 'POOTER_SITE_CONTEXT',
      payload: {
        entityHash,
        articleHash: entityHash,
        title: article.primary.title,
        identifier: article.primary.link,
        source: article.primary.source,
        category: article.primary.category,
      },
    }, '*');
  }, [entityHash, article.primary.title, article.primary.link, article.primary.source, article.primary.category]);

  const {
    primary,
    claim,
    relatedSources,
    subheadline,
    subheadlineEnglish,
    editorialBody,
    editorialBodyEnglish,
    wireSummary,
    biasContext,
    tags,
    contextSnippets,
    agentResearch,
    missingContext,
    historicalParallel,
    stakeholderAnalysis,
    marketImpact,
    podcastEpisode,
    musicPick,
    newsVideos,
    isDailyEdition,
  } =
    article;

  // Compute country tags — use stored value or detect from title/description
  const storyCountries = useMemo(() => {
    if (article.storyCountries && article.storyCountries.length > 0) return article.storyCountries;
    return [
      ...detectStoryCountries(primary.title, primary.description ?? ""),
      ...normalizeBiasCountry(primary.bias?.country),
    ].filter((v, i, a) => a.indexOf(v) === i);
  }, [article.storyCountries, primary.title, primary.description, primary.bias?.country]);

  // Build funding graph from article sources
  const fundingGraph = useMemo(
    () => buildFundingGraph(primary, relatedSources),
    [primary, relatedSources],
  );

  const editOutline = "rounded-md outline outline-1 outline-dashed outline-[var(--ink-faint)] px-2 py-1";
  const tinyCtl = "ctl px-3 py-1 font-mono text-[9px] uppercase tracking-wider";
  const metaLabel = "mb-1 font-mono text-[9px] font-bold uppercase tracking-wider";
  const tint = "rounded-xl bg-[var(--paper-tint)] px-4 py-3";

  return (
    <div className="mx-auto max-w-6xl pb-10">
      {/* ══════════════ BACK NAV ══════════════ */}
      <nav className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 article-byline">
        <Link href="/" className="ctl px-3 py-1">
          &larr; Front page
        </Link>
        <span className="px-1">{primary.category}</span>
        <Link href="/archive" className="ctl px-3 py-1">
          Archive
        </Link>
        <span className="ml-auto">{readTime} min read</span>
      </nav>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        {/* ═══ MAIN COLUMN: the article reads as one clean page ═══ */}
        <div className="min-w-0 space-y-4">
          <article
            className="card -mx-4 px-5 pt-5 pb-8 max-sm:rounded-none sm:mx-0 sm:px-8 sm:pt-8 sm:pb-10 lg:px-12"
            style={{ overflow: "visible" }} /* entity popovers float above the card edge */
          >
            <div className="mx-auto max-w-[44rem]">
              {/* ══════════════ LEAD IMAGE — above the headline ══════════════ */}
              {article.isDailyEdition && (article.hasIllustration || article.illustrationBase64) && editionNumber ? (
                <figure className="relative group mb-6">
                  <div className="overflow-hidden rounded-xl bg-[var(--skel)]">
                    {imagePreview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imagePreview}
                        alt="New illustration preview"
                        className="w-full h-auto"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/edition/${editionNumber}/illustration`}
                        alt={`${article.dailyTitle || "Daily Edition"} — cover illustration`}
                        className="w-full h-auto"
                      />
                    )}
                  </div>
                  {editing && isGodMode && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                      <button
                        onClick={() => imageInputRef.current?.click()}
                        className={tinyCtl}
                      >
                        Replace Image
                      </button>
                      {imagePreview && (
                        <button
                          onClick={() => setImagePreview(null)}
                          className={`${tinyCtl} text-[var(--ink-faint)]`}
                        >
                          Undo
                        </button>
                      )}
                    </div>
                  )}
                  <figcaption className="mt-2 text-[12px] text-[var(--ink-faint)]">
                    {imagePreview ? "New illustration (unsaved)" : `Image: ${article.illustrationSource ?? "pooter world"}`}
                  </figcaption>
                </figure>
              ) : article.isDailyEdition && editing && isGodMode ? (
                <figure className="mb-6">
                  <div className="rounded-xl bg-[var(--paper-tint)] p-8 text-center">
                    {imagePreview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imagePreview}
                        alt="New illustration preview"
                        className="mb-2 h-auto w-full rounded-lg"
                      />
                    ) : (
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)] mb-2">
                        No illustration yet
                      </p>
                    )}
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                    <button
                      onClick={() => imageInputRef.current?.click()}
                      className={tinyCtl}
                    >
                      Upload Illustration
                    </button>
                    {imagePreview && (
                      <button
                        onClick={() => setImagePreview(null)}
                        className={`ml-2 ${tinyCtl} text-[var(--ink-faint)]`}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </figure>
              ) : primary.imageUrl ? (
                <figure className="mb-6">
                  <div className="newspaper-img-hero overflow-hidden rounded-xl bg-[var(--skel)]">
                    <img
                      src={primary.imageUrl}
                      alt={primary.title}
                      className="newspaper-img w-full"
                    />
                  </div>
                  <figcaption className="mt-2 text-[12px] text-[var(--ink-faint)]">
                    Image via {primary.source}
                  </figcaption>
                </figure>
              ) : null}

              {/* ══════════════ ARTICLE HEADER ══════════════ */}
              <header className="mb-8">
                {/* Category + Source + Bias */}
                <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 article-byline">
                  <span className="article-kicker">{primary.category}</span>
                  <span>&middot;</span>
                  <span>{primary.source}</span>
                  {primary.bias && <BiasPill bias={primary.bias} />}
                </div>

                {/* Headline — Newsreader, the front-page lead scaled up */}
                <h1
                  ref={headlineRef}
                  contentEditable={editing}
                  suppressContentEditableWarning
                  className={`article-title ${editing ? editOutline : ""}`}
                >
                  {stripMd(primary.title)}
                </h1>

                {/* Standfirst — serif, roman */}
                <p
                  ref={subheadlineRef}
                  contentEditable={editing}
                  suppressContentEditableWarning
                  className={`mt-3 article-dek ${editing ? editOutline : ""}`}
                >
                  {stripMd(subheadline)}
                </p>
                {subheadlineEnglish &&
                  stripMd(subheadlineEnglish) !== stripMd(subheadline) && (
                    <p className="mt-1 text-[15px] leading-relaxed text-[var(--ink-faint)]">
                      {stripMd(subheadlineEnglish)}
                    </p>
                  )}

                <aside className={`mt-5 ${tint}`}>
                  <p className="mb-1 text-xs font-semibold text-[var(--ink-faint)]">
                    Canonical claim
                  </p>
                  <p className="news-head text-lg leading-snug text-[var(--ink)]">
                    {claim}
                  </p>
                </aside>

                {/* Country tags */}
                {storyCountries && storyCountries.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {storyCountries.map((iso) => (
                      <span
                        key={iso}
                        className="rounded-full bg-[var(--paper-dark)] px-2 py-0.5 font-mono text-[8px] font-bold uppercase tracking-[0.15em] text-[var(--ink-light)]"
                      >
                        {ISO_TO_LABEL[iso] || iso}
                      </span>
                    ))}
                  </div>
                )}

                {/* Dateline — plain Inter byline */}
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 article-byline">
                  <span>{dateline}</span>
                  <span>&middot;</span>
                  <span>Source: {primary.source}</span>
                  {primary.bias?.country && (
                    <>
                      <span>&middot;</span>
                      <span>{primary.bias.country}</span>
                    </>
                  )}
                  {primary.bias?.fundingModel && (
                    <>
                      <span>&middot;</span>
                      <span className="capitalize">{primary.bias.fundingModel}</span>
                    </>
                  )}
                </div>
              </header>

              {podcastEpisode && <PodcastEmbed episode={podcastEpisode} sourceName={primary.source} />}

              {/* ══════════════ AGENT SWARM ATTRIBUTION ══════════════ */}
              <div className="mb-6 flex flex-wrap items-center gap-2">
                <span className="article-byline">
                  Created and moderated by the Morality Agent Swarm
                </span>
                {archiveStatus?.generatedBy === "claude-ai" && (
                  <span className="article-byline">
                    &middot; AI editorial
                  </span>
                )}
                {article.editedBy && (
                  <span className="article-byline">
                    Edited by {article.editedBy.endsWith(".eth") ? article.editedBy : `${article.editedBy.slice(0, 6)}...${article.editedBy.slice(-4)}`}
                  </span>
                )}
                {isGodMode && (
                  <div className="ml-auto flex items-center gap-2">
                    {editing ? (
                      <>
                        <button
                          onClick={handleSaveEdits}
                          disabled={saving}
                          className="rounded-full bg-[var(--ink)] px-3 py-1 font-mono text-[9px] uppercase tracking-wider text-[var(--paper)] transition-opacity hover:opacity-85 disabled:opacity-50"
                        >
                          {saving ? "Saving..." : "Save"}
                        </button>
                        <button
                          onClick={() => setEditing(false)}
                          className={`${tinyCtl} text-[var(--ink-faint)]`}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => setEditing(true)}
                        className={tinyCtl}
                      >
                        ✎ Edit
                      </button>
                    )}
                    {saveMsg && (
                      <span className="font-mono text-[9px] text-[var(--ink-light)]">{saveMsg}</span>
                    )}
                  </div>
                )}
              </div>

              {/* ══════════════ ARTICLE BODY ══════════════ */}
              <div>
                {editorialBody.map((paragraph, i) => (
                  <div key={i} className={`mb-5 last:mb-0 ${i === 0 ? "mb-6" : ""}`}>
                    <p
                      ref={(el) => { bodyRefs.current[i] = el; }}
                      contentEditable={editing}
                      suppressContentEditableWarning
                      className={`article-body ${i === 0 ? "drop-cap" : ""} ${editing ? editOutline : ""}`}
                    >
                      {renderParagraphWithEntities(paragraph, i, entities || [])}
                    </p>
                    {editorialBodyEnglish?.[i] &&
                      editorialBodyEnglish[i].trim() !== paragraph.trim() && (
                        <p className="mt-1 text-[15px] leading-relaxed text-[var(--ink-faint)]">
                          {editorialBodyEnglish[i]}
                        </p>
                      )}
                  </div>
                ))}
              </div>
            </div>
          </article>

          {/* ══════════════ DAILY EDITION: MUSIC PICK ══════════════ */}
          {isDailyEdition && musicPick && (
            <section className="card card-pad">
              <h2 className="mb-3 article-section-head">
                Today&rsquo;s pick
              </h2>
              {musicPick.spotifyId ? (
                <SpotifyEmbed
                  trackId={musicPick.spotifyId}
                  title={`${musicPick.artist} — ${musicPick.title}`}
                  caption={musicPick.commentary || undefined}
                />
              ) : musicPick.videoId ? (
                <YouTubeEmbed
                  videoId={musicPick.videoId}
                  title={`${musicPick.artist} — ${musicPick.title}`}
                  caption={musicPick.commentary || undefined}
                />
              ) : (
                <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
                  {musicPick.artist} &mdash; {musicPick.title}
                </p>
              )}
            </section>
          )}

          {/* ══════════════ DAILY EDITION: NEWS VIDEOS ══════════════ */}
          {isDailyEdition && newsVideos && newsVideos.length > 0 && (
            <section className="card card-pad">
              <h2 className="mb-3 article-section-head">
                Today&rsquo;s video picks
              </h2>
              <div className="grid gap-5 @2xl:grid-cols-2">
                {newsVideos.map((video) => (
                  <YouTubeEmbed
                    key={video.videoId}
                    videoId={video.videoId}
                    title={video.title}
                    caption={video.channel}
                  />
                ))}
              </div>
            </section>
          )}

          {/* ══════════════ MARKET IMPACT ══════════════ */}
          {marketImpact && marketImpact.affectedMarkets.length > 0 && (
            <MarketImpactSection impact={marketImpact} />
          )}

          {/* ══════════════ DEEP CONTEXT — what's missing from the coverage ══════════════ */}
          {(missingContext || historicalParallel || stakeholderAnalysis) && (
            <section className="card card-pad">
              <h2 className="mb-4 article-section-head">
                Deeper context
              </h2>

              <div className="grid gap-3 @2xl:grid-cols-2">
                {missingContext && (
                  <div className={`${tint} @2xl:col-span-2`}>
                    <p className={`${metaLabel} text-[var(--ink)]`}>
                      What&rsquo;s Missing
                    </p>
                    <p className="font-body-serif text-sm leading-[1.8] text-[var(--ink-light)]">
                      {missingContext}
                    </p>
                  </div>
                )}

                {historicalParallel && (
                  <div className={tint}>
                    <p className={`${metaLabel} text-[var(--ink)]`}>
                      Historical Parallel
                    </p>
                    <p className="font-body-serif text-sm leading-[1.8] text-[var(--ink-light)]">
                      {historicalParallel}
                    </p>
                  </div>
                )}

                {stakeholderAnalysis && (
                  <div className={tint}>
                    <p className={`${metaLabel} text-[var(--ink)]`}>
                      Who&rsquo;s Affected
                    </p>
                    <p className="font-body-serif text-sm leading-[1.8] text-[var(--ink-light)]">
                      {stakeholderAnalysis}
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* ══════════════ FUNDING TREE — media ownership visualization ══════════════ */}
          {fundingGraph.nodes.length > 1 && <FundingTree graph={fundingGraph} />}

          {/* ══════════════ ACTIONS + TAGS ══════════════ */}
          <section className="card card-pad">
            <div className="flex flex-wrap items-center gap-4">
              <RatingWidget entityHash={entityHash as `0x${string}`} />

              {isConnected && <TipButton entityHash={entityHash as `0x${string}`} />}

              {isDailyEdition && editionNumber && archiveStatus?.contentHash && (
                <MintEditionButton
                  editionNumber={editionNumber}
                  contentHash={archiveStatus.contentHash}
                  dailyTitle={article.dailyTitle || "DAILY EDITION"}
                />
              )}

              <a
                href={primary.link}
                target="_blank"
                rel="noopener noreferrer"
                className="ctl ml-auto px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider"
              >
                Read Original &rsaquo;
              </a>
            </div>

            {tags.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-[var(--paper-tint)] px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* ══════════════ EMBEDDED DISCUSSION ══════════════ */}
          <section className="card card-pad">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="article-section-head">
                Discussion
              </h2>
              <span className="font-mono text-[9px] text-[var(--ink-faint)]">&mdash; onchain</span>
            </div>
            <CommentThread entityHash={entityHash as `0x${string}`} compact />
          </section>
        </div>

        {/* ═══ RAIL: sources, related coverage, provenance ═══ */}
        <aside className="min-w-0 space-y-4">
          {/* ══════════════ THE WIRE — Multi-source coverage ══════════════ */}
          {relatedSources.length > 0 && (
            <section className="card card-pad">
              <h2 className="mb-3 article-section-head">
                Other sources on this story
              </h2>
              <div className="-mx-2 space-y-1">
                {relatedSources.map((rel, i) => {
                  const relHash = computeEntityHash(rel.link);
                  return (
                    <div
                      key={i}
                      className="rounded-xl px-2 py-2 transition-colors hover:bg-[var(--paper-tint)]"
                    >
                      {/* Source + bias */}
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-light)]">
                          {rel.source}
                        </span>
                        {rel.bias && (
                          <BiasPill bias={rel.bias} />
                        )}
                        {/* External link */}
                        <a
                          href={rel.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-auto shrink-0 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)]"
                        >
                          Source&nbsp;&rsaquo;
                        </a>
                      </div>

                      {/* Title + description */}
                      <Link
                        href={`/article/${relHash}`}
                        className="article-link-head hover:underline hover:decoration-[var(--ink-faint)] hover:decoration-1 hover:underline-offset-4"
                      >
                        {rel.title}
                      </Link>
                      {rel.description && (
                        <p className="mt-0.5 line-clamp-2 font-body-serif text-xs text-[var(--ink-faint)]">
                          {rel.description}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ══════════════ ARCHIVE — Related archived coverage ══════════════ */}
          {archivedRelated.length > 0 && (
            <section className="card card-pad">
              <div className="mb-1 flex items-center justify-between">
                <h2 className="article-section-head">
                  From the archive
                </h2>
                <Link
                  href="/archive"
                  className="font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)]"
                >
                  Browse Archive &rsaquo;
                </Link>
              </div>
              <p className="mb-3 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
                {archivedRelated.length} archived {archivedRelated.length === 1 ? "story" : "stories"} related to this coverage
              </p>
              <div className="-mx-2 space-y-1">
                {archivedRelated.map((item) => (
                  <div
                    key={item.hash}
                    className="rounded-xl px-2 py-2 transition-colors hover:bg-[var(--paper-tint)]"
                  >
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-light)]">
                        {item.source}
                      </span>
                      {item.bias && <BiasPill bias={item.bias} />}
                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-auto shrink-0 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)]"
                      >
                        Source&nbsp;&rsaquo;
                      </a>
                    </div>
                    <Link
                      href={`/article/${item.hash}`}
                      className="article-link-head hover:underline hover:decoration-[var(--ink-faint)] hover:decoration-1 hover:underline-offset-4"
                    >
                      {item.title}
                    </Link>
                    {item.description && (
                      <p className="mt-0.5 line-clamp-1 font-body-serif text-xs text-[var(--ink-faint)]">
                        {item.description}
                      </p>
                    )}
                    <span className="mt-0.5 block font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]">
                      {item.category} · archived
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ══════════════ ORIGINAL SOURCE TEXT — cited verbatim ══════════════ */}
          <section className="card card-pad">
            <h2 className="mb-1 article-section-head">
              Original source text
            </h2>
            <p className="mb-3 font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]">
              Verbatim descriptions from source feeds &mdash; unedited, as received
            </p>

            <div className="space-y-2">
              {/* Primary source */}
              <div className="rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
                <p className="mb-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-light)]">
                  {primary.source}
                  {primary.bias && (
                    <span className="ml-2 font-normal text-[var(--ink-faint)]">
                      ({primary.bias.bias})
                    </span>
                  )}
                </p>
                <p className="font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
                  {primary.description || primary.title}
                </p>
                <a
                  href={primary.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)] underline decoration-[var(--rule)] underline-offset-2 hover:text-[var(--ink)]"
                >
                  Read full original &rsaquo;
                </a>
              </div>

              {/* Related sources */}
              {relatedSources
                .filter((rel) => rel.description && rel.description.length > 10)
                .slice(0, 5)
                .map((rel, i) => (
                  <div key={i} className="px-3 py-2">
                    <p className="mb-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-light)]">
                      {rel.source}
                      {rel.bias && (
                        <span className="ml-2 font-normal text-[var(--ink-faint)]">
                          ({rel.bias.bias})
                        </span>
                      )}
                    </p>
                    <p className="font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
                      {rel.description}
                    </p>
                    <a
                      href={rel.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)] underline decoration-[var(--rule)] underline-offset-2 hover:text-[var(--ink)]"
                    >
                      Read full original &rsaquo;
                    </a>
                  </div>
                ))}
            </div>
          </section>

          {/* ══════════════ STORY CONTEXT — scraped + synthesized ══════════════ */}
          {contextSnippets.length > 0 && (
            <section className="card card-pad">
              <h2 className="mb-3 article-section-head">
                Story context
              </h2>
              <div className="space-y-4">
                {contextSnippets.map((snippet) => (
                  <div key={`${snippet.source}-${snippet.link}`}>
                    <p className="mb-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-light)]">
                      {snippet.source}
                    </p>
                    <p className="font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
                      {snippet.summary}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ══════════════ AGENT RESEARCH PACK ══════════════ */}
          <section className="card card-pad">
            <h2 className="mb-1 article-section-head">
              Agent research pack
            </h2>
            <p className="mb-3 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
              {agentResearch.sourceCount} sources · {agentResearch.evidence.length} evidence links
            </p>

            <div className="mb-3 rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
              <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-faint)]">Swarm Claim</p>
              <p className="font-body-serif text-sm leading-relaxed text-[var(--ink)]">{agentResearch.canonicalClaim}</p>
            </div>

            {agentResearch.contradictionFlags.length > 0 && (
              <div className="mb-3 rounded-xl bg-[var(--paper-dark)] px-3 py-2.5">
                <p className="mb-1 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink)]">
                  Conflicting Claims Detected
                </p>
                <div className="space-y-2">
                  {agentResearch.contradictionFlags.slice(0, 2).map((flag) => (
                    <div key={flag.id} className="text-[12px] leading-relaxed text-[var(--ink-light)]">
                      <span className="font-bold">{flag.sourceA}</span>: {flag.claimA}
                      {" "}vs{" "}
                      <span className="font-bold">{flag.sourceB}</span>: {flag.claimB}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              {agentResearch.evidence.slice(0, 4).map((evidence) => (
                <div key={`${evidence.source}-${evidence.link}`}>
                  <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
                    {evidence.source} · {evidence.kind}
                  </p>
                  <a
                    href={evidence.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-body-serif text-sm leading-relaxed text-[var(--ink)] underline decoration-[var(--rule)] underline-offset-2 transition-colors hover:decoration-[var(--ink)]"
                  >
                    {evidence.title}
                  </a>
                  <p className="mt-0.5 font-body-serif text-xs leading-relaxed text-[var(--ink-faint)]">
                    {evidence.summary}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* ══════════════ BIAS CONTEXT ══════════════ */}
          {biasContext && (
            <aside className="card card-pad">
              <p className="mb-1 font-mono text-[9px] font-bold uppercase tracking-wider text-[var(--ink-faint)]">
                Source Context
              </p>
              <p className="font-body-serif text-sm italic leading-relaxed text-[var(--ink-light)]">
                {biasContext}
              </p>
            </aside>
          )}

          {/* ══════════════ ARCHIVE STATUS ══════════════ */}
          {archiveStatus && (
            <div className="card card-pad">
              <ArchiveStatus
                entityHash={entityHash}
                generatedBy={archiveStatus.generatedBy}
                generatedAt={archiveStatus.generatedAt}
                contentHash={archiveStatus.contentHash}
                onchainTxHash={archiveStatus.onchainTxHash}
              />
            </div>
          )}

          {/* ══════════════ SOURCE ATTRIBUTION ══════════════ */}
          <footer className="card card-pad">
            <p className="mb-2 font-mono text-[9px] font-bold uppercase tracking-[0.3em] text-[var(--ink-faint)]">
              Sources
            </p>
            <div className="space-y-1.5">
              <a
                href={primary.link}
                target="_blank"
                rel="noopener noreferrer"
                className="block break-words font-body-serif text-sm text-[var(--ink-light)] underline decoration-[var(--rule)] underline-offset-2 transition-colors hover:text-[var(--ink)] hover:decoration-[var(--ink)]"
              >
                {primary.source}: {primary.title}
              </a>
              {primary.sourceUrl &&
                primary.sourceUrl !== primary.link && (
                  <a
                    href={primary.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block break-all font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] underline decoration-[var(--rule)] underline-offset-2 transition-colors hover:text-[var(--ink)] hover:decoration-[var(--ink)]"
                  >
                    Feed Source: {primary.sourceUrl}
                  </a>
                )}
              {relatedSources.map((rel, i) => (
                <div key={i} className="space-y-1">
                  <a
                    href={rel.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block break-words font-body-serif text-sm text-[var(--ink-light)] underline decoration-[var(--rule)] underline-offset-2 transition-colors hover:text-[var(--ink)] hover:decoration-[var(--ink)]"
                  >
                    {rel.source}: {rel.title}
                  </a>
                  {rel.sourceUrl &&
                    rel.sourceUrl !== rel.link && (
                      <a
                        href={rel.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block break-all font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] underline decoration-[var(--rule)] underline-offset-2 transition-colors hover:text-[var(--ink)] hover:decoration-[var(--ink)]"
                      >
                        Feed Source: {rel.sourceUrl}
                      </a>
                    )}
                </div>
              ))}
            </div>

            {/* Editorial note — agent swarm attribution */}
            <div className="mt-5 rounded-xl bg-[var(--paper-tint)] p-3">
              <p className="font-mono text-[8px] uppercase leading-relaxed tracking-wider text-[var(--ink-faint)]">
                <span className="font-bold text-[var(--ink-light)]">Editorial Note</span>
                &nbsp;&mdash;&nbsp;
                This article was created and moderated by the Morality Agent Swarm,
                a multi-agent system that synthesizes coverage from multiple news sources.
                All original source text is preserved verbatim above.
                The underlying facts are sourced from the publications listed.
                We encourage readers to consult the original sources and form their own opinions.
              </p>
            </div>
          </footer>
        </aside>
      </div>
    </div>
  );
}
