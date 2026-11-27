"use client";

import { ArrowLeft, CreditCard } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState, type CSSProperties } from "react";
import { AssistantPanel, type SayFn } from "@/components/assistant/AssistantPanel";
import { ICON, PRESS, PRIMARY_SMALL, QUIET, SECONDARY, SECONDARY_SMALL } from "@/components/phone/ui";
import { KioskCanvas } from "@/components/kiosk/KioskCanvas";
import { KioskScreen } from "@/components/kiosk/KioskScreen";
import { LearnedKioskHost } from "@/components/learned/LearnedKioskHost";
import { PausedLayer } from "@/components/PausedLayer";
import { useDemoSession } from "@/hooks/useDemoSession";
import type { AgentAction } from "@/lib/agent/actions";
import { examplesFor } from "@/lib/agent/examples";
import { pageSizeOf } from "@/lib/bridge/replayView";
import { buildComparison, HERO_KIOSK } from "@/lib/demo/compare";
import { EDIT_PATH_TAPS, HUMAN_RUNS, TOUCH_RUN } from "@/lib/demo/evidence";
import { demoKioskStep } from "@/lib/kiosk/pairing";
import { uiLocale, type SpeechLanguage } from "@/lib/i18n/languages";
import { pt } from "@/lib/i18n/phone";
import type { KioskData, Locale } from "@/types/menu";
import { ActionStrip } from "./ActionStrip";
import { Caption, COLUMN, COLUMN_HEAD, FOCUS_INSIDE } from "./column";
import { CompareCard } from "./CompareCard";
import { DemoEndCard } from "./DemoEndCard";
import { DemoFrame } from "./DemoFrame";
import { DemoIntro } from "./DemoIntro";
import { demoHref, environmentOf, offeredPlaces } from "./environments";
import { ScenarioGuide, type SideTab } from "./ScenarioGuide";
import { WaitingQr } from "./WaitingQr";

// /demo (docs/UX.md Flow C, screen map D1–D3): the real KioskScreen (or a learned kiosk page with the bridge) and
// AssistantPanel on one real session. Nothing is recorded or simulated beyond the card reader, and the stand-in goes
// through the kiosk's own path. [Start] (the default) makes the page only the kiosk, as in a real store: the judge's
// own phone claims the same demo session (demo limits) by the QR or code on the kiosk's screen, and nothing else
// shows beside it. "Try it on this screen" draws the phone and the scenario guide beside the kiosk.

/** The server's per-order chat limit for demo sessions (docs/ARCHITECTURE.md "Limits and cost"). */
const DEMO_CHAT_LIMIT = 30;
/** Rows kept in "What the AI did". */
const MAX_ACTIONS = 50;
/**
 * The guided kiosk's height: the screen less the top bar (64), the caption row (56), the page's bottom padding (16) and
 * the card stand-in's place under the kiosk (60), so its width, 9:16 of that, is known to the card stand-in too.
 */
const KIOSK_W = "w-[calc((100dvh-196px)*9/16)]";

/**
 * This demo order's own counts for the D3 comparison card (docs/PRD.md "Demo scenario" step 8), from [Start] or
 * [Try again] to `paid`. Measured in this browser and never stored; `forId` binds them to the session they started.
 */
interface Run {
  forId: string | null;
  /** The session open when this order was started ([Try again]); the counts bind to the next one. */
  after: string | null;
  startAt: number;
  sentences: number;
  phoneTaps: number;
  kioskTaps: number;
}
type Counted = "sentences" | "phoneTaps" | "kioskTaps";

export function DemoApp({ kiosk }: { kiosk: KioskData }) {
  const demo = useDemoSession(kiosk.kioskId);
  // The phone half's AI language (14-final:4); its screens are Korean or English.
  const [language, setLanguage] = useState<SpeechLanguage>("en");
  const locale: Locale = uiLocale(language);
  // The card stand-in under the kiosk half sends "tap" here; the kiosk's K7 inserts the card when it hears it.
  const [cardTap] = useState(() => new EventTarget());
  // The phone half's larger text, for this page only (the judge's laptop is not the user's phone).
  const [largeText, setLargeText] = useState(false);
  /** The session whose large waiting QR the judge put away ([Show the kiosk]). */
  const [qrHiddenFor, setQrHiddenFor] = useState<string | null>(null);
  // The phone half's own send, for the scenario guide's sentences.
  const sayRef = useRef<SayFn | null>(null);
  const onSay = useCallback((say: SayFn | null) => {
    sayRef.current = say;
  }, []);
  const send = useCallback<SayFn>((text) => sayRef.current?.(text) ?? Promise.resolve("error"), []);
  const learned = kiosk.kind === "learned";
  // What the AI did in this demo order; another session id means [Try again] started a new one.
  const [actions, setActions] = useState<{ sessionId: string; list: AgentAction[] }>({ sessionId: "", list: [] });
  // The third column's tab. The first tool call of each order switches it to "What the AI did" once, so a judge sees
  // the AI's work without looking for it; a switch back sticks for that order (#1 E).
  const [side, setSide] = useState<{ tab: SideTab; switchedFor: string | null }>({ tab: "scenarios", switchedFor: null });
  // A step sent from the guide keeps the guide open, so the next step is one tap away; its tool calls still count on the
  // AI tab (design-qa round 2). Set by the step chip, then read by the user turn it starts.
  const stepPending = useRef(false);
  const turnFromGuide = useRef(false);

  const [run, setRun] = useState<Run | null>(null);
  // The session whose order number the kiosk shows (past its receipt question), for the English step line.
  const [numberFor, setNumberFor] = useState<string | null>(null);
  /** Every new demo order goes through here, so its counts start at zero. `ownPhone`: [Start], the judge's phone. */
  function startOrder(ownPhone: boolean) {
    setRun({ forId: null, after: demo.tokens?.sessionId ?? null, startAt: Date.now(), sentences: 0, phoneTaps: 0, kioskTaps: 0 });
    void demo.start(ownPhone);
  }
  // Counting stops at `paid`, so the end card's own buttons never add to it.
  const count = (key: Counted) => {
    if (demo.session?.status === "paid") return;
    setRun((r) => (r && r.forId !== null ? { ...r, [key]: r[key] + 1 } : r));
  };
  const countTap = (key: Counted) => (e: { target: EventTarget }) => {
    if (e.target instanceof Element && e.target.closest("button:not(:disabled)")) count(key);
  };

  if (!demo.tokens) {
    return (
      <DemoFrame kioskId={kiosk.kioskId} askBeforeLeaving={false}>
        <DemoIntro
          kioskId={kiosk.kioskId}
          starting={demo.starting}
          error={demo.error}
          onStartPhone={() => startOrder(true)}
          onStart={() => startOrder(false)}
        />
      </DemoFrame>
    );
  }

  const { tokens, session } = demo;
  // [Start]: the page is only the kiosk; the judge's own phone holds the device token.
  const ownPhone = tokens.deviceToken === undefined;
  const waitingQr = ownPhone && session?.status === "idle" && qrHiddenFor !== tokens.sessionId;
  const tryAgain = () => startOrder(ownPhone);
  if (run && run.forId === null && run.after !== tokens.sessionId) setRun({ ...run, forId: tokens.sessionId });
  const thisRun = run?.forId === tokens.sessionId ? run : null;
  // The end is the server's paidAt in this browser's clock, so the seconds never grow while the card shows.
  // Not with the judge's own phone: its messages and taps happen on that phone, so this page cannot count them.
  const compare =
    !ownPhone && kiosk.kioskId === HERO_KIOSK && session?.status === "paid" && session.paidAt !== null && thisRun ? (
      <CompareCard
        kiosk={kiosk}
        locale={locale}
        comparison={buildComparison({
          live: {
            sentences: thisRun.sentences,
            phoneTaps: thisRun.phoneTaps,
            kioskTaps: thisRun.kioskTaps,
            seconds: Math.max(0, Math.round((session.paidAt - demo.clockOffset - thisRun.startAt) / 1000)),
          },
          cart: session.cart,
          automated: TOUCH_RUN,
          human: HUMAN_RUNS,
          editPathTaps: EDIT_PATH_TAPS,
        })}
      />
    ) : undefined;
  const numberShown = session !== null && numberFor === session.sessionId;
  // The card stand-in under the kiosk: not with the judge's own phone (the kiosk's own K7 takes the card) nor on a
  // learned kiosk (its page has its own strip). The kiosk's step in English shows with either phone (a learned kiosk
  // only says where to scan).
  const guided = !ownPhone && !learned;
  const step = session ? demoKioskStep(kiosk, session, numberShown, ownPhone) : null;
  const actionList = actions.sessionId === tokens.sessionId ? actions.list : [];
  const endCard = (
    <DemoEndCard kioskId={kiosk.kioskId} locale={locale} learned={learned} compare={compare} onTryAgain={tryAgain} onIntro={demo.stop} />
  );
  // Own phone: the row under the kiosk offers the next order when the phone half would show the end card (paid, ended,
  // a learned kiosk's review).
  const ended =
    session !== null && (session.status === "paid" || session.status === "expired" || (learned && session.status === "confirming"));
  const kioskColumn = kioskColumnWidth(ownPhone, kiosk);
  // A place tab would clear an order that has lines and is not paid yet, so it asks first (N5).
  const openOrder = session !== null && session.cart.length > 0 && session.status !== "paid" && session.status !== "expired";

  return (
    <>
      <NarrowNotice kioskId={kiosk.kioskId} />
      <DemoFrame kioskId={kiosk.kioskId} askBeforeLeaving={openOrder} className="max-[899px]:hidden">
        {/* Three white column cards on one top line under the top bar (#1 E). The kiosk column takes the width the
            phone and the third column leave, so the row spans the bar; the kiosk inside it is as tall as the column
            allows and keeps 9:16. A learned page has its own width (its page size and its strip) and the third column
            takes the rest. With the judge's own phone the kiosk column is alone and centred: the laptop is the
            kiosk. */}
        <main
          data-demo="split"
          data-demo-kiosk={kiosk.kioskId}
          data-demo-own-phone={ownPhone || undefined}
          className={`mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 gap-4 px-6 pb-4 min-[1440px]:gap-5 ${ownPhone ? "justify-center" : ""}`}
        >
          <section
            data-demo-column
            aria-labelledby="demo-kiosk-caption"
            className={`${COLUMN} ${kioskColumn.className}`}
            style={kioskColumn.style}
          >
            <div className={`${COLUMN_HEAD} justify-between`}>
              <Caption id="demo-kiosk-caption" n={ownPhone ? undefined : 1} {...environmentOf(kiosk.kioskId).caption} />
              {/* The kiosk stays Korean; KIBO says its step in English beside the caption, in two lines at most, so the
                  kiosk under the row keeps one size and place from D2 to D3 (#1 E, #1 item 19). break-keep: it quotes
                  Korean button labels, which would otherwise split mid-word (I-044). */}
              {step && (
                <p data-kiosk-step aria-live="polite" className="min-w-0 text-right text-base/5 font-semibold text-balance break-keep text-kibo-deep">
                  {step}
                </p>
              )}
            </div>
            <div className="relative flex min-h-0 flex-1 flex-col items-center">
              {waitingQr && (
                <WaitingQr
                  claimUrl={tokens.claimUrl}
                  pairCode={tokens.pairCode}
                  pairUrl={tokens.pairUrl}
                  onHide={() => setQrHiddenFor(tokens.sessionId)}
                />
              )}
              {/* The kiosk's frame keeps 9:16, so nothing is left beside the canvas; its dark fill is cleared because the
                  centred frame starts on a fraction of a pixel, where the fill showed as a dark hairline (#1 E). */}
              <div
                className={`min-h-0 flex-1 overflow-hidden ${learned ? "w-full" : "aspect-[9/16] max-w-full *:bg-transparent"}`}
                onPointerDownCapture={countTap("kioskTaps")}
                // Under the large QR the kiosk is only seen: no focus or tap reaches it.
                inert={waitingQr}
              >
                {learned ? (
                  // Keyed by session: [Try again] reloads the kiosk page, so the new order never starts on the old cart.
                  // With the judge's own phone, KIBO's panel beside the page carries the QR and the code, which the
                  // learned page itself cannot show; the phone drawn beside it needs neither, so it keeps the strip.
                  <LearnedKioskHost
                    key={tokens.sessionId}
                    kiosk={kiosk}
                    session={session}
                    kioskToken={tokens.kioskToken}
                    claimUrl={tokens.claimUrl}
                    pairCode={tokens.pairCode}
                    pairUrl={tokens.pairUrl}
                    clockOffset={demo.clockOffset}
                    strip={!ownPhone}
                    compact={ownPhone}
                  />
                ) : (
                  <KioskCanvas theme={kiosk.theme} locale={kiosk.locale}>
                    <KioskScreen
                      kiosk={kiosk}
                      session={session}
                      kioskToken={tokens.kioskToken}
                      claimUrl={tokens.claimUrl}
                      pairCode={tokens.pairCode}
                      pairUrl={tokens.pairUrl}
                      // No `demo` (the &demo=1 tap counter) and no onStartOver ([처음으로]): a new session would drop
                      // the judge's order (I-135, I-048). onClaimUrl ([Connect another phone]) only with the judge's own
                      // phone; with the phone half a new QR would void this page's own phone (I-066).
                      onClaimUrl={ownPhone ? demo.setClaimUrl : undefined}
                      clockOffset={demo.clockOffset}
                      // A send found the session gone or expired: start over. A paid order stays for the end card.
                      onNewSession={() => {
                        if (session?.status !== "paid") tryAgain();
                      }}
                      cardTap={cardTap}
                      keepOrderNumber
                      onOrderNumber={setNumberFor}
                      retrying={demo.streamState === "retrying"}
                    />
                  </KioskCanvas>
                )}
              </div>
              {/* The card stand-in's place under the kiosk, kept at every step so the kiosk never moves (#1 item 19). At
                  payment it is the kiosk's card slot: the kiosk's dark frame with a button in its accent colour, as wide
                  as the kiosk and no taller than a target. Only the kiosk takes payment, so the phone half has no button
                  that pays (15-judge-fixes:2). It counts as a kiosk tap. With the judge's own phone, the kiosk's own K7
                  buttons are used, as before. */}
              {guided && (
                <div className={`flex h-15 max-w-full flex-none ${KIOSK_W}`}>
                  {session?.status === "paying" && (
                    <div
                      data-card-reader
                      className="flex w-full rounded-b-tile bg-[#141210] px-1 pb-1"
                      onPointerDownCapture={countTap("kioskTaps")}
                    >
                      <button
                        type="button"
                        onClick={() => cardTap.dispatchEvent(new Event("tap"))}
                        style={{ backgroundColor: kiosk.theme.accent }}
                        className={`flex h-14 w-full items-center justify-center gap-2 rounded-tile px-3 text-base font-bold text-[#1E1B18] ${PRESS} ${FOCUS_INSIDE}`}
                      >
                        <CreditCard {...ICON} />
                        Kiosk: insert card (demo)
                      </button>
                    </div>
                  )}
                </div>
              )}
              {/* With the judge's own phone, a row of one height under the kiosk holds this page's only controls: back
                  to the start while the order runs, then the next order (C1a, C5). 76px, so its 56px targets and their
                  focus rings keep clear of the card's edge (#1 22), and the kiosk keeps one size from start to end. */}
              {ownPhone && (
                <div data-demo-next data-demo-check className="flex h-19 w-full flex-none items-center justify-center gap-3 px-4">
                  {ended ? (
                    <>
                      <button type="button" onClick={tryAgain} className={PRIMARY_SMALL}>
                        {pt("tryAgain", locale)}
                      </button>
                      <nav aria-labelledby="demo-other-places" className="flex items-center gap-2">
                        <h2 id="demo-other-places" className="text-base font-semibold text-muted">
                          {pt("tryAnotherPlace", locale)}
                        </h2>
                        {offeredPlaces().filter((e) => e.kioskId !== kiosk.kioskId).map((e) => (
                          <Link key={e.kioskId} href={demoHref(e.kioskId)} className={SECONDARY_SMALL}>
                            {e.place[locale]}
                          </Link>
                        ))}
                      </nav>
                    </>
                  ) : (
                    <button type="button" onClick={demo.stop} className={QUIET}>
                      <ArrowLeft {...ICON} />
                      Back to the start
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
          {!ownPhone && (
            <section
              data-demo-column
              data-demo-check
              aria-labelledby="demo-phone-caption"
              className={`${COLUMN} w-[clamp(400px,32vw,480px)] flex-none`}
            >
              <div className={COLUMN_HEAD}>
                <Caption id="demo-phone-caption" n={2} name="Your phone" />
              </div>
              {/* 480px: the phone header at 200% text needs about 450 (WCAG 1.4.4). */}
              <div className="min-h-[480px] flex-1 overflow-hidden" onPointerDownCapture={countTap("phoneTaps")}>
                <AssistantPanel
                  key={tokens.sessionId}
                  kiosk={kiosk}
                  session={session}
                  deviceToken={tokens.deviceToken ?? null}
                  locale={locale}
                  onLocaleChange={setLanguage}
                  language={language}
                  onLanguageChange={setLanguage}
                  mode="demo"
                  examples={examplesFor(kiosk.kioskId, locale, "demo")}
                  largeText={largeText}
                  onLargeTextChange={setLargeText}
                  streamState={demo.streamState}
                  clockOffset={demo.clockOffset}
                  chatLimit={DEMO_CHAT_LIMIT}
                  onTryAgain={tryAgain}
                  endCard={endCard}
                  onSay={onSay}
                  onUserTurn={() => {
                    turnFromGuide.current = stepPending.current;
                    stepPending.current = false;
                    count("sentences");
                  }}
                  onActions={(list) => {
                    setActions((prev) => ({
                      sessionId: tokens.sessionId,
                      list: [...(prev.sessionId === tokens.sessionId ? prev.list : []), ...list].slice(-MAX_ACTIONS),
                    }));
                    // The AI's tool calls only: the user's own tap on [Yes, pay now] is listed but is not the AI's work.
                    if (list.some((a) => !a.tap) && !turnFromGuide.current) {
                      setSide((t) => (t.switchedFor === tokens.sessionId ? t : { tab: "ai", switchedFor: tokens.sessionId }));
                    }
                  }}
                />
              </div>
            </section>
          )}
          {!ownPhone && (
            <ScenarioGuide
              kiosk={kiosk}
              session={session}
              sessionId={tokens.sessionId}
              locale={locale}
              send={send}
              onStepSend={() => (stepPending.current = true)}
              starting={demo.starting}
              startFailed={demo.error !== null}
              onFresh={tryAgain}
              className={learned ? "min-w-80 flex-1" : "w-[clamp(320px,26vw,400px)] flex-none"}
              ai={{
                panel: <ActionStrip kiosk={kiosk} actions={actionList} locale={locale} />,
                count: actionList.length,
                tab: side.tab,
                onTab: (tab) => setSide((t) => ({ ...t, tab })),
              }}
            />
          )}
        </main>
      </DemoFrame>
      {/* Outside the counted columns, so the tap that resumes is no kiosk or phone tap. A paid order keeps its end card. */}
      {demo.paused && session?.status !== "paid" && <PausedLayer lines={[pt("streamPaused", locale)]} onResume={demo.resume} />}
    </>
  );
}

/**
 * The kiosk column's width: alone and centred with the judge's own phone, else beside the phone and the guide. A
 * learned page keeps its own width to height (Doughhouse 1080:1600, the bunsik shop's fixed 720:1280, I-405). With the
 * judge's own phone every card is at least 744px wide, so the next-order row under it holds the three other places on
 * one line (1280×720, I-405, I-414).
 */
function kioskColumnWidth(ownPhone: boolean, kiosk: KioskData): { className: string; style?: CSSProperties } {
  if (!kiosk.learned) return { className: ownPhone ? "w-[clamp(744px,56vw,820px)] max-w-full flex-none" : "min-w-0 flex-1" };
  const page = pageSizeOf(kiosk.learned);
  const aspect = `${page.w} / ${page.maxH}`;
  // Beside the phone: the page as tall as the column. Own phone: the page at the height the row under it leaves, plus
  // KIBO's panel with the QR beside it, and at least as wide as the next-order row.
  return ownPhone
    ? {
        className: "max-w-full flex-none",
        style: { width: `max(calc((100dvh - 212px) * ${aspect} + clamp(320px, 28vw, 440px)), 744px)` },
      }
    : { className: "flex-none", style: { width: `calc((100dvh - 136px) * ${aspect})` } };
}

/** Below 900px the split's fixed columns would both be cut off, so point to the real two-device mode (I-074). */
function NarrowNotice({ kioskId }: { kioskId: string }) {
  return (
    <main lang="en" className="hidden h-dvh w-full flex-col gap-4 overflow-y-auto bg-[#FBF7EF] p-6 text-[#15171C] max-[899px]:flex">
      <h1 className="text-2xl font-bold">Open this on a laptop</h1>
      <p className="text-xl">
        The demo makes this screen the kiosk, which needs a wider screen. On a phone, try the real two-device mode:
        open the kiosk on a computer and scan its QR.
      </p>
      <a href={`/kiosk?k=${kioskId}`} className={SECONDARY}>
        Open the kiosk
      </a>
    </main>
  );
}
