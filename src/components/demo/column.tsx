// The /demo column cards (docs/UI_GUIDE.md "/demo frame", issue #1 batch E): white, the sheet radius and the phone's
// one soft shadow, each with a numbered caption row of one height, so the three columns start and read on one line
// (R-022): "1 Kiosk · as installed", "2 Your phone", "3" with the scenarios and "What the AI did".

/** A column card; its width comes from the caller. */
export const COLUMN = "flex h-full min-h-0 flex-col overflow-hidden rounded-sheet bg-white text-ink shadow-card";

/**
 * The 56px caption row over a hairline, the same height in every column (R-022); it grows only when a user's own text
 * spacing needs more room (WCAG 1.4.12). The hairline is an inset shadow, so the third column's tabs keep the whole
 * 56px as their target.
 */
export const COLUMN_HEAD = "flex min-h-14 flex-none items-center gap-3 px-4 shadow-[inset_0_-1px_0_var(--color-line)]";

/** The phone's 3px ink focus ring, drawn inside: the card clips what lies outside its edge. */
export { FOCUS_INSIDE } from "@/components/phone/ui";

/** The column's number: the order to look in. Not read out; the caption names the column. */
export function ColumnNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden
      data-column-number
      className="flex size-7 flex-none items-center justify-center rounded-full bg-kibo-tint font-display text-base font-bold text-kibo-deep"
    >
      {n}
    </span>
  );
}

/**
 * "1 Kiosk · as installed": the number, the name in bold and an optional note in muted. A `noteWide` note gives way below
 * 1366px wide, where a long name would leave the kiosk's step too little room (#1 24); screen readers still hear it.
 * No number when the column is alone (the judge's own phone): there is no order to look in.
 */
export function Caption({ id, n, name, note, noteWide }: { id: string; n?: number; name: string; note?: string; noteWide?: boolean }) {
  return (
    <h2 id={id} data-column-caption className="flex min-w-0 flex-none items-center gap-2 text-base font-bold">
      {n !== undefined && <ColumnNumber n={n} />}
      <span>
        {name}
        {note && <span className={`font-normal text-muted ${noteWide ? "max-[1365px]:sr-only" : ""}`}> · {note}</span>}
      </span>
    </h2>
  );
}
