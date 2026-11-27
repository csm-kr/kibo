import type { KioskData, LocalizedName } from "@/types/menu";

// The menu as the model sees it: everything it may quote (names, subtitles, prices, options, allergens, kcal, badge),
// nothing it does not need (images, theme). Compact, because it goes into every voice and text session.

/** A machine whose own screen has Japanese: the model says its Japanese names to a Japanese speaker (11-27). */
export const hasJapanese = (k: KioskData) => k.locales.includes("ja");

export function menuForModel(k: KioskData) {
  // Korean and English; Japanese too where the machine's screen has it. Before 11-27 the Japanese names stayed on the
  // kiosk, and a Japanese speaker heard English names in a Japanese sentence.
  const ja = hasJapanese(k);
  const koEn = (n: LocalizedName): LocalizedName => ({ ko: n.ko, en: n.en, ...(ja && n.ja ? { ja: n.ja } : {}) });
  return {
    currency: k.currency,
    categories: k.categories.map((c) => ({ id: c.categoryId, name: koEn(c.name) })),
    items: k.items.map((i) => ({
      itemId: i.itemId,
      name: koEn(i.name),
      // Ticket subtitles hold travel time and stops ("Non-stop · 39 min"), which the model may quote.
      ...(i.subtitle ? { subtitle: koEn(i.subtitle) } : {}),
      // A place sold as a destination: what else people call it in any script (its reading, a common other spelling),
      // so speech finds the same item. For matching only; replies use `name`.
      ...(i.kana ? { aliases: [...new Set([i.kana, ...(i.aliases ?? [])])] } : {}),
      category: i.category,
      variants: i.variants,
      groups: i.optionGroups.map((g) => ({
        groupId: g.groupId,
        name: koEn(g.name),
        appliesTo: g.appliesTo,
        required: g.required,
        min: g.min,
        max: g.max,
        default: g.defaultOptionIds,
        options: g.options.map((o) => ({ id: o.optionId, name: koEn(o.name), priceDelta: o.priceDelta, soldOut: o.soldOut })),
      })),
      soldOut: i.soldOut,
      hours: i.availableHours,
      allergens: i.allergens,
      kcal: i.kcal,
      badge: i.badge,
    })),
  };
}
