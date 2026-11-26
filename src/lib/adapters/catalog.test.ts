import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
    const paths = [...k.categories.map((c) => c.icon)];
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
    const at = { ko: "코하쿠 중앙", en: "Kohaku Central", ja: "こはく中央" };
    expect(kioskSchema.parse({ ...ticketRaw(), station: at }).station).toEqual(at);
    expect(kioskSchema.parse(ticketRaw()).station).toBeUndefined();
    expect(kioskSchema.safeParse({ ...ticketRaw(), station: "Kohaku Central" }).success).toBe(false);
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
  const stations = metro.items.filter((i) => i.category !== "pass");
  const price = (id: string) => findItem(metro, id)!.variants[0].price;
  const childFare = (id: string) => price(id) + findOption(findItem(metro, id)!.optionGroups[0], "child")!.priceDelta;

  it("is a direct ticket machine that starts in Japanese, offers English and Korean, and charges yen", () => {
    expect(metro.kind).toBe("direct");
    expect(metro.domain).toBe("ticket");
    expect(metro.locale).toBe("ja");
    expect(metro.locales).toEqual(["ja", "en", "ko"]);
    expect(metro.currency).toBe("JPY");
    expect(metro.dineOptions).toBeUndefined();
    expect(metro.station).toEqual({ ko: "코하쿠 중앙", en: "Kohaku Central", ja: "こはく中央" });
    expect(vocabularyOf(metro).item).toEqual({ ko: "승차권", en: "ticket", ja: "乗車券" });
    for (const item of metro.items) {
      expect(item.availableHours, item.itemId).toBeNull();
      expect(item.kcal, item.itemId).toBeNull();
      expect(item.allergens, item.itemId).toEqual([]);
      expect(item.soldOut, item.itemId).toBe(false);
    }
  });

  it("sells 16 stations on two lines, 8 each, and a one-day pass", () => {
    expect(metro.categories.map((c) => c.categoryId)).toEqual(["umikaze", "komorebi", "pass"]);
    expect(stations).toHaveLength(16);
    for (const line of ["umikaze", "komorebi"]) expect(stations.filter((i) => i.category === line), line).toHaveLength(8);
    expect(metro.items.filter((i) => i.category === "pass").map((i) => i.itemId)).toEqual(["day_pass"]);
  });

  it("prices each station by its distance, in steps from 180 to 340 yen that never fall along a line", () => {
    for (const line of ["umikaze", "komorebi"]) {
      const fares = stations.filter((i) => i.category === line).map((i) => i.variants[0].price);
      expect(fares, line).toEqual([180, 180, 220, 220, 260, 260, 300, 340]);
    }
    // The stops in each subtitle count up along the line, as the fares do.
    for (const line of ["umikaze", "komorebi"]) {
      const stops = stations.filter((i) => i.category === line).map((i) => Number(/^(\d+) stop/.exec(i.subtitle!.en)?.[1]));
      expect(stops, line).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    }
    expect(price("day_pass")).toBe(800);
    expect(findItem(metro, "day_pass")?.badge).toBe("best");
  });

  it("gives every ticket one required passenger group: adult by default, child at half fare rounded up to 10 yen", () => {
    for (const item of metro.items) {
      expect(item.variants, item.itemId).toHaveLength(1);
      expect(item.optionGroups.map((g) => g.groupId), item.itemId).toEqual(["passenger"]);
      const passenger = item.optionGroups[0];
      expect(passenger, item.itemId).toMatchObject({ required: true, min: 1, max: 1, defaultOptionIds: ["adult"] });
      expect(passenger.options.map((o) => o.optionId), item.itemId).toEqual(["adult", "child"]);
      expect(findOption(passenger, "adult")?.priceDelta, item.itemId).toBe(0);
      expect(childFare(item.itemId), item.itemId).toBe(Math.ceil(price(item.itemId) / 20) * 10);
    }
    expect(childFare("hotarusawa")).toBe(130);
    expect(childFare("day_pass")).toBe(400);
  });

  it("has a Japanese name for the brand, the station, every category, item, subtitle, group and option", () => {
    // Its screen starts in 日本語, so nothing on it may fall back to English.
    const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
    const names = [...allNames(metro), metro.station!];
    expect(names.length).toBeGreaterThan(90);
    for (const n of names) {
      expect(n.ja, JSON.stringify(n)).toBeDefined();
      expect(n.ja, JSON.stringify(n)).toMatch(JAPANESE);
      expect(n.ja, JSON.stringify(n)).not.toMatch(/[가-힣]/);
    }
  });

  it("keeps each part of a Japanese item name to 7 characters, so a tile shows it whole at 40px or more", () => {
    for (const item of metro.items) {
      for (const part of item.name.ja!.split(" ")) expect([...part].length, `${item.itemId}: ${part}`).toBeLessThanOrEqual(7);
    }
  });

  it("names its stations so speech can tell them apart: one word each, no two alike at the start or the end", () => {
    for (const locale of ["ko", "en"] as const) {
      const names = stations.map((i) => i.name[locale].toLowerCase());
      expect(new Set(names).size, locale).toBe(16);
      for (const n of names) expect(n, n).toMatch(locale === "ko" ? /^[가-힣]{3,6}$/ : /^[a-z]{6,12}$/);
      // No pair shares its first two syllables (Korean) or first four letters (English), or its whole second half.
      const head = locale === "ko" ? 2 : 4;
      expect(new Set(names.map((n) => n.slice(0, head))).size, `${locale} starts`).toBe(16);
      expect(new Set(names.map((n) => n.slice(-head - 1))).size, `${locale} ends`).toBe(16);
    }
  });

  it("names no real city, station, line, operator or transit card", () => {
    const text = JSON.stringify(metro).toLowerCase();
    const real = [
      "tokyo", "osaka", "kyoto", "yokohama", "nagoya", "sapporo", "fukuoka", "kobe", "shinjuku", "shibuya",
      "ikebukuro", "umeda", "namba", "suica", "pasmo", "icoca",
      "東京", "大阪", "京都", "横浜", "名古屋", "札幌", "福岡", "神戸", "新宿", "渋谷", "池袋", "上野", "梅田", "難波",
      "도쿄", "오사카", "교토", "요코하마", "나고야", "삿포로", "후쿠오카", "신주쿠", "시부야", "스이카", "파스모", "이코카",
    ];
    for (const w of real) expect(text, w).not.toContain(w);
  });

  it("keeps its pictograms under /kiosks/jp_metro/ as SVG without text, so no drawing carries a letter or a line mark", () => {
    const paths = [metro.hero!, ...metro.categories.map((c) => c.icon), ...metro.items.map((i) => i.image)];
    for (const p of new Set(paths)) {
      expect(p, p).toMatch(/^\/kiosks\/jp_metro\/[a-z_0-9]+\.svg$/);
      expect(readFileSync(join(publicDir, p), "utf8"), p).not.toMatch(/<text|<tspan|font-family/);
    }
    // A station's picture shows how many stops away it is.
    for (const s of stations) expect(s.image, s.itemId).toBe(`/kiosks/jp_metro/stops_${/^(\d+)/.exec(s.subtitle!.en)![1]}.svg`);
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
