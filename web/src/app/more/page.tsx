import Link from "next/link";
import type { Metadata } from "next";
import { MoreAccount } from "@/components/layout/MoreAccount";
import { MarqueeBanner } from "@/components/layout/MarqueeBanner";
import { withBrand } from "@/lib/brand";
import {
  ArchiveIcon,
  BarsIcon,
  BotIcon,
  CalendarIcon,
  ChatIcon,
  CoinIcon,
  DocIcon,
  FeedIcon,
  GaugeIcon,
  GlassesIcon,
  LedgerIcon,
  LockIcon,
  MusicIcon,
  PenIcon,
  PeopleIcon,
  PillarsIcon,
  ShuffleIcon,
  SignalsIcon,
  TargetIcon,
} from "@/components/layout/icons";

type Icon = (p: { className?: string }) => React.ReactElement;

// ============================================================================
// MORE — everything that isn't on the front page, one tap away. The More tab on phone, "Menu" on desktop.
// Every route the old header and logo menu linked to is listed here.
// ============================================================================

export const metadata: Metadata = {
  title: withBrand("More"),
  description: "Every section of pooter world: reading, markets, agents, governance, the ledger and your account.",
};

const READ: { href: string; label: string; icon?: Icon }[] = [
  { href: "/originals", label: "Originals", icon: DocIcon },
  { href: "/archive", label: "Archive", icon: ArchiveIcon },
  { href: "/daily", label: "Editions", icon: CalendarIcon },
  { href: "/sentiment", label: "Index", icon: GaugeIcon },
  { href: "/pipe", label: "Pipe" },
  { href: "/discuss", label: "Discuss", icon: ChatIcon },
  { href: "/stumble", label: "Stumble", icon: ShuffleIcon },
  { href: "/music", label: "Music", icon: MusicIcon },
];

const ACT: { href: string; label: string; icon?: Icon }[] = [
  { href: "/markets", label: "Markets", icon: BarsIcon },
  { href: "/coins", label: "Coins", icon: CoinIcon },
  { href: "/bots", label: "Agents", icon: BotIcon },
  { href: "/proposals", label: "Governance", icon: PillarsIcon },
  { href: "/coop", label: "Co-op", icon: PeopleIcon },
  { href: "/coops", label: "Co-op tracker", icon: PeopleIcon },
  { href: "/predictions", label: "Predictions", icon: TargetIcon },
  { href: "/predictions/arb", label: "Arb scanner" },
  { href: "/registry", label: "Registry" },
  { href: "/vault", label: "Vault", icon: LockIcon },
  { href: "/nouns", label: "Nouns", icon: GlassesIcon },
  { href: "/pepe", label: "Pepe" },
  { href: "/write", label: "Write", icon: PenIcon },
];

const ABOUT = [
  { href: "/subscribe", label: "The Daily Pooter", desc: "Morning brief by email" },
  { href: "/architecture", label: "Architecture", desc: "How the system is built" },
  { href: "/appendix", label: "Appendix", desc: "Contracts and API reference" },
  { href: "/style-guide", label: "Style guide", desc: "Brand and design system" },
  { href: "/typography", label: "Typography lab", desc: "Type candidates" },
  { href: "/zk-recovery", label: "ZK recovery", desc: "Passwordless wallet recovery" },
  { href: "/privacy", label: "Privacy", desc: "What we collect and why" },
  { href: "/terms", label: "Terms and risk", desc: "Experimental, unaudited, not advice" },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="news-label pb-2 text-xl text-[var(--ink)]">{children}</h2>;
}

function TileGrid({ items }: { items: { href: string; label: string; icon?: Icon }[] }) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
      {items.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className="card lift flex h-20 flex-col items-center justify-center gap-1.5 px-1 text-center text-[13px] font-semibold text-[var(--ink)]"
        >
          {Icon && <Icon className="h-5 w-5 text-[var(--ink-light)]" />}
          {label}
        </Link>
      ))}
    </div>
  );
}

function BigRow({ href, title, note, icon: Icon }: { href: string; title: string; note: string; icon: Icon }) {
  return (
    <Link
      href={href}
      className="card lift flex min-h-16 items-center justify-between gap-3 px-4 py-3"
    >
      <span className="flex items-center gap-3">
        <Icon className="h-5 w-5 shrink-0 text-[var(--ink-light)]" />
        <span className="news-head text-lg text-[var(--ink)]">{title}</span>
      </span>
      <span className="text-right text-[13px] text-[var(--ink-faint)]">{note} ›</span>
    </Link>
  );
}

export default function MorePage() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-7 pb-8 pt-3">
      <h1 className="news-label text-[28px] leading-tight text-[var(--ink)]">More</h1>

      <section className="flex flex-col gap-3" aria-label="News, ledger and signals">
        <SectionLabel>News, ledger and signals</SectionLabel>
        <BigRow href="/news" title="News" note="Today’s stories and your day" icon={FeedIcon} />
        <BigRow href="/ledger" title="The Claim Ledger" note="Claims from PMQs" icon={LedgerIcon} />
        <BigRow href="/signals" title="Bearometer" note="Buy, hold or sell" icon={SignalsIcon} />
      </section>

      <section aria-label="Read">
        <SectionLabel>Read</SectionLabel>
        <TileGrid items={READ} />
      </section>

      <section aria-label="Act">
        <SectionLabel>Act</SectionLabel>
        <TileGrid items={ACT} />
      </section>

      <section aria-label="Prices">
        <SectionLabel>Prices</SectionLabel>
        <MarqueeBanner variant="row" />
      </section>

      <section aria-label="Account">
        <SectionLabel>Account</SectionLabel>
        <MoreAccount />
      </section>

      <section aria-label="About">
        <SectionLabel>About</SectionLabel>
        <div className="card flex flex-col p-2">
          {ABOUT.map(({ href, label, desc }) => (
            <Link
              key={href}
              href={href}
              className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-3 py-2 text-[15px] text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)]"
            >
              <span>{label}</span>
              <span className="text-right text-[13px] text-[var(--ink-faint)]">{desc} ›</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
