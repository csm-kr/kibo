"use client";

import Image from "next/image";
import Link from "next/link";
import { Mic, Monitor, Play } from "lucide-react";
import { CARD, FOCUS, PRIMARY, SECONDARY } from "@/components/phone/ui";
import { errorCopy, type ScreenErrorCode } from "@/lib/i18n/errors";
import { demoHref, offeredPlaces } from "./environments";

// D1 (docs/UX.md Flow C1): one sentence, three steps, one [Start]; beside the places only the KIBO Learn card competes (V1). English: judges.
// Three equal cards in one row (owner 12-02): the burger shop, the connecting-ticket machine, then KIBO Learn. A place
// card picks the kiosk; the choice lives in the URL (`/demo?k=jp_transfer`) so it can be linked, and [Start] opens the
// selected one. A place opened by its own link (the airport rail, the metro ticket machine, a learned kiosk from
// /learn or the deck) adds its card, selected, where the KIBO Learn card was, so the row keeps three cards (I-568).
// Cards and buttons follow the phone design: white cards with the soft shadow, tinted secondary buttons, no dark
// outlines (I-165, #1 6).
// The KIBO Learn card opens the recorded learning run of the bunsik shop (owner 12-01, I-556): the kiosk KIBO learned
// blind, whose total matched the kiosk's in all 10 test orders (public/learn/bunsik/run.json). It is not a place, so
// it is never selected and opens /learn/bunsik in history (Back returns to D1); its tag says "Watch only" where a
// place's says "Order here", with a play mark, so the difference is never colour alone.
const LEARN_RUN = "/learn/bunsik";

// A D1 card: shared by the places and the learning run, so all three keep one size. Under 640px the picture sits
// beside the tag, title and brand; from 640px it is on top and the card's five parts are rows of the list's grid.
const PLACE_CARD = `${CARD} grid w-full grid-cols-[7rem_minmax(0,1fr)] content-start gap-x-4 gap-y-2 sm:row-span-5 sm:grid-cols-1 sm:grid-rows-subgrid ${FOCUS}`;
// 16:9 where D1 has to fit 720px of height, 4:3 on a taller window.
const PLACE_IMAGE = "row-span-3 aspect-[4/3] h-auto w-full self-start rounded-[12px] border border-line object-cover sm:row-span-1 sm:aspect-[16/9] sm:[@media(min-height:860px)]:aspect-[4/3]";
const PLACE_SIZES = "(min-width: 640px) 264px, 112px";
const TAG = "inline-flex min-h-8 items-center gap-1 self-start justify-self-start rounded-full px-3 text-base font-bold";

// [Start] makes this laptop the kiosk and the judge's own phone the assistant, as in a real store (C1a); the phone
// drawn beside the kiosk is the second choice, for a judge without a phone at hand.
const STEPS = ["Scan the QR on the kiosk with your phone.", "Say your order. The kiosk fills its own cart.", "Confirm on your phone, then pay on the kiosk."];

export function DemoIntro(props: {
  kioskId: string;
  starting: boolean;
  error: ScreenErrorCode | null;
  /** [Start]: this page is the kiosk; the judge's own phone claims the order by its QR or code. */
  onStartPhone(): void;
  /** "Try it on this screen": the kiosk and a phone drawn beside it, on one session. */
  onStart(): void;
}) {
  const places = offeredPlaces(props.kioskId);
  // The KIBO Learn card takes the third place only while no place opened by its own link is selected (I-568).
  const showLearn = places.every((env) => !env.learned && !env.byLink);
  return (
    // Inside the /demo frame, whose top bar carries the KIBO mark and the place tabs.
    // py-4 and the gaps below keep D1 whole at 1280×720 under the top bar (#1 E). The intro column is 360px, so the
    // cards get three columns of about 264px there.
    <main data-demo="intro" className="flex min-h-0 w-full flex-1 overflow-y-auto px-6 py-4 text-[#15171C]">
      <div data-demo-check className="m-auto grid w-full max-w-7xl items-start gap-12 lg:grid-cols-[22.5rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          {/* Said before anything else on a phone, not after [Start] (I-074). */}
          <div role="note" data-demo-narrow-note className="flex flex-col gap-3 rounded-[18px] bg-[#FFF1CC] p-4 text-[#7A2E0E] min-[900px]:hidden">
            <p className="text-xl font-bold">Open this on a laptop: it shows the kiosk, and your phone orders.</p>
            <p className="text-base">On this phone, try the real two-device mode: open the kiosk on a computer and scan its QR.</p>
            <a href={`/kiosk?k=${props.kioskId}`} className={SECONDARY}>
              Open the kiosk
            </a>
          </div>
          {/* Balanced, so no word is left alone on a line ("kiosk.", #1 6). */}
          <h1 className="font-display text-5xl leading-tight font-bold text-balance">
            <span className="block">Don&apos;t learn the kiosk.</span> <span className="block">Just talk.</span>
          </h1>
          <p className="text-xl text-[#33302B]">
            Say your order to your own phone, and the kiosk already in front of you fills its own cart. Only you
            confirm and pay.
          </p>
          <ol className={`${CARD} flex flex-col gap-4`}>
            {STEPS.map((step, i) => (
              <li key={step} className="flex items-center gap-4 text-xl">
                <span aria-hidden className="flex size-10 flex-none items-center justify-center rounded-full bg-kibo text-xl font-bold text-white">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col gap-4">
          <nav aria-labelledby="demo-place-pick" className="flex flex-col gap-4">
            {/* With the KIBO Learn card, the heading counts both kinds, so it never calls the run a place (I-557). */}
            <h2 id="demo-place-pick" className="text-xl font-bold">
              {showLearn ? "Order at one of two places, or watch KIBO learn a kiosk." : "Pick a place. The phone works the same in each."}
            </h2>
            {/* Three to a row. Each card is a subgrid over the row's five tracks (picture, tag, title, brand, who it
                is for), so a title or brand line that wraps moves the next line of all three cards down with it (#1 6). */}
            <ul className="grid gap-4 sm:grid-cols-3">
              {places.map((env) => {
                const current = env.kioskId === props.kioskId;
                return (
                  <li key={env.kioskId} className="flex sm:row-span-5 sm:grid sm:grid-rows-subgrid sm:gap-2">
                    {/* Selected = a KIBO-blue ring and a check mark, never color alone. */}
                    <Link
                      href={demoHref(env.kioskId)}
                      replace
                      scroll={false}
                      data-place-card
                      aria-current={current ? "true" : undefined}
                      className={`${PLACE_CARD} ${current ? "ring-4 ring-kibo" : ""}`}
                    >
                      <Image src={env.image} alt="" width={800} height={600} sizes={PLACE_SIZES} className={PLACE_IMAGE} />
                      <span data-place-tag className={`${TAG} bg-kibo-tint text-kibo-deep`}>
                        <Mic size={18} strokeWidth={2.5} aria-hidden />
                        Order here
                      </span>
                      <span className="flex items-start justify-between gap-2 text-xl font-bold">
                        {env.place.en}
                        {current && <CheckIcon />}
                      </span>
                      <span className="text-base font-bold text-[#33302B]">{env.how}</span>
                      <span data-place-persona className="col-span-2 text-base text-muted sm:col-span-1">
                        {env.persona}
                      </span>
                    </Link>
                  </li>
                );
              })}
              {showLearn && (
                <li className="flex sm:row-span-5 sm:grid sm:grid-rows-subgrid sm:gap-2">
                  {/* Not a place: its tag says so, and a play mark stands where a place shows its microphone. */}
                  <Link href={LEARN_RUN} data-place-card data-learn-card className={PLACE_CARD}>
                    <Image src="/landing/place-bunsik.webp" alt="" width={800} height={600} sizes={PLACE_SIZES} className={PLACE_IMAGE} />
                    <span data-place-tag className={`${TAG} bg-[#E3E2DE] text-[#33302B]`}>
                      <Play size={18} strokeWidth={2.5} aria-hidden />
                      Watch only
                    </span>
                    <span className="text-xl font-bold">KIBO Learn</span>
                    <span className="text-base font-bold text-[#33302B]">Boribyeol Bunsik · recorded learning run</span>
                    <span data-place-persona className="col-span-2 text-base text-muted sm:col-span-1">
                      Watch Gemini learn a kiosk it had never seen, from its screens alone.
                    </span>
                  </Link>
                </li>
              )}
            </ul>
          </nav>
          <div className="flex flex-col gap-2">
            {/* Together as wide as the card row above it, so they read as the row's actions (I-123). */}
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" data-demo-own-phone disabled={props.starting} onClick={props.onStartPhone} className={PRIMARY}>
                {props.starting ? "Starting…" : "Start"}
              </button>
              <button type="button" disabled={props.starting} onClick={props.onStart} className={SECONDARY}>
                <Monitor size={24} strokeWidth={2} aria-hidden />
                Try it on this screen
              </button>
            </div>
            <p className="text-base text-[#4B463F]">
              Phone screens in English and Korean; the AI talks in 9 languages (tested by typing). No phone at hand? Try it on
              this screen, with a phone beside the kiosk that you can type to.
            </p>
          </div>
          {props.error && (
            <p role="alert" className="rounded-tile bg-staff-tint px-4 py-3 text-xl text-staff-ink">
              {errorCopy(props.error, "en")}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

function CheckIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden fill="none" stroke="#3446D4" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}
