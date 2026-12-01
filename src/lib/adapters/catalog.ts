import { z } from "zod";
import airportRail from "../../../data/kiosks/airport_rail.json";
import jpMetro from "../../../data/kiosks/jp_metro.json";
import malo from "../../../data/kiosks/malo.json";
import bunsik from "../../../skills/bunsik.json";
import doughhouse from "../../../skills/doughhouse.json";
import type {
  KioskData,
  KioskLocale,
  KioskVocabulary,
  LocalizedName,
  MenuItem,
  MenuOption,
  OptionGroup,
  Variant,
} from "@/types/menu";
import { railMenuItem, TRANSFER_KIOSK_ID, transferKiosk } from "@/lib/kiosk/transfer";
import { learnedToKiosk, skillSchema } from "./learned";

export type KioskId = "malo" | "doughhouse" | "airport_rail" | "bunsik" | "jp_metro" | typeof TRANSFER_KIOSK_ID;

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}

// `ja` only where the kiosk's screen offers Japanese (K1); the AI never gets it (menuForModel).
const localizedName = z.strictObject({ ko: z.string(), en: z.string(), ja: z.string().min(1).optional() });
const variant = z.enum(["single", "set", "largeSet"]);
/** Food photos live in /menu/, other kiosks' pictograms in /kiosks/<kioskId>/. */
const imagePath = z.string().regex(/^\/(menu|kiosks)\//);
const won = z.number().int();

const menuOption = z.strictObject({
  optionId: z.string(),
  name: localizedName,
  image: imagePath.optional(),
  priceDelta: won,
  soldOut: z.boolean(),
});

const optionGroup = z.strictObject({
  groupId: z.string(),
  name: localizedName,
  appliesTo: z.array(variant),
  required: z.boolean(),
  min: z.number().int().min(0),
  max: z.number().int().min(1),
  defaultOptionIds: z.array(z.string()),
  options: z.array(menuOption).min(1),
});

const menuItem = z.strictObject({
  itemId: z.string(),
  name: localizedName,
  category: z.string(),
  image: imagePath,
  subtitle: localizedName.optional(),
  // A place sold as a destination (the metro ticket machine): its hiragana reading, and what else people call it.
  kana: z.string().regex(/^\p{Script=Hiragana}+$/u).optional(),
  aliases: z.array(z.string().min(1)).optional(),
  kcal: z.number().int().min(0).nullable(),
  badge: z.enum(["best", "new"]).nullable(),
  allergens: z.array(z.string()),
  soldOut: z.boolean(),
  availableHours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/).nullable(),
  variants: z.array(z.strictObject({ variant, price: won.min(0) })).min(1),
  optionGroups: z.array(optionGroup),
});

const dineOption = z.strictObject({ name: localizedName, image: imagePath });

export const kioskSchema: z.ZodType<KioskData> = z.strictObject({
  kioskId: z.string(),
  kind: z.literal("direct"),
  // A note for people about where this data comes from; no screen shows it and the AI never gets it.
  about: z.string().min(1).optional(),
  domain: z.enum(["food", "ticket"]),
  brand: z.strictObject({ name: localizedName, tagline: localizedName }),
  hero: imagePath.optional(),
  theme: z.strictObject({
    primary: z.string(),
    primaryDark: z.string(),
    primaryTint: z.string(),
    accent: z.string(),
    background: z.string(),
    panel: z.string().optional(),
  }),
  // The language the kiosk screen starts in: Korean or English, or Japanese on the metro ticket machine. A screen
  // language only: the phone, the server and the AI keep Korean and English.
  locale: z.enum(["ko", "en", "ja"]),
  locales: z.array(z.enum(["ko", "en", "ja"])).min(1).default(["ko"]),
  currency: z.enum(["KRW", "JPY"]),
  // Every direct kiosk says how it takes payment, so the AI never guesses (10-17: "I'll pay in cash").
  payment: z.strictObject({ methods: z.array(z.enum(["card", "cash"])).min(1) }),
  station: localizedName.optional(),
  dineOptions: z.strictObject({ eat_in: dineOption, take_out: dineOption }).optional(),
  vocabulary: z.strictObject({ item: localizedName, add: localizedName, cart: localizedName }).optional(),
  categories: z.array(z.strictObject({ categoryId: z.string(), name: localizedName, icon: imagePath.optional() })),
  items: z.array(menuItem),
  upsellRules: z.array(
    z.strictObject({
      whenCategory: z.string().optional(),
      whenItemId: z.string().optional(),
      offerItemIds: z.array(z.string()),
    }),
  ),
});

const sources: Record<KioskId, () => KioskData> = {
  malo: () => kioskSchema.parse(malo),
  doughhouse: () => learnedToKiosk(skillSchema.parse(doughhouse)),
  airport_rail: () => kioskSchema.parse(airportRail),
  bunsik: () => learnedToKiosk(skillSchema.parse(bunsik)),
  jp_metro: () => kioskSchema.parse(jpMetro),
  [TRANSFER_KIOSK_ID]: () => kioskSchema.parse(transferKiosk(kioskSchema.parse(jpMetro))),
};
const cache = new Map<KioskId, KioskData>();

export function isKioskId(v: string): v is KioskId {
  return Object.hasOwn(sources, v);
}

export function allKioskIds(): KioskId[] {
  return Object.keys(sources) as KioskId[];
}

const FOOD_VOCABULARY: KioskVocabulary = {
  item: { ko: "메뉴", en: "menu" },
  add: { ko: "담기", en: "Add" },
  cart: { ko: "장바구니", en: "Cart" },
};

export function vocabularyOf(k: KioskData): KioskVocabulary {
  return k.vocabulary ?? FOOD_VOCABULARY;
}

export function getKiosk(kioskId: string): KioskData {
  if (!isKioskId(kioskId)) throw new CatalogError(`Unknown kiosk: ${kioskId}`);
  let kiosk = cache.get(kioskId);
  if (!kiosk) {
    kiosk = sources[kioskId]();
    cache.set(kioskId, kiosk);
  }
  return kiosk;
}

export function findItem(k: KioskData, itemId: string): MenuItem | undefined {
  return k.items.find((i) => i.itemId === itemId) ??
    (k.kioskId === TRANSFER_KIOSK_ID ? railMenuItem(itemId) : undefined);
}

export function groupsFor(item: MenuItem, variant: Variant): OptionGroup[] {
  return item.optionGroups.filter((g) => g.appliesTo.includes(variant));
}

export function findOption(group: OptionGroup, optionId: string): MenuOption | undefined {
  return group.options.find((o) => o.optionId === optionId);
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** availableHours is "HH:MM-HH:MM" in KST (UTC+9); the end minute is exclusive. */
export function isAvailableNow(item: MenuItem, now: number): boolean {
  if (!item.availableHours) return true;
  const [start, end] = item.availableHours.split("-").map(toMinutes);
  const minuteOfDay = Math.floor((((now + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS / 60000);
  return minuteOfDay >= start && minuteOfDay < end;
}

/** The name in the screen's language; a Japanese screen falls back to English where the data has no Japanese. */
export function localName(n: LocalizedName, locale: KioskLocale): string {
  return n[locale] ?? n.en;
}
