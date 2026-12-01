import { resolveRailRoute, stationById, transferStations, type RailRoute } from "./railNetwork";
import type { KioskData, LocalizedName, MenuItem } from "@/types/menu";

export const TRANSFER_KIOSK_ID = "jp_transfer";
export const TRANSFER_CATEGORY = "connecting_tickets";
export const MAX_TRANSFER_PASSENGERS = 7;
export const TRANSFER_TRIPS = ["one_way", "round_trip"] as const;
export type TransferTrip = (typeof TRANSFER_TRIPS)[number];

export const TRANSFER_UNSPECIFIED = {
  ko: "시라나미 공항까지 어른 두 명, 어린이 한 명 왕복이요. 특급은 빼고 환승은 한 번까지만요.",
  en: "Round trip to Shiranami Airport for two adults and a child, at most one transfer, no express.",
};
export const TRANSFER_COMPLETE = {
  ko: "시라나미 공항까지 어른 두 명, 어린이 한 명 왕복이요. 특급 빼고 가장 빠른 길로 주세요.",
  en: "Round trip to Shiranami Airport for two adults and one child. Book the fastest route without express.",
};

export const TRANSFER_STATION = {
  origin: { ja: "こはく中央", ko: "코하쿠 중앙", en: "Kohaku Central" },
  destination: { ja: "汐あかり", ko: "시오아카리", en: "Shioakari" },
};

export const TRANSFER_LINES = [
  { ja: "こはく本線", ko: "코하쿠 본선", en: "Kohaku Main Line" },
  { ja: "白波線", ko: "시라나미선", en: "Shiranami Line" },
];

interface TransferRoute {
  id: string;
  via: LocalizedName;
  viaKana: string;
  name: LocalizedName;
  kana: string;
  adultOneWay: number;
  childOneWay: number;
}

export const TRANSFER_ROUTES: readonly TransferRoute[] = [
  {
    id: "via_yuzukawa",
    via: { ja: "柚川", ko: "유즈카와", en: "Yuzukawa" },
    viaKana: "ゆずかわ",
    name: { ja: "汐あかり（柚川経由）", ko: "시오아카리 · 유즈카와 경유", en: "Shioakari via Yuzukawa" },
    kana: "しおあかり",
    adultOneWay: 620,
    childOneWay: 310,
  },
  {
    id: "via_shiraho",
    via: { ja: "白帆", ko: "시라호", en: "Shiraho" },
    viaKana: "しらほ",
    name: { ja: "汐あかり（白帆経由）", ko: "시오아카리 · 시라호 경유", en: "Shioakari via Shiraho" },
    kana: "しおあかり",
    adultOneWay: 710,
    childOneWay: 350,
  },
];

const TICKET_KINDS = [
  { optionId: "adult_oneway", name: { ja: "大人片道", ko: "어른 편도", en: "Adult one way" } },
  { optionId: "child_oneway", name: { ja: "こども片道", ko: "어린이 편도", en: "Child one way" } },
  { optionId: "adult_round", name: { ja: "大人往復", ko: "어른 왕복", en: "Adult round trip" } },
  { optionId: "child_round", name: { ja: "こども往復", ko: "어린이 왕복", en: "Child round trip" } },
] as const;

export function transferTicketLines(trip: TransferTrip, adults: number, children: number) {
  const [adult, child] = trip === "round_trip"
    ? [TICKET_KINDS[2], TICKET_KINDS[3]]
    : [TICKET_KINDS[0], TICKET_KINDS[1]];
  return [{ qty: adults, optionId: adult.optionId }, { qty: children, optionId: child.optionId }].filter((line) => line.qty > 0);
}

function transferItem(route: TransferRoute): MenuItem {
  const { adultOneWay, childOneWay } = route;
  const amounts = [adultOneWay, childOneWay, adultOneWay * 2, childOneWay * 2];
  return {
    itemId: route.id,
    name: route.name,
    kana: route.kana,
    aliases: [route.via.ko, route.via.en, route.viaKana, ...(route.via.ja ? [route.via.ja] : [])],
    category: TRANSFER_CATEGORY,
    image: "/kiosks/jp_metro/place.svg",
    kcal: null,
    badge: null,
    allergens: [],
    soldOut: false,
    availableHours: null,
    variants: [{ variant: "single", price: adultOneWay }],
    optionGroups: [{
      groupId: "ticket",
      name: { ja: "券種", ko: "승차권 종류", en: "Ticket type" },
      appliesTo: ["single"],
      required: true,
      min: 1,
      max: 1,
      defaultOptionIds: [],
      options: TICKET_KINDS.map((kind, index) => ({ ...kind, priceDelta: amounts[index] - adultOneWay, soldOut: false })),
    }],
  };
}

export function railPartyFare(route: RailRoute, party: { adults: number; children: number; trip: TransferTrip }) {
  return (party.adults * route.adultOneWay + party.children * route.childOneWay) * (party.trip === "round_trip" ? 2 : 1);
}

export function railMenuItem(routeId: string): MenuItem | undefined {
  const route = resolveRailRoute(routeId);
  if (!route) return undefined;
  const destination = stationById(route.destinationId);
  if (!destination) return undefined;
  const via = transferStations(route);
  const name = via.length ? {
    ko: `${destination.name.ko} · ${via.map((station) => station.name.ko).join(" → ")} 경유`,
    en: `${destination.name.en} via ${via.map((station) => station.name.en).join(" → ")}`,
    ja: `${destination.name.ja}（${via.map((station) => station.name.ja).join(" → ")}経由）`,
  } : destination.name;
  return transferItem({ ...route, name, kana: destination.kana, via: destination.name, viaKana: destination.kana });
}

export function transferKiosk(base: KioskData): KioskData {
  return {
    ...base,
    kioskId: TRANSFER_KIOSK_ID,
    hero: "/kiosks/jp_transfer/station.webp",
    about: "Fictional lines, stations and illustrative fares. Connecting tickets use the selected transfer station.",
    brand: {
      ...base.brand,
      tagline: { ja: "こはく中央から 連絡きっぷ", ko: "코하쿠 중앙 출발 연결 승차권", en: "Connecting tickets from Kohaku Central" },
    },
    station: TRANSFER_STATION.origin,
    categories: [{ categoryId: TRANSFER_CATEGORY, name: { ja: "連絡きっぷ", ko: "연결 승차권", en: "Connecting tickets" } }],
    items: TRANSFER_ROUTES.map(transferItem),
  };
}
