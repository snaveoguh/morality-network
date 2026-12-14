"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { EditionsPanel } from "@/components/editions/EditionsPanel";
import { stripMd } from "@/lib/strip-md";

// ============================================================================
// MASTHEAD — the front-page lead story (direction C)
//
// One white card (depth system) that lays itself out by its own width:
// narrow — image across the top, then label, headline, dek, byline;
// wide (@2xl) — text left, image right, cropped by the card's corners.
// The lead image sits above the headline (pooter-brand). No image → no
// placeholder; the text takes the full width.
// ============================================================================

interface MastheadProps {
  dailyTitle?: string | null;
  dailyHeadline?: string | null;
  dailySubheadline?: string | null;
  dailyHash?: string | null;
  imageUrl?: string | null;
  imageCaption?: string | null;
  /** Set for an archive fallback: the byline shows this date, not today's. */
  archivedAt?: string | null;
}

export function Masthead({
  dailyTitle,
  dailyHeadline,
  dailySubheadline,
  dailyHash,
  imageUrl,
  imageCaption,
  archivedAt,
}: MastheadProps) {
  // Fallback titles arrive in caps ("FROM THE ARCHIVE"); C sets them in
  // sentence case.
  const rawTitle = (dailyTitle || "").trim();
  const normalizedDailyTitle =
    rawTitle && rawTitle === rawTitle.toUpperCase()
      ? rawTitle.charAt(0) + rawTitle.slice(1).toLowerCase()
      : rawTitle;
  const showDailyTitle =
    normalizedDailyTitle.length > 0 &&
    !/^daily edition$/i.test(normalizedDailyTitle) &&
    !/^pooter\s+world$/i.test(normalizedDailyTitle);

  const [showEditions, setShowEditions] = useState(false);

  const { dateStr, editionNumber } = useMemo(() => {
    const today = new Date();
    const num = Math.floor(
      (today.getTime() - new Date("2026-03-11T00:00:00Z").getTime()) / 86400000
    ) + 1;
    const ds = today.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    return { dateStr: ds, editionNumber: num };
  }, []);

  const archivedDate = useMemo(() => {
    if (!archivedAt) return null;
    const d = new Date(archivedAt);
    if (!Number.isFinite(d.getTime())) return null;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }, [archivedAt]);

  const href = dailyHash ? `/article/${dailyHash}` : "/daily";
  const hasStory = Boolean(dailyHeadline && dailyHash);

  return (
    <>
      <article aria-label="Lead story" className="card order-1 lg:col-span-9 lg:row-start-2">
        <div
          className={
            hasStory && imageUrl
              ? "flex flex-col @2xl:grid @2xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]"
              : "flex flex-col"
          }
        >
          {/* Lead image at the top of the card on phone, right-hand column when
              the card is wide. The card's rounded corners crop it. */}
          {hasStory && imageUrl && (
            <figure className="m-0 flex flex-col @2xl:col-start-2 @2xl:row-start-1">
              <Link href={href} className="block" tabIndex={-1} aria-hidden>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt=""
                  className="halftone aspect-[3/2] w-full object-cover @2xl:aspect-[4/3]"
                  fetchPriority="high"
                />
              </Link>
              {imageCaption && (
                <figcaption className="px-4 pt-2 text-xs text-[var(--ink-faint)] @2xl:px-5 @2xl:pb-4">{imageCaption}</figcaption>
              )}
            </figure>
          )}

          <div className="card-pad flex flex-col gap-3 @2xl:col-start-1 @2xl:row-start-1 @2xl:gap-3.5 @2xl:self-center">
            <Link
              href={href}
              className="flex min-h-11 items-center gap-2 text-[15px] font-bold text-[var(--ink)] @2xl:min-h-0"
            >
              <span aria-hidden className="h-2 w-2 rounded-full bg-[var(--ink)]" />
              {showDailyTitle ? normalizedDailyTitle : "Today’s edition"} ›
            </Link>

            {hasStory ? (
              <>
                <Link href={href} className="group">
                  <h1 className="news-head text-[32px] leading-[1.12] text-[var(--ink)] group-hover:underline group-hover:decoration-[var(--ink-faint)] group-hover:decoration-1 group-hover:underline-offset-4 @2xl:text-[34px] @2xl:leading-[1.1]">
                    {stripMd(dailyHeadline!)}
                  </h1>
                </Link>
                {dailySubheadline && (
                  <p className="text-base leading-normal text-[var(--ink-light)]">
                    {stripMd(dailySubheadline)}
                  </p>
                )}
              </>
            ) : (
              <p className="news-head text-2xl leading-tight text-[var(--ink)]">
                Today&rsquo;s edition is not out yet.{" "}
                <Link href="/daily" className="underline decoration-[var(--ink-faint)] underline-offset-4">
                  Read earlier editions
                </Link>
                .
              </p>
            )}
            <p className="text-[13px] text-[var(--ink-faint)]">
              By pooter world &middot; {archivedDate ? `First published ${archivedDate}` : dateStr} &middot;{" "}
              <button
                type="button"
                onClick={() => setShowEditions(true)}
                className="underline-offset-2 hover:text-[var(--ink)] hover:underline"
              >
                Edition {editionNumber}
              </button>
            </p>
          </div>
        </div>
      </article>

      {/* Outside the card: a fixed overlay must not sit inside its overflow
          and containment. */}
      {showEditions && (
        <EditionsPanel
          currentEdition={editionNumber}
          onClose={() => setShowEditions(false)}
        />
      )}
    </>
  );
}
