"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import type { DiscoveryTrack, DiscoveryResponse } from "@/lib/music-types";
import {
  getTasteProfile,
  recordSignal,
  getSignalForTrack,
} from "@/lib/music-taste";

// ============================================================================
// MusicPlayer — Discovery-first. Auto-loads. No static playlist.
// YouTube search + channel RSS + taste engine. Shuffle for more.
// ============================================================================

export function MusicPlayer() {
  const [tracks, setTracks] = useState<DiscoveryTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTrack, setActiveTrack] = useState<DiscoveryTrack | null>(null);
  const [seenIds, setSeenIds] = useState<string[]>([]);
  const [likeState, setLikeState] = useState<"like" | "dislike" | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);

  // Auto-fetch on mount
  useEffect(() => {
    dig();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Track like state per active track
  useEffect(() => {
    if (activeTrack) {
      setLikeState(getSignalForTrack(activeTrack.id));
    }
  }, [activeTrack?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const profile = getTasteProfile();
      let res = await fetch("/api/music/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vectors: profile.vectors,
          seedGenres: profile.seedGenres,
          seedArtists: profile.seedArtists,
          excludeIds: seenIds,
          limit: 20,
          mode: "explore",
        }),
      });
      if (res.status === 401) {
        res = await fetch("/api/music/discover", { cache: "no-store" });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = (await res.json()) as DiscoveryResponse;
      const playable = data.tracks.filter((t) => t.videoId);
      setTracks(playable);

      if (playable.length > 0) {
        setActiveTrack(playable[0]);
        recordSignal({
          trackId: playable[0].id,
          artist: playable[0].artist,
          genres: playable[0].genres,
          action: "play",
        });
      }

      setSeenIds((prev) => [...prev, ...playable.map((t) => t.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed");
    } finally {
      setLoading(false);
    }
  }, [seenIds]);

  const handlePlay = useCallback((track: DiscoveryTrack) => {
    setActiveTrack(track);
    recordSignal({
      trackId: track.id,
      artist: track.artist,
      genres: track.genres,
      action: "play",
    });
    playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const playNext = useCallback(() => {
    if (!activeTrack || tracks.length === 0) return;
    const idx = tracks.findIndex((t) => t.id === activeTrack.id);
    const next = tracks[(idx + 1) % tracks.length];
    handlePlay(next);
  }, [tracks, activeTrack, handlePlay]);

  const playPrev = useCallback(() => {
    if (!activeTrack || tracks.length === 0) return;
    const idx = tracks.findIndex((t) => t.id === activeTrack.id);
    const prev = tracks[(idx - 1 + tracks.length) % tracks.length];
    handlePlay(prev);
  }, [tracks, activeTrack, handlePlay]);

  const handleLike = useCallback(() => {
    if (!activeTrack) return;
    recordSignal({
      trackId: activeTrack.id,
      artist: activeTrack.artist,
      genres: activeTrack.genres,
      action: "like",
    });
    setLikeState("like");
  }, [activeTrack]);

  const handleDislike = useCallback(() => {
    if (!activeTrack) return;
    recordSignal({
      trackId: activeTrack.id,
      artist: activeTrack.artist,
      genres: activeTrack.genres,
      action: "dislike",
    });
    setLikeState("dislike");
    // Skip to next
    playNext();
  }, [activeTrack, playNext]);

  const handleTrackLike = useCallback((track: DiscoveryTrack) => {
    recordSignal({
      trackId: track.id,
      artist: track.artist,
      genres: track.genres,
      action: "like",
    });
    setTracks((prev) => [...prev]); // re-render for button state
  }, []);

  const handleTrackDislike = useCallback((track: DiscoveryTrack) => {
    recordSignal({
      trackId: track.id,
      artist: track.artist,
      genres: track.genres,
      action: "dislike",
    });
    setTracks((prev) => prev.filter((t) => t.id !== track.id));
  }, []);

  // ── Loading skeleton ──────────────────────────────────────────────────
  if (loading && tracks.length === 0) {
    return (
      <MusicSkeleton />
    );
  }

  // ── Error state ───────────────────────────────────────────────────────
  if (error && tracks.length === 0) {
    return (
      <div className="card card-pad py-12 text-center">
        <p className="mb-4 font-mono text-[10px] text-[var(--accent-red)]">
          {error}
        </p>
        <button
          type="button"
          onClick={dig}
          className="px-6 py-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)] ctl"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* ── Player ──────────────────────────────────────────────────── */}
      {activeTrack && (
        <section ref={playerRef} className="card mb-4">
          <h2 className="px-4 pb-2 pt-3 text-[12px] text-[var(--ink-faint)]">
            Now Playing
          </h2>
          <div
            className="relative w-full overflow-hidden bg-black"
            style={{ paddingBottom: "56.25%" }}
          >
            <iframe
              className="absolute inset-0 h-full w-full"
              src={`https://www.youtube.com/embed/${activeTrack.videoId}?rel=0&modestbranding=1&color=white&autoplay=1`}
              title={`${activeTrack.artist} — ${activeTrack.title}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="eager"
            />
          </div>

          {/* Track info + controls */}
          <div className="card-pad">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-headline-serif text-[17px] font-bold text-[var(--ink)]">
                {activeTrack.artist} &mdash; {activeTrack.title}
              </p>
              <p className="font-mono text-[9px] text-[var(--ink-faint)]">
                {activeTrack.duration !== "unknown" && (
                  <span>{activeTrack.duration}</span>
                )}
                {activeTrack.channel && (
                  <span className={activeTrack.duration !== "unknown" ? "ml-2" : ""}>
                    via {activeTrack.channel}
                  </span>
                )}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleLike}
                className={`h-8 rounded-full px-3 font-mono text-[11px] transition-colors ${
                  likeState === "like"
                    ? "bg-[var(--ink)] text-[var(--paper)]"
                    : "ctl text-[var(--ink-light)]"
                }`}
                aria-label="Like this track"
              >
                +1
              </button>
              <button
                type="button"
                onClick={handleDislike}
                className={`h-8 rounded-full px-3 font-mono text-[11px] transition-colors ${
                  likeState === "dislike"
                    ? "bg-[var(--ink)] text-[var(--paper)]"
                    : "ctl text-[var(--ink-light)]"
                }`}
                aria-label="Dislike this track"
              >
                -1
              </button>
              <span className="mx-1" aria-hidden />
              <button
                type="button"
                onClick={playPrev}
                className="ctl h-8 px-3 font-mono text-[11px] text-[var(--ink-light)]"
                aria-label="Previous track"
              >
                &laquo; Prev
              </button>
              <button
                type="button"
                onClick={playNext}
                className="ctl h-8 px-3 font-mono text-[11px] text-[var(--ink-light)]"
                aria-label="Next track"
              >
                Next &raquo;
              </button>
            </div>
          </div>

          {/* Genre pills */}
          {activeTrack.genres.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {activeTrack.genres.slice(0, 5).map((g) => (
                <span
                  key={g}
                  className="rounded-full bg-[var(--paper-tint)] px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]"
                >
                  {g}
                </span>
              ))}
            </div>
          )}
          </div>
        </section>
      )}

      {/* ── Shuffle Button ──────────────────────────────────────────── */}
      <button
        type="button"
        onClick={dig}
        disabled={loading}
        className="mb-4 h-11 w-full rounded-full bg-[var(--surface)] font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40"
      >
        {loading ? "Digging..." : "Shuffle"}
      </button>

      {/* ── Track List: gallery of cards, thumbnail on top ─────────── */}
      {tracks.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tracks.map((track, i) => {
            const isActive = activeTrack?.id === track.id;
            const signal = getSignalForTrack(track.id);

            return (
              <article
                key={track.id}
                className={`card lift flex flex-col ${isActive ? "shadow-[var(--shadow-2)]" : ""}`}
              >
                {/* Thumbnail */}
                <button
                  type="button"
                  onClick={() => handlePlay(track)}
                  className="relative block aspect-video w-full overflow-hidden bg-[var(--paper-dark)]"
                  aria-label={`Play ${track.artist} — ${track.title}`}
                >
                  {track.thumbnail && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={track.thumbnail}
                      alt=""
                      width={320}
                      height={180}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  )}
                  {/* Track number */}
                  <span className="glass absolute left-2 top-2 rounded-full px-2 py-0.5 font-mono text-[10px] text-[var(--ink)]">
                    {isActive ? <span aria-label="Now playing">&#9654;</span> : String(i + 1).padStart(2, "0")}
                  </span>
                </button>

                <div className="flex flex-1 flex-col p-3">
                  {/* Track info */}
                  <button
                    type="button"
                    onClick={() => handlePlay(track)}
                    className="min-w-0 text-left"
                  >
                    <span
                      className={`line-clamp-2 font-headline-serif text-sm leading-snug ${
                        isActive
                          ? "font-bold text-[var(--ink)]"
                          : "text-[var(--ink)]"
                      }`}
                    >
                      {track.title}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--ink-faint)]">
                      {track.artist}
                      {track.channel && track.channel !== track.artist && (
                        <span className="ml-1.5 opacity-60">
                          via {track.channel}
                        </span>
                      )}
                    </span>
                  </button>

                  <div className="mt-auto flex items-center gap-1 pt-2">
                    {/* Genre pills */}
                    <div className="hidden min-w-0 flex-1 gap-1 overflow-hidden @[12rem]:flex">
                      {track.genres.slice(0, 2).map((g) => (
                        <span
                          key={g}
                          className="truncate rounded-full bg-[var(--paper-tint)] px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]"
                        >
                          {g}
                        </span>
                      ))}
                    </div>

                    {/* Like / Dislike */}
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleTrackLike(track)}
                        className={`h-7 w-7 rounded-full font-mono text-[12px] transition-colors ${
                          signal === "like"
                            ? "bg-[var(--ink)] text-[var(--paper)]"
                            : "ctl text-[var(--ink-light)]"
                        }`}
                        aria-label="Like"
                        aria-pressed={signal === "like"}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTrackDislike(track)}
                        className={`h-7 w-7 rounded-full font-mono text-[12px] transition-colors ${
                          signal === "dislike"
                            ? "bg-[var(--ink)] text-[var(--paper)]"
                            : "ctl text-[var(--ink-light)]"
                        }`}
                        aria-label="Dislike"
                        aria-pressed={signal === "dislike"}
                      >
                        &minus;
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!loading && tracks.length === 0 && (
        <p className="card card-pad py-8 text-center font-mono text-[10px] text-[var(--ink-faint)]">
          No tracks found. Hit shuffle.
        </p>
      )}
    </div>
  );
}

/** Matches the player: video card, shuffle pill, then a card gallery. */
export function MusicSkeleton() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading music…</span>
      <div className="card mb-4">
        <span aria-hidden className="skel block aspect-video w-full" />
        <div className="card-pad">
          <span aria-hidden className="skel block h-4 w-2/3 rounded-md" />
          <span aria-hidden className="skel mt-2 block h-3 w-32 rounded-md" />
        </div>
      </div>
      <span aria-hidden className="skel mb-4 block h-11 w-full rounded-full" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="card">
            <span aria-hidden className="skel block aspect-video w-full" />
            <div className="p-3">
              <span aria-hidden className="skel block h-3.5 w-11/12 rounded-md" />
              <span aria-hidden className="skel mt-2 block h-3 w-1/2 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
