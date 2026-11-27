import { describe, expect, it } from "vitest";
import { DEMO_ENVIRONMENTS } from "@/components/demo/environments";
import { getKiosk } from "@/lib/adapters/catalog";
import { realTransitIn } from "@/lib/adapters/realTransit.testdata";
import { examplesFor } from "@/lib/agent/examples";
import { buildInstructions, chatInstructions } from "@/lib/agent/instructions";
import { introOffer } from "@/lib/agent/quickReply";
import { TICKET_TEXT } from "@/lib/i18n/kiosk";
import { pt } from "@/lib/i18n/phone";
import { scenariosFor } from "./scenarios";

// The independent check of 11-27: the list of real names was only run over the kiosk's JSON and the system prompt. A
// real operator, line, pass, card or station code is as wrong in a scenario, an example sentence or a label.
describe("the metro ticket machine names nothing real, wherever its words come from", () => {
  const metro = getKiosk("jp_metro");
  const TOKYO_DESTINATION = /to tokyo\b|tokyo station|東京駅|東京まで|東京行|도쿄역|도쿄까지|도쿄행/i;
  const sources: [string, string][] = [
    ["data", JSON.stringify({ ...metro, about: undefined, theme: undefined })],
    ["voice instructions", buildInstructions(metro, { locale: "en" })],
    ["text instructions (ko)", chatInstructions(metro, { locale: "ko" }).system],
    ["scenarios", JSON.stringify(scenariosFor("jp_metro"))],
    ["examples", JSON.stringify(["en", "ko"].flatMap((l) => [examplesFor("jp_metro", l as "en" | "ko"), examplesFor("jp_metro", l as "en" | "ko", "demo")]))],
    ["demo place", JSON.stringify(DEMO_ENVIRONMENTS.find((e) => e.kioskId === "jp_metro"))],
    ["intro reply", JSON.stringify([introOffer(metro, "en"), introOffer(metro, "ko")])],
    // The words its screens and its phone say on a ticket machine.
    ["kiosk copy", JSON.stringify(TICKET_TEXT)],
    ["phone copy", JSON.stringify((["cartTitle", "cartEmpty", "confirmTitle", "idleQuestion", "scenariosLead", "tagOrdering", "micHintTitle", "micHintSteps", "ticketPlaceholder", "takeTickets"] as const).flatMap((k) => (["en", "ko"] as const).map((l) => pt(k, l, "ticket"))))],
  ];

  it.each(sources)("%s", (_, text) => {
    expect(text.length).toBeGreaterThan(20);
    expect(realTransitIn(text)).toEqual([]);
    expect(text).not.toMatch(TOKYO_DESTINATION);
    expect(text).not.toMatch(/tokyo[\s"',.:·-]*metro|metro[\s"',.:·-]*tokyo|東京[\s"、・]*メトロ|도쿄[\s"]*메트로/i);
  });

  it("the check itself finds what it is for", () => {
    expect(realTransitIn("Take the Keiyo line to G19 with a Japan Rail Pass")).toEqual(expect.arrayContaining(["keiyo", "rail pass", "a station code: G19"]));
    expect(realTransitIn("湘南新宿ラインと都電、도큐 라인")).toEqual(expect.arrayContaining(["湘南", "都電", "도큐", "a ライン line name: ライン", "a 라인 line name: 라인"]));
    expect(realTransitIn("Odakyu, 東急 and 야마노테")).toEqual(expect.arrayContaining(["odakyu", "東急", "야마노테"]));
    expect(realTransitIn("オンライン 온라인 #4A2A68 fare_180_200 K3 ¥180")).toEqual([]);
  });
});
