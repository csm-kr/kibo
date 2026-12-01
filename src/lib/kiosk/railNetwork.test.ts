import { describe, expect, it } from "vitest";
import { AIRPORT_ID, ORIGIN_ID, railLines, railStations, resolveRailRoute, routesTo, stationByName, transferStations } from "./railNetwork";
import { getKiosk } from "@/lib/adapters/catalog";
import { realTransitIn } from "@/lib/adapters/realTransit.testdata";
import { buildInstructions, chatInstructions } from "@/lib/agent/instructions";
import { railNotes } from "./railNotes";
import { railStops, STOPS_PER_LINE } from "./railStops";

describe("the Kohaku rail network", () => {
  it("connects every published destination to the station where the machine stands", () => {
    expect(railLines).toHaveLength(13);
    expect(railStations).toHaveLength(220);
    expect(new Set(railStations.map((station) => station.id)).size).toBe(railStations.length);
    for (const station of railStations) {
      if (station.id !== ORIGIN_ID) expect(routesTo(station.id).length, station.id).toBeGreaterThan(0);
    }
  });

  it("resolves the airport name across the kiosk's languages", () => {
    for (const text of ["成田", "成田空港", "Narita", "Narita Airport", "나리타", "나리타 공항", "공항", "airport"]) {
      expect(stationByName(text)?.id).toBe(AIRPORT_ID);
    }
    expect(stationByName("unserved random station")).toBeUndefined();
  });

  it("offers distinct fast and cheap airport connections within a one-transfer local-only limit", () => {
    const options = routesTo(AIRPORT_ID, { maxTransfers: 1, allowExpress: false });
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.every((route) => route.legs.length === 2 && !route.express)).toBe(true);
    expect(new Set(options.map((route) => route.adultOneWay)).size).toBeGreaterThan(1);
    for (const route of options) expect(resolveRailRoute(route.id)).toEqual(route);
    expect(routesTo(AIRPORT_ID, { maxTransfers: 0, allowExpress: false })).toEqual([]);
  });
});

it("offers a named transfer only when each route changes there", () => {
  const routes = routesTo(AIRPORT_ID, { maxTransfers: 1, allowExpress: false, viaId: "yuzukawa" });
  expect(routes.length).toBeGreaterThan(0);
  expect(routes.every((route) => transferStations(route)[0]?.id === "yuzukawa")).toBe(true);
});

// Owner 12-01: real places, no one's marks. The same limits as the Ueno machine's names (catalog.test.ts).
describe("the network's station names", () => {
  it("gives every line its 16 stations and every station one name of its own in each language", () => {
    expect(Object.keys(railStops).sort()).toEqual(railLines.map((line) => line.id).sort());
    for (const [line, stops] of Object.entries(railStops)) expect(stops, line).toHaveLength(STOPS_PER_LINE);
    for (const key of ["ja", "ko", "en"] as const) {
      const names = railStations.map((station) => station.name[key]);
      expect(names.filter((name, i) => names.indexOf(name) !== i), key).toEqual([]);
    }
    const kana = railStations.map((station) => station.kana);
    expect(kana.filter((name, i) => kana.indexOf(name) !== i)).toEqual([]);
  });

  it("finds every station by its name in Japanese, kana, Korean and English", () => {
    for (const station of railStations) {
      for (const text of [station.name.ja ?? "", station.kana, station.name.ko, station.name.en, station.name.en.toLowerCase().replaceAll("-", " ")]) {
        expect(stationByName(text)?.id, text).toBe(station.id);
      }
    }
  });

  it("names places only: no Tokyo, no station, landmark or facility word, no Japanese in the Korean or Korean in the Japanese", () => {
    const facility = [
      "tokyo", "station", "tower", "dome", "hills", "midtown", "airport", "disney", "museum", "stadium", "temple", "shrine", "market", "park", "castle",
      "東京", "駅", "タワー", "ドーム", "ヒルズ", "空港", "美術館", "博物館", "寺", "神社", "市場", "公園", "城",
      "도쿄", "타워", "돔", "공항", "박물관", "미술관", "신사", "시장", "공원",
    ];
    for (const station of railStations) {
      const text = [station.name.ja, station.name.ko, station.kana].join(" ");
      const words = station.name.en.toLowerCase().split(/[\s-]/);
      // A whole English word (Shiodome holds "dome" and is a district), any part of a Japanese or Korean name.
      for (const word of facility) expect(/^[a-z]+$/.test(word) ? words.includes(word) : text.includes(word), `${station.id} ${word}`).toBe(false);
      expect(station.name.ja, station.id).toMatch(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ヶケノ]+$/u);
      expect(station.kana, station.id).toMatch(/^[\p{Script=Hiragana}ー]+$/u);
      expect(station.name.ko, station.id).toMatch(/^[가-힣]+$/);
      expect(station.name.en, station.id).toMatch(/^[A-Z][A-Za-z-]+$/);
      expect(station.name.ko, station.id).not.toMatch(/역$/);
    }
  });
});

describe("the notes on what a place is known for", () => {
  it("belong to stations of the network, never to the machine's own station, and name no building, brand or attraction", () => {
    const names = new Map(railStations.map((station) => [station.name.en, station.id]));
    for (const [name, note] of Object.entries(railNotes)) {
      expect(names.has(name), name).toBe(true);
      expect(names.get(name), name).not.toBe(ORIGIN_ID);
      // Lower case, plain words: a capital would be a proper name.
      expect(note, name).toMatch(/^[a-z ,-]+$/);
      for (const word of ["tower", "temple", "shrine", "market", "museum", "park", "dome", "castle", "crossing", "station"]) expect(note.split(/[\s,]+/), `${name} ${word}`).not.toContain(word);
    }
    expect(Object.keys(railNotes).length).toBeGreaterThanOrEqual(12);
  });

  // The assistant names the first notes first. A visitor who takes its word should not need a transfer (12-01: it
  // named Asakusa first, which is 34 minutes and one transfer away on this network).
  it("start with ten places on a line through the machine's own station", () => {
    const direct = new Set(railLines.filter((line) => line.stops.some((stop) => stop.id === ORIGIN_ID)).flatMap((line) => line.stops.map((stop) => stop.name.en)));
    for (const name of Object.keys(railNotes).slice(0, 10)) expect(direct.has(name), name).toBe(true);
  });
});

// The same list of real operators, lines, services and passes the Ueno machine is held to (R-015).
describe("the connecting-ticket machine names no real operator, line, service or pass", () => {
  it("in its station names, its lines and operators, its notes, its data or what the assistant is told", () => {
    const names = railStations.flatMap((station) => [station.name.ja, station.name.ko, station.name.en, station.kana]).join(" | ");
    expect(realTransitIn(names)).toEqual([]);
    expect(realTransitIn(JSON.stringify(railLines.map((line) => [line.name, line.operator])))).toEqual([]);
    expect(realTransitIn(JSON.stringify(railNotes))).toEqual([]);
    const kiosk = getKiosk("jp_transfer");
    expect(realTransitIn(JSON.stringify({ ...kiosk, about: undefined, theme: undefined }))).toEqual([]);
    expect(realTransitIn(buildInstructions(kiosk, { locale: "ko" }))).toEqual([]);
    expect(realTransitIn(chatInstructions(kiosk, { locale: "en" }).system)).toEqual([]);
  });
});
