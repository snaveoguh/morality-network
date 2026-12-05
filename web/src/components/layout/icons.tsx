// Line icons for the direction C chrome (header, tab bar, More). 24px grid,
// 2px stroke, currentColor — they take the ink of whatever holds them.

type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </Svg>
  );
}

export function FeedIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 5h16M4 10h16M4 15h10M4 20h10" />
    </Svg>
  );
}

export function LedgerIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M9 11l2 2 4-4" />
    </Svg>
  );
}

export function SignalsIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 17l5-6 4 3 6-8 3 3" />
    </Svg>
  );
}

export function MoreIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </Svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

// ── Section icons for the More tiles (same 24px grid, 2px stroke) ──

export function DocIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M9 12h7M9 16h5" />
    </Svg>
  );
}

export function ArchiveIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 4h18v4H3z" />
      <path d="M5 8v12h14V8M10 12h4" />
    </Svg>
  );
}

export function CalendarIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5" />
    </Svg>
  );
}

export function GaugeIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="M12 17l4-5" />
    </Svg>
  );
}

export function ChatIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 5h16v11H9l-5 4z" />
    </Svg>
  );
}

export function ShuffleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3" />
    </Svg>
  );
}

export function MusicIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 18V5l11-2v13" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="17.5" cy="16" r="2.5" />
    </Svg>
  );
}

export function BarsIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" />
    </Svg>
  );
}

export function CoinIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v8M9.5 10h4M9.5 14h4" />
    </Svg>
  );
}

export function BotIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 8h14v11H5zM12 4v4" />
      <path d="M9 13h.01M15 13h.01M9 16h6" />
    </Svg>
  );
}

export function PillarsIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 9l9-5 9 5M4 20h16M6 10v7M10 10v7M14 10v7M18 10v7" />
    </Svg>
  );
}

export function PeopleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 6" />
    </Svg>
  );
}

export function TargetIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12h.01" />
    </Svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
    </Svg>
  );
}

export function GlassesIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 10h18M5 10h6v6H5zM13 10h6v6h-6z" />
    </Svg>
  );
}

export function PenIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 20l4-1 11-11-3-3L5 16z" />
      <path d="M14 7l3 3" />
    </Svg>
  );
}

export function MailIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 6h18v12H3z" />
      <path d="M3 7l9 6 9-6" />
    </Svg>
  );
}
