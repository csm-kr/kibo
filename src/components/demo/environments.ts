import type { Locale } from "@/types/menu";

// The places a judge can try on /demo (D1 cards, the top bar, D3 "Try another place") and on the landing page. Each
// opens a working kiosk: four direct-adapter kiosks and two learned kiosks. /demo offers two of them, the burger shop
// and the connecting-ticket machine (owner 12-02: one row of three cards on D1, these two and the KIBO Learn card);
// the airport rail and the metro ticket machine stay on the landing page and open by their own links, and a learned
// kiosk is reached by its own link (/learn, the deck, D1's KIBO Learn card through its run). A place opened by its
// link is shown as the selected place while it is selected (I-426, I-556). Pictures are captures of the running
// app (`npm run shots:landing`, 800x600, the top of each kiosk's first menu screen).

/** A /demo place: what the top bar, the kiosk column's caption and the D1 note say about it. */
export interface DemoPlace {
  kioskId: "malo" | "airport_rail" | "jp_metro" | "jp_transfer" | "doughhouse" | "bunsik";
  /** The kind of place, the card title. */
  place: Record<Locale, string>;
  /** For link text: "Try the burger shop". */
  short: string;
  /** Brand and how KIBO connects to it. */
  how: string;
  /** Who it is for, one sentence (docs/PRD.md personas). */
  persona: string;
  /**
   * The kiosk column's caption on D2, "Kiosk · as installed": what it is (bold) and a note (#1 E). `noteWide`: the note
   * shows from 1366px wide only, where the kiosk's step beside it still has room for two lines (#1 24).
   */
  caption: { name: string; note: string; noteWide?: boolean };
  /** A kiosk KIBO Learn learned: not offered on D1, the top bar, D3 or the landing; open by its own link only. */
  learned?: true;
  /** A direct kiosk /demo shows only while its own link selected it (owner 12-02); the landing page still lists it. */
  byLink?: true;
}

/** A D1 place card: a place with the capture of its kiosk. */
export interface DemoEnvironment extends DemoPlace {
  image: string;
}

export const DEMO_ENVIRONMENTS: DemoEnvironment[] = [
  {
    kioskId: "malo",
    place: { en: "Burger shop", ko: "버거 가게" },
    short: "burger shop",
    how: "MALO BURGER · connected directly",
    persona: "Sunja (72) orders lunch in one sentence.",
    caption: { name: "Kiosk", note: "as installed" },
    image: "/landing/place-malo.webp",
  },
  {
    kioskId: "airport_rail",
    place: { en: "Airport rail", ko: "공항 열차" },
    short: "airport rail",
    how: "SKYLINE AIRPORT RAIL · ticket machine",
    persona: "Mei, a visitor, buys tickets in English while the machine shows Korean.",
    caption: { name: "Ticket machine", note: "as installed", noteWide: true },
    image: "/landing/place-airport_rail.webp",
    byLink: true,
  },
  {
    // A fictional metro operator (data/kiosks/jp_metro.json): 45 destinations under real place names, the fare depends
    // on the place, and the screen starts in Japanese. One sentence in the visitor's own language picks the tickets.
    kioskId: "jp_metro",
    place: { en: "Japan metro", ko: "일본 전철" },
    short: "Japan metro",
    how: "KOHAKU METRO · ticket machine",
    persona: "Jiho, a visitor, buys tickets in Korean while the machine shows Japanese.",
    caption: { name: "Ticket machine", note: "as installed", noteWide: true },
    image: "/landing/place-jp_metro.webp",
    byLink: true,
  },
  {
    kioskId: "jp_transfer",
    place: { en: "Japan rail connections", ko: "일본 환승 발권기" },
    short: "Japan rail connections",
    how: "KOHAKU METRO · connecting tickets",
    persona: "Choose a transfer station for the same destination and see the fare change.",
    caption: { name: "Ticket machine", note: "connecting tickets", noteWide: true },
    image: "/landing/place-jp_transfer.webp",
  },
  {
    kioskId: "doughhouse",
    // One-line titles keep the cards' lines level (I-123); "no integration" moves to the second line.
    place: { en: "Pizza shop", ko: "피자 가게" },
    short: "pizza shop",
    how: "Doughhouse · no integration, learned by KIBO Learn",
    persona: "Our development pizza kiosk: KIBO learned it once and replays orders without AI.",
    caption: { name: "Kiosk", note: "as installed, learned by KIBO" },
    image: "/landing/place-doughhouse.webp",
    learned: true,
  },
  {
    // The kiosk KIBO learned blind in round 4 (bk9-bunsik, built by a separate agent and never seen before its run).
    // A bunsik shop (분식집) sells tteokbokki, gimbap and ramyeon; the owner's word for it, not "snack bar" (I-414).
    kioskId: "bunsik",
    place: { en: "Bunsik shop", ko: "분식집" },
    short: "bunsik shop",
    how: "Boribyeol Bunsik · learned blind by KIBO Learn",
    persona: "Built by another AI agent; KIBO learned it the first time it saw it and replays orders without AI.",
    caption: { name: "Kiosk", note: "as installed, learned by KIBO" },
    image: "/landing/place-bunsik.webp",
    learned: true,
  },
];

export const DEFAULT_ENVIRONMENT = DEMO_ENVIRONMENTS[0];

/** The places /demo offers: the burger shop and the connecting-ticket machine, and any other place only while it is the selected one (I-426). */
export function offeredPlaces(kioskId?: string): DemoEnvironment[] {
  return DEMO_ENVIRONMENTS.filter((e) => (!e.learned && !e.byLink) || e.kioskId === kioskId);
}

/** The landing page's three places, as before 12-02: the pictures there are landing captures, which the connecting-ticket machine has none of. */
export function landingPlaces(): DemoEnvironment[] {
  return DEMO_ENVIRONMENTS.filter((e) => e.kioskId === "malo" || e.byLink);
}

export function demoHref(kioskId: string): string {
  return `/demo?k=${kioskId}`;
}

export function environmentOf(kioskId: string): DemoPlace {
  return DEMO_ENVIRONMENTS.find((e) => e.kioskId === kioskId) ?? DEFAULT_ENVIRONMENT;
}
