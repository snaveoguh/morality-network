// The finds: true stories that dropped out of view, each with its receipts.
//
// Rules for adding one:
//  - Every fact in `body` must appear in one of the `receipts`. Prefer the
//    original document over a write-up of it.
//  - Give it a `leadOn` date (YYYY-MM-DD, London) to put it at the top of the
//    front page from that day. The newest date that has arrived leads.

export type FindArtKey = "jet-turbine" | "starter-homes" | "eco-towns" | "video-disc" | "coffee-pot";

export interface Receipt {
  label: string;
  url: string;
}

export interface Find {
  slug: string;
  /** Small line above the title on a card: "Promised in 2015". */
  when: string;
  title: string;
  body: string;
  receipts: Receipt[];
  art: FindArtKey;
  leadOn?: string;
  /** The thing itself, when it is still online. */
  visit?: Receipt;
}

export const FINDS: Find[] = [
  {
    slug: "lucas-plan",
    when: "Proposed in 1976",
    leadOn: "2026-12-22",
    title: "In 1976, arms workers offered to build heat pumps instead",
    body: "Facing job cuts, staff at Lucas Aerospace came up with 150 things their factories could make for ordinary life. The list included wind turbines, kidney machines and hybrid power for vehicles. Managers turned it down.",
    art: "jet-turbine",
    receipts: [
      {
        label: "The workers’ plan, 1976 (PDF, 53 pages)",
        url: "https://ecology.iww.org/PDF/LucasPlan/Lucas-Plan-53pp-alternative%20corporate%20plan.pdf",
      },
      {
        label: "The story of the Lucas Plan, by its campaign group",
        url: "https://lucasplan.org.uk/story-of-the-lucas-plan/",
      },
      {
        label: "Letters, minutes and posters at MayDay Rooms",
        url: "https://maydayrooms.org/archive_item/lucasplan/",
      },
    ],
  },
  {
    slug: "starter-homes",
    when: "Promised in 2015",
    title: "The starter homes that never started",
    body: "The Conservative manifesto promised 200,000 cut-price homes for first-time buyers. By November 2019 the spending watchdog had found none. Almost £174 million had gone on preparing sites, which were then used for housing more generally.",
    art: "starter-homes",
    receipts: [
      {
        label:
          "National Audit Office, Investigation into Starter Homes, 5 November 2019 (paragraphs 4, 7 and 10)",
        url: "https://www.nao.org.uk/wp-content/uploads/2019/11/Investigation-into-starter-homes-Summary.pdf",
      },
    ],
  },
  {
    slug: "eco-towns",
    when: "Promised in 2007",
    title: "Ten green towns, then four, then one",
    body: "Gordon Brown told the Labour conference he would aim for ten eco-towns. Four sites were approved in 2009. The next government scrapped the policy in 2015 everywhere except Bicester.",
    art: "eco-towns",
    receipts: [
      {
        label: "Brown’s conference pledge, reported by Building, 24 September 2007",
        url: "https://www.building.co.uk/news/gordon-brown-pledges-to-double-eco-towns/3095987.article",
      },
      {
        label: "Government announcement, 16 July 2009 (archived)",
        url: "https://web.archive.org/web/20090803204842/http://www.communities.gov.uk/news/corporate/1284621",
      },
      {
        label: "Statement to Parliament, 5 March 2015",
        url: "https://www.theyworkforyou.com/wms/?id=2015-03-05.HCWS352.h",
      },
    ],
  },
  {
    slug: "bbc-domesday",
    when: "Published in 1986",
    title: "A million people described Britain. Few could play the disc",
    body: "For the 900th birthday of the Domesday Book, the BBC asked the public to record everyday life. It came out on video discs that needed a special player. The whole kit cost about £4,000, too much for many schools.",
    art: "video-disc",
    receipts: [
      {
        label: "The National Archives catalogue entry",
        url: "https://discovery.nationalarchives.gov.uk/details/r/C16160",
      },
      {
        label: "How it was rescued, by the people who did it, 2003",
        url: "https://web.archive.org/web/2012/http://www.ariadne.ac.uk/issue36/tna",
      },
      { label: "The Centre for Computing History", url: "https://www.computinghistory.org.uk/domesday/" },
    ],
  },
  {
    slug: "coffee-pot",
    when: "Online since the 1990s",
    title: "The first webcam watched a coffee pot, and its page is still up",
    body: "Cambridge researchers were tired of taking the stairs only to find the pot empty, so they pointed a camera at it. By 1998 the picture had been viewed two million times. It was switched off in 2001 and the pot sold for £3,350.",
    art: "coffee-pot",
    visit: { label: "Visit the old page", url: "https://www.cl.cam.ac.uk/coffee/" },
    receipts: [
      {
        label: "The story, by one of the people who built it, 1995",
        url: "https://www.cl.cam.ac.uk/coffee/qsf/coffee.html",
      },
      { label: "Coffee pot timeline", url: "https://www.cl.cam.ac.uk/coffee/qsf/timeline.html" },
    ],
  },
];
