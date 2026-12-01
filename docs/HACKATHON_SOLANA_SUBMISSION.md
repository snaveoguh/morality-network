# Claim Ledger markets — Solana "Perps and Prediction Markets" hackathon

Draft submission. Submissions close Tuesday 8 December 2026, 4:00pm ET.
Status of every claim below is in the pull request description; anything not
yet run on devnet is marked there.

## One line

Prediction markets on whether a claim made in the UK Parliament will be rated
true, opened from a public claim ledger and resolved by that ledger's
published, human-reviewed verdict and its sources.

## What it is

pooter.world keeps a Claim Ledger: every Wednesday it reads Prime Minister's
Questions from Hansard, extracts the checkable claims word for word, links
each to the official record, and later publishes a verdict (true, false,
partially true, unresolved) with the documents it rests on. A person reviews
every verdict before it is published.

Claim Ledger markets put a price on each of those claims while the verdict is
still open:

- After PMQs, a market opens on each checkable claim. The question is always
  the same: **will the Claim Ledger publish a verdict of TRUE on this claim?**
- Anyone with a Solana wallet can buy YES or NO. The price is the crowd's
  forecast that the claim holds up.
- When the ledger publishes its verdict, the market resolves and the page
  shows a receipt: the verdict, the evidence links, who reviewed it, the
  ledger's Merkle root for that claim, and the Solana transaction.

Everything runs on Solana devnet with mock USDC from a faucet. It is play
money, labelled as such on every page.

## Who it is for

- **People who follow politics and want to be right about it.** A claim at
  PMQs is usually forgotten by Thursday. A price gives a reason to come back
  when the record is checked.
- **Journalists and researchers.** A market price is a quick read on which
  claims informed people doubt, before the check is done.
- **The ledger itself.** A claim with a lot of trading and a price near 50%
  is one worth reviewing first.

The problem: fact-checks arrive late and few people read them. A forecast
market gives the check an audience and a deadline.

## Why Solana

- **The pm-AMM.** Markets use Spark's pm-AMM ("Predict"), the Paradigm
  prediction-market AMM. It is built for this shape of market: a binary
  outcome with a known end date, where liquidity should concentrate as the
  date approaches. A single 50 mUSDC seed is enough to open a tradeable
  market, which matters when opening several small markets a week.
- **Cost.** One market per claim, several claims per week. Creating a market
  costs about 0.05 SOL in rent and a trade costs a fraction of a cent, so
  small-stakes markets on individual claims are workable.
- **Speed and wallets.** Trades confirm in about a second, and the Wallet
  Standard means Solflare and Phantom work with no adapter code per wallet.

The pm-AMM is the core of the product: every market is a pm-AMM market, and
the site does creation, pricing, trading, resolution and claiming through it.

## What was built during the hackathon week

All of this is in `web/` on the branch `feat/solana-claim-markets`:

- **pm-AMM wrapper** (`web/src/lib/pm-amm/`): a client pinned to devnet (it
  checks the RPC's genesis hash and refuses any other cluster), market
  creation from a ledger claim, price and state reads, resolution.
- **The resolution rule** (`outcome.ts`), tested: TRUE resolves YES; false,
  partially true or unresolved resolve NO; no verdict within 14 days of
  trading closing resolves NO.
- **Storage**: migration `019_ledger_claim_markets.sql`, one row per claim
  with the market address, outcome and receipt.
- **Two scheduled jobs**: one opens markets on the week's checkable claims,
  one resolves ended markets from published verdicts and stores the receipt.
- **Pages**: `/ledger/markets` (all markets with live prices) and
  `/ledger/markets/<claim id>` (quote, Hansard link, rule, price, buy YES /
  buy NO, claim winnings, receipt). Public JSON at `/api/ledger/markets`.
- **Wallets**: Solana Wallet Standard, Solflare first, then Phantom. A button
  sends 1,000 play-money mUSDC to the connected wallet.
- **Proof script**: `npm run pm-amm:proof` runs faucet → create → buy →
  resolve → claim on devnet.

The Claim Ledger itself (Hansard ingest, extraction, review queue, verdicts,
Merkle roots) existed before the hackathon and is not part of the entry.

## Known limits

- **Creator-resolved.** The pm-AMM has no oracle and no dispute step: the
  account that created a market resolves it. Here that account is the
  ledger's. The safeguards are off-chain: the verdict is human-reviewed, its
  evidence is public, it can be disputed at `/ledger/dispute`, and the
  receipt ties the on-chain resolution to the exact verdict used.
- **Binary only, no void.** A "partially true" verdict resolves NO. The rule
  is shown on every market page before anyone trades.
- **Devnet and play money.** Mock USDC with no value. Nothing can be cashed
  out. There is no mainnet deployment and none is planned for this entry.
- **Review can be slower than the market.** If the ledger has not published
  a verdict 14 days after trading closes, the market resolves NO.
- **Users need devnet SOL** for fees, from a public faucet.
- **Single seed.** Each market starts with 50 mUSDC of liquidity from the
  ledger's account, so large trades move the price a lot.

## Demo video — 2 minutes, shot list

| Time | Shot | Say |
|---|---|---|
| 0:00–0:12 | `/ledger`: this week's PMQs claims, a quote with its Hansard link | "Every week pooter.world records the checkable claims made at Prime Minister's Questions, word for word, linked to Hansard." |
| 0:12–0:25 | Click "Claim Markets" → `/ledger/markets`: list with prices and time left; pause on the "Devnet · play money" notice | "Each checkable claim gets a market. One question: will the ledger rate this claim true? This is devnet, play money." |
| 0:25–0:40 | Open one market: the quote, "Read it in Hansard", then the resolution rule | "The rule is on the page before you trade. True pays YES. Anything else, including partially true, pays NO." |
| 0:40–0:55 | Connect Solflare (wallet popup), press "Get 1,000 play-money mUSDC", balance updates | "Connect a Solana wallet, take some mock USDC from the faucet." |
| 0:55–1:15 | Type 25, show the preview line, press Buy YES, approve in wallet, price moves, "View transaction" opens the explorer | "Buy YES. The trade goes through Spark's pm-AMM, and the price moves." |
| 1:15–1:30 | Cut to `/ledger/review` (reviewer view): a person approves the verdict with its evidence | "Markets don't resolve on anyone's say-so. A person reviews the verdict against the sources and publishes it." |
| 1:30–1:48 | Back on the market page, now "Resolved YES": scroll the receipt — verdict, evidence links, reviewer, Merkle root, Solana transaction | "When the verdict is published the market resolves, and you get a receipt: the verdict, the evidence, who reviewed it, and the Solana transaction." |
| 1:48–1:56 | Press "Claim winnings", mUSDC balance goes up | "Winning tokens pay one mock dollar each." |
| 1:56–2:00 | `/ledger/markets` again | "Claim Ledger markets. The record, with a price on it." |

Recording notes: use a short-duration market (the proof script's 300 seconds)
so open → resolved fits one take, or record the resolved half on a market
opened earlier. Keep the devnet notice in frame whenever a price is shown.

## Links for the form

- Repository: https://github.com/snaveoguh/morality-network (branch `feat/solana-claim-markets`)
- pm-AMM program (devnet): `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- Mock USDC mint (devnet): `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- Devnet market address and transaction signatures: see the pull request.
