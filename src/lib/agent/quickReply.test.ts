import { describe, expect, it } from "vitest";
import { getKiosk } from "@/lib/adapters/catalog";
import type { CommandResponse } from "@/lib/session/service";
import type { CartLine } from "@/types/session";
import { AIRPORT_ID, routesTo } from "@/lib/kiosk/railNetwork";
import { inScreensLanguage, introOffer, plainRequest, quickReply, summaryReply, type DoneCall } from "./quickReply";

const malo = getKiosk("malo");
const rail = getKiosk("airport_rail");
const pizza = getKiosk("doughhouse");

function line(lineId: string, itemId: string, extra: Partial<CartLine> = {}): CartLine {
  return { lineId, itemId, variant: "single", qty: 1, selections: {}, unitPrice: 1000, ...extra };
}

const SET_ZERO = line("a1", "cheese_burger", {
  variant: "set",
  selections: { side: ["fries_m"], drink: ["zero_cola"], ingredients: ["no_pickles"] },
  unitPrice: 6900,
});
const SET_CIDER = line("b2", "cheese_burger", { variant: "set", selections: { side: ["fries_m"], drink: ["cider"] }, unitPrice: 6900 });

function ok(cart: CartLine[], extra: Partial<CommandResponse> = {}): DoneCall["outcome"] {
  const total = cart.reduce((n, l) => n + l.unitPrice * l.qty, 0);
  return { ok: true, response: { ok: true, status: "ordering", cart, total, cartVersion: 1, ...extra } };
}

function call(name: string, args: unknown, outcome: DoneCall["outcome"], cartBefore: CartLine[] = []): DoneCall {
  return { name, args, outcome, cartBefore };
}

describe("quickReply", () => {
  it("adds: names, options and quantity from menu data, then the total (en and ko)", () => {
    const calls = [
      call("addToCart", { itemId: "cheese_burger" }, ok([SET_ZERO], { result: { lineId: "a1" } })),
      call("addToCart", { itemId: "cheese_burger" }, ok([SET_ZERO, SET_CIDER], { result: { lineId: "b2" } }), [SET_ZERO]),
    ];
    expect(quickReply(malo, "en", calls)).toBe(
      "Added 1 × Cheeseburger set (Fries (M) · Zero cola · No pickles) and 1 × Cheeseburger set (Fries (M) · Cider). Total ₩13,800.",
    );
    expect(quickReply(malo, "ko", calls)).toBe(
      "치즈버거 세트 (감자튀김 M · 제로콜라 · 피클 빼기) 1개, 치즈버거 세트 (감자튀김 M · 사이다) 1개 담았어요. 모두 13,800원이에요.",
    );
  });

  it("updates name the changed lines; remove names the line from the cart before it", () => {
    const large = { ...SET_ZERO, selections: { ...SET_ZERO.selections, side: ["fries_l"] }, unitPrice: 7400 };
    const update = call("updateCart", { lineId: "a1" }, ok([large, SET_CIDER]), [SET_ZERO, SET_CIDER]);
    expect(quickReply(malo, "en", [update])).toBe("Changed to 1 × Cheeseburger set (Fries (L) · Zero cola · No pickles). Total ₩14,300.");
    const remove = call("removeFromCart", { lineId: "b2" }, ok([SET_ZERO]), [SET_ZERO, SET_CIDER]);
    expect(quickReply(malo, "ko", [remove])).toBe("치즈버거 세트 뺐어요. 모두 6,900원이에요.");
    expect(quickReply(malo, "en", [call("undoLastChange", {}, ok([SET_ZERO]))])).toBe("I undid the last change. Total ₩6,900.");
  });

  it("dine option, review and confirm use fixed sentences with data names and phone labels", () => {
    expect(quickReply(malo, "en", [call("setDineOption", { option: "take_out" }, ok([], { dineOption: "take_out" }))])).toBe(
      "Take out, got it.",
    );
    const review = call("requestCheckout", {}, ok([SET_ZERO], { status: "confirming" }));
    expect(quickReply(malo, "en", [review])).toBe(
      "Please check your order. The total is ₩6,900. If it is right, say yes or tap \"Yes, pay now\".",
    );
    expect(quickReply(malo, "ko", [review])).toBe("주문 내역을 확인해 주세요. 모두 6,900원이에요. 맞으면 \"네\"라고 하시거나 \"네, 결제할게요\"를 눌러 주세요.");
    expect(quickReply(malo, "en", [call("confirmCheckout", {}, ok([SET_ZERO], { status: "paying" }))])).toBe(
      "Please insert your card into the kiosk.",
    );
  });

  it("a ticket machine says tickets", () => {
    const adult = line("t1", "express_city_center", { selections: { passenger: ["adult"] }, qty: 2, unitPrice: 10500 });
    const out = quickReply(rail, "ko", [call("addToCart", { itemId: "express_city_center", qty: 2 }, ok([adult], { result: { lineId: "t1" } }))]);
    expect(out).toMatch(/2장 골랐어요\. 모두 21,000원이에요\.$/);
    expect(quickReply(rail, "en", [call("requestCheckout", {}, ok([adult], { status: "confirming" }))])).toMatch(/^Please check your tickets\./);
  });

  it("a yen ticket machine says its totals in yen, never won, in Korean and in English", () => {
    const metro = getKiosk("jp_metro");
    const adults = line("m1", "asakusa", { selections: { ticket: ["adult_oneway"] }, qty: 2, unitPrice: 180 });
    const add = [call("addToCart", { itemId: "asakusa", qty: 2 }, ok([adults], { result: { lineId: "m1" } }))];
    expect(quickReply(metro, "ko", add)).toBe("아사쿠사 (어른 편도) 2장 골랐어요. 모두 360엔이에요.");
    expect(quickReply(metro, "en", add)).toBe("Added 2 × Asakusa (Adult one way). Total ¥360.");
    const review = [call("requestCheckout", {}, ok([adults], { status: "confirming" }))];
    expect(quickReply(metro, "en", review)).toBe('Please check your tickets. The total is ¥360. If it is right, say yes or tap "Yes, pay now".');
    expect(quickReply(metro, "ko", review)).toBe('선택한 승차권을 확인해 주세요. 모두 360엔이에요. 맞으면 "네"라고 하시거나 "네, 결제할게요"를 눌러 주세요.');
    for (const locale of ["ko", "en"] as const) {
      for (const calls of [add, review]) expect(quickReply(metro, locale, calls)).not.toMatch(/원|₩|won/i);
    }
    // Its tabs are fare bands, so the line says what it sells, not the tab names ("This machine sells ¥180–200, …").
    expect(introOffer(metro, "en").line).toBe("This machine sells tickets from Ueno to 45 places, ¥180 to ¥600, and the 1-day pass.");
    expect(introOffer(metro, "ko").line).toBe("이 기계에서는 우에노에서 45곳으로 가는 승차권(180엔~600엔)과 1일 승차권을 살 수 있어요.");
    expect(introOffer(metro, "en").choices).toEqual([{ kind: "item", id: "day_pass" }, { kind: "item", id: "akihabara" }, { kind: "item", id: "otemachi" }]);
  });

  it("reads the metro's compound order back: three lines from one sentence, and the total in yen", () => {
    const metro = getKiosk("jp_metro");
    const adults = line("m1", "asakusa", { selections: { ticket: ["adult_round"] }, qty: 2, unitPrice: 360 });
    const child = line("m2", "asakusa", { selections: { ticket: ["child_round"] }, qty: 1, unitPrice: 180 });
    const pass = line("m3", "day_pass", { selections: { passenger: ["adult"] }, qty: 1, unitPrice: 940 });
    const hero = [
      call("addToCart", { itemId: "asakusa", qty: 2 }, ok([adults], { result: { lineId: "m1" } })),
      call("addToCart", { itemId: "asakusa", qty: 1 }, ok([adults, child], { result: { lineId: "m2" } })),
      call("addToCart", { itemId: "day_pass", qty: 1 }, ok([adults, child, pass], { result: { lineId: "m3" } })),
    ];
    expect(quickReply(metro, "en", hero)).toBe("Added 2 × Asakusa (Adult round trip), 1 × Asakusa (Child round trip) and 1 × 1-day pass (Adult). Total ¥1,840.");
    expect(quickReply(metro, "ko", hero)).toBe("아사쿠사 (어른 왕복) 2장, 아사쿠사 (어린이 왕복) 1장, 1일 승차권 (어른) 1장 골랐어요. 모두 1,840엔이에요.");
    // "Make it three adults": the same line, changed.
    const three = { ...adults, qty: 3 };
    expect(quickReply(metro, "en", [call("updateCart", { lineId: "m1", qty: 3 }, ok([three, child, pass]))])).toBe("Changed to 3 × Asakusa (Adult round trip). Total ¥2,200.");
    // "No child after all": two lines go to Asakusa, so the reply says which one went.
    const noChild: DoneCall = { ...call("removeFromCart", { lineId: "m2" }, ok([three, pass])), cartBefore: [three, child, pass] };
    expect(quickReply(metro, "en", [noChild])).toBe("Removed Asakusa (Child round trip). Total ¥2,020.");
    expect(quickReply(metro, "ko", [noChild])).toBe("아사쿠사 (어린이 왕복) 뺐어요. 모두 2,020엔이에요.");
    // The only line of its item keeps the short name.
    const noPass: DoneCall = { ...call("removeFromCart", { lineId: "m3" }, ok([three])), cartBefore: [three, pass] };
    expect(quickReply(metro, "en", [noPass])).toBe("Removed 1-day pass. Total ¥1,080.");
  });

  it("returns null whenever the model must answer: a failure, a choice, staff, an upsell, a learned kiosk, nothing done", () => {
    const added = call("addToCart", {}, ok([SET_ZERO], { result: { lineId: "a1" } }));
    const failed: DoneCall = { name: "addToCart", args: {}, outcome: { ok: false, error: { code: "NEEDS_CHOICE", message: "x" } }, cartBefore: [] };
    expect(quickReply(malo, "en", [added, failed])).toBeNull();
    expect(quickReply(malo, "en", [added, call("offerChoices", {}, ok([SET_ZERO]))])).toBeNull();
    expect(quickReply(malo, "en", [call("callStaff", {}, ok([]))])).toBeNull();
    expect(quickReply(malo, "en", [call("addToCart", {}, ok([SET_ZERO], { result: { lineId: "a1", upsell: { offerItemIds: ["soft_cone"] } } }))])).toBeNull();
    expect(quickReply(pizza, "en", [added])).toBeNull();
    expect(quickReply(malo, "en", [])).toBeNull();
    // A line the server did not return cannot be named from data, so the model says it.
    expect(quickReply(malo, "en", [call("addToCart", {}, ok([SET_ZERO], { result: { lineId: "zz" } }))])).toBeNull();
  });
});

describe("summaryReply (15-judge-fixes:0)", () => {
  const failed: DoneCall = { name: "addToCart", args: {}, outcome: { ok: false, error: { code: "NEEDS_CHOICE", message: "x" } }, cartBefore: [] };

  it("names only the applied changes, skips failures, and ends with the open question", () => {
    const added = call("addToCart", {}, ok([SET_ZERO], { result: { lineId: "a1" } }));
    const offered = call("offerChoices", {}, ok([SET_ZERO]));
    expect(summaryReply(malo, "en", [added, failed, offered], "Which one would you like?")).toBe(
      "Added 1 × Cheeseburger set (Fries (M) · Zero cola · No pickles). Total ₩6,900. Which one would you like?",
    );
    // An upsell the model never offered is left out rather than invented.
    const upsold = call("addToCart", {}, ok([SET_ZERO], { result: { lineId: "a1", upsell: { offerItemIds: ["soft_cone"] } } }));
    expect(summaryReply(malo, "ko", [upsold], null)).toBe("치즈버거 세트 (감자튀김 M · 제로콜라 · 피클 빼기) 1개 담았어요. 모두 6,900원이에요.");
  });

  it("a staff call, a replay still running, and a learned review get their own fixed sentences", () => {
    expect(summaryReply(malo, "en", [call("callStaff", {}, ok([]))], null)).toBe("I've called staff. Someone will come to help you.");
    const pending = call("addToCart", {}, ok([], { pending: true }));
    expect(summaryReply(pizza, "en", [pending], null)).toBe("The kiosk is entering it now.");
    const review = call("requestCheckout", {}, ok([], { status: "confirming" }));
    const reply = summaryReply(pizza, "en", [review], null)!;
    expect(reply).toContain(`tap ${pizza.learned!.checkout.name.ko} (${pizza.learned!.checkout.name.en}) on the kiosk`);
    expect(reply).not.toMatch(/yes, pay now/i);
  });

  // QA 10-18: the kiosk moves to the asked category; the model normally names its items, this is the fallback.
  it("a shown category is named from menu data; quickReply leaves it to the model", () => {
    const shown = call("showMenu", { category: "drink" }, ok([]));
    expect(summaryReply(malo, "ko", [shown], null)).toBe("키오스크 화면에 음료를 띄웠어요.");
    expect(summaryReply(malo, "en", [shown], null)).toBe("The kiosk shows Drinks now.");
    expect(summaryReply(malo, "ko", [call("showMenu", { category: "burger" }, ok([]))], null)).toBe("키오스크 화면에 버거를 띄웠어요.");
    expect(quickReply(malo, "en", [shown])).toBeNull();
  });

  it("a kiosk screen language is named in the reply's language; quickReply leaves it to the model", () => {
    const en = call("setKioskLanguage", { language: "en" }, ok([]));
    expect(summaryReply(malo, "ko", [en], null)).toBe("키오스크 화면을 영어로 바꿨어요.");
    expect(summaryReply(malo, "en", [en], null)).toBe("The kiosk screen is in English now.");
    expect(summaryReply(malo, "en", [call("setKioskLanguage", { language: "ko" }, ok([]))], null)).toBe("The kiosk screen is in Korean now.");
    expect(quickReply(malo, "en", [en])).toBeNull();
  });

  it("null when nothing was applied and nothing is asked", () => {
    expect(summaryReply(malo, "en", [failed], null)).toBeNull();
    expect(summaryReply(malo, "en", [], null)).toBeNull();
  });
});

describe("introOffer", () => {
  it("what the kiosk sells from its categories, and up to 3 items that can be ordered now", () => {
    const en = introOffer(malo, "en");
    expect(en.line).toBe("Here you can order Burgers, Chicken, Sides, Drinks, Coffee, Desserts and Breakfast.");
    expect(en.choices).toEqual([
      { kind: "item", id: "cheese_burger" },
      { kind: "item", id: "soft_cone" },
      { kind: "item", id: "chicken_nuggets" },
    ]);
    expect(introOffer(malo, "ko").line).toBe("여기서는 버거, 치킨, 사이드, 음료, 커피, 디저트, 아침 메뉴를 주문할 수 있어요.");
    for (const c of introOffer(rail, "en").choices) {
      const item = rail.items.find((i) => i.itemId === c.id)!;
      expect(item.soldOut).toBe(false);
      expect(item.availableHours).toBeNull();
    }
    expect(introOffer(rail, "en").line).toBe("This machine sells Express, All-stop and Cards and passes.");
  });
});

describe("inScreensLanguage", () => {
  it("questions too, but only in the screens' language", () => {
    expect(inScreensLanguage("Add a cola. Is it halal?", "en")).toBe(true);
    expect(inScreensLanguage("콜라 하나 주시고 칼로리는 얼마예요", "ko")).toBe(true);
    expect(inScreensLanguage("Un coca, s'il vous plaît.", "en")).toBe(false);
    expect(inScreensLanguage("一杯可乐", "en")).toBe(false);
    expect(inScreensLanguage("One cola, please.", "ko")).toBe(false);
  });
});

describe("plainRequest", () => {
  it("an order in the screen language, with no question in it", () => {
    expect(plainRequest("Make both fries large.", "en")).toBe(true);
    expect(plainRequest("That's all. I'll pay.", "en")).toBe(true);
    expect(plainRequest("치즈버거 세트 하나, 음료는 콜라로 주세요.", "ko")).toBe(true);
    expect(plainRequest("치즈버거 set 하나, drink는 cola로 please.", "ko")).toBe(true);
  });

  it("not for a question, or a message in another language than the screens", () => {
    expect(plainRequest("Add a cola. Is it halal?", "en")).toBe(false);
    expect(plainRequest("Which burger is the cheapest, add it", "en")).toBe(false);
    expect(plainRequest("콜라 하나 주시고 칼로리는 얼마예요", "ko")).toBe(false);
    expect(plainRequest("살 안 찌는 음료 뭐 있어요", "ko")).toBe(false);
    expect(plainRequest("One cola, please.", "ko")).toBe(false);
    expect(plainRequest("콜라 하나 주세요.", "en")).toBe(false);
    expect(plainRequest("Dua paket cheeseburger, minumannya cola semua.", "en")).toBe(false);
    expect(plainRequest("Una hamburguesa, por favor.", "en")).toBe(false);
    expect(plainRequest("Deux menus cheeseburger, s'il vous plaît.", "en")).toBe(false);
    expect(plainRequest("チーズバーガーのセットを2つ", "en")).toBe(false);
  });
});

// 12-01: the model gave no text after a route was booked (a slow night, the later round's deadline), and the typed
// reply was "Sorry, could you say that again?" with the tickets already in the cart.
describe("summaryReply after a route is booked on the connecting-ticket machine", () => {
  const transfer = getKiosk("jp_transfer");
  const route = routesTo(AIRPORT_ID, { maxTransfers: 1, allowExpress: false }).reduce((a, b) => (a.adultOneWay <= b.adultOneWay ? a : b));
  const adults = line("r1", route.id, { qty: 2, selections: { ticket: ["adult_round"] }, unitPrice: 980 });
  const child = line("r1_2", route.id, { qty: 1, selections: { ticket: ["child_round"] }, unitPrice: 480 });
  const booked = call("bookRailRoute", { routeId: route.id, quoteAt: 1 }, ok([adults, child]), []);

  it("names the tickets the booking added and the total, in Korean and English", () => {
    expect(summaryReply(transfer, "ko", [booked], null)).toBe("나리타 · 아카바네 경유 (어른 왕복) 2장, 나리타 · 아카바네 경유 (어린이 왕복) 1장 골랐어요. 모두 2,440엔이에요.");
    expect(summaryReply(transfer, "en", [booked], null)).toBe("Added 2 × Narita via Akabane (Adult round trip) and 1 × Narita via Akabane (Child round trip). Total ¥2,440.");
  });

  it("names only the new lines when the cart already held a ticket, and stays out of the first round's template", () => {
    const earlier = line("r0", route.id, { qty: 1, selections: { ticket: ["adult_single"] }, unitPrice: 490 });
    const more = call("bookRailRoute", { routeId: route.id, quoteAt: 2 }, ok([earlier, adults]), [earlier]);
    expect(summaryReply(transfer, "en", [more], null)).not.toContain("1 ×");
    expect(quickReply(transfer, "en", [booked])).toBeNull();
  });
});

