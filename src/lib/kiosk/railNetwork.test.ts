import { describe, expect, it } from "vitest";
import { AIRPORT_ID, ORIGIN_ID, railLines, railStations, resolveRailRoute, routesTo, stationByName, transferStations } from "./railNetwork";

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
    for (const text of ["白波空港", "Shiranami Airport", "시라나미 공항", "공항"]) {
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
