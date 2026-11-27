"use client";

import { useQrSrc } from "@/hooks/useQrSrc";
import { SECONDARY_SMALL } from "@/components/phone/ui";

/**
 * /demo with the judge's own phone, while no phone has joined (QA Q4): the QR the judge must scan first, large, over
 * the kiosk column. On the kiosk's own screen it is about 100 px at 1280x720, two pixels a module. It goes when the
 * phone joins; [Show the kiosk] puts it away sooner. An overlay, so the kiosk under it never moves.
 */
export function WaitingQr(props: { claimUrl: string; pairCode: string | null; pairUrl: string | null; onHide(): void }) {
  const src = useQrSrc(props.claimUrl);
  const address = props.pairUrl ?? `${new URL(props.claimUrl).host}/app`;
  return (
    <section
      data-waiting-qr
      aria-labelledby="waiting-qr-title"
      // Over the kiosk only: the 76px row under it (h-19, DemoApp) keeps [Back to the start] in reach.
      className="absolute inset-x-0 top-0 bottom-19 z-10 flex flex-col items-center justify-center gap-4 overflow-auto bg-white/95 p-6 text-center text-ink"
    >
      <h3 id="waiting-qr-title" className="text-2xl font-bold">
        Scan with your phone&apos;s camera
      </h3>
      {src ? (
        // A data URL, so next/image would add nothing. At least 320 px: about 6 px a module.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="QR code that opens KIBO on your phone" width={360} height={360} className="size-[min(360px,45vh)] min-h-80 min-w-80" />
      ) : (
        <p className="flex size-80 items-center justify-center text-xl text-muted">Making the QR…</p>
      )}
      {props.pairCode && (
        <p className="text-xl">
          Or open <strong className="break-all text-kibo-deep">{address}</strong> and enter{" "}
          <strong aria-hidden className="font-display text-3xl tracking-wider tabular-nums">
            {props.pairCode.slice(0, 3)} {props.pairCode.slice(3)}
          </strong>
          <span className="sr-only">{props.pairCode.split("").join(" ")}</span>
        </p>
      )}
      <button type="button" onClick={props.onHide} className={SECONDARY_SMALL}>
        Show the kiosk
      </button>
    </section>
  );
}
