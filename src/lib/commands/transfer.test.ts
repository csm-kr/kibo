import { describe, expect, it } from "vitest";
import { getKiosk } from "@/lib/adapters/catalog";
import { toolCallToCommand } from "@/lib/agent/mapping";
import { toolDeclarations } from "@/lib/agent/tools";
import { applyCommand } from "./machine";
import { parseCommand } from "./schemas";
import { newSession } from "./session";

const now = Date.UTC(2026, 10, 29);
const sessionId = "transferAAAAAAAAAAAAAA";
const party = { adults: 2, children: 1, trip: "round_trip" };
const envelope = { sessionId, commandId: "reserve-transfer", source: "voice" };
const session = () => ({
  ...newSession({ sessionId, kioskId: "jp_transfer", demo: true, now }),
  status: "connected" as const,
});

function context(kioskId = "jp_transfer") {
  let id = 0;
  return {
    actor: "phone" as const,
    kiosk: getKiosk(kioskId),
    now,
    newLineId: () => `line${++id}`,
    newOrderNumber: () => 100,
  };
}

function reserve(routeId?: string) {
  const tool = toolCallToCommand("addTransferTickets", { ...party, ...(routeId && { routeId }) });
  return parseCommand({ ...envelope, ...tool });
}

describe("connecting tickets", () => {
  it("asks for one of the actual routes before adding any tickets", () => {
    const initial = session();
    expect(() => applyCommand(initial, reserve(), context())).toThrow(
      expect.objectContaining({
        code: "NEEDS_CHOICE",
        detail: {
          templateId: "pick_item",
          choices: [{ kind: "item", id: "via_yuzukawa" }, { kind: "item", id: "via_shiraho" }],
        },
      }),
    );
    expect(initial.cart).toEqual([]);
  });

  it.each([["via_yuzukawa", 3100], ["via_shiraho", 3540]])("prices %s from the catalog and adds the party in one change", (route, total) => {
    const ctx = context();
    const command = reserve(route);
    const result = applyCommand(session(), command, ctx).session;
    expect(result.cart.map(({ itemId, qty, selections }) => ({ itemId, qty, selections }))).toEqual([
      { itemId: route, qty: 2, selections: { ticket: ["adult_round"] } },
      { itemId: route, qty: 1, selections: { ticket: ["child_round"] } },
    ]);
    expect(result).toMatchObject({ total, cartVersion: 1, screen: { itemId: route } });
    expect(applyCommand(result, command, ctx).duplicate).toBe(true);
    const undo = parseCommand({ ...envelope, commandId: "undo", type: "undoLastChange", args: {} });
    expect(applyCommand(result, undo, ctx).session).toMatchObject({ cart: [], total: 0 });
  });

  it("keeps the tool specific to this machine and refuses an unknown route", () => {
    expect(toolDeclarations(context().kiosk).map((t) => t.name)).toContain("planRailTrip");
    expect(toolDeclarations(context("jp_metro").kiosk).map((t) => t.name)).not.toContain("planRailTrip");
    expect(() => applyCommand(session(), reserve("via_unknown"), context())).toThrow(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => applyCommand(session(), reserve("via_yuzukawa"), context("jp_metro"))).toThrow(expect.objectContaining({ code: "BAD_REQUEST" }));
  });
});

describe("rail quote, selection and spoken confirmation", () => {
  function voice(type: string, args: object, utteranceSeq: number, cartVersion?: number) {
    const cmd = toolCallToCommand(type, args);
    return parseCommand({ ...envelope, commandId: `voice-${utteranceSeq}`, ...cmd, utteranceSeq, cartVersion });
  }

  it("keeps the party and filter after a spoken route choice, and opens the card step after a fresh yes", () => {
    const ctx = context();
    const search = voice("planRailTrip", { ...party, destination: "공항", maxTransfers: 1, allowExpress: false }, 1);
    const planned = applyCommand(session(), search, ctx);
    expect(planned.session.cart).toEqual([]);
    const quote = planned.result.railTrip;
    if (!quote || !quote.routeIds[0]) throw new Error("Airport routes should be available");
    expect(quote.routeIds.length).toBeGreaterThanOrEqual(2);
    const routeId = quote.routeIds[0];
    expect(() => applyCommand(planned.session, voice("bookRailRoute", { routeId, quoteAt: quote.at - 1 }, 2), ctx))
      .toThrow(expect.objectContaining({ code: "CONFLICT" }));
    const book = voice("bookRailRoute", { routeId, quoteAt: quote.at }, 2);
    const booked = applyCommand(planned.session, book, ctx).session;
    expect(booked).toMatchObject({ screen: { itemId: routeId }, railTrip: null, cartVersion: 1 });
    expect(booked.cart.map((line) => [line.qty, line.selections.ticket])).toEqual([[2, ["adult_round"]], [1, ["child_round"]]]);
    const review = applyCommand(booked, voice("requestCheckout", {}, 3), ctx).session;
    const yes = voice("confirmCheckout", {}, 4, review.cartVersion);
    expect(() => applyCommand(review, yes, ctx)).toThrow(expect.objectContaining({ code: "CONFLICT" }));
    expect(applyCommand(review, yes, { ...ctx, now: ctx.now + 1600, voiceGuard: true }).session.status).toBe("paying");
  });

  it("clears the old quote if the new search has no matching route", () => {
    const ctx = context();
    const airport = { ...party, destination: "airport", maxTransfers: 1, allowExpress: false };
    const prior = applyCommand(session(), voice("planRailTrip", airport, 1), ctx).session;
    const retry = applyCommand(prior, voice("planRailTrip", { ...airport, maxTransfers: 0 }, 2), ctx);
    expect(retry.session).toMatchObject({ railTrip: null, pendingChoice: null, cart: [] });
    expect(retry.result.railSearch).toBe("no_matching_route");
  });
});
