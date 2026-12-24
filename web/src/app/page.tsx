import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { FindCard, LeadFind } from "@/components/front/Finds";
import { LeadForm, SignUpForm } from "@/components/front/FrontForms";
import { LedgerFigures } from "@/components/front/LedgerFigures";
import { SectionLink } from "@/components/layout/SectionLink";
import { BRAND_NAME, SITE_URL, TAGLINE } from "@/lib/brand";
import { pickFinds } from "@/lib/finds";

// ============================================================================
// FRONT PAGE — "Digging up what got buried" (approved 2026-12-22)
//
// One find leads each day, with its receipts. Then: the daily email, more
// finds, the Claim Ledger (the evidence behind it), a box for leads, and the
// trader "under glass". The news feed that used to be here is at /news.
// ============================================================================

export const revalidate = 900; // also rolls the lead over within 15 min of midnight
export const maxDuration = 30;

const DESCRIPTION =
  "True stories that dropped out of view, dug up with the proof. Broken promises, lost ideas and the forgotten web.";

export function generateMetadata(): Metadata {
  const { lead } = pickFinds(new Date());
  const title = `${BRAND_NAME}: ${TAGLINE}`;
  const shareTitle = lead?.title ?? title;
  return {
    title,
    description: DESCRIPTION,
    openGraph: { title: shareTitle, description: DESCRIPTION, type: "website", siteName: BRAND_NAME, url: SITE_URL },
    twitter: { card: "summary_large_image", title: shareTitle, description: DESCRIPTION },
  };
}

const H2 = "font-news text-balance text-[clamp(30px,3.6vw,46px)] font-medium leading-[1.08]";
const BODY = "text-pretty text-base leading-[1.55] text-[var(--ink-light)]";
const TEXT_LINK = "flex min-h-11 items-center self-start text-base font-semibold underline underline-offset-4";

/** What we will publish for each long-term bet. */
const BET_CARD = ["The bet", "Why we made it", "How long we’ll hold", "Cost so far", "What would prove us wrong"];

export default function FrontPage() {
  const now = new Date();
  const { lead, rest } = pickFinds(now);

  return (
    <div className="flex flex-col gap-[clamp(40px,5vw,68px)] pb-10 pt-2">
      {lead && <LeadFind find={lead} now={now} />}

      <section aria-labelledby="mail-title" className="flex flex-wrap items-end justify-between gap-x-12 gap-y-5">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-2">
          <h2 id="mail-title" className={H2}>
            One find a day, by email
          </h2>
          <p className={BODY}>Something forgotten, and the proof that it happened.</p>
        </div>
        <SignUpForm />
      </section>

      <section id="finds" tabIndex={-1} aria-labelledby="finds-title" className="outline-none flex flex-col gap-[22px]">
        <h2 id="finds-title" className={H2}>
          More from the dig
        </h2>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {rest.map((find) => (
            <FindCard key={find.slug} find={find} />
          ))}
        </div>
      </section>

      <section aria-labelledby="ledger-title" className="flex flex-wrap items-center gap-x-16 gap-y-6">
        <div className="flex min-w-0 flex-[1.2_1_330px] flex-col gap-3.5">
          <h2 id="ledger-title" className={H2}>
            Today’s claims are tomorrow’s finds
          </h2>
          <p className={`${BODY} max-w-[56ch]`}>
            Every week we write down what is said at Prime Minister’s Questions, word for word, so nobody has to
            remember it later. That record is the Claim Ledger.
          </p>
          <Link href="/ledger" className={TEXT_LINK}>
            Open the Claim Ledger
          </Link>
        </div>
        <Suspense fallback={null}>
          <LedgerFigures />
        </Suspense>
      </section>

      <section
        id="dig"
        tabIndex={-1}
        data-theme="light" // the panel stays cream in dark mode, so its inks do too
        aria-labelledby="dig-title"
        className="outline-none flex flex-wrap gap-x-16 gap-y-7 rounded-2xl bg-[#f2ede2] p-[clamp(24px,4.4vw,56px)] text-[var(--ink)]"
      >
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3.5">
          <h2 id="dig-title" className={H2}>
            Know something we should dig up?
          </h2>
          <p className={BODY}>
            A promise everyone forgot, a page that vanished, a story that stopped halfway. Send us the thread and we’ll
            pull it.
          </p>
        </div>
        <LeadForm />
      </section>

      <section aria-labelledby="glass-title" className="flex flex-wrap gap-x-16 gap-y-7">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5">
          <h2 id="glass-title" className={H2}>
            Under glass: a small pot of money, in full view
          </h2>
          <p className={BODY}>
            Our software trades with a small pot of our own money. In the 30 days to 22 December 2026 it made $6.87,
            then paid $8.07 in fees. So we plan to make fewer, longer bets, and show the thinking behind each one.
          </p>
          <p className="text-pretty text-sm leading-normal text-[var(--ink-faint)]">
            Watch only. You can’t put money in. Not financial advice.
          </p>
          <Link href="/markets" className={TEXT_LINK}>
            Watch it work
          </Link>
        </div>
        <div className="min-w-0 flex-[1.2_1_320px] rounded-2xl bg-[var(--surface)] p-[clamp(24px,2.6vw,36px)]">
          <h3 className="pb-2 text-[15px] text-[var(--ink-light)]">For every long-term bet, we’ll show you:</h3>
          <ul>
            {BET_CARD.map((row) => (
              <li key={row} className="font-news py-2 text-[22px] leading-tight">
                {row}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* lg:pr-16 keeps the text clear of the mascot in the bottom corner. */}
      <footer className="flex flex-wrap justify-between gap-x-8 gap-y-2 text-sm text-[var(--ink-faint)] lg:pr-16">
        <p>
          Published by{" "}
          <a
            href="https://mutuals.fca.org.uk/Search/Society/30459"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            Morality Co-operative Ltd
          </a>
        </p>
        <p className="text-pretty">
          Got something wrong?{" "}
          <SectionLink href="/#dig" className="underline underline-offset-2">
            Tell us
          </SectionLink>{" "}
          and we’ll correct it in public.
        </p>
      </footer>
    </div>
  );
}
