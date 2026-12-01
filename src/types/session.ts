import type { ChoiceRef, TemplateId } from "@/lib/commands/errors";
import type { TransferTrip } from "@/lib/kiosk/transfer";
import type { KioskLocale, Variant } from "./menu";

export type Source = "voice" | "text" | "button" | "touch";

export type SessionStatus = "idle" | "connected" | "ordering" | "confirming" | "paying" | "paid" | "expired";
export type DineOption = "eat_in" | "take_out";
export type StaffReason = "unknown_info" | "user_request" | "stuck" | "learned_mismatch";
export type ChangeKind = "add" | "update" | "remove" | "undo" | "clear";
export type Actor = "phone" | "kiosk";

/** Public: anyone holding the session id can read it, so it holds ids and codes only, never free text. */
export interface Session {
  sessionId: string;
  kioskId: string;
  demo: boolean;
  status: SessionStatus;
  dineOption: DineOption | null;
  cart: CartLine[];
  total: number;
  cartVersion: number;
  /**
   * `at`: when the AI last asked the kiosk to show `category` (showMenu), so the kiosk moves its rail once per ask;
   * with it, `itemId` is the item to bring into view and `scroll` a page down or up in that category.
   * `turn`: the user turn in which the AI added the destination shown (the metro), so that the day pass the same turn
   * adds next leaves the screen on that destination (machine.ts withCart).
   */
  screen: { category?: string; itemId?: string; scroll?: "down" | "up"; at?: number; turn?: number };
  /**
   * The kiosk screen language the user asked for on the phone ("키오스크도 영어로 바꿔줘", setKioskLanguage), so the kiosk
   * shows it unless K1's language row was tapped later. Absent on sessions stored before it existed.
   */
  kioskLanguage?: { code: KioskLocale; at: number } | null;
  lastChange: { lineId: string | null; kind: ChangeKind; source: Source; at: number } | null;
  /** A transfer quote holds only catalog ids and passenger counts. The cart changes when a route is selected. */
  railTrip?: RailTrip | null;
  pendingChoice: { templateId: TemplateId; choices: ChoiceRef[] } | null;
  staffCalled: { reasonCode: StaffReason; at: number } | null;
  /** Last 5 carts, newest last. */
  undoStack: CartLine[][];
  /** Last 30. */
  recentCommandIds: string[];
  checkoutUtteranceSeq: number | null;
  checkoutAt: number | null;
  /**
   * Who confirmed the order, from confirmCheckout until an edit reopens the review. The phone's yes on a card-only
   * kiosk lets the kiosk open on its card step (owner 10-18, src/lib/kiosk/payment.ts). Absent before a confirm and on
   * sessions stored before it existed.
   */
  confirmedBy?: Actor;
  upsellOffered: boolean;
  orderNumber: number | null;
  paidAt: number | null;
  phoneConnectedAt: number | null;
  phoneSeenAt: number | null;
  /**
   * When the phone said it is waiting for the AI (a typed or spoken turn on its way), so the kiosk can say "KIBO is
   * working…" before anything moves; null once the phone says it is done. Absent on sessions stored before it existed.
   */
  phoneWorkingAt?: number | null;
  /** Learned kiosks: the one cart change waiting for the bridge to replay it; always null on a direct kiosk. */
  pendingBridgeCommand: PendingBridgeCommand | null;
  /** Learned kiosks: the bridge's last result, for the phone's "Please check the kiosk screen". */
  bridgeStatus: { lastOk: boolean; at: number } | null;
  /** Epoch ms. */
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export interface RailTrip {
  at: number;
  destinationId: string;
  viaId?: string;
  maxTransfers: number;
  allowExpress: boolean;
  routeIds: string[];
  adults: number;
  children: number;
  trip: TransferTrip;
}

export interface CartLine {
  lineId: string;
  itemId: string;
  variant: Variant;
  qty: number;
  /** groupId → optionIds; groups with no selection are omitted. */
  selections: Record<string, string[]>;
  unitPrice: number;
}

export interface LineInput {
  itemId: string;
  variant?: Variant;
  qty?: number;
  selections?: Record<string, string[]>;
}

/** Ids and catalog values only; `lineIndex` (remove) is the line's position, which the bridge clicks by. */
export type BridgeChange =
  | { type: "setDineOption"; args: { option: DineOption } }
  | { type: "addToCart"; args: LineInput }
  | { type: "removeFromCart"; args: { lineId: string }; lineIndex: number };

export type PendingBridgeCommand = BridgeChange & { commandId: string; source: Source; at: number };

export interface LineChanges {
  qty?: number;
  variant?: Variant;
  selections?: Record<string, string[]>;
}
