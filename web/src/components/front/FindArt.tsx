import type { FindArtKey } from "@/data/finds";

// Our own drawings for the finds. Theme inks only (--ink, --ink-faint), so
// any of them works on a white card or on the lead's black panel.

const JET =
  "M-6 0 L-7 -22 L-20 -18 L-20 -26 L-8 -48 L-10 -72 L-68 -46 L-68 -58 L-10 -122 L-8 -172 Q-5 -200 0 -210 Q5 -200 8 -172 L10 -122 L68 -58 L68 -46 L10 -72 L8 -48 L20 -26 L20 -18 L7 -22 L6 0 Z";

/** A wind turbine whose three blades are fighter jets. */
function JetTurbine() {
  return (
    <svg viewBox="0 0 560 520" role="img" aria-label="A wind turbine whose three blades are fighter jets" className="block h-auto max-h-[520px] w-full">
      <path d="M275 236 L268 520 L292 520 L285 236 Z" fill="var(--ink-faint)" />
      <g transform="translate(280 230)" fill="var(--ink)">
        {[0, 120, 240].map((deg) => (
          <path key={deg} d={JET} transform={`rotate(${deg})`} />
        ))}
        <circle r="13" fill="var(--surface)" stroke="var(--ink)" strokeWidth="5" />
      </g>
    </svg>
  );
}

function StarterHomes() {
  return (
    <div className="flex flex-wrap items-baseline gap-x-[0.22em] font-news text-[clamp(44px,6vw,76px)] font-medium leading-none tracking-[-0.02em] text-[var(--ink)]">
      <span>200,000</span>
      <span className="text-[0.5em] text-[var(--ink-faint)]">became</span>
      <span>0</span>
    </div>
  );
}

/** Ten planned, four approved, one kept. */
function EcoTowns() {
  return (
    <div role="img" aria-label="Ten towns planned, four approved, one kept" className="grid max-w-[280px] grid-cols-5 gap-2.5 py-2">
      {Array.from({ length: 10 }, (_, i) => (
        <svg key={i} viewBox="0 0 40 40" aria-hidden="true" className="block w-full">
          <path
            d="M5 19 L20 5 L35 19 V36 H5 Z"
            fill={i < 4 ? "var(--ink)" : "none"}
            fillOpacity={i === 0 ? 1 : 0.28}
            stroke={i === 0 ? "var(--ink)" : "var(--ink-faint)"}
            strokeWidth="2"
          />
        </svg>
      ))}
    </div>
  );
}

function VideoDisc() {
  return (
    <svg viewBox="0 0 162 162" role="img" aria-label="A large video disc" className="block h-[162px] w-[162px]">
      <circle cx="81" cy="81" r="79" fill="var(--ink)" />
      {[70, 61, 52, 43].map((r) => (
        <circle key={r} cx="81" cy="81" r={r} fill="none" stroke="var(--ink-faint)" />
      ))}
      <circle cx="81" cy="81" r="31" fill="var(--surface)" />
      <circle cx="81" cy="81" r="9" fill="var(--surface)" stroke="var(--ink)" strokeWidth="2" />
    </svg>
  );
}

/** x, y, width, tone (0 outline, 1 coffee). */
const POT: ReadonlyArray<readonly [number, number, number, 0 | 1]> = [
  [6, 1, 8, 0],
  [5, 2, 1, 0],
  [6, 2, 8, 1],
  [14, 2, 1, 0],
  [6, 3, 8, 0],
  [6, 4, 1, 0],
  [13, 4, 1, 0],
  [5, 5, 1, 0],
  [14, 5, 1, 0],
  [16, 5, 3, 0],
  [4, 6, 1, 0],
  [15, 6, 2, 0],
  [19, 6, 1, 0],
  [3, 7, 1, 0],
  [16, 7, 1, 0],
  [19, 7, 1, 0],
  [3, 8, 1, 0],
  [4, 8, 12, 1],
  [16, 8, 1, 0],
  [19, 8, 1, 0],
  [3, 9, 1, 0],
  [4, 9, 12, 1],
  [16, 9, 1, 0],
  [19, 9, 1, 0],
  [3, 10, 1, 0],
  [4, 10, 12, 1],
  [16, 10, 1, 0],
  [19, 10, 1, 0],
  [3, 11, 1, 0],
  [4, 11, 12, 1],
  [16, 11, 1, 0],
  [18, 11, 1, 0],
  [3, 12, 1, 0],
  [4, 12, 12, 1],
  [16, 12, 2, 0],
  [4, 13, 1, 0],
  [5, 13, 10, 1],
  [15, 13, 1, 0],
  [5, 14, 10, 0],
  [3, 15, 14, 0],
  [3, 16, 1, 0],
  [16, 16, 1, 0],
  [3, 17, 14, 0],
];

function CoffeePot() {
  return (
    <svg viewBox="3 0 17 18" shapeRendering="crispEdges" role="img" aria-label="Pixel drawing of a coffee pot" className="block h-[162px] w-[153px]">
      {POT.map(([x, y, w, tone]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height="1" fill={tone ? "var(--ink-faint)" : "var(--ink)"} />
      ))}
    </svg>
  );
}

export function FindArt({ art }: { art: FindArtKey }) {
  switch (art) {
    case "jet-turbine":
      return <JetTurbine />;
    case "starter-homes":
      return <StarterHomes />;
    case "eco-towns":
      return <EcoTowns />;
    case "video-disc":
      return <VideoDisc />;
    case "coffee-pot":
      return <CoffeePot />;
  }
}
