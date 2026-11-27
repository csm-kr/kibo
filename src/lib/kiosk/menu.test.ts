import { describe, expect, it } from "vitest";
import { getKiosk } from "@/lib/adapters/catalog";
import type { MenuItem } from "@/types/menu";
import type { CartLine } from "@/types/session";
import { formatPrice, formatWon, kioskLineName, lineLabel, sheetPrice, sheetSteps, tilePrice } from "./menu";

const k = getKiosk("malo");
const rail = getKiosk("airport_rail");
const railItem = (id: string): MenuItem => rail.items.find((i) => i.itemId === id)!;
const item = (id: string): MenuItem => k.items.find((i) => i.itemId === id)!;

function line(over: Partial<CartLine>): CartLine {
  return { lineId: "l1", itemId: "cheese_burger", variant: "single", qty: 1, selections: {}, unitPrice: 0, ...over };
}

describe("formatWon", () => {
  it("Korean: thousands separators and the won suffix", () => {
    expect(formatWon(4900, "ko")).toBe("4,900원");
    expect(formatWon(0, "ko")).toBe("0원");
    expect(formatWon(1234567, "ko")).toBe("1,234,567원");
  });

  it("English: the won sign in front", () => {
    expect(formatWon(4900, "en")).toBe("₩4,900");
    expect(formatWon(0, "en")).toBe("₩0");
    expect(formatWon(1234567, "en")).toBe("₩1,234,567");
  });

  it("Japanese (the ticket machine's 日本語 screen): still won, written the Japanese way", () => {
    expect(formatWon(9500, "ja")).toBe("9,500ウォン");
    expect(formatWon(0, "ja")).toBe("0ウォン");
    expect(formatWon(21800, "ja")).toBe("21,800ウォン");
  });
});

describe("formatPrice", () => {
  it("won is written as formatWon writes it, in every screen language", () => {
    for (const locale of ["ko", "en", "ja"] as const) expect(formatPrice(21800, locale, "KRW")).toBe(formatWon(21800, locale));
  });

  it("yen: 円 after the number on the Japanese screen, ¥ in front in English, 엔 in Korean", () => {
    expect(formatPrice(260, "ja", "JPY")).toBe("260円");
    expect(formatPrice(1040, "ja", "JPY")).toBe("1,040円");
    expect(formatPrice(520, "en", "JPY")).toBe("¥520");
    expect(formatPrice(520, "ko", "JPY")).toBe("520엔");
    expect(formatPrice(0, "ko", "JPY")).toBe("0엔");
  });

  it("a yen price never says won", () => {
    for (const locale of ["ko", "en", "ja"] as const) expect(formatPrice(1040, locale, "JPY")).not.toMatch(/원|ウォン|₩|won/i);
  });
});

describe("tilePrice", () => {
  it("a fare shows the default passenger (adult), not the cheapest one (I-119)", () => {
    // Express adult 10,500, child 5,250; Harbor Gate adult 1,600 (data/kiosks/airport_rail.json).
    expect(tilePrice(railItem("express_city_center"))).toBe(10500);
    expect(tilePrice(railItem("all_stop_harbor_gate"))).toBe(1600);
  });

  it("adds the default options' price deltas", () => {
    const fare = structuredClone(railItem("express_city_center"));
    fare.optionGroups[0].defaultOptionIds = ["child"];
    expect(tilePrice(fare)).toBe(5250);
  });

  it("a required group without a default keeps the base price", () => {
    expect(tilePrice(railItem("transit_card"))).toBe(4000);
    expect(tilePrice(railItem("day_pass"))).toBe(15000);
  });

  it("MALO items keep their first variant's price", () => {
    for (const i of k.items) expect(tilePrice(i), i.itemId).toBe(i.variants[0].price);
  });
});

describe("lineLabel", () => {
  it("adds the variant word for items with several variants", () => {
    expect(lineLabel(k, line({ variant: "set" }), "ko").title).toBe("치즈버거 세트");
    expect(lineLabel(k, line({ variant: "single" }), "ko").title).toBe("치즈버거 단품");
    expect(lineLabel(k, line({ variant: "largeSet" }), "ko").title).toBe("치즈버거 라지 세트");
    expect(lineLabel(k, line({ variant: "set" }), "en").title).toBe("Cheeseburger set");
  });

  it("leaves the variant word out for single-variant items", () => {
    expect(lineLabel(k, line({ itemId: "cola", selections: { size: ["m"] } }), "ko")).toEqual({
      title: "콜라",
      detail: "M",
    });
  });

  it("lists chosen options in group order, then menu order, whatever order they were given in", () => {
    const l = line({
      variant: "set",
      selections: { ingredients: ["extra_cheese", "no_pickles"], drink: ["zero_cola"], side: ["fries_m"] },
    });
    expect(lineLabel(k, l, "ko").detail).toBe("감자튀김 M · 제로콜라 · 피클 빼기 · 치즈 추가");
  });

  it("names a ticket and its options in Japanese on the ticket machine's 日本語 screen", () => {
    const ticket = line({ itemId: "express_city_center", selections: { seat: ["window"], passenger: ["child"] } });
    expect(lineLabel(rail, ticket, "ja")).toEqual({ title: "直通列車 シティセンター", detail: "こども (6〜12歳) · 窓側" });
  });

  it("falls back to English where the data has no Japanese", () => {
    expect(lineLabel(k, line({ variant: "set", selections: { drink: ["zero_cola"] } }), "ja")).toEqual({
      title: "Cheeseburger set",
      detail: "Zero cola",
    });
  });

  it("has an empty detail when nothing was chosen", () => {
    expect(lineLabel(k, line({ itemId: "soft_cone" }), "ko")).toEqual({ title: "소프트콘", detail: "" });
  });
});

describe("kioskLineName", () => {
  // kibo-fd's tidy table row 3: with an AI-only language the phone showed 아사쿠사 on the Japanese machine.
  it("is the name as the kiosk's own screen shows it, in the kiosk's language", () => {
    const metro = getKiosk("jp_metro");
    expect(kioskLineName(metro, line({ itemId: "asakusa", variant: "single", selections: {} }))).toEqual({ title: "浅草", lang: "ja" });
    expect(kioskLineName(metro, line({ itemId: "day_pass", variant: "single", selections: {} }))).toEqual({ title: "1日乗車券", lang: "ja" });
    expect(kioskLineName(k, line({ variant: "set" }))).toEqual({ title: "치즈버거 세트", lang: "ko" });
  });
});

describe("sheetSteps", () => {
  it("burger before a variant is chosen: variant, side, drink, ingredients", () => {
    const steps = sheetSteps(item("cheese_burger"), null, "ko");
    expect(steps.map((s) => [s.kind, s.groupId])).toEqual([
      ["variant", undefined],
      ["group", "side"],
      ["group", "drink"],
      ["group", "ingredients"],
    ]);
    expect(steps.map((s) => [s.index, s.count])).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
    expect(steps[1].label).toBe("사이드");
  });

  it("burger single: only the groups that apply to it", () => {
    const steps = sheetSteps(item("cheese_burger"), "single", "ko");
    expect(steps.map((s) => s.groupId ?? s.kind)).toEqual(["variant", "ingredients"]);
    expect(steps[1]).toMatchObject({ index: 2, count: 2 });
  });

  it("single-variant item with a group skips the variant step", () => {
    const steps = sheetSteps(item("chicken_nuggets"), "single", "ko");
    expect(steps).toEqual([{ kind: "group", groupId: "sauce", label: "소스", index: 1, count: 1 }]);
  });

  it("ticket: no variant step, one step per group, quantity named by the domain", () => {
    const steps = sheetSteps(railItem("express_city_center"), "single", "ko", "ticket");
    expect(steps.map((s) => [s.groupId, s.label])).toEqual([
      ["passenger", "승객"],
      ["seat", "좌석"],
    ]);
    expect(sheetSteps(railItem("day_pass"), "single", "ko", "ticket")).toEqual([
      { kind: "qty", label: "승차권 수", index: 1, count: 1 },
    ]);
    expect(sheetSteps(railItem("day_pass"), "single", "en", "ticket")[0].label).toBe("Tickets");
    expect(sheetSteps(railItem("express_city_center"), "single", "ja", "ticket").map((s) => s.label)).toEqual(["お客さま", "座席"]);
    expect(sheetSteps(railItem("day_pass"), "single", "ja", "ticket")[0].label).toBe("枚数");
  });

  it("item without choices still has one step for the quantity", () => {
    const steps = sheetSteps(item("soft_cone"), "single", "en");
    expect(steps).toEqual([{ kind: "qty", label: "Quantity", index: 1, count: 1 }]);
  });
});

describe("sheetPrice", () => {
  it("variant price plus option deltas, times quantity", () => {
    const draft = {
      itemId: "cheese_burger",
      variant: "set" as const,
      qty: 2,
      selections: { side: ["fries_l"], drink: ["iced_coffee"], ingredients: ["extra_patty"] },
    };
    // (6900 + 500 + 500 + 1500) * 2
    expect(sheetPrice(k, draft)).toBe(18800);
  });

  it("ignores groups that do not apply to the chosen variant", () => {
    const draft = { itemId: "cheese_burger", variant: "single" as const, qty: 1, selections: { side: ["fries_l"] } };
    expect(sheetPrice(k, draft)).toBe(4900);
  });

  it("uses the first variant's price before a variant is chosen", () => {
    expect(sheetPrice(k, { itemId: "cheese_burger", variant: null, qty: 1, selections: {} })).toBe(4900);
  });
});
