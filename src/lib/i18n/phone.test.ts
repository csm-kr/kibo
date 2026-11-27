import { describe, expect, it } from "vitest";
import { getKiosk } from "@/lib/adapters/catalog";
import { cartAnnouncement, countAfterTitle, itemCount, learnedPayHint, PHONE_TEXT, payMethodHint, phonePrice, pt, qtyText, type PhoneTextKey } from "./phone";

const checkout = getKiosk("doughhouse").learned!.checkout;

describe("ticket machine copy (I-116, R-007)", () => {
  it("the cart, the review and the idle question say tickets, not order", () => {
    for (const key of ["cartTitle", "cartEmpty", "confirmTitle", "idleQuestion"] as const) {
      expect(pt(key, "en", "ticket"), key).not.toMatch(/order/i);
      expect(pt(key, "ko", "ticket"), key).not.toContain("주문");
    }
    expect(pt("cartTitle", "en", "ticket")).toBe("Your tickets");
    expect(pt("confirmTitle", "en", "ticket")).toBe("Please check your tickets");
  });

  it("food kiosks keep the base wording", () => {
    expect(pt("cartTitle", "en")).toBe("Your order");
    expect(pt("cartTitle", "en", "food")).toBe("Your order");
  });

  it("the ticket placeholder fits beside [Send] (I-133)", () => {
    expect(pt("ticketPlaceholder", "en").length).toBeLessThanOrEqual(30);
  });
});

describe("P5 payment hint (I-118)", () => {
  it("names the kiosk's own Korean card button, glossed in English", () => {
    const en = payMethodHint("en", "ko");
    expect(`${en.pre}${en.label}${en.gloss}${en.post}`).toBe("On the kiosk, tap 카드 (Card), then insert your card.");
    const ko = payMethodHint("ko", "ko");
    expect(`${ko.pre}${ko.label}${ko.gloss}${ko.post}`).toBe("키오스크에서 '카드'를 누르고 카드를 넣어 주세요.");
  });

  it("after KIBO picked 카드 on the kiosk (the phone's yes), says only to insert the card (owner 10-18)", () => {
    const en = payMethodHint("en", "ko", true);
    expect(`${en.pre}${en.label}${en.gloss}${en.post}`).toBe("KIBO picked 카드 (Card) on the kiosk. Insert your card there.");
    const ko = payMethodHint("ko", "ko", true);
    expect(`${ko.pre}${ko.label}${ko.gloss}${ko.post}`).toBe("키오스크에서 '카드'를 골라 두었어요. 카드를 넣어 주세요.");
  });
});

describe("P5 payment hint on a kiosk whose screen is Japanese (R-007)", () => {
  const text = (h: ReturnType<typeof payMethodHint>) => `${h.pre}${h.label}${h.gloss}${h.post}`;

  it("names the button as that kiosk shows it, カード, with its meaning in the phone's language", () => {
    expect(text(payMethodHint("en", "ja"))).toBe("On the kiosk, tap カード (Card), then insert your card.");
    expect(text(payMethodHint("ko", "ja"))).toBe("키오스크에서 'カード (카드)'를 누르고 카드를 넣어 주세요.");
    expect(text(payMethodHint("en", "ja", true))).toBe("KIBO picked カード (Card) on the kiosk. Insert your card there.");
    expect(text(payMethodHint("ko", "ja", true))).toBe("키오스크에서 'カード (카드)'를 골라 두었어요. 카드를 넣어 주세요.");
  });

  it("an English kiosk's own label needs no gloss in English", () => {
    expect(text(payMethodHint("en", "en"))).toBe("On the kiosk, tap Card, then insert your card.");
  });
});

describe("learned kiosk copy", () => {
  it("tells the user to tap the kiosk's own checkout label and pay there", () => {
    const en = learnedPayHint(checkout, "en");
    expect(`${en.pre}${en.label}${en.gloss}${en.post}`).toBe("Your order is on the kiosk. Tap 주문하기 (Order) on the kiosk and pay there.");
    const ko = learnedPayHint(checkout, "ko");
    expect(`${ko.pre}${ko.label}${ko.gloss}${ko.post}`).toBe("주문이 키오스크에 담겼어요. 키오스크에서 '주문하기' 버튼을 누르고 결제해 주세요.");
  });

  it("pending, slow and mismatch say what happened and what to do", () => {
    expect(pt("bridgePending", "en")).toBe("The kiosk is entering it…");
    expect(pt("bridgeSlow", "en")).toBe("Please check the kiosk screen.");
    expect(pt("bridgeMismatch", "en")).toBe("The kiosk did not take that change. Please check the kiosk screen. Staff is on the way.");
    for (const key of ["bridgePending", "bridgeSlow", "bridgeMismatch"] as const) expect(pt(key, "ko")).not.toBe("");
  });
});

describe("cart item count (phone design)", () => {
  it("says item or items in English and 개 in Korean", () => {
    expect(itemCount(1, "en")).toBe("1 item");
    expect(itemCount(2, "en")).toBe("2 items");
    expect(itemCount(0, "en")).toBe("0 items");
    expect(itemCount(3, "ko")).toBe("3개");
  });

  // I-453: a ticket machine's cart said "3 items" / "3개".
  it("counts tickets on a ticket machine: ticket or tickets in English, 장 in Korean", () => {
    expect(itemCount(1, "en", "ticket")).toBe("1 ticket");
    expect(itemCount(4, "en", "ticket")).toBe("4 tickets");
    expect(itemCount(4, "ko", "ticket")).toBe("4장");
    expect(qtyText(2, "ko", "ticket")).toBe("2장");
    expect(qtyText(2, "ko")).toBe("2개");
    expect(qtyText(2, "en", "ticket")).toBe("× 2");
    expect(itemCount(2, "en", "food")).toBe("2 items");
  });
});

describe("prices for screen readers follow the kiosk's currency", () => {
  it("won as before", () => {
    expect(phonePrice(13800, "ko", "KRW")).toBe("13,800원");
    expect(phonePrice(13800, "en", "KRW")).toBe("13,800 won");
    expect(cartAnnouncement(2, 13800, "en", "KRW")).toBe("Your order: 2 items, total 13,800 won");
  });

  it("yen on a yen kiosk, never won", () => {
    expect(phonePrice(520, "ko", "JPY")).toBe("520엔");
    expect(phonePrice(520, "en", "JPY")).toBe("520 yen");
    expect(cartAnnouncement(2, 520, "ko", "JPY")).toBe("내 주문: 2개, 합계 520엔");
    expect(cartAnnouncement(1, 260, "en", "JPY")).toBe("Your order: 1 item, total 260 yen");
    // The title already says "tickets": the count after it is the number alone (11-27, "Your tickets · 4 tickets").
    expect(cartAnnouncement(4, 1840, "en", "JPY", "ticket")).toBe("Your tickets: 4, total 1,840 yen");
    expect(cartAnnouncement(1, 180, "en", "JPY", "ticket")).toBe("Your tickets: 1, total 180 yen");
    expect(cartAnnouncement(4, 1840, "ko", "JPY", "ticket")).toBe("내 승차권: 4장, 합계 1,840엔");
    expect(countAfterTitle(4, "en", "ticket")).toBe("4");
    expect(countAfterTitle(4, "ko", "ticket")).toBe("4장");
    expect(countAfterTitle(2, "en")).toBe("2 items");
  });

  it("a ticket machine's phone does not talk about orders: the scenario guide, its tag and the microphone hint (11-27)", () => {
    expect(pt("scenariosLead", "en", "ticket")).toBe("Each one starts from an empty cart. Nothing is paid for you.");
    expect(pt("scenariosLead", "ko", "ticket")).toBe("고르면 처음부터 새로 시작해요. 결제는 대신하지 않아요.");
    expect(pt("tagOrdering", "en", "ticket")).toBe("Buying");
    expect(pt("tagOrdering", "ko", "ticket")).toBe("구매");
    expect(pt("micHintTitle", "ko", "ticket")).toBe("말로 구매하려면 마이크를 켜 주세요");
    for (const key of ["scenariosLead", "scenarioStarting", "scenarioStartFailed", "tagOrdering", "micHintTitle", "micHintSteps"] as const) {
      for (const locale of ["ko", "en"] as const) expect(pt(key, locale, "ticket"), key).not.toMatch(/주문|order/i);
    }
    // A food kiosk keeps its words.
    expect(pt("scenariosLead", "en", "food")).toBe("Each one starts a fresh order. Nothing is paid for you.");
    expect(pt("tagOrdering", "en")).toBe("Ordering");
  });
});

// kibo-fd's tidy table row 16 (owner 11-27): one register for the Korean phone. What asks the customer to speak uses
// the honorific 말씀 (as the greeting and "말씀만 하세요" do), never 말해 주세요, 말해 보세요, 말해도 돼요 or 말하거나.
describe("Korean phone register", () => {
  it("asks the customer to speak with 말씀, on every kind of kiosk", () => {
    const plain = /말해 (주세요|보세요)|말해도 돼요|말하거나/;
    for (const key of Object.keys(PHONE_TEXT) as PhoneTextKey[]) {
      for (const domain of [undefined, "ticket"] as const) expect(pt(key, "ko", domain), key).not.toMatch(plain);
    }
  });
});

