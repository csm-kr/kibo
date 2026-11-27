"use client";

import { Keyboard, KeyboardOff, Mic } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { VoiceState } from "@/hooks/useLiveVoice";
import { payMethodHint, pt } from "@/lib/i18n/phone";
import { formatPrice } from "@/lib/kiosk/menu";
import type { Currency, KioskData, KioskLocale, Locale } from "@/types/menu";
import type { CartLine } from "@/types/session";
import { StatusChip } from "./Conversation";
import { confirmMicWords, HOLD, MicState, micStatus, useMicEvents, voiceActive, type OpenMicView } from "./Dock";
import { useAiText } from "./language";
import { OrderLines, OrderTotal } from "./OrderCard";
import { CARD, COMPACT, FOCUS, ICON, PRESS, PRIMARY, SECONDARY } from "./ui";

// Confirm (P4), pay (P5) and done (P6) in the phone design (docs/UI_GUIDE.md "Phone design"): one focused task each.

/**
 * P4, the scrolling part: the lines from session state and [Pick more]. `total` puts the total in the card, where no
 * bottom bar holds it (a learned kiosk). `after` sits between the card and [Pick more].
 */
export function ConfirmCard(props: {
  kiosk: KioskData;
  cart: CartLine[];
  locale: Locale;
  /** The dine option's name from menu data, when the kiosk has one. */
  dine?: string;
  total?: number;
  after?: ReactNode;
  onPickMore(): void;
  pickMoreDisabled?: boolean;
  /** Focus moves to the title when the screen opens (the phone; not the design preview). */
  autoFocus?: boolean;
}) {
  const { kiosk, locale, autoFocus } = props;
  const ai = useAiText();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (autoFocus) titleRef.current?.focus();
  }, [autoFocus]);
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="phone-confirm-title" className={`${CARD} flex flex-col gap-1`}>
        <h1 id="phone-confirm-title" ref={titleRef} tabIndex={-1} className="text-2xl font-bold outline-none">
          {pt("confirmTitle", locale, kiosk.domain)}
        </h1>
        {props.dine && <p className="text-xl text-muted">{props.dine}</p>}
        <OrderLines kiosk={kiosk} cart={props.cart} locale={locale} />
        {props.total !== undefined && (
          <div className="border-t border-line pt-3">
            <OrderTotal total={props.total} locale={locale} currency={kiosk.currency} />
          </div>
        )}
      </section>
      {props.after}
      <button type="button" disabled={props.pickMoreDisabled} onClick={props.onPickMore} lang={ai.lang} className={SECONDARY}>
        {ai.t("pickMore", locale)}
      </button>
    </div>
  );
}

/**
 * P4, the fixed bottom: the total, [Yes, pay now] (88px, the screen's only filled button, I-142) and a tinted mic
 * with [Type], so the total and the button are always fully on screen (I-134). `typingSheet` is the open text field.
 */
export function ConfirmBar(props: {
  total: number;
  currency: Currency;
  locale: Locale;
  onPay(): void;
  payDisabled?: boolean;
  voice: VoiceState;
  micDisabled?: boolean;
  onMic(): void;
  onMicPress(): void;
  onMicRelease(): void;
  typing?: boolean;
  onTyping(open: boolean): void;
  typingSheet?: ReactNode;
  note?: string | null;
  /** /demo after its message limit: shown instead of the text field, and [Type] goes away. */
  limit?: ReactNode;
  /** VOICE_INPUT=open: the phone listens without a press (Dock.tsx micStatus). */
  openMic?: OpenMicView;
  /** A small phone with larger text: [Type] shows its icon only (its words stay for screen readers), so the mic's
   *  words have room to break between words (QA Q7). */
  iconType?: boolean;
}) {
  const { locale } = props;
  const ai = useAiText();
  const active = voiceActive(props.voice) && props.voice !== "ready";
  const mic = useMicEvents(props.voice, { tap: props.onMic, press: props.onMicPress, release: props.onMicRelease });
  const typing = props.typing && !props.limit;
  const status = micStatus(props.voice, props.openMic);
  const [first, second] = confirmMicWords(props.voice, props.openMic);
  return (
    <div className="flex flex-none flex-col gap-2">
      {/* As on P3 (Dock): the pill says what voice is doing, not only the mic's ring (QA Q3). */}
      {status && (
        <div className="flex justify-center px-4">
          <StatusChip text={pt(status, locale)} />
        </div>
      )}
      <div className="flex flex-col gap-3 rounded-t-sheet bg-white px-4 pt-3 pb-3 shadow-dock">
        <OrderTotal total={props.total} locale={locale} currency={props.currency} />
        <button type="button" onClick={props.onPay} disabled={props.payDisabled} lang={ai.lang} className={`${PRIMARY} min-h-22`}>
          {ai.t("payNow", locale)}
        </button>
        {/* Body size: the customer acts on it (Q13, R-039). At the 320px reflow width with larger text three lines of it
            pushed the review 40px past the screen, so there it is one step smaller (16px × 1.15, as the app bar). */}
        {props.note && (
          <p className="rounded-tile bg-staff-tint px-4 py-2 text-xl text-balance text-staff-ink max-[340px]:text-base">{props.note}</p>
        )}
        {props.limit}
        {typing && props.typingSheet}
        <div className="flex gap-2">
          {!props.limit && (
            <button
              type="button"
              aria-expanded={typing}
              aria-label={typing ? pt("closeTyping", locale) : undefined}
              onClick={() => props.onTyping(!typing)}
              className={`${COMPACT} min-h-22 text-ink active:bg-kibo-tint`}
            >
              {typing ? <KeyboardOff {...ICON} /> : <Keyboard {...ICON} />}
              <span className={props.iconType ? "sr-only" : undefined}>{pt(typing ? "closeTypingShort" : "typeButton", locale)}</span>
            </button>
          )}
          <button
            type="button"
            data-voice-state={props.voice}
            disabled={props.micDisabled}
            {...mic}
            className={`flex min-h-22 flex-1 items-center gap-3 rounded-full bg-kibo-tint px-3 text-left text-kibo-deep active:bg-kibo-tint-pressed disabled:opacity-60 ${HOLD} ${PRESS} ${FOCUS}`}
          >
            <span
              className={`flex size-14 flex-none items-center justify-center rounded-full bg-white text-kibo ${
                active ? "border-[3px] border-kibo" : ""
              } ${props.voice === "listening" ? "kibo-listen" : ""}`}
            >
              <Mic {...ICON} />
            </span>
            {/* Breaks inside a word only when that word alone is wider than the line (QA Q7: "말씀하 / 세요"). */}
            <span className="flex min-w-0 flex-col whole-words text-balance">
              <span className="text-xl font-semibold">
                <MicState state={props.voice} locale={locale} open={props.openMic} />
                <span lang={ai.lang} className="[&:lang(ja)]:[word-break:auto-phrase]">{ai.t(first, locale)}</span>
              </span>
              {/* Japanese has no spaces: break at phrase ends ("「はい」でも / OKです。", not "で / も"; kibo-fd row 23). */}
              {second && (
                <span lang={ai.lang} className="text-base [&:lang(ja)]:[word-break:auto-phrase]">
                  {ai.t(second, locale)}
                </span>
              )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** P5: the card goes into the kiosk. The picture points right, toward a kiosk beside the phone; `/demo` mirrors it. */
export function PayCard(props: {
  total: number;
  currency: Currency;
  locale: Locale;
  /** The kiosk's default screen language: its own card button is named in it. */
  kioskLocale: KioskLocale;
  mirrored?: boolean;
  picked?: boolean;
}) {
  const { locale } = props;
  const ai = useAiText();
  const hint = payMethodHint(locale, props.kioskLocale, props.picked);
  return (
    <section className={`${CARD} flex flex-col items-center gap-4 text-center`}>
      <CardIntoKiosk mirrored={props.mirrored} />
      <h1 lang={ai.lang} className="text-2xl font-bold text-balance">
        {ai.t("payTitle", locale)}
      </h1>
      {/* Balanced, so the Korean line never leaves "주세요." alone on its last line (I-427 QA). */}
      <p className="text-xl text-balance">
        {hint.pre}
        <strong lang={props.kioskLocale} className="font-bold">
          {hint.label}
        </strong>
        {hint.gloss}
        {hint.post}
      </p>
      <p className="flex w-full flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
        <span className="text-xl font-semibold">{pt("total", locale)}</span>
        <span className="font-display text-[2rem] leading-tight font-bold tabular-nums">{formatPrice(props.total, locale, props.currency)}</span>
      </p>
    </section>
  );
}

/** P6: the order number, kept until the user closes it. Without `onDone` (/demo), the end card follows instead. */
export function DoneCard(props: { orderNumber: number; locale: Locale; domain?: KioskData["domain"]; onDone?: () => void }) {
  const { locale } = props;
  const ai = useAiText();
  const ticket = props.domain === "ticket";
  return (
    <div className="flex flex-col gap-4">
      <section className={`${CARD} flex flex-col items-center gap-2 py-8 text-center [container-type:inline-size]`}>
        <h1 lang={ai.lang} className="text-xl font-semibold text-muted">
          {ai.t(ticket ? "referenceNumber" : "orderNumber", locale)}
        </h1>
        {/* Proportional figures: the tabular "1" of Space Grotesk has a foot that reads oddly at this size. A little
            tracking keeps a 7 and a 1 from touching. The three digits are about 2.1em wide: at 320px with larger
            text they take the card's width instead of splitting over two lines (I-448). */}
        <p className="font-display text-[min(7.5rem,46cqi)] leading-none font-bold tracking-[0.04em] whitespace-nowrap text-kibo proportional-nums pl-[0.04em]">
          {props.orderNumber}
        </p>
        <p className="text-xl text-balance">{pt(ticket ? "takeTickets" : "pickup", locale)}</p>
      </section>
      {props.onDone && (
        <button type="button" onClick={props.onDone} className={PRIMARY}>
          {pt("done", locale)}
        </button>
      )}
    </div>
  );
}

/** Stroke picture in the icon set's style (round caps and joins): a card sliding into a kiosk's card slot. */
function CardIntoKiosk({ mirrored }: { mirrored?: boolean }) {
  return (
    <svg
      viewBox="0 0 160 120"
      width="200"
      height="150"
      aria-hidden
      fill="none"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={mirrored ? "-scale-x-100" : undefined}
    >
      {/* Kiosk: body, screen, card slot */}
      <rect x="96" y="8" width="52" height="104" rx="8" stroke="#4B463F" />
      <rect x="104" y="18" width="36" height="44" rx="4" stroke="#4B463F" />
      <path d="M108 80h28" stroke="#15171C" />
      {/* Card, on its way to the slot */}
      <rect x="20" y="64" width="56" height="34" rx="5" fill="#EEF0FD" stroke="#3446D4" />
      <path d="M20 74h56M28 88h14" stroke="#3446D4" />
      {/* Motion line toward the slot */}
      <path d="M80 80h16m-6-6 6 6-6 6" stroke="#3446D4" />
    </svg>
  );
}
