import type { KioskLocale, MenuItem } from "@/types/menu";

/**
 * A destination sold by its place name (an item with `kana`, the metro ticket machine) is drawn as a sign: the kanji
 * a visitor has to match on the real screen, never a picture of the place.
 */
export function isSign(item: MenuItem): item is MenuItem & { kana: string } {
  return Boolean(item.kana && item.name.ja);
}

/** The line under the kanji: its reading in kana on the Japanese screen, the name in the screen's language otherwise. */
export function signReading(item: MenuItem & { kana: string }, locale: KioskLocale): string {
  return locale === "ja" ? item.kana : item.name[locale];
}

/**
 * The sign as a square thumbnail (K4 header, K6 lines), in place of a photo. Four characters stand two over two
 * ("三軒 / 茶屋"), so every name has the size of the name beside it (48px on K6, 56px on K4), and with larger text the
 * size that still fits three characters across the square.
 */
export function PlaceSign({ kanji, size }: { kanji: string; size: 48 | 56 }) {
  // A connecting ticket's name carries its transfer in brackets ("成田（錦糸町経由）"): the sign is the place alone.
  const chars = [...kanji.split("（")[0]];
  const half = Math.ceil(chars.length / 2);
  const rows = chars.length > 3 ? [chars.slice(0, half), chars.slice(half)] : [chars];
  return (
    <span lang="ja" aria-hidden className="flex size-full items-center justify-center [container-type:inline-size]">
      <span className="text-center font-bold text-(--k-primary-dark)" style={{ fontSize: `min(calc(${size}px * var(--k-fs, 1)), calc(100cqi / 3.2))` }}>
        {rows.map((r) => (
          <span key={r.join("")} className="block">
            {r.join("")}
          </span>
        ))}
      </span>
    </span>
  );
}
