import type { KioskData, LocalizedName } from "@/types/menu";

// The menu as the model sees it: everything it may quote (names, subtitles, prices, options, allergens, kcal, badge),
// nothing it does not need (images, theme). Compact, because it goes into every voice and text session.

/** Korean and English only: Japanese names are for the ticket machine's own 日本語 screen, not for the model to say. */
function koEn(n: LocalizedName): LocalizedName {
  return { ko: n.ko, en: n.en };
}

export function menuForModel(k: KioskData) {
  return {
    currency: k.currency,
    categories: k.categories.map((c) => ({ id: c.categoryId, name: koEn(c.name) })),
    items: k.items.map((i) => ({
      itemId: i.itemId,
      name: koEn(i.name),
      // Ticket subtitles hold travel time and stops ("Non-stop · 39 min"), which the model may quote.
      ...(i.subtitle ? { subtitle: koEn(i.subtitle) } : {}),
      // A place sold as a destination: what people call it in any script (its kanji and reading too), so speech in
      // Japanese, or a common other spelling, finds the same item. For matching only; replies use `name`.
      ...(i.kana ? { aliases: [...new Set([...(i.name.ja ? [i.name.ja] : []), i.kana, ...(i.aliases ?? [])])] } : {}),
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
