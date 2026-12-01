"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { CommandReply } from "@/lib/client/api";
import { findItem, isAvailableNow, localName } from "@/lib/adapters/catalog";
import type { CommandType } from "@/lib/commands/schemas";
import { aiSubtitle, kt, type KioskTextKey } from "@/lib/i18n/kiosk";
import { TRANSFER_KIOSK_ID } from "@/lib/kiosk/transfer";
import { formatPrice, lineLabel, tilePrice } from "@/lib/kiosk/menu";
import type { KioskData, KioskLocale, MenuItem } from "@/types/menu";
import type { CartLine, ChangeKind, LineInput, Session } from "@/types/session";
import { CartBar } from "./CartBar";
import { Header } from "./KioskScreen";
import { ICON_SIZES, ITEM_SIZES, KioskImage } from "./KioskImage";
import { isSign, signReading } from "./PlaceSign";
import { KioskToolbar } from "./KioskToolbar";
import { ModalLayer } from "./ModalLayer";
import { ProductSheet } from "./ProductSheet";
import { TransferMenu } from "./TransferMenu";
import { UpsellPopup } from "./UpsellPopup";
import { CARD_SHADOW, FOCUS, FOCUS_INSIDE, SCRIM } from "./styles";

// K3 menu with K4 sheet, K5 upsell and the AI-change highlight (docs/UX.md Flow A6–A7, Flow B). Canvas px.

const RING_MS = 2000;
const SUBTITLE_MS = 6000;
/** An AI change does not move the screen if someone touched the kiosk this recently. */
const TOUCH_HOLD_MS = 5000;

const AI_TEXT: Record<ChangeKind, KioskTextKey> = {
  add: "aiAdd",
  update: "aiUpdate",
  remove: "aiRemove",
  undo: "aiUndo",
  clear: "aiClear",
};

// Availability changes by the minute (breakfast hours), so a minute clock is enough.
function subscribeMinute(cb: () => void) {
  const t = setInterval(cb, 30_000);
  return () => clearInterval(t);
}
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;

interface Flash {
  key: string;
  lineId: string | null;
  itemId: string | null;
  /** Status line text; null for touch changes, which get the ring only. */
  status: string | null;
}

interface Pending {
  id: string;
  line: CartLine;
  /** cartVersion of the accepted reply; the line stays until the stream reaches it. */
  version: number | null;
}

export function MenuScreen(props: {
  kiosk: KioskData;
  session: Session;
  claimUrl: string | null;
  pairCode?: string | null;
  pairUrl?: string | null;
  /** Server time minus local time; lastChange.at is server time. */
  clockOffset: number;
  send(type: CommandType, args: object): Promise<CommandReply | null>;
  onClaimUrl?(claimUrl: string, pairCode?: string): void;
  /** Standalone /kiosk: [처음으로], bottom left of the cart bar. */
  startOver?: ReactNode;
  /** The phone is waiting for the AI (KioskToolbar). */
  working?: boolean;
}) {
  const { kiosk, session, send } = props;
  const { locale, domain } = kiosk;
  const now = useSyncExternalStore(subscribeMinute, minuteNow, () => 0);

  const [category, setCategory] = useState(session.screen.category ?? kiosk.categories[0].categoryId);
  const [sheetItem, setSheetItem] = useState<MenuItem | null>(null);
  const [upsell, setUpsell] = useState<string[] | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [recentTouch, setRecentTouch] = useState(false);
  const touchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingSeq = useRef(0);
  const rail = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  // A new lastChange starts the 2 s ring. The change present when the menu opened is replayed only if it is
  // under 2 s old: a phone's first add is what moves the kiosk from K2 to K3 (Flow A6), an old one is not news.
  const lc = session.lastChange;
  const changeKey = lc ? `${lc.at}:${lc.kind}:${lc.lineId}:${lc.source}` : null;
  const [seenKey, setSeenKey] = useState(() =>
    lc && Date.now() + props.clockOffset - lc.at < RING_MS ? null : changeKey,
  );
  const [flash, setFlash] = useState<Flash | null>(null);
  // KIBO's English line under an AI change on a Korean kiosk (judges, tourists). It stays longer than the 2 s ring:
  // a whole set with its options takes a few seconds to read.
  const [subtitle, setSubtitle] = useState<{ key: string; text: string } | null>(null);
  // The tile or the page the AI moved the kiosk to, scrolled into view once the category shows (QA 10-18).
  const [reveal, setReveal] = useState<{ key: string; itemId?: string; scroll?: "down" | "up" } | null>(null);
  if (changeKey !== seenKey) {
    setSeenKey(changeKey);
    if (lc && changeKey) {
      const ai = lc.source === "voice" || lc.source === "text";
      const line = session.cart.find((l) => l.lineId === lc.lineId);
      // The changed line's own item: on the metro the screen can stay on a destination while the same turn adds the
      // pass (machine.ts withCart), and the ring must not fall on that destination's sign. A removed line has gone
      // from the cart, so its item is the one the screen shows.
      const itemId = lc.kind === "undo" || lc.kind === "clear" ? null : (line?.itemId ?? session.screen.itemId ?? null);
      const found = itemId ? findItem(kiosk, itemId) : undefined;
      const name = line ? lineLabel(kiosk, line, locale).title : found ? localName(found.name, locale) : "";
      const text = kt(AI_TEXT[lc.kind], locale, domain);
      let subtitle: string | null = null;
      if (ai && locale !== "en") {
        const en = line ? lineLabel(kiosk, line, "en") : null;
        const enName = en ? [en.title, en.detail].filter(Boolean).join(" · ") : itemId ? (findItem(kiosk, itemId)?.name.en ?? "") : "";
        subtitle = aiSubtitle(lc.kind, domain, enName);
      }
      setFlash({ key: changeKey, lineId: lc.lineId, itemId, status: ai ? (name ? `${text}: ${name}` : text) : null });
      if (subtitle) setSubtitle({ key: changeKey, text: subtitle });
      // Never move the screen under someone choosing (sheet open or a touch in the last 5 s).
      const target = session.screen.category;
      if (ai && target && !sheetItem && !recentTouch) {
        setCategory(target);
        if (itemId) setReveal({ key: changeKey, itemId });
      }
    }
  }

  // showMenu: the AI asked the kiosk to show a category, one item of it or the next page (QA 10-18), with the same
  // rule as a change above. Opened from K2 by that ask, the menu replays it like a fresh change.
  const shownAt = session.screen.at ?? null;
  const [seenShownAt, setSeenShownAt] = useState(() =>
    shownAt !== null && Date.now() + props.clockOffset - shownAt < RING_MS ? null : shownAt,
  );
  if (shownAt !== seenShownAt) {
    setSeenShownAt(shownAt);
    const { category: target, itemId, scroll } = session.screen;
    if (shownAt !== null && target && !sheetItem && !recentTouch) {
      setCategory(target);
      if (itemId || scroll) setReveal({ key: `show:${shownAt}`, itemId, scroll });
      if (itemId) setFlash({ key: `show:${shownAt}`, lineId: null, itemId, status: null });
    }
  }

  // After the new category has rendered: only the grid scrolls, never the page around the kiosk.
  useEffect(() => {
    const node = grid.current;
    if (!reveal || !node) return;
    const tile = reveal.itemId ? node.querySelector<HTMLElement>(`[data-item-id="${reveal.itemId}"]`) : null;
    if (tile) revealTile(node, tile);
    else if (reveal.scroll) node.scrollBy({ top: (reveal.scroll === "down" ? 1 : -1) * Math.round(node.clientHeight * 0.8) });
  }, [reveal]);

  // The current tab is shown whole: with six tabs, and the AI's two rows above the menu taking height from the rail,
  // the last tab sat under the rail's fade right after the AI moved the kiosk to it.
  useEffect(() => {
    const node = rail.current;
    const tab = node?.querySelector<HTMLElement>('[aria-current="true"]');
    if (node && tab) revealTile(node, tab);
  }, [category, flash?.key, subtitle?.key]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), RING_MS);
    return () => clearTimeout(t);
  }, [flash]);

  useEffect(() => {
    if (!subtitle) return;
    const t = setTimeout(() => setSubtitle(null), SUBTITLE_MS);
    return () => clearTimeout(t);
  }, [subtitle]);

  useEffect(() => () => clearTimeout(touchTimer.current), []);

  function onTouch() {
    setRecentTouch(true);
    clearTimeout(touchTimer.current);
    touchTimer.current = setTimeout(() => setRecentTouch(false), TOUCH_HOLD_MS);
  }

  /** Optimistic add: the line shows at once, the server decides, and a refusal rolls it back. */
  async function add(input: Required<LineInput>, unitPrice: number, offerUpsell: boolean) {
    const id = `pending_${++pendingSeq.current}`;
    const line: CartLine = { lineId: id, ...input, unitPrice };
    setPending((p) => [...p.filter((x) => x.version === null || session.cartVersion < x.version), { id, line, version: null }]);
    const reply = await send("addToCart", input);
    if (!reply) {
      setPending((p) => p.filter((x) => x.id !== id));
      return;
    }
    setPending((p) => p.map((x) => (x.id === id ? { ...x, version: reply.cartVersion } : x)));
    if (offerUpsell && reply.result?.upsell) setUpsell(reply.result.upsell.offerItemIds);
  }

  const shownPending = pending.filter((p) => p.version === null || session.cartVersion < p.version);
  const lines = [
    ...session.cart.map((line) => ({ line, pending: false })),
    ...shownPending.map((p) => ({ line: p.line, pending: true })),
  ];
  // Preview only; the server's total is the truth once the stream catches up.
  const total = session.total + shownPending.reduce((sum, p) => sum + p.line.unitPrice * p.line.qty, 0);
  const items = kiosk.items.filter((i) => i.category === category);
  const longest = longestWord(kiosk.items.filter((i) => !isSign(i)).map((i) => localName(i.name, locale)), locale);
  const nameStyle = nameFit(longest);
  // With larger text, a menu whose longest word cannot fit two columns at 55.2px goes to one column of row cards,
  // so its names grow as Korean's do (I-544; English and Japanese today). Korean keeps two columns.
  const rows = oneColumnWhenLarge(longest);
  const railMore = useMoreBelow(rail, kiosk.categories.length);
  const gridMore = useMoreBelow(grid, items.length);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" onPointerDownCapture={onTouch}>
      <Header kiosk={kiosk} />
      <KioskToolbar
        kiosk={kiosk}
        session={session}
        claimUrl={props.claimUrl} pairCode={props.pairCode} pairUrl={props.pairUrl}
        send={send}
        onClaimUrl={props.onClaimUrl}
        status={flash?.status ?? null}
        subtitle={subtitle?.text ?? null}
        working={props.working}
      />

      {kiosk.kioskId === TRANSFER_KIOSK_ID ? (
        <TransferMenu locale={locale} session={session} onPlan={(args) => send("planRailTrip", args)} onBook={(routeId, quoteAt) => send("bookRailRoute", { routeId, quoteAt })} />
      ) : (
        <div className="relative flex min-h-0 flex-1">
          {/* Keyboard focus scrolls a control clear of the fade below and its own ring clear of the edges (#1 22). */}
          <nav ref={rail} aria-label={kt("categories", locale, domain)} className="flex w-65 flex-none scroll-pb-24 flex-col gap-2 overflow-y-auto bg-(--k-panel) py-4">
            {kiosk.categories.map((c) => {
              const current = c.categoryId === category;
              return (
                <button
                  key={c.categoryId}
                  type="button"
                  aria-current={current || undefined}
                  onClick={() => setCategory(c.categoryId)}
                  // A tab without a picture (the metro's fare bands) is its label alone, in a box tall enough to tap and
                  // short enough that six stay in view under the AI's two rows, with larger text too (a label of two
                  // lines then: py-2).
                  className={`flex flex-none flex-col items-center justify-center gap-2 border-l-8 px-4 ${c.icon ? "py-4" : "min-h-36 py-2"} ${
                    current ? "border-(--k-primary) bg-white font-bold text-(--k-primary-dark)" : "border-transparent text-[#33302B]"
                  } ${FOCUS_INSIDE}`}
                >
                  {c.icon && (
                    <span className={`relative size-20 overflow-hidden rounded-full bg-white ${current ? "ring-4 ring-(--k-primary)" : ""}`}>
                      <KioskImage src={c.icon} sizes={ICON_SIZES} inset="p-3" />
                    </span>
                  )}
                  <span className="k-text-40">{localName(c.name, locale)}</span>
                </button>
              );
            })}
          </nav>

          <div ref={grid} className="min-h-0 flex-1 scroll-pt-4 scroll-pb-28 overflow-y-auto p-8">
            <div className={`grid grid-cols-2 gap-8 ${rows ? "in-data-large:grid-cols-1" : ""}`}>
              {items.map((item) => {
                const ring = flash?.itemId === item.itemId;
                return (
                  <ProductTile
                    key={ring ? `${item.itemId}:${flash?.key}` : item.itemId}
                    kiosk={kiosk}
                    item={item}
                    available={isAvailableNow(item, now)}
                    ring={ring}
                    nameStyle={nameStyle}
                    rowWhenLarge={rows}
                    onOpen={() => setSheetItem(item)}
                  />
                );
              })}
            </div>
          </div>
          {/* A tile or category cut at the cart bar read as broken (#1 item 3): fade both columns out while they hold
              more below. Overlays beside the scroll areas, so they stay put and let taps through. */}
          {railMore && (
            <div aria-hidden data-menu-more="rail" className="pointer-events-none absolute bottom-0 left-0 h-24 w-65 bg-linear-to-b from-(--k-panel)/0 to-(--k-panel)" />
          )}
          {gridMore && (
            <div aria-hidden data-menu-more="grid" className="pointer-events-none absolute right-0 bottom-0 left-65 h-24 bg-linear-to-b from-(--k-bg)/0 to-(--k-bg)" />
          )}
        </div>
      )}

      <CartBar
        kiosk={kiosk}
        lines={lines}
        total={total}
        compactWhenEmpty={kiosk.kioskId === TRANSFER_KIOSK_ID}
        ringLineId={flash?.lineId ?? null}
        ringKey={flash?.key ?? null}
        onClear={() => setClearOpen(true)}
        onOrder={() => void send("requestCheckout", {})}
        startOver={props.startOver}
      />

      {sheetItem && (
        <ProductSheet
          key={sheetItem.itemId}
          kiosk={kiosk}
          item={sheetItem}
          onClose={() => setSheetItem(null)}
          onAdd={(input, unitPrice) => {
            setSheetItem(null);
            void add(input, unitPrice, true);
          }}
        />
      )}
      {upsell && (
        <UpsellPopup
          kiosk={kiosk}
          offerItemIds={upsell}
          onClose={() => setUpsell(null)}
          onAdd={(itemId) => {
            setUpsell(null);
            const item = findItem(kiosk, itemId);
            if (item) void add({ itemId, variant: "single", qty: 1, selections: {} }, item.variants[0].price, false);
          }}
        />
      )}
      {clearOpen && (
        <ConfirmClear
          kiosk={kiosk}
          onCancel={() => setClearOpen(false)}
          onConfirm={() => {
            setClearOpen(false);
            void send("clearCart", {});
          }}
        />
      )}
    </div>
  );
}

/**
 * An English name whose longest word would not fit the tile at 48px ("Cheeseburger", "Rechargeable") gets a smaller
 * size, so it wraps only between words (14-final:4): the canvas's lang="ko" rule lets a word that does not fit break
 * anywhere ("Cheeseburge / r"), which stays as the last resort under WCAG 1.4.12 spacing. About 0.6em per bold
 * Latin letter; at the tile's ~300px a 12-letter word gets ~42px, above the 40px kiosk minimum. A Japanese name's
 * parts are written with spaces between them ("直通列車 シティセンター") and count 1em per character, so a 7-character
 * station name gets ~44px and stays whole (catalog test: at most 7). Korean keeps 48px and wraps by its own rule.
 * The size is an estimate (measured 11-27: "Cheeseburger" is 6.5em in the bold face, so 0.6em a letter errs on the
 * small side), and it does not count WCAG 1.4.12 letter spacing: the name itself may break a word then (I-452).
 * One size for the whole menu, from its longest word: names at 42.5 and 48px side by side read as untidy (owner 11-28).
 */
/** The menu's longest word in em of the tile name's face (see above); 0 for Korean, which wraps by its own rule. */
function longestWord(names: string[], locale: KioskLocale): number {
  if (locale === "ko") return 0;
  return Math.max(...names.flatMap((n) => n.split(/\s+/)).map((w) => w.length)) * (locale === "ja" ? 1 : 0.6);
}

/** The name's text width in a two-column tile at 1080 (measured 11-28), against which the larger text's 55.2px is
 *  checked: a longest word wider than this sends the grid to one column with larger text (I-544). */
const TWO_COLUMN_NAME_PX = 306;
const LARGE_NAME_PX = 48 * 1.15;
const oneColumnWhenLarge = (longest: number) => longest * LARGE_NAME_PX > TWO_COLUMN_NAME_PX;

function nameFit(longest: number): CSSProperties | undefined {
  if (longest === 0) return undefined;
  // Two lines at a tighter leading, reserved even for a one-line name: every card in the grid has one height, and
  // with a shorter photo two whole rows stay above the cart sheet as in Korean (owner 11-28).
  const size = longest > 6 ? `min(calc(48px * var(--k-fs, 1)), calc(100cqi / ${longest.toFixed(1)}))` : undefined;
  return { fontSize: size, lineHeight: 1.25, minHeight: "2lh" };
}

/**
 * The Japanese screen writes won after the number ("10,500ウォン"), about 6.6em, which at 56px is wider than the tile
 * and split as "10,500ウォ / ン". It gets the size that fits one line (about 46px; 0.6em per digit or comma, 1em per
 * kana), still at least 40px for any price under 1,000,000; with WCAG 1.4.12 spacing it may wrap, never clip.
 */
function priceFit(price: string, locale: KioskLocale): CSSProperties | undefined {
  if (locale !== "ja") return undefined;
  const em = price.replace(/[^\d,]/g, "").length * 0.6 + price.replace(/[\d,]/g, "").length;
  return { fontSize: `min(calc(56px * var(--k-fs, 1)), calc(100cqi / ${em.toFixed(1)}))` };
}

function ProductTile(props: {
  kiosk: KioskData;
  item: MenuItem;
  available: boolean;
  ring: boolean;
  nameStyle: CSSProperties | undefined;
  rowWhenLarge: boolean;
  onOpen(): void;
}) {
  const { item } = props;
  const { locale, domain } = props.kiosk;
  const blocked = item.soldOut ? kt("soldOut", locale, domain) : !props.available ? kt("notNow", locale) : null;
  const name = localName(item.name, locale);
  const price = formatPrice(tilePrice(item), locale, props.kiosk.currency);
  // A destination: the kanji large, its reading under it, the fare; in fare order the grid reads as a fare table.
  if (isSign(item)) {
    return (
      <button
        type="button"
        data-item-id={item.itemId}
        disabled={blocked !== null}
        onClick={props.onOpen}
        className={`relative flex flex-col overflow-hidden rounded-[32px] bg-white px-7 pt-6 pb-7 text-left active:bg-(--k-primary-tint) [container-type:inline-size] ${
          props.ring ? "k-ring" : CARD_SHADOW
        } ${FOCUS}`}
      >
        {/* One size for every sign: four kanji fill the tile's width (with WCAG 1.4.12 spacing they wrap). */}
        <span lang="ja" className="leading-tight font-bold" style={{ fontSize: "min(calc(72px * var(--k-fs, 1)), calc(100cqi / 4.1))" }}>
          {item.name.ja}
        </span>
        <span className="k-text-40 text-[#4B463F] [overflow-wrap:anywhere]">{signReading(item, locale)}</span>
        <span className="k-text-56 mt-auto pt-3 font-display font-bold text-(--k-primary)" style={priceFit(price, locale)}>
          {price}
        </span>
        {blocked && (
          <span className="k-text-48 absolute inset-0 flex items-center justify-center bg-[#FFF1CC]/90 px-6 text-center font-bold text-[#7A2E0E]">{blocked}</span>
        )}
      </button>
    );
  }
  return (
    <button
      type="button"
      data-item-id={item.itemId}
      disabled={blocked !== null}
      onClick={props.onOpen}
      className={`relative flex flex-col overflow-hidden rounded-[32px] bg-white text-left active:bg-(--k-primary-tint) ${
        props.rowWhenLarge ? "in-data-large:flex-row" : ""
      } ${props.ring ? "k-ring" : CARD_SHADOW} ${FOCUS}`}
    >
      {/* One column with larger text (I-544): a row card, the picture a 256px column beside the name and price. */}
      {/* A photo is shorter beside a two-line name block (nameFit), so the card keeps Korean's height. An icon (the
          rail's) needs less room than a photo: with its band at 160px two whole rows of tickets show above the cart
          sheet in every language (owner 11-28; Korean's row 2 ended under it too). */}
      <span
        className={`relative block w-full flex-none ${item.image.endsWith(".svg") ? "h-40" : locale === "ko" ? "h-68" : "h-58"} ${
          props.rowWhenLarge ? "in-data-large:h-auto in-data-large:min-h-58 in-data-large:w-64" : ""
        }`}
      >
        <KioskImage src={item.image} sizes={ITEM_SIZES} />
        {blocked && (
          <span className="k-text-48 absolute inset-0 flex items-center justify-center bg-[#FFF1CC]/90 px-6 text-center font-bold text-[#7A2E0E]">
            {blocked}
          </span>
        )}
      </span>
      {item.badge && (
        <span
          className={`k-text-40 absolute top-4 left-4 rounded-full px-6 font-display font-bold ${
            item.badge === "best" ? "bg-(--k-accent) text-[#1E1B18]" : "bg-(--k-primary) text-white"
          }`}
        >
          {kt(item.badge === "best" ? "badgeBest" : "badgeNew", locale)}
        </span>
      )}
      {/* Name, then a large price; kcal sits quietly beside the price (14-final:2). */}
      <span className="flex flex-1 flex-col px-7 pt-5 pb-7 [container-type:inline-size]">
        {/* overflow-wrap anywhere: with WCAG 1.4.12 spacing a word wider than the tile breaks instead of being cut (I-452). */}
        <span data-tile-name className="k-text-48 font-bold [overflow-wrap:anywhere]" style={props.nameStyle}>
          {name}
        </span>
        {/* Two lines kept in English and Japanese, where a subtitle may wrap, so the cards in a grid share one height. */}
        {item.subtitle && (
          <span className={`k-text-40 text-[#4B463F] ${locale === "ko" ? "" : "min-h-[2lh]"}`}>{localName(item.subtitle, locale)}</span>
        )}
        <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-4 pt-3">
          <span className="k-text-56 font-display font-bold text-(--k-primary)" style={priceFit(price, locale)}>
            {price}
          </span>
          {item.kcal !== null && (
            <span className="k-text-40 text-[#4B463F]">
              {item.kcal} {kt("kcal", locale)}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function ConfirmClear(props: { kiosk: KioskData; onCancel(): void; onConfirm(): void }) {
  const { locale, domain } = props.kiosk;
  return (
    <ModalLayer className={`${SCRIM} flex items-center justify-center p-12`}>
      <section role="alertdialog" aria-modal aria-labelledby="clear-title" className="flex w-full flex-col gap-10 rounded-[48px] bg-(--k-bg) p-12">
        <h2 id="clear-title" className="k-text-56 text-center font-bold">
          {kt("clearConfirm", locale, domain)}
        </h2>
        <div className="grid grid-cols-2 gap-8">
          <button
            type="button"
            onClick={props.onCancel}
            className={`k-text-48 min-h-32 rounded-full border-4 border-[#1E1B18] bg-white font-bold ${FOCUS}`}
          >
            {kt("cancel", locale)}
          </button>
          <button
            type="button"
            onClick={props.onConfirm}
            className={`k-text-48 min-h-32 rounded-full bg-[#7A2E0E] font-bold text-white ${FOCUS}`}
          >
            {kt("clearYes", locale)}
          </button>
        </div>
      </section>
    </ModalLayer>
  );
}

/**
 * Scrolls the menu grid just enough to show the tile above its bottom fade (scroll-pt-4, scroll-pb-28). By hand, not
 * scrollIntoView, which would also scroll the /demo page around the kiosk; the canvas may be drawn scaled.
 */
function revealTile(grid: HTMLElement, tile: HTMLElement) {
  const box = grid.getBoundingClientRect();
  const scale = box.height / grid.offsetHeight || 1;
  const top = (tile.getBoundingClientRect().top - box.top) / scale + grid.scrollTop;
  const bottom = top + tile.offsetHeight;
  if (top - 16 < grid.scrollTop) grid.scrollTop = top - 16;
  else if (bottom + 112 > grid.scrollTop + grid.clientHeight) grid.scrollTop = bottom + 112 - grid.clientHeight;
}

/** True while a scroll area holds more than it shows below (the cart bar's row does the same sideways). */
export function useMoreBelow(el: RefObject<HTMLElement | null>, count: number): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const check = () => setMore(node.scrollHeight - node.scrollTop - node.clientHeight > 1);
    check();
    node.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(node);
    return () => {
      node.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [el, count]);
  return more;
}
