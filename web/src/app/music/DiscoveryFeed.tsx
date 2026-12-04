"use client";

import { useState, useCallback } from "react";
import type { DiscoveryTrack, DiscoveryResponse } from "@/lib/music-types";
import {
  getTasteProfile,
  recordSignal,
  getSignalForTrack,
} from "@/lib/music-taste";

// ============================================================================
// DiscoveryFeed — Taste-aware music discovery with like/dislike
// ============================================================================

interface DiscoveryFeedProps {
  onPlayTrack: (track: DiscoveryTrack) => void;
  activeVideoId?: string;
}

export function DiscoveryFeed({ onPlayTrack, activeVideoId }: DiscoveryFeedProps) {
  const [tracks, setTracks] = useState<DiscoveryTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [seenIds, setSeenIds] = useState<string[]>([]);

  const handleDigDeeper = useCallback(async () => {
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

      // Filter to tracks that have a YouTube videoId (playable)
      const playable = data.tracks.filter((t) => t.videoId);
      setTracks(playable);
      setSeenIds((prev) => [...prev, ...playable.map((t) => t.id)]);
      setHasSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed");
    } finally {
      setLoading(false);
    }
  }, [seenIds]);

  const handleLike = useCallback(
    (track: DiscoveryTrack) => {
      recordSignal({
        trackId: track.id,
        artist: track.artist,
        genres: track.genres,
        action: "like",
      });
      // Force re-render to update button state
      setTracks((prev) => [...prev]);
    },
    [],
  );

  const handleDislike = useCallback(
    (track: DiscoveryTrack) => {
      recordSignal({
        trackId: track.id,
        artist: track.artist,
        genres: track.genres,
        action: "dislike",
      });
      // Remove disliked track from view
      setTracks((prev) => prev.filter((t) => t.id !== track.id));
    },
    [],
  );

  return (
    <section className="mt-6">
      <div className="mb-3 px-1">
        <h2 className="news-label text-[22px] leading-tight text-[var(--ink)]">
          Discovery
        </h2>
        <p className="mt-0.5 text-[13px] text-[var(--ink-faint)]">
          Taste-aware digging. Gets smarter the more you use it.
        </p>
      </div>

      {/* Dig Deeper button */}
      <button
        type="button"
        onClick={handleDigDeeper}
        disabled={loading}
        className="mb-4 h-11 w-full rounded-full bg-[var(--surface)] font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40"
      >
        {loading ? "Digging..." : hasSearched ? "Dig Again" : "Dig Deeper"}
      </button>

      {error && (
        <p className="mb-4 font-mono text-[9px] text-[var(--accent-red)]">
          {error}
        </p>
      )}

      {/* Results: a gallery of cards, thumbnail on top */}
      {tracks.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tracks.map((track, i) => {
            const isActive = track.videoId === activeVideoId;
            const signal = getSignalForTrack(track.id);

            return (
              <article
                key={track.id}
                className={`card lift flex flex-col ${isActive ? "shadow-[var(--shadow-2)]" : ""}`}
              >
                {/* Thumbnail */}
                <button
                  type="button"
                  onClick={() => onPlayTrack(track)}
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
                  {/* Track number / play indicator */}
                  <span className="glass absolute left-2 top-2 rounded-full px-2 py-0.5 font-mono text-[10px] text-[var(--ink)]">
                    {isActive ? <span aria-label="Now playing">&#9654;</span> : String(i + 1).padStart(2, "0")}
                  </span>
                </button>

                <div className="flex flex-1 flex-col p-3">
                  {/* Track info */}
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track)}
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
                      {track.channel && track.channel !== "Last.fm" && (
                        <span className="ml-1.5 opacity-60">via {track.channel}</span>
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
                        onClick={() => handleLike(track)}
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
                        onClick={() => handleDislike(track)}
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

      {hasSearched && tracks.length === 0 && !loading && !error && (
        <p className="card card-pad py-8 text-center font-mono text-[10px] text-[var(--ink-faint)]">
          No new tracks found. Try digging again.
        </p>
      )}
    </section>
  );
}
