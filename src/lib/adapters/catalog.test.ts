import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { realTransitIn } from "./realTransit.testdata";
import raw from "../../../data/kiosks/malo.json";
import type { KioskData, LocalizedName } from "@/types/menu";
import {
  allKioskIds,
  findItem,
  findOption,
  getKiosk,
  groupsFor,
  isAvailableNow,
  isKioskId,
  kioskSchema,
  localName,
  vocabularyOf,
} from "./catalog";

const kiosk = getKiosk("malo");
const publicDir = join(process.cwd(), "public");

function allNames(k: KioskData): LocalizedName[] {
  const names: LocalizedName[] = [k.brand.name, k.brand.tagline, ...k.categories.map((c) => c.name)];
  if (k.dineOptions) names.push(k.dineOptions.eat_in.name, k.dineOptions.take_out.name);
  if (k.vocabulary) names.push(k.vocabulary.item, k.vocabulary.add, k.vocabulary.cart);
  for (const item of k.items) {
    names.push(item.name);
    if (item.subtitle) names.push(item.subtitle);
    for (const g of item.optionGroups) {
      names.push(g.name, ...g.options.map((o) => o.name));
    }
  }
  return names;
}

/** The lowest unit price any valid selection can reach: each group takes up to `max` of its most negative deltas. */
function lowestFare(k: KioskData, itemId: string): number {
  const item = findItem(k, itemId)!;
  let lowest = Infinity;
  for (const v of item.variants) {
    let price = v.price;
    for (const g of groupsFor(item, v.variant)) {
      const negatives = g.options.map((o) => o.priceDelta).filter((d) => d < 0).sort((a, b) => a - b);
      price += negatives.slice(0, g.max).reduce((sum, d) => sum + d, 0);
    }
    lowest = Math.min(lowest, price);
  }
  return lowest;
}

const BRANDS = [
  "coca", "pepsi", "sprite", "fanta", "chilsung", "mcdonald", "burger king",
  "lotteria", "kfc", "mom's touch", "starbucks", "ediya", "twosome", "dunkin",
  "baskin", "subway", "domino", "pizza hut", "korail", "arex",
  "코카", "펩시", "스프라이트", "환타", "칠성", "맥도날드", "버거킹", "롯데리아",
  "맘스터치", "스타벅스", "이디야", "투썸", "던킨", "배스킨", "써브웨이", "도미노", "피자헛",
  "코레일", "공항철도",
  // Real Japanese transit operators and lines (the metro ticket machine, R-015). Whole names only: a short fragment
  // such as "toei" or "jr" would also match unrelated words in another kiosk's data (R-016).
  "tokyo metro", "osaka metro", "yamanote", "shinkansen", "odakyu", "keikyu", "tokyu", "hankyu", "hanshin",
  "kintetsu", "meitetsu", "nankai", "keisei", "seibu", "ginza line", "marunouchi", "hibiya", "tozai", "chiyoda",
  "yurakucho", "hanzomon", "namboku", "fukutoshin", "midosuji", "asakusa line", "oedo line",
  "東京メトロ", "大阪メトロ", "都営", "山手線", "新幹線", "小田急", "京急", "東急", "阪急", "阪神", "近鉄", "名鉄", "南海",
  "京成", "西武", "東武", "京王", "相鉄", "jr東日本", "jr西日本", "jr東海", "銀座線", "丸ノ内線", "日比谷線", "東西線",
  "千代田線", "有楽町線", "半蔵門線", "南北線", "副都心線", "御堂筋線", "浅草線", "大江戸線", "中央線", "総武線",
  "도쿄메트로", "도쿄 메트로", "오사카메트로", "오사카 메트로", "야마노테", "신칸센", "오다큐", "게이큐", "긴테쓰", "난카이",
];

describe.each(allKioskIds())("kiosk %s (generic checks)", (id) => {
  const k = getKiosk(id);

  it("has unique ids for categories, items, groups and options, and items in known categories", () => {
    const unique = (ids: string[]) => new Set(ids).size === ids.length;
    expect(unique(k.categories.map((c) => c.categoryId))).toBe(true);
    expect(unique(k.items.map((i) => i.itemId))).toBe(true);
    const cats = new Set(k.categories.map((c) => c.categoryId));
    for (const item of k.items) {
      expect(cats, item.itemId).toContain(item.category);
      expect(unique(item.optionGroups.map((g) => g.groupId)), item.itemId).toBe(true);
      for (const g of item.optionGroups) {
        expect(unique(g.options.map((o) => o.optionId)), `${item.itemId}.${g.groupId}`).toBe(true);
      }
    }
  });

  it("has short single-line names in Korean and English (and Japanese where the kiosk has it)", () => {
    for (const n of allNames(k)) {
      for (const s of [n.ko, n.en, ...(n.ja === undefined ? [] : [n.ja])]) {
        expect(s.trim().length, JSON.stringify(n)).toBeGreaterThan(0);
        expect(s.length, s).toBeLessThanOrEqual(40);
        expect(s, s).not.toMatch(/[\r\n]/);
      }
    }
  });

  it("points every image at a file under public/", () => {
    // A tab has a picture, except the metro's fare bands: their label is the yen range.
    if (id !== "jp_metro") for (const c of k.categories) expect(c.icon, c.categoryId).toBeDefined();
    const paths = k.categories.flatMap((c) => (c.icon ? [c.icon] : []));
    if (k.dineOptions) paths.push(k.dineOptions.eat_in.image, k.dineOptions.take_out.image);
    if (k.hero) paths.push(k.hero);
    for (const item of k.items) {
      paths.push(item.image);
      for (const g of item.optionGroups) {
        for (const o of g.options) if (o.image) paths.push(o.image);
      }
    }
    for (const p of paths) expect(existsSync(join(publicDir, p)), p).toBe(true);
  });

  it("keeps groups consistent: defaults exist, min <= max, required means min >= 1", () => {
    for (const item of k.items) {
      for (const g of item.optionGroups) {
        const where = `${item.itemId}.${g.groupId}`;
        for (const d of g.defaultOptionIds) expect(findOption(g, d), where).toBeDefined();
        expect(g.min, where).toBeLessThanOrEqual(g.max);
        if (g.required) expect(g.min, where).toBeGreaterThanOrEqual(1);
        expect(g.appliesTo.length, where).toBeGreaterThan(0);
        for (const v of g.appliesTo) {
          expect(item.variants.map((x) => x.variant), where).toContain(v);
        }
      }
    }
  });

  it("contains no real brand names", () => {
    const text = JSON.stringify(k).toLowerCase();
    for (const b of BRANDS) expect(text, b).not.toContain(b);
  });

  it("uses whole prices in multiples of 10 (won or yen), and no selection makes a fare negative", () => {
    for (const item of k.items) {
      for (const v of item.variants) expect(v.price % 10, item.itemId).toBe(0);
      for (const g of item.optionGroups) {
        // Math.abs: a negative delta gives -0, which toBe(0) rejects.
        for (const o of g.options) expect(Math.abs(o.priceDelta % 10), `${item.itemId}.${o.optionId}`).toBe(0);
      }
      expect(lowestFare(k, item.itemId), item.itemId).toBeGreaterThanOrEqual(0);
    }
  });

  it("has a domain, and a default locale that its own screen offers", () => {
    expect(["food", "ticket"]).toContain(k.domain);
    expect(k.locales).toContain(k.locale);
  });

  it("charges in won or yen", () => {
    expect(["KRW", "JPY"]).toContain(k.currency);
  });
});

describe("kioskSchema (domain model)", () => {
  /** MALO without dine options, as a ticket kiosk with one child fare. */
  function ticketRaw() {
    const t = structuredClone(raw) as Record<string, unknown> & { items: Record<string, unknown>[] };
    delete t.dineOptions;
    t.domain = "ticket";
    t.locales = ["ko", "en"];
    t.vocabulary = {
      item: { ko: "승차권", en: "ticket" },
      add: { ko: "선택", en: "Select" },
      cart: { ko: "선택한 승차권", en: "Selected tickets" },
    };
    t.items[0].kcal = null;
    t.items[0].allergens = [];
    t.items[0].subtitle = { ko: "직통 · 39분", en: "Non-stop · 39 min" };
    const groups = t.items[0].optionGroups as { options: { priceDelta: number }[] }[];
    groups[0].options[0].priceDelta = -1000;
    return t;
  }

  it("accepts a ticket kiosk: no dine options, null kcal, subtitle, negative delta, vocabulary, locales", () => {
    const parsed = kioskSchema.safeParse(ticketRaw());
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.dineOptions).toBeUndefined();
    expect(parsed.data?.items[0].kcal).toBeNull();
  });

  it("defaults locales to Korean only; the screen may also offer Japanese, nothing else", () => {
    const noLocales = structuredClone(raw) as Record<string, unknown>;
    delete noLocales.locales;
    expect(kioskSchema.parse(noLocales).locales).toEqual(["ko"]);
    expect(kioskSchema.safeParse({ ...ticketRaw(), locales: ["ko", "en", "ja"] }).success).toBe(true);
    expect(kioskSchema.safeParse({ ...ticketRaw(), locales: ["ko", "zh"] }).success).toBe(false);
  });

  it("lets a kiosk start in Japanese (the metro ticket machine), and in no language a kiosk screen lacks", () => {
    expect(kioskSchema.safeParse({ ...ticketRaw(), locales: ["ja", "ko"], locale: "ja" }).success).toBe(true);
    expect(kioskSchema.safeParse({ ...ticketRaw(), locales: ["ko", "ja"], locale: "zh" }).success).toBe(false);
  });

  it("takes won or yen as the currency, nothing else", () => {
    expect(kioskSchema.parse({ ...ticketRaw(), currency: "JPY" }).currency).toBe("JPY");
    expect(kioskSchema.parse(ticketRaw()).currency).toBe("KRW");
    expect(kioskSchema.safeParse({ ...ticketRaw(), currency: "USD" }).success).toBe(false);
    const none = ticketRaw();
    delete none.currency;
    expect(kioskSchema.safeParse(none).success).toBe(false);
  });

  it("takes the station a ticket machine stands at, as a name in Korean and English", () => {
    const at = { ko: "우에노", en: "Ueno", ja: "上野" };
    expect(kioskSchema.parse({ ...ticketRaw(), station: at }).station).toEqual(at);
    expect(kioskSchema.parse(ticketRaw()).station).toBeUndefined();
    expect(kioskSchema.safeParse({ ...ticketRaw(), station: "Ueno" }).success).toBe(false);
  });

  it("takes a place's hiragana reading and other sayings on an item, and a note about the data on the kiosk", () => {
    const t = ticketRaw();
    Object.assign(t.items[0], { kana: "あさくさ", aliases: ["Asakusa-eki", "아사쿠사역"] });
    const parsed = kioskSchema.parse({ ...t, about: "Illustrative fares." });
    expect(parsed.items[0].kana).toBe("あさくさ");
    expect(parsed.items[0].aliases).toEqual(["Asakusa-eki", "아사쿠사역"]);
    expect(parsed.about).toBe("Illustrative fares.");
    expect(kioskSchema.parse(ticketRaw()).items[0].kana).toBeUndefined();
    expect(kioskSchema.parse(ticketRaw()).items[0].aliases).toBeUndefined();
    // A reading is hiragana only; a saying is never empty.
    for (const bad of [{ kana: "アサクサ" }, { kana: "asakusa" }, { kana: "" }, { aliases: [""] }, { aliases: "Asakusa" }]) {
      const b = ticketRaw();
      Object.assign(b.items[0], bad);
      expect(kioskSchema.safeParse(b).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("accepts an optional Japanese name and still rejects unknown keys", () => {
    const withJa = ticketRaw();
    const item = withJa.items[0] as { name: Record<string, string>; subtitle: Record<string, string> };
    item.name.ja = "チーズバーガー";
    item.subtitle.ja = "直通 · 39分";
    const parsed = kioskSchema.safeParse(withJa);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.items[0].name.ja).toBe("チーズバーガー");

    const withFr = ticketRaw();
    (withFr.items[0] as { name: Record<string, string> }).name.fr = "Cheeseburger";
    expect(kioskSchema.safeParse(withFr).success).toBe(false);
    const emptyJa = ticketRaw();
    (emptyJa.items[0] as { name: Record<string, string> }).name.ja = "";
    expect(kioskSchema.safeParse(emptyJa).success).toBe(false);
  });

  // 10-17 on a real iPhone: "I'll pay in cash" got a muddled answer. The kiosks take cards only, and no data said so.
  it("requires the payment methods a direct kiosk takes; every direct kiosk takes card only", () => {
    for (const id of ["malo", "airport_rail", "jp_metro"]) expect(getKiosk(id).payment, id).toEqual({ methods: ["card"] });
    const none = ticketRaw();
    delete none.payment;
    expect(kioskSchema.safeParse(none).success).toBe(false);
    expect(kioskSchema.safeParse({ ...ticketRaw(), payment: { methods: [] } }).success).toBe(false);
    expect(kioskSchema.safeParse({ ...ticketRaw(), payment: { methods: ["card", "coins"] } }).success).toBe(false);
    expect(kioskSchema.safeParse({ ...ticketRaw(), payment: { methods: ["card"], note: "x" } }).success).toBe(false);
    expect(kioskSchema.safeParse({ ...ticketRaw(), payment: { methods: ["card", "cash"] } }).success).toBe(true);
    // A learned kiosk is paid on its own page; KIBO claims nothing about how.
    expect(getKiosk("doughhouse").payment).toBeUndefined();
  });

  it("requires a known domain", () => {
    const noDomain = ticketRaw();
    delete noDomain.domain;
    expect(kioskSchema.safeParse(noDomain).success).toBe(false);
    expect(kioskSchema.safeParse({ ...ticketRaw(), domain: "hospital" }).success).toBe(false);
  });

  it("vocabularyOf falls back to food words", () => {
    expect(vocabularyOf(kiosk)).toEqual({
      item: { ko: "메뉴", en: "menu" },
      add: { ko: "담기", en: "Add" },
      cart: { ko: "장바구니", en: "Cart" },
    });
    const t = kioskSchema.parse(ticketRaw());
    expect(vocabularyOf(t).cart).toEqual({ ko: "선택한 승차권", en: "Selected tickets" });
  });
});

describe("malo.json", () => {
  it("parses with kioskSchema as a food kiosk with dine options", () => {
    expect(kioskSchema.safeParse(raw).success).toBe(true);
    expect(kiosk.domain).toBe("food");
    expect(kiosk.dineOptions).toBeDefined();
  });

  it("has 7 categories and 34-37 items", () => {
    expect(kiosk.categories).toHaveLength(7);
    expect(kiosk.items.length).toBeGreaterThanOrEqual(34);
    expect(kiosk.items.length).toBeLessThanOrEqual(37);
  });

  it("keeps its images under /menu/", () => {
    expect(kiosk.dineOptions?.eat_in.image).toBe("/menu/dine_in.jpg");
    for (const item of kiosk.items) expect(item.image.startsWith("/menu/"), item.itemId).toBe(true);
  });

  it("makes no health or religious claims", () => {
    const text = JSON.stringify(raw).toLowerCase();
    for (const w of ["halal", "vegan", "vegetarian", "gluten", "kosher", "할랄", "비건"]) {
      expect(text, w).not.toContain(w);
    }
  });

  it("gives every burger single/set/largeSet and the side, drink, ingredients groups", () => {
    const burgers = kiosk.items.filter((i) => i.category === "burger");
    expect(burgers).toHaveLength(8);
    for (const b of burgers) {
      const single = b.variants.find((v) => v.variant === "single")!.price;
      expect(b.variants, b.itemId).toEqual([
        { variant: "single", price: single },
        { variant: "set", price: single + 2000 },
        { variant: "largeSet", price: single + 2700 },
      ]);
      const shape = b.optionGroups.map((g) => ({
        groupId: g.groupId,
        appliesTo: g.appliesTo,
        required: g.required,
        min: g.min,
        max: g.max,
        defaultOptionIds: g.defaultOptionIds,
        options: g.options.map((o) => [o.optionId, o.priceDelta]),
      }));
      expect(shape, b.itemId).toEqual([
        {
          groupId: "side", appliesTo: ["set", "largeSet"], required: true, min: 1, max: 1,
          defaultOptionIds: ["fries_m"],
          options: [["fries_m", 0], ["fries_l", 500], ["cheese_sticks", 1000], ["coleslaw", 0]],
        },
        {
          groupId: "drink", appliesTo: ["set", "largeSet"], required: true, min: 1, max: 1,
          defaultOptionIds: [],
          options: [["cola", 0], ["zero_cola", 0], ["cider", 0], ["iced_coffee", 500]],
        },
        {
          groupId: "ingredients", appliesTo: ["single", "set", "largeSet"], required: false, min: 0, max: 3,
          defaultOptionIds: [],
          options: [["no_pickles", 0], ["no_onion", 0], ["extra_cheese", 500], ["extra_patty", 1500]],
        },
      ]);
    }
  });

  it("has the required items and prices", () => {
    const price = (id: string) => findItem(kiosk, id)?.variants.find((v) => v.variant === "single")?.price;
    expect(price("cheese_burger")).toBe(4900);
    expect(price("bulgogi_burger")).toBe(5200);
    expect(price("double_cheese_burger")).toBe(6400);
    expect(price("spicy_chicken_burger")).toBe(5600);
    expect(price("shrimp_burger")).toBe(5500);
    expect(price("fries_m")).toBe(2000);
    expect(price("fries_l")).toBe(2500);
    expect(price("cheese_sticks")).toBe(2500);
    expect(price("coleslaw")).toBe(1800);
    expect(price("cola")).toBe(1800);
    expect(price("zero_cola")).toBe(1800);
    expect(price("cider")).toBe(1800);
    expect(price("iced_coffee")).toBe(2300);
    expect(price("soft_cone")).toBe(1000);
    expect(price("apple_pie")).toBe(1600);
    expect(findItem(kiosk, "cheese_burger")?.badge).toBe("best");
    expect(findItem(kiosk, "spicy_chicken_burger")?.badge).toBe("new");
    expect(findItem(kiosk, "soft_cone")?.badge).toBe("best");
  });

  it("has nuggets with a required sauce group and no default", () => {
    const sauce = findItem(kiosk, "chicken_nuggets")?.optionGroups.find((g) => g.groupId === "sauce");
    expect(sauce).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: [] });
  });

  it("gives soft drinks a required size group defaulting to m", () => {
    for (const id of ["cola", "zero_cola", "cider"]) {
      const size = findItem(kiosk, id)?.optionGroups.find((g) => g.groupId === "size");
      expect(size, id).toMatchObject({ required: true, defaultOptionIds: ["m"] });
      expect(size?.options.map((o) => [o.optionId, o.priceDelta]), id).toEqual([["m", 0], ["l", 500]]);
    }
  });

  it("uses integer KRW prices in multiples of 100", () => {
    for (const item of kiosk.items) {
      for (const v of item.variants) expect(v.price % 100, item.itemId).toBe(0);
      for (const g of item.optionGroups) {
        for (const o of g.options) expect(o.priceDelta % 100, `${item.itemId}.${o.optionId}`).toBe(0);
      }
    }
  });

  it("has upsell rules that point at real items", () => {
    expect(kiosk.upsellRules).toEqual([
      { whenCategory: "burger", offerItemIds: ["soft_cone", "apple_pie"] },
      { whenCategory: "chicken", offerItemIds: ["soft_cone"] },
    ]);
    for (const r of kiosk.upsellRules) {
      for (const id of r.offerItemIds) expect(findItem(kiosk, id), id).toBeDefined();
    }
  });

  it("marks shrimp_burger sold out and gives every morning item hours", () => {
    expect(findItem(kiosk, "shrimp_burger")?.soldOut).toBe(true);
    const morning = kiosk.items.filter((i) => i.category === "morning");
    expect(morning).toHaveLength(3);
    for (const m of morning) expect(m.availableHours, m.itemId).toBe("05:00-10:30");
  });
});

/** WCAG relative luminance of a "#RRGGBB" color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("airport_rail.json", () => {
  const rail = getKiosk("airport_rail");
  const trains = rail.items.filter((i) => i.category === "express" || i.category === "all_stop");

  it("is a direct ticket kiosk in Korean, English and Japanese without dine options or hours", () => {
    expect(rail.kind).toBe("direct");
    expect(rail.domain).toBe("ticket");
    expect(rail.locale).toBe("ko");
    expect(rail.locales).toEqual(["ko", "en", "ja"]);
    expect(rail.dineOptions).toBeUndefined();
    expect(vocabularyOf(rail).item).toEqual({ ko: "승차권", en: "ticket", ja: "乗車券" });
    for (const item of rail.items) {
      expect(item.availableHours, item.itemId).toBeNull();
      expect(item.kcal, item.itemId).toBeNull();
      expect(item.allergens, item.itemId).toEqual([]);
    }
  });

  it("has 3 categories and 10-14 items, with one sold out", () => {
    expect(rail.categories.map((c) => c.categoryId)).toEqual(["express", "all_stop", "pass"]);
    expect(rail.items.length).toBeGreaterThanOrEqual(10);
    expect(rail.items.length).toBeLessThanOrEqual(14);
    expect(rail.items.filter((i) => i.soldOut)).toHaveLength(1);
  });

  it("gives every train a subtitle and a required passenger group defaulting to adult", () => {
    expect(trains.length).toBeGreaterThanOrEqual(6);
    for (const t of trains) {
      expect(t.subtitle, t.itemId).toBeDefined();
      const passenger = t.optionGroups.find((g) => g.groupId === "passenger");
      expect(passenger, t.itemId).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: ["adult"] });
      expect(passenger?.options.map((o) => o.optionId), t.itemId).toEqual(["adult", "teen", "child", "senior"]);
      expect(findOption(passenger!, "adult")?.priceDelta, t.itemId).toBe(0);
    }
  });

  it("resolves every train fare to 0 or more for every passenger", () => {
    for (const t of trains) {
      const price = t.variants[0].price;
      for (const o of t.optionGroups.find((g) => g.groupId === "passenger")!.options) {
        expect(price + o.priceDelta, `${t.itemId}.${o.optionId}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("has the express at 10,500 with an optional seat group, and all-stop fares from 1,600 to 5,200", () => {
    const express = findItem(rail, "express_city_center")!;
    expect(express.variants).toEqual([{ variant: "single", price: 10500 }]);
    expect(express.badge).toBe("best");
    expect(express.optionGroups.find((g) => g.groupId === "seat")).toMatchObject({ required: false, min: 0, max: 1 });
    for (const t of rail.items.filter((i) => i.category === "all_stop")) {
      const price = t.variants[0].price;
      expect(price, t.itemId).toBeGreaterThanOrEqual(1600);
      expect(price, t.itemId).toBeLessThanOrEqual(5200);
    }
  });

  it("sells the transit card with a required top-up group and no default", () => {
    const card = findItem(rail, "transit_card")!;
    expect(card.variants).toEqual([{ variant: "single", price: 4000 }]);
    const topUp = card.optionGroups.find((g) => g.groupId === "top_up");
    expect(topUp).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: [] });
    expect(topUp?.options.map((o) => o.priceDelta)).toEqual([0, 10000, 20000, 30000]);
    expect(findItem(rail, "day_pass")?.variants).toEqual([{ variant: "single", price: 15000 }]);
  });

  it("keeps its pictograms under /kiosks/airport_rail/ as SVG", () => {
    const paths = [...rail.categories.map((c) => c.icon), ...rail.items.map((i) => i.image)];
    for (const p of paths) expect(p, p).toMatch(/^\/kiosks\/airport_rail\/[a-z_]+\.svg$/);
  });

  it("keeps every theme text pair at 4.5:1 or more on a light background", () => {
    const { primary, primaryDark, primaryTint, accent, background } = rail.theme;
    const white = "#FFFFFF";
    const ink = "#1E1B18";
    const pairs: [string, string][] = [
      [white, primary], [primaryTint, primary], [background, primary], [primary, white],
      [primary, background], [primary, primaryTint], [primaryDark, primaryTint], [white, primaryDark],
      [primaryDark, background], [ink, accent], [ink, background], [ink, primaryTint],
    ];
    for (const [fg, bg] of pairs) expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(luminance(background)).toBeGreaterThan(0.8);
  });

  it("has a cool panel color that keeps rail and toolbar text readable", () => {
    const panel = rail.theme.panel ?? "";
    // Category rail, toolbar and secondary text sit on the panel (src/components/kiosk).
    for (const fg of [rail.theme.primaryDark, "#33302B", "#4B463F", "#1E1B18"]) {
      expect(contrast(fg, panel), `${fg} on ${panel}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("has a Japanese name for the brand, every category, item, subtitle, group and option, and the vocabulary", () => {
    // Its screen offers 日本語 (K1), so nothing on it may fall back to English.
    const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
    const names = allNames(rail);
    expect(names.length).toBeGreaterThan(60);
    for (const n of names) {
      expect(n.ja, JSON.stringify(n)).toBeDefined();
      expect(n.ja, JSON.stringify(n)).toMatch(JAPANESE);
      expect(n.ja, JSON.stringify(n)).not.toMatch(/[가-힣]/);
    }
  });

  it("splits each Japanese item name into parts of at most 7 characters, so a tile shows each part whole at 40px or more", () => {
    // MenuScreen's nameFit sizes a tile name by its longest space-separated part: 7 characters fit the ~306px tile at
    // about 44px; 8 would go under the kiosk's 40px minimum.
    for (const item of rail.items) {
      for (const part of item.name.ja!.split(" ")) expect([...part].length, `${item.itemId}: ${part}`).toBeLessThanOrEqual(7);
    }
  });

  it("names no real airport, line, station, operator or transit card", () => {
    const text = JSON.stringify(rail).toLowerCase();
    const real = [
      "incheon", "gimpo", "seoul", "hongik", "digital media", "cheongna", "yeongjong", "t-money", "tmoney",
      "cashbee", "rail+", "인천", "김포", "서울", "홍대", "디지털미디어", "청라", "영종", "티머니", "캐시비",
      // The Japanese screen too: no real Korean or Japanese place, line or card in katakana or kanji.
      "仁川", "金浦", "ソウル", "弘大", "ティーマネー", "成田", "羽田", "京成", "スカイライナー", "東京", "モノレール",
      "suica", "pasmo", "icoca",
    ];
    for (const w of real) expect(text, w).not.toContain(w);
  });

  it("uses no emoji", () => {
    expect(JSON.stringify(rail)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("jp_metro.json", () => {
  const metro = getKiosk("jp_metro");
  // Owner 11-27 (round 3): no lines at all. A line whose places follow a real corridor is a renamed real line, so the
  // tabs are fare bands, as on a real ticket machine: the visitor finds the fare first.
  const BANDS = [
    { id: "fare_180_200", lo: 180, hi: 200 },
    { id: "fare_220_260", lo: 220, hi: 260 },
    { id: "fare_280_300", lo: 280, hi: 300 },
    { id: "fare_340_400", lo: 340, hi: 400 },
    { id: "fare_480_600", lo: 480, hi: 600 },
  ];
  const places = metro.items.filter((i) => i.category !== "pass");
  const price = (id: string) => findItem(metro, id)!.variants[0].price;
  const fare = (id: string, optionId: string) => price(id) + findOption(findItem(metro, id)!.optionGroups[0], optionId)!.priceDelta;
  /** A saying as speech or typing gives it: case, spaces and hyphens do not count. */
  const said = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  const sayings = (i: (typeof places)[number]) => [i.name.ja!, i.kana!, i.name.en, i.name.ko, ...(i.aliases ?? [])];

  it("is a direct ticket machine in Ueno that starts in Japanese, offers English and Korean, and charges yen", () => {
    expect(metro.kind).toBe("direct");
    expect(metro.domain).toBe("ticket");
    expect(metro.locale).toBe("ja");
    expect(metro.locales).toEqual(["ja", "en", "ko"]);
    expect(metro.currency).toBe("JPY");
    expect(metro.dineOptions).toBeUndefined();
    expect(metro.station).toEqual({ ko: "우에노", en: "Ueno", ja: "上野" });
    // Nobody buys a ticket to where the machine stands.
    expect(places.flatMap(sayings).map(said)).not.toEqual(expect.arrayContaining(["上野"]));
    expect(findItem(metro, "ueno")).toBeUndefined();
    expect(vocabularyOf(metro).item).toEqual({ ko: "승차권", en: "ticket", ja: "乗車券" });
    for (const item of metro.items) {
      expect(item.availableHours, item.itemId).toBeNull();
      expect(item.kcal, item.itemId).toBeNull();
      expect(item.allergens, item.itemId).toEqual([]);
      expect(item.soldOut, item.itemId).toBe(false);
    }
  });

  it("sells 40 to 60 destinations in five fare bands, each tab labelled with its yen range, and a one-day pass", () => {
    expect(metro.categories.map((c) => c.categoryId)).toEqual([...BANDS.map((b) => b.id), "pass"]);
    expect(places.length).toBeGreaterThanOrEqual(40);
    expect(places.length).toBeLessThanOrEqual(60);
    for (const { id, lo, hi } of BANDS) {
      const here = places.filter((i) => i.category === id);
      expect(here.length, id).toBeGreaterThanOrEqual(7);
      expect(here.length, id).toBeLessThanOrEqual(11);
      for (const i of here) {
        expect(i.variants[0].price, i.itemId).toBeGreaterThanOrEqual(lo);
        expect(i.variants[0].price, i.itemId).toBeLessThanOrEqual(hi);
      }
      expect(metro.categories.find((c) => c.categoryId === id)?.name).toEqual({ ja: `${lo}〜${hi}円`, en: `¥${lo}–${hi}`, ko: `${lo}–${hi}엔` });
    }
    // A fare tab is its yen range alone: no picture stands for a group of real places.
    for (const c of metro.categories) expect(c.icon, c.categoryId).toBeUndefined();
    expect(metro.items.filter((i) => i.category === "pass").map((i) => i.itemId)).toEqual(["day_pass"]);
    expect(price("day_pass")).toBe(940);
    // Not a price a real one-day ticket has or had (800 and 900 were; orchestrator 11-27).
    expect([600, 700, 760, 800, 900, 1000, 1100, 1600]).not.toContain(price("day_pass"));
    expect(findItem(metro, "day_pass")?.badge).toBe("best");
  });

  it("reads like a fare table: each band lists its destinations by fare, then in kana order, never by geography", () => {
    const steps = [180, 200, 220, 260, 280, 300, 340, 400, 480, 540, 600];
    for (const { id } of BANDS) {
      const here = places.filter((i) => i.category === id);
      for (const i of here) expect(steps, `${id} ${i.itemId}`).toContain(i.variants[0].price);
      const sorted = [...here].sort((a, b) => a.variants[0].price - b.variants[0].price || (a.kana! < b.kana! ? -1 : 1));
      expect(here.map((i) => i.itemId), id).toEqual(sorted.map((i) => i.itemId));
    }
    // The whole list is in fare order too: the bands follow one another.
    const fares = places.map((i) => i.variants[0].price);
    expect(fares).toEqual([...fares].sort((a, b) => a - b));
    const all = new Set(places.map((i) => i.variants[0].price));
    expect(Math.min(...all)).toBe(180);
    expect(Math.max(...all)).toBe(600);
    expect(all.size).toBeGreaterThanOrEqual(9);
  });

  it("says its fares are illustrative, and states no stops or minutes about a real place", () => {
    expect(metro.about).toMatch(/illustrative fares/i);
    expect(metro.about).toMatch(/not any operator's fares/i);
    expect(metro.about).toMatch(/fictional operator/i);
    expect(metro.about).toMatch(/fare bands/i);
    for (const i of places) expect(i.subtitle, i.itemId).toBeUndefined();
  });

  it("prices every destination four ways: adult, child at half fare rounded up to 10 yen, and round trips at twice the one-way fare", () => {
    for (const item of places) {
      const id = item.itemId;
      expect(item.variants, id).toHaveLength(1);
      expect(item.optionGroups.map((g) => g.groupId), id).toEqual(["ticket"]);
      const ticket = item.optionGroups[0];
      expect(ticket, id).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: ["adult_oneway"] });
      // Two by two on the kiosk: adult over child, one way beside round trip.
      expect(ticket.options.map((o) => o.optionId), id).toEqual(["adult_oneway", "adult_round", "child_oneway", "child_round"]);
      const child = Math.ceil(price(id) / 20) * 10;
      expect(fare(id, "adult_oneway"), id).toBe(price(id));
      expect(fare(id, "child_oneway"), id).toBe(child);
      expect(fare(id, "adult_round"), id).toBe(2 * price(id));
      expect(fare(id, "child_round"), id).toBe(2 * child);
    }
    expect([fare("asakusa", "adult_oneway"), fare("asakusa", "child_oneway"), fare("asakusa", "adult_round"), fare("asakusa", "child_round")]).toEqual([180, 90, 360, 180]);
    expect([fare("hachioji", "adult_round"), fare("hachioji", "child_round")]).toEqual([1200, 600]);
  });

  it("sells the day pass to an adult by default and to a child at half", () => {
    const pass = findItem(metro, "day_pass")!;
    expect(pass.optionGroups.map((g) => g.groupId)).toEqual(["passenger"]);
    expect(pass.optionGroups[0]).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: ["adult"] });
    expect(pass.optionGroups[0].options.map((o) => [o.optionId, 940 + o.priceDelta])).toEqual([["adult", 940], ["child", 470]]);
  });

  it("gives every destination its sign: the name as written there, its hiragana reading, and one word in English and in Korean", () => {
    for (const i of places) {
      expect([...i.name.ja!].length, i.itemId).toBeLessThanOrEqual(4);
      expect(i.name.ja, i.itemId).toMatch(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u);
      expect(i.kana, i.itemId).toMatch(/^\p{Script=Hiragana}{2,8}$/u);
      expect(i.name.en, i.itemId).toMatch(/^[A-Z][a-z]{3,10}$/);
      expect(i.name.ko, i.itemId).toMatch(/^[가-힣]{2,5}$/);
      expect(i.itemId, i.itemId).toBe(i.name.en.toLowerCase());
    }
    // The pass is a product, not a place: no sign.
    expect(findItem(metro, "day_pass")?.kana).toBeUndefined();
  });

  it("resolves every saying of a place to that one destination: kanji, kana, romanised and Korean, with their common variants", () => {
    const owner = new Map<string, string>();
    for (const i of places) {
      // Each of the four scripts at least once.
      expect(sayings(i).length, i.itemId).toBeGreaterThanOrEqual(4);
      for (const s of sayings(i)) {
        expect(s.trim(), i.itemId).toBe(s);
        expect(s.length, i.itemId).toBeGreaterThan(0);
        const key = said(s);
        expect(owner.get(key) ?? i.itemId, `"${s}" is said for two places`).toBe(i.itemId);
        owner.set(key, i.itemId);
      }
    }
    // The spellings a visitor types or a recognizer writes for the same sound.
    for (const [saying, id] of [
      ["Shimbashi", "shinbashi"], ["Nihombashi", "nihonbashi"], ["키치조지", "kichijoji"], ["츠키지", "tsukiji"], ["롯본기", "roppongi"],
      ["あさくさ", "asakusa"], ["浅草", "asakusa"], ["아사쿠사", "asakusa"], ["asakusa", "asakusa"], ["御茶ノ水", "ochanomizu"],
      ["四ツ谷", "yotsuya"], ["Ootemachi", "otemachi"],
    ]) expect(owner.get(said(saying)), saying).toBe(id);
    // The machine's own place is never a saying of a destination.
    for (const s of Object.values(metro.station!)) expect(owner.has(said(s)), s).toBe(false);
  });

  // Orchestrator 11-27, after the independent check.
  it("sells no ticket to Tokyo: there is no district of that name, so it would read as the station", () => {
    const TOKYO = /tokyo|toukyou|東京|とうきょう|トウキョウ|도쿄|토쿄|동경/i;
    for (const i of places) for (const s of [i.itemId, ...sayings(i)]) expect(s, i.itemId).not.toMatch(TOKYO);
    // Nor anywhere else on its screens; `about` is a note for people ("in and around Tokyo").
    expect(JSON.stringify({ ...metro, about: undefined })).not.toMatch(TOKYO);
    expect(findItem(metro, "otemachi")).toMatchObject({ name: { ja: "大手町", en: "Otemachi", ko: "오테마치" }, kana: "おおてまち", category: "fare_220_260" });
    expect(places).toHaveLength(45);
  });

  it("writes a district as the district is written, and keeps the station's spelling as a saying", () => {
    expect(findItem(metro, "yotsuya")).toMatchObject({ name: { ja: "四谷" }, aliases: expect.arrayContaining(["四ツ谷"]) });
    expect(findItem(metro, "ochanomizu")).toMatchObject({ name: { ja: "お茶の水" }, aliases: expect.arrayContaining(["御茶ノ水"]) });
  });

  it("romanises ん before b, m or p as n in every name, and keeps the m spelling as a saying", () => {
    const withN = places.filter((i) => /n[bmp]/.test(i.name.en.toLowerCase()));
    expect(withN.map((i) => i.itemId).sort()).toEqual(["nihonbashi", "shinbashi"]);
    for (const i of places) {
      expect(i.name.en, i.itemId).not.toMatch(/m[bp]/i);
      expect(i.itemId, i.itemId).not.toMatch(/m[bp]/);
    }
    for (const i of withN) expect(i.aliases, i.itemId).toContain(i.name.en.replace(/n([bmp])/, "m$1"));
  });

  it("has a Japanese name for the brand, the station, every category, item, subtitle, group and option", () => {
    // Its screen starts in 日本語, so nothing on it may fall back to English.
    const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
    const names = [...allNames(metro), metro.station!];
    expect(names.length).toBeGreaterThan(200);
    for (const n of names) {
      expect(n.ja, JSON.stringify(n)).toBeDefined();
      expect(n.ja, JSON.stringify(n)).toMatch(JAPANESE);
      expect(n.ja, JSON.stringify(n)).not.toMatch(/[가-힣]/);
    }
  });

  it("names no real operator, line, train service, pass or IC card: the place names are real, every mark is invented", () => {
    // `about` is a note for people, in plain English.
    const text = JSON.stringify({ ...metro, about: undefined }).toLowerCase();
    // A place name followed by a line word is a real line ("Ginza Line", "新宿線", "아사쿠사선"), and an invented name on a
    // real corridor is a renamed one: the machine names no line at all.
    expect([...text.matchAll(/[\p{L}]*線|\b[a-z]+ lines?\b|[가-힣]+선(?![가-힣])|노선/gu)].map((m) => m[0])).toEqual([]);
    // The list and its patterns are shared with the wider check of this machine's other words (metroWords.test.ts).
    expect(realTransitIn(JSON.stringify({ ...metro, about: undefined, theme: undefined }))).toEqual([]);
    for (const b of BRANDS) expect(text, b).not.toContain(b);
  });

  it("never puts Tokyo beside Metro, in any language", () => {
    const text = JSON.stringify(metro);
    expect(text).not.toMatch(/tokyo[\s"',.:·-]*metro|metro[\s"',.:·-]*tokyo/i);
    expect(text).not.toMatch(/東京[\s"、・]*メトロ|メトロ[\s"、・]*東京/);
    expect(text).not.toMatch(/도쿄[\s"]*메트로|메트로[\s"]*도쿄/);
    // The machine does not stand in the place whose name with "Metro" is a real operator's.
    expect(metro.station?.en).not.toBe("Tokyo");
  });

  it("names places only: no station, landmark, attraction, facility or branded building", () => {
    const text = JSON.stringify({ items: metro.items, categories: metro.categories, brand: metro.brand }).toLowerCase();
    const facility = [
      "station", "tower", "skytree", "dome", "hills", "midtown", "airport", "disney", "museum", "stadium", "temple", "shrine", "market", "park", "castle",
      "駅", "タワー", "スカイツリー", "ドーム", "ヒルズ", "ミッドタウン", "空港", "ディズニー", "美術館", "博物館", "寺", "神社", "市場", "公園", "城",
      "타워", "스카이트리", "돔", "힐즈", "미드타운", "공항", "디즈니", "박물관", "미술관", "신사", "시장", "공원",
    ];
    // 吉祥寺 and 高円寺 are districts whose names end in 寺; nothing else may.
    const allowed = text.replaceAll("吉祥寺", "").replaceAll("高円寺", "");
    for (const w of facility) expect(allowed, w).not.toContain(w);
    for (const i of places) expect(i.name.ko, i.itemId).not.toMatch(/역$/);
  });

  it("draws every destination with one neutral mark, and keeps its pictograms as SVG without text or a line symbol", () => {
    const paths = [metro.hero!, ...metro.items.map((i) => i.image)];
    expect([...new Set(paths)].sort()).toEqual(["/kiosks/jp_metro/hero.svg", "/kiosks/jp_metro/pass.svg", "/kiosks/jp_metro/place.svg"]);
    // Nothing else is left in the folder (the five line pictograms went with the lines).
    expect(readdirSync(join(publicDir, "kiosks/jp_metro")).sort()).toEqual(["hero.svg", "pass.svg", "place.svg"]);
    for (const p of new Set(paths)) {
      expect(p, p).toMatch(/^\/kiosks\/jp_metro\/[a-z_0-9]+\.svg$/);
      expect(readFileSync(join(publicDir, p), "utf8"), p).not.toMatch(/<text|<tspan|font-family/);
    }
    // No picture per place: a picture of a real place would be a landmark.
    for (const i of places) expect(i.image, i.itemId).toBe("/kiosks/jp_metro/place.svg");
  });

  it("keeps every theme text pair at 4.5:1 or more on a light background, and the panel readable", () => {
    const { primary, primaryDark, primaryTint, accent, background, panel } = metro.theme;
    const white = "#FFFFFF";
    const ink = "#1E1B18";
    const pairs: [string, string][] = [
      [white, primary], [primaryTint, primary], [background, primary], [primary, white],
      [primary, background], [primary, primaryTint], [primaryDark, primaryTint], [white, primaryDark],
      [primaryDark, background], [ink, accent], [ink, background], [ink, primaryTint],
    ];
    for (const [fg, bg] of pairs) expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(luminance(background)).toBeGreaterThan(0.8);
    for (const fg of [primaryDark, "#33302B", "#4B463F", ink]) expect(contrast(fg, panel ?? ""), `${fg} on ${panel}`).toBeGreaterThanOrEqual(4.5);
  });

  it("uses no emoji", () => {
    expect(JSON.stringify(metro)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("catalog helpers", () => {
  it("getKiosk throws for unknown ids; isKioskId narrows", () => {
    expect(() => getKiosk("nope")).toThrow();
    expect(isKioskId("malo")).toBe(true);
    expect(isKioskId("nope")).toBe(false);
  });

  it("allKioskIds lists every kiosk", () => {
    expect(allKioskIds()).toEqual(["malo", "doughhouse", "airport_rail", "bunsik", "jp_metro"]);
    for (const id of allKioskIds()) expect(isKioskId(id)).toBe(true);
  });

  it("caches the parsed kiosk", () => {
    expect(getKiosk("malo")).toBe(kiosk);
  });

  it("groupsFor filters by variant", () => {
    const burger = findItem(kiosk, "cheese_burger")!;
    expect(groupsFor(burger, "single").map((g) => g.groupId)).toEqual(["ingredients"]);
    expect(groupsFor(burger, "set").map((g) => g.groupId)).toEqual(["side", "drink", "ingredients"]);
    expect(findItem(kiosk, "no_such_item")).toBeUndefined();
  });

  it("isAvailableNow uses KST with an exclusive end", () => {
    const item = kiosk.items.find((i) => i.category === "morning")!;
    expect(isAvailableNow(item, Date.UTC(2026, 9, 13, 0, 0))).toBe(true); // 09:00 KST
    expect(isAvailableNow(item, Date.UTC(2026, 9, 13, 2, 0))).toBe(false); // 11:00 KST
    expect(isAvailableNow(item, Date.UTC(2026, 9, 12, 20, 0))).toBe(true); // 05:00 KST
    expect(isAvailableNow(item, Date.UTC(2026, 9, 13, 1, 30))).toBe(false); // 10:30 KST
    expect(isAvailableNow(findItem(kiosk, "cheese_burger")!, Date.UTC(2026, 9, 13, 2, 0))).toBe(true);
  });

  it("localName picks the locale; a Japanese screen falls back to English where the data has no Japanese", () => {
    expect(localName({ ko: "콜라", en: "Cola" }, "ko")).toBe("콜라");
    expect(localName({ ko: "콜라", en: "Cola" }, "en")).toBe("Cola");
    expect(localName({ ko: "콜라", en: "Cola", ja: "コーラ" }, "ja")).toBe("コーラ");
    expect(localName({ ko: "콜라", en: "Cola" }, "ja")).toBe("Cola");
  });
});
