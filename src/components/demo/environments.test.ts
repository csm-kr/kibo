import { describe, expect, it } from "vitest";
import { DEMO_ENVIRONMENTS, landingPlaces, offeredPlaces } from "./environments";

describe("offeredPlaces (I-426)", () => {
  // Owner 12-02: /demo offers the burger shop and the connecting-ticket machine; the KIBO Learn card is the third.
  it("offers the burger shop and the connecting-ticket machine", () => {
    expect(offeredPlaces().map((e) => e.kioskId)).toEqual(["malo", "jp_transfer"]);
    expect(offeredPlaces("malo").map((e) => e.kioskId)).toEqual(["malo", "jp_transfer"]);
    expect(offeredPlaces("jp_transfer").map((e) => e.kioskId)).toEqual(["malo", "jp_transfer"]);
  });

  it("the metro ticket machine is a place of its own: a short one-line name, its brand, and no real operator", () => {
    const metro = DEMO_ENVIRONMENTS.find((e) => e.kioskId === "jp_metro")!;
    // The kiosk's own data bans 지하철 (catalog.test.ts), so the place's name does not say it either.
    expect(metro.place).toEqual({ en: "Japan metro", ko: "일본 전철" });
    expect(metro.how).toBe("KOHAKU METRO · ticket machine");
    expect(metro.persona).toMatch(/in Korean while the machine shows Japanese/);
    expect(metro.image).toBe("/landing/place-jp_metro.webp");
    expect(metro.learned).toBeUndefined();
    expect(JSON.stringify(metro)).not.toMatch(/tokyo|osaka|subway/i);
  });

  it("adds a place opened by its own link only while that link selected it", () => {
    expect(offeredPlaces("airport_rail").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_transfer"]);
    expect(offeredPlaces("jp_metro").map((e) => e.kioskId)).toEqual(["malo", "jp_metro", "jp_transfer"]);
    expect(offeredPlaces("bunsik").map((e) => e.kioskId)).toEqual(["malo", "jp_transfer", "bunsik"]);
    expect(offeredPlaces("doughhouse").map((e) => e.kioskId)).toEqual(["malo", "jp_transfer", "doughhouse"]);
  });

  it("keeps every place routable", () => {
    expect(DEMO_ENVIRONMENTS.map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro", "jp_transfer", "doughhouse", "bunsik"]);
  });

  it("the landing page keeps its three places", () => {
    expect(landingPlaces().map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro"]);
  });
});
