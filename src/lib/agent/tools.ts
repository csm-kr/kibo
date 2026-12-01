import type { FunctionDeclaration } from "@google/genai";
import { MAX_RAIL_TRANSFERS } from "@/lib/kiosk/railNetwork";
import { MAX_TRANSFER_PASSENGERS, TRANSFER_KIOSK_ID, TRANSFER_TRIPS } from "@/lib/kiosk/transfer";
import type { KioskData } from "@/types/menu";

// Tool declarations shared by Gemini Live and /api/chat (docs/ARCHITECTURE.md "Agent tools").
// Enums come from the catalog so the model can only name real ids; the server still validates everything.

const VARIANTS = ["single", "set", "largeSet"];
const TEMPLATES = ["pick_item", "pick_variant", "pick_option", "pick_dine", "yes_no", "alternatives", "upsell", "ask_staff"];
const CHOICE_KINDS = ["item", "variant", "option", "dine", "yesno", "staff"];

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

function object(properties: Record<string, object>, required: string[] = []) {
  return { type: "object", properties, required, additionalProperties: false };
}

export function toolDeclarations(k: KioskData): FunctionDeclaration[] {
  const groups = k.items.flatMap((i) => i.optionGroups);
  const qty = { type: "integer", minimum: 1, maximum: 10 };
  const variant = { type: "string", enum: VARIANTS.filter((v) => k.items.some((i) => i.variants.some((x) => x.variant === v))) };
  // A kiosk without dine options (a ticket machine) never asks eat-in or take-out; the server refuses it there too.
  const transfer = k.kioskId === TRANSFER_KIOSK_ID;
  const passengerCount = { type: "integer", minimum: 0, maximum: MAX_TRANSFER_PASSENGERS };
  const dine = k.dineOptions !== undefined;
  const variants = variant.enum;
  // Every id the server takes for some choice kind (isValidChoice); a free string got a bare 400 (10-17).
  const choiceIds = unique([
    ...k.items.map((i) => i.itemId),
    ...variants,
    ...groups.flatMap((g) => g.options.map((o) => o.optionId)),
    ...(dine ? ["eat_in", "take_out"] : []),
    "yes",
    "no",
    "staff",
  ]);
  const options = {
    type: "array",
    // The enums below list every kiosk's groups; the server refuses a group the item or its variant does not have.
    description:
      "Choices per option group of this item and variant only (its optionGroups and appliesTo in the menu data); leave a group out to keep its default or current choice.",
    items: object(
      {
        groupId: { type: "string", enum: unique(groups.map((g) => g.groupId)) },
        optionIds: {
          type: "array",
          items: { type: "string", enum: unique(groups.flatMap((g) => g.options.map((o) => o.optionId))) },
        },
      },
      ["groupId", "optionIds"],
    ),
  };
  const lineId = { type: "string", description: "lineId from the latest cart." };

  const tools: [string, string, ReturnType<typeof object>][] = [
    ["setDineOption", "Set eat here (eat_in) or take out (take_out) when the user says it.", object(
      { option: { type: "string", enum: ["eat_in", "take_out"] } },
      ["option"],
    )],
    ["addToCart", "Add a new line to the cart; leave variant out if the user did not say single or set.", object(
      { itemId: { type: "string", enum: k.items.map((i) => i.itemId) }, variant, qty, options },
      ["itemId"],
    )],
    ["planRailTrip", "Search the fictional rail network from this machine's station. Returns priced routes for the party and puts those choices on the phone. This does not book tickets.", object({
      destination: { type: "string", description: "Destination station name as the customer says it, without surrounding words." },
      via: { type: "string", description: "Optional station the customer specifically wants to change trains at." },
      adults: passengerCount,
      children: passengerCount,
      trip: { type: "string", enum: TRANSFER_TRIPS },
      maxTransfers: { type: "integer", minimum: 0, maximum: MAX_RAIL_TRANSFERS },
      allowExpress: { type: "boolean" },
    }, ["destination", "adults", "children", "trip"])],
    ["bookRailRoute", "Add tickets for the latest quoted party, only on a route the customer chose. Use its exact id from planRailTrip.", object(
      { routeId: { type: "string" }, quoteAt: { type: "integer", description: "The unchanged quoteAt value from planRailTrip." } }, ["routeId", "quoteAt"],
    )],
    ["updateCart", "Change an existing cart line (quantity, single or set, options) instead of adding a new one.", object(
      { lineId, qty, variant, options },
      ["lineId"],
    )],
    ["removeFromCart", "Remove one line from the cart.", object({ lineId }, ["lineId"])],
    ["undoLastChange", "Undo the last cart change when the user says no, cancel that, or undo.", object({})],
    ["offerChoices", "Show the user choice buttons (menu ids only) when a choice is needed or the request is ambiguous.", object(
      {
        templateId: { type: "string", enum: dine ? TEMPLATES : TEMPLATES.filter((t) => t !== "pick_dine") },
        choices: {
          type: "array",
          minItems: 1,
          maxItems: 6,
          items: object(
            { kind: { type: "string", enum: dine ? CHOICE_KINDS : CHOICE_KINDS.filter((c) => c !== "dine") }, id: { type: "string", enum: choiceIds } },
            ["kind", "id"],
          ),
        },
      },
      ["templateId", "choices"],
    )],
    ["showMenu", "Move the kiosk screen: show a category, bring one item of it into view (itemId), or scroll it (scroll) when the user asks to see or scroll the menu.", object(
      {
        category: { type: "string", enum: k.categories.map((c) => c.categoryId) },
        itemId: { type: "string", enum: k.items.map((i) => i.itemId) },
        scroll: { type: "string", enum: ["down", "up"] },
      },
      ["category"],
    )],
    ["setKioskLanguage", "Change the language of the kiosk's own screen, only when the user asks for that.", object(
      { language: { type: "string", enum: k.locales } },
      ["language"],
    )],
    ["callStaff", "Call staff to the kiosk when the menu data cannot answer, the user asks for staff, or the user is stuck.", object(
      { reasonCode: { type: "string", enum: ["unknown_info", "user_request", "stuck"] } },
      ["reasonCode"],
    )],
    ["requestCheckout", "Show the confirm card when the user is done ordering or wants to pay.", object({})],
    ["confirmCheckout", "Move to payment, only after the user clearly says yes in a new turn after the confirm card appeared.", object({})],
  ];

  // A learned kiosk changes a line by remove + add, the user pays on the kiosk itself, and its own page shows its menu
  // (ARCHITECTURE "Agent tools"). A screen with one language (every learned page) has nothing to switch to.
  const omit = [
    ...(transfer ? ["addToCart"] : ["planRailTrip", "bookRailRoute"]),
    ...(k.kind === "learned" ? ["updateCart", "confirmCheckout", "showMenu"] : []),
    ...(dine ? [] : ["setDineOption"]),
    ...(k.locales.length > 1 ? [] : ["setKioskLanguage"]),
  ];
  return tools
    .filter(([name]) => !omit.includes(name))
    .map(([name, description, parametersJsonSchema]) => ({ name, description, parametersJsonSchema }));
}
