import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { allKioskIds, getKiosk } from "@/lib/adapters/catalog";
import { SESSION_ID } from "@/lib/commands/schemas";
import { bargeIn, confirmHold, gateLog, voiceInput, voiceTrace } from "@/lib/voice/input";
import { AssistantApp } from "./AssistantApp";

export const metadata: Metadata = { title: "KIBO" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FFFFFF" };

// /assistant?s=<sessionId>#t=<claim>. The fragment never reaches the server; the client claims with it.
export default function AssistantPage({ searchParams }: PageProps<"/assistant">) {
  return (
    <main className="h-dvh w-full overflow-hidden">
      <Suspense>
        <AssistantRoute searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function AssistantRoute({ searchParams }: Pick<PageProps<"/assistant">, "searchParams">) {
  const sp = await searchParams;
  const s = typeof sp.s === "string" && SESSION_ID.test(sp.s) ? sp.s : null;
  // The session names its kiosk; every kiosk the server knows is listed here.
  // VOICE_INPUT is read per request on the server, so one image serves both revisions (open and hold).
  return <AssistantApp sessionId={s} kiosks={Object.fromEntries(allKioskIds().map((id) => [id, getKiosk(id)]))} voiceInput={voiceInput()} bargeIn={bargeIn()} gateLog={gateLog()} confirmHold={confirmHold()} voiceTrace={voiceTrace()} />;
}
