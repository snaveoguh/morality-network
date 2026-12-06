export const BRAND_NAME =
  process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "pooter world";

export const BRAND_DOMAIN =
  process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim() || "pooter.world";

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || `https://${BRAND_DOMAIN}`;

export function withBrand(title: string): string {
  return `${title} — ${BRAND_NAME}`;
}

// ── Co-op console brand ────────────────────────────────────────────────────
// Everything the /admin console shows about *whose* console it is comes from
// here, so a second co-operative can run the same console by setting env
// vars, with no code change. Nothing in src/app/admin may hard-code the
// society's name, register entry, token symbol, logo or colours.

export interface CoopBrand {
  /** Registered name of the society, e.g. "Morality Co-operative Ltd". */
  societyName: string;
  /** Short name for headings and the tab title. */
  shortName: string;
  /** Name of the console itself. */
  consoleName: string;
  /** Regulator's register number (FCA mutuals register for UK societies). */
  registerNumber: string;
  /** Who keeps the register, in plain words. */
  registerLabel: string;
  /** Public link to the register entry; null hides the link. */
  registerUrl: string | null;
  /** Statute the society is registered under. */
  legalForm: string;
  /** Symbol of the platform's off-chain balance unit (e.g. "MO"). */
  tokenSymbol: string;
  /** Optional logo (path under /public or absolute URL). Null = monogram. */
  logoSrc: string | null;
  /** Two-letter monogram shown when there is no logo. */
  monogram: string;
  /** Console colours. Ink and paper follow the site theme unless set. */
  colors: { ink: string | null; paper: string | null; accent: string };
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function envText(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

function envColor(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && HEX_COLOR.test(trimmed) ? trimmed : null;
}

function monogramOf(name: string): string {
  const letters = name
    .replace(/\b(ltd|limited|co-operative|cooperative|society)\b/gi, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase());
  return (letters.join("").slice(0, 2) || name.slice(0, 2)).toUpperCase();
}

/**
 * Build the co-op brand from an env-like record. Exported for tests; the app
 * uses COOP_BRAND. NEXT_PUBLIC_ so client components see the same values.
 */
export function coopBrandFrom(env: Record<string, string | undefined>): CoopBrand {
  const societyName = envText(env.NEXT_PUBLIC_COOP_SOCIETY_NAME, "Morality Co-operative Ltd");
  const shortName = envText(env.NEXT_PUBLIC_COOP_SHORT_NAME, societyName.replace(/\s+(Ltd|Limited)\.?$/i, ""));
  const registerNumber = envText(env.NEXT_PUBLIC_COOP_REGISTER_NUMBER, "4621");
  const defaultRegisterUrl =
    registerNumber === "4621" ? "https://mutuals.fca.org.uk/Search/Society/30459" : "";
  const registerUrl = envText(env.NEXT_PUBLIC_COOP_REGISTER_URL, defaultRegisterUrl) || null;
  return {
    societyName,
    shortName,
    consoleName: envText(env.NEXT_PUBLIC_COOP_CONSOLE_NAME, "Co-op console"),
    registerNumber,
    registerLabel: envText(env.NEXT_PUBLIC_COOP_REGISTER_LABEL, "FCA mutuals register"),
    registerUrl,
    legalForm: envText(
      env.NEXT_PUBLIC_COOP_LEGAL_FORM,
      "Co-operative and Community Benefit Societies Act 2014",
    ),
    tokenSymbol: envText(env.NEXT_PUBLIC_COOP_TOKEN_SYMBOL, "MO"),
    logoSrc: env.NEXT_PUBLIC_COOP_LOGO_SRC?.trim() || null,
    monogram: envText(env.NEXT_PUBLIC_COOP_MONOGRAM, monogramOf(shortName)).slice(0, 2),
    colors: {
      ink: envColor(env.NEXT_PUBLIC_COOP_COLOR_INK),
      paper: envColor(env.NEXT_PUBLIC_COOP_COLOR_PAPER),
      // Union red by default: used for marks and rules, never for text on black.
      accent: envColor(env.NEXT_PUBLIC_COOP_COLOR_ACCENT) ?? "#c8102e",
    },
  };
}

// Literal process.env.X reads so Next inlines them into client bundles.
export const COOP_BRAND: CoopBrand = coopBrandFrom({
  NEXT_PUBLIC_COOP_SOCIETY_NAME: process.env.NEXT_PUBLIC_COOP_SOCIETY_NAME,
  NEXT_PUBLIC_COOP_SHORT_NAME: process.env.NEXT_PUBLIC_COOP_SHORT_NAME,
  NEXT_PUBLIC_COOP_CONSOLE_NAME: process.env.NEXT_PUBLIC_COOP_CONSOLE_NAME,
  NEXT_PUBLIC_COOP_REGISTER_NUMBER: process.env.NEXT_PUBLIC_COOP_REGISTER_NUMBER,
  NEXT_PUBLIC_COOP_REGISTER_LABEL: process.env.NEXT_PUBLIC_COOP_REGISTER_LABEL,
  NEXT_PUBLIC_COOP_REGISTER_URL: process.env.NEXT_PUBLIC_COOP_REGISTER_URL,
  NEXT_PUBLIC_COOP_LEGAL_FORM: process.env.NEXT_PUBLIC_COOP_LEGAL_FORM,
  NEXT_PUBLIC_COOP_TOKEN_SYMBOL: process.env.NEXT_PUBLIC_COOP_TOKEN_SYMBOL,
  NEXT_PUBLIC_COOP_LOGO_SRC: process.env.NEXT_PUBLIC_COOP_LOGO_SRC,
  NEXT_PUBLIC_COOP_MONOGRAM: process.env.NEXT_PUBLIC_COOP_MONOGRAM,
  NEXT_PUBLIC_COOP_COLOR_INK: process.env.NEXT_PUBLIC_COOP_COLOR_INK,
  NEXT_PUBLIC_COOP_COLOR_PAPER: process.env.NEXT_PUBLIC_COOP_COLOR_PAPER,
  NEXT_PUBLIC_COOP_COLOR_ACCENT: process.env.NEXT_PUBLIC_COOP_COLOR_ACCENT,
});

/** Tab title for console pages: "Members — Co-op console · Morality Co-operative". */
export function withCoopBrand(title: string, brand: CoopBrand = COOP_BRAND): string {
  return `${title} — ${brand.consoleName} · ${brand.shortName}`;
}
