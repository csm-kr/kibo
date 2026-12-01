import { describe, expect, it } from "vitest";
import { DEMO_ENVIRONMENTS, offeredPlaces } from "./environments";

describe("offeredPlaces (I-426)", () => {
  it("offers only the three direct kiosks", () => {
    expect(offeredPlaces().map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro"]);
    expect(offeredPlaces("airport_rail").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro"]);
    expect(offeredPlaces("jp_metro").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro"]);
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

  it("adds a learned kiosk only while its own link selected it", () => {
    expect(offeredPlaces("bunsik").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro", "bunsik"]);
    expect(offeredPlaces("doughhouse").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro", "doughhouse"]);
  });

  it("keeps every place routable", () => {
    expect(DEMO_ENVIRONMENTS.map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro", "jp_transfer", "doughhouse", "bunsik"]);
    expect(offeredPlaces("jp_transfer").map((e) => e.kioskId)).toEqual(["malo", "airport_rail", "jp_metro", "jp_transfer"]);
  });
});
