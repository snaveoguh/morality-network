---
name: pooter-brand
description: Brand and UI rules for pooter.world (pooter world): type, colour, the wordmark, tagline, layout, ledger cards, charts and what to avoid. Load before designing, mocking up or building ANY pooter.world screen, component, page, chart, OG image or social graphic, and whenever Hugo gives design feedback on the site, so the rule gets recorded here. Living document: append each new decision with its date.
---

# pooter world: brand rules

These rules come from Hugo's review rounds. When he gives new design feedback, add it here in the same session (rule + date + one-line why), and remove any rule it replaces.

Reference mockups: the Design canvas "Pooter Mobile-First Redesign" (claude.ai/artifact/XFyFMSTQHMEEd1H4494czY).

## Direction (2026-10-28)
- **Mobile first.** Design at 390 px first, then tablet (820 portrait / 1024), then desktop.
- **A record with news, not news with a record** (Hugo, 2026-10-30; replaces "a feed first"). pooter world is a global public information source that helps people understand politics, vote and get involved. The home page opens with an **Accountability record** band (live Corrections Register figures, this week's claims, pledges) above the fold, and the news feed sits underneath. Why: funders and new readers judge the site by its first screen, and the record is what makes it different.
- **No crypto or market headlines at the top of the site** (Hugo, 2026-10-30): not in the header ticker, the trending row or the lead slot. They live in Signals/Bearometer and their own sections. **Exception: Trending coins** (Hugo, 2026-12-05): a row of coin cards (logo, name, price as a `numeral`, 24h change with ▲/▼ in one ink) sits on the home page directly *below* the Accountability record band, never above it. No CoinGecko sparkline images (they are red/green).
- Every other feature (Pipe, Agents, Index, Originals, Archive, Governance, Co-op, Markets, wallet, chain, theme, translate) sits one tap away in **More**, not on the front page.
- **Direction C, the serif broadsheet, is CHOSEN** (2026-10-28). Use canvas artboards `HomeC` (phone) and `TabletC` (tablet, ledger as a right-hand rail) as the reference. A and B are retired.
- Bottom tab bar on phone: **Feed / Search / Ledger / Signals / More**.

## Wordmark and blackletter
- Blackletter (UnifrakturCook) is used **only** for the "pooter world" wordmark and the "pw" mark. Nothing else: no section titles, no "The Claim Ledger", no headings. (2026-10-28)

## Tagline
- One line under the wordmark that states the problem in moral terms. It replaces "A public ledger of world events and their interpretation."
- REJECTED: "Everyone claims the moral high ground. We check the record." Hugo wants something better. (2026-10-28)
- **Wordplay motif (marketing):** "Accountability record" ↔ "Record accountability". The same spelling flips meaning: REC-ord is the noun (what we keep), re-CORD is the verb (what we do). Motion and marketing pieces can animate the two words swapping places. The site masthead stays static on "Accountability record". If the swap ever appears on-site, it runs once and respects `prefers-reduced-motion`. (Hugo, 2026-10-28)
- **Final line: "Accountability record"** (Hugo, 2026-10-28). Set in the serif, upright, slightly letter-spaced, secondary ink, centred under the wordmark. Taglines stay short and calm and never accuse anyone by name or by group (the ledger is under solicitor review).

## Type
- Headlines: **Newsreader** (500 for headlines, 600 for section labels). Archivo Black is retired from the front page with direction C.
- Body and UI: **Inter**.
- Meta (dates, counts, prices): JetBrains Mono, used sparingly. Prefer plain Inter for bylines and source lines.
- **Figures are Swiss bold** (Hugo, 2026-12-05; replaces serif and mono numbers): balances, stats, counts, scores and vote tallies use the `numeral` utility (Inter Tight 700, tabular lining digits, tight tracking). Never Newsreader for a number that is the point of the element. Why: Hugo hated the serif numerals; numbers should read bold and plain.

## Depth system (Hugo, 2026-12-04; replaces lines, double rules and cream paper)
Why: the site felt flat and AI-generated. Content (headlines, body, images) should lead; chrome should recede.
- **No lines.** Sections are **white cards on a light grey ground** (light: ground `--paper` #f3f3f4, card `--surface` #fff; dark: #0b0b0c / #161618), separated by space and soft shadow. No hairlines, no double rules, no border-b-2 page headers.
- **Card up every component.** Each component is a self-contained `card` (radius 16px, `--shadow-1`, `container-type: inline-size`) and lays itself out with container queries (`@xl:`, `@2xl:`…) instead of viewport breakpoints, so it works at any width and crops cleanly for screenshots and social.
- **Lift on hover.** Interactive cards use `lift`: rise 3px, shadow grows to `--shadow-3`, tilt ±0.5° (alternating siblings), like picked-up windows. Off under `prefers-reduced-motion`.
- **Liquid glass for anything floating** (sticky header, tab bar, dropdowns, mega menus, popovers, toasts): `glass` = translucent surface + 20px backdrop blur + inner highlight edge.
- **Icons replace words; hover reveals the word** (`icon-reveal` + `<span class="reveal">`). Always keep an aria-label.
- Controls are soft grey pills (`ctl`), no outlines. Inputs are rounded, borderless, shadow on focus.
- **Loading:** every route has a `loading.tsx` that renders a skeleton shaped like that page (table, dashboard, article, profile, gallery, list, prose, tiles) from `web/src/components/shared/Skeleton.tsx`: grey bones in white cards, a soft sweep, static under reduced motion. A new page ships with its skeleton. Skeleton fill is `--skel`, never `--rule-light`. (Hugo, 2026-12-04)
- **Hide what is off.** A panel for a feature that is switched off, empty or erroring is not shown at all (no "not enabled", "restricted" or "coming soon" boxes). Pages still get a plain empty state so they are never blank. Explainers fold into a `<details>` "How X works". (Hugo, 2026-12-04)
- **Markets is public, informative and read only** (Hugo, 2026-12-29; replaces "viewing is open to everyone"): chart and indicators, narratives, liquidation map, spreads. No deposits, wallet actions, rating or trading. The bot's own account (balance, wallet, PnL, positions, trades, vault) is operator only, at `/operator/trading`, and the APIs enforce it. Why: Hugo wants those figures for himself only.
- **Trading account page** (`/operator/trading`; layout from Hugo, 2026-12-04): leads with one hero card: status dot + venue + account, then the balance as the biggest thing on the page (`numeral`, ~112px wide / 56px phone), then four figures (net PnL after fees, open PnL, realised PnL, win rate) and the PnL-window pills. Then open positions (only if any, with Opened in UTC and Held; a dash when unknown), trade history, vault figures. View only. Long/short and gains/losses are words and ▲/▼ in one ink.
- **No fake certainty.** Never show a model score as "confidence N%". Show what it is ("3 for · 3 neutral", "signal score 62/100"). (Hugo, 2026-12-04)
- Tokens and utilities live at the end of `web/src/app/globals.css` (DEPTH SYSTEM). Reference page: `/coins`.

## Colour
- Ink #0d0d0d on light, #f2ede2 on dark; secondary and faint inks as in `globals.css`.
- **No red text on black**, and no red/green meaning. (2026-10-28)
- Never navy or teal.

## Components
- **"Your day" AI brief opens the home page** (Hugo, 2026-11-02): an AI rundown of the last 24 hours with topic chips the reader can pick (remembered on their device) and an "Ask" box that prompts typing, with suggested questions. Politics slider and Accountability record follow it. Every point and answer cites the feed stories it came from; points citing nothing are dropped. Without AI it lists the most-covered stories plainly; the ask box hides. Default topic excludes crypto/markets (rule above). Code: `web/src/lib/day-brief.ts`, `web/src/components/brief/`. Why: Hugo wants the site more AI-driven and useful to people arriving each day.
- **Politics slider at the top of the home page** (Hugo, 2026-10-31): 3 to 6 stories, image + headline (Newsreader) + plain source line, strictly UK politics or global politics relevant to the UK (no markets, crypto, sport, celebrity), refreshing live as stories come in; the Accountability record band follows it. **One story at a time at every width** (Hugo, 2026-12-04; replaces three across from 1024): on wide containers it is image left, big Newsreader headline right; on phone image over headline (swipe, "1 / 6" counter); auto-advance pauses on hover/touch and is off under reduced motion. Rules in `web/src/lib/politics-slider.ts`. Why: brings the page to life without losing the record.
- **Lead image goes above the main headline**, at the top of the page. Don't bury it inside the article.
- **Search is prominent.** It has suggested and trending topics instead of a wall of tags. Filters (Section, Region, Bias, Source) are collapsed rows inside Search, not on the front page.
- **Trending** is a single plain-text row of topics under the masthead.
- **Claim Ledger** appears as cards that scroll sideways on phone, and as a right-hand rail on tablet/desktop. Show the speaker name, then the quote in serif, then a quiet status line ("PMQs 21 Oct · awaiting review").
- **No stamps, badges or "VERIFIED/UNVERIFIED" seals.** Hugo says they look AI-generated and unprofessional. Status is plain small text. (2026-10-28)
- **Bearometer** (the buy/hold/sell signals app, formerly "barometer") has its own tab and a card in the feed.
- Source lines show the outlet and its rated bias in plain words (Left, Lean left, Centre, Right). Don't colour-code bias red/blue.

## Charts
- Make our own charts from data we crawl or collect live (feed bias mix, ledger claims, signals). Put each chart in a white card with ink bars and a plain-language title that states the finding, then a source line with the date and "updates live". (2026-10-28)
- Use one ink colour. Never encode meaning with red vs. green or red vs. blue.

## Content
- Use only real data in mockups (pull from prod APIs: `/api/feed`, `/api/ledger/claims`). Missing facts become `[PLACEHOLDER]`. Never invent stats or verdicts.
- Keep copy plain and factual, with no hype.
