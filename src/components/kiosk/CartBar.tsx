"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { findItem, localName, vocabularyOf } from "@/lib/adapters/catalog";
import { kt } from "@/lib/i18n/kiosk";
import { formatPrice, lineLabel } from "@/lib/kiosk/menu";
import type { KioskData } from "@/types/menu";
import type { CartLine } from "@/types/session";
import { isSign } from "./PlaceSign";
import { FOCUS } from "./styles";

export interface ShownLine {
  line: CartLine;
  /** Shown before the server accepted it (optimistic touch add). */
  pending: boolean;
}

// Bottom cart bar on K3: count and total, line chips, [Clear all] and [Order] (primary bottom right, UX heuristic 4).

export function CartBar(props: {
  kiosk: KioskData;
  lines: ShownLine[];
  total: number;
  ringLineId: string | null;
  ringKey: string | null;
  onClear(): void;
  onOrder(): void;
  /** Standalone /kiosk: [처음으로], first in the button row (bottom left). */
  startOver?: ReactNode;
  compactWhenEmpty?: boolean;
}) {
  const { kiosk, lines } = props;
  const { locale, domain } = kiosk;
  const count = lines.reduce((n, l) => n + l.line.qty, 0);
  const hasPending = lines.some((l) => l.pending);
  const row = useRef<HTMLUListElement>(null);
  const more = useMoreBeside(row, lines.length);
  // A machine that sells by destination (the metro, 11-27): one spoken order is three chips, and in English or with
  // larger text they are wider than the row, so scrolling to the newest one put the first under the left fade and
  // scrolling back would have cut the newest. There the chips wrap to a second row; past two rows the list scrolls down
  // (max-h-82: two rows of larger text). A little less padding and gap keeps three Korean chips on one row with
  // larger text, where a second row would push the last fare tab under the AI's two rows.
  const wrap = Boolean(kiosk.station);
  // The line that just changed (the ring) is shown whole: with three or more chips it can sit past the row's edge,
  // under the fade. By hand, as the menu grid does: scrollIntoView would also move the /demo page, and the canvas
  // may be drawn scaled.
  useEffect(() => {
    const el = row.current;
    const chip = el?.querySelector<HTMLElement>("[data-ring]");
    if (!el || !chip) return;
    const box = el.getBoundingClientRect();
    const scale = box.width / el.offsetWidth || 1;
    const at = chip.getBoundingClientRect();
    const left = (at.left - box.left) / scale + el.scrollLeft;
    const right = left + chip.offsetWidth;
    if (left - 8 < el.scrollLeft) el.scrollLeft = left - 8;
    else if (right + 8 > el.scrollLeft + el.clientWidth) el.scrollLeft = right + 8 - el.clientWidth;
    const top = (at.top - box.top) / scale + el.scrollTop;
    const bottom = top + chip.offsetHeight;
    if (top - 8 < el.scrollTop) el.scrollTop = top - 8;
    else if (bottom + 8 > el.scrollTop + el.clientHeight) el.scrollTop = bottom + 8 - el.clientHeight;
  }, [props.ringLineId, props.ringKey, lines.length]);
  if (props.compactWhenEmpty && lines.length === 0) {
    return (
      <section aria-label={localName(vocabularyOf(kiosk).cart, locale)}
        className="relative z-10 flex flex-none flex-wrap items-center justify-between gap-4 rounded-t-[32px] bg-white px-6 py-4 shadow-card">
        <p className="k-text-40 text-[#4B463F]">{kt("cartEmpty", locale, domain)}</p>
        {props.startOver}
      </section>
    );
  }
  return (
    // A white panel lifted over the menu, like a real kiosk's cart drawer (14-final:2).
    <section
      aria-label={localName(vocabularyOf(kiosk).cart, locale)}
      className="relative z-10 flex flex-none flex-col gap-6 rounded-t-[48px] bg-white px-12 pt-10 pb-8 shadow-[0_-12px_32px_rgb(30_27_24/0.12)]"
    >
      <div className="flex items-baseline justify-between">
        <span className="k-text-48 font-bold">
          {count}
          {kt("cartCount", locale, domain)}
        </span>
        <span className="k-text-72 font-display font-bold text-(--k-primary)">{formatPrice(props.total, locale, kiosk.currency)}</span>
      </div>
      {/* Focusable: with three or more lines the row scrolls, and a keyboard must reach it too (WCAG 2.1.1). */}
      <div className="relative">
      <ul
        ref={row}
        tabIndex={0}
        className={`-mx-2 flex px-2 py-2 ${wrap ? "max-h-82 min-h-38 flex-wrap content-start gap-x-4 gap-y-4 overflow-y-auto" : "h-38 gap-6 overflow-x-auto"} ${FOCUS}`}
      >
        {lines.length === 0 && (
          <li className="k-text-40 flex items-center text-[#4B463F]">{kt("cartEmpty", locale, domain)}</li>
        )}
        {lines.map(({ line, pending }) => {
          const label = lineLabel(kiosk, line, locale);
          const ring = line.lineId === props.ringLineId;
          // Tickets to one place differ only by their kind (adult or child, one way or round trip), so a
          // destination's chip says it where the others show the line price: with the kind beside the name, or with
          // both the kind and the price, the compound order's three chips did not fit the row and the first one sat
          // cut under the fade. The total is above, and each line's price is on K6.
          const item = findItem(kiosk, line.itemId);
          const kind = item && isSign(item) ? label.detail : null;
          return (
            <li
              key={ring ? `${line.lineId}:${props.ringKey}` : line.lineId}
              data-ring={ring || undefined}
              className={`flex max-w-full flex-none flex-col justify-center rounded-[32px] border-4 ${wrap ? "min-h-34 px-7" : "px-8"} ${
                pending ? "border-dashed border-[#4B463F] bg-(--k-panel)" : "border-transparent bg-(--k-panel)"
              } ${ring ? "k-ring" : ""}`}
            >
              <span className="k-text-40 truncate font-bold">
                {label.title} ×{line.qty}
              </span>
              {/* Name ×qty over the line price, like a real kiosk's cart: the options stay on K6 and in KIBO's
                  subtitle, so two hero lines fit the row whole (owner decision, GitHub #1 item 1, I-244). */}
              <span className="k-text-40 truncate text-[#4B463F]">
                {pending ? kt("pending", locale, domain) : (kind ?? formatPrice(line.unitPrice * line.qty, locale, kiosk.currency))}
              </span>
            </li>
          );
        })}
      </ul>
      {/* A chip cut at the edge read as broken (I-244): fade it out while the row scrolls on. Not a mask, which
          would also clip the row's focus ring. */}
      {more.right && (
        <div aria-hidden data-cart-more className="pointer-events-none absolute inset-y-0 right-0 w-40 bg-linear-to-r from-white/0 to-white" />
      )}
      {more.left && (
        <div aria-hidden data-cart-before className="pointer-events-none absolute inset-y-0 left-0 w-40 bg-linear-to-l from-white/0 to-white" />
      )}
      {wrap && more.down && (
        <div aria-hidden data-cart-more className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-white/0 to-white" />
      )}
      {wrap && more.up && (
        <div aria-hidden data-cart-before className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-linear-to-t from-white/0 to-white" />
      )}
      </div>
      <div className="flex gap-8 [[data-large]_&]:gap-4">
        {props.startOver}
        <button
          type="button"
          onClick={props.onClear}
          disabled={lines.length === 0}
          className={`k-text-40 min-h-32 rounded-full border-4 border-[#1E1B18] bg-white px-10 font-bold disabled:border-[#E2DACB] disabled:text-[#4B463F] [[data-large]_&]:px-5 ${FOCUS}`}
        >
          {kt("clearAll", locale)}
        </button>
        <button
          type="button"
          onClick={props.onOrder}
          disabled={lines.length === 0 || hasPending}
          // One line always: with larger text 購入する broke after its third letter (11-27), so the row gives up space
          // there instead ([data-large]: the two buttons beside it their padding, the row and the label their gaps),
          // and the label keeps its inset from the button's round ends.
          className={`k-text-56 flex min-h-32 flex-1 items-center justify-center gap-4 [[data-large]_&]:gap-2 rounded-full bg-(--k-accent) font-bold whitespace-nowrap text-[#1E1B18] disabled:bg-[#E2DACB] disabled:text-[#4B463F] ${FOCUS}`}
        >
          {kt("order", locale, domain)}
          <svg width="56" height="56" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </section>
  );
}

/** Whether the chip row holds more than it shows: to its right and (once scrolled) its left, or below and above where it wraps. */
function useMoreBeside(row: RefObject<HTMLUListElement | null>, count: number): { left: boolean; right: boolean; up: boolean; down: boolean } {
  const [more, setMore] = useState({ left: false, right: false, up: false, down: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const check = () => {
      const next = {
        left: el.scrollLeft > 1,
        right: el.scrollWidth - el.scrollLeft - el.clientWidth > 1,
        up: el.scrollTop > 1,
        down: el.scrollHeight - el.scrollTop - el.clientHeight > 1,
      };
      setMore((m) => (m.left === next.left && m.right === next.right && m.up === next.up && m.down === next.down ? m : next));
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [row, count]);
  return more;
}
