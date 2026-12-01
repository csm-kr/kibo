"use client";

import { useEffect, useRef, useState } from "react";
import { localName } from "@/lib/adapters/catalog";
import type { CommandReply } from "@/lib/client/api";
import { formatPrice } from "@/lib/kiosk/menu";
import {
  MAX_RAIL_TRANSFERS, ORIGIN_ID, railHubs, railLines, resolveRailRoute, stationById, stationsMatching,
} from "@/lib/kiosk/railNetwork";
import { MAX_TRANSFER_PASSENGERS, railPartyFare, TRANSFER_TRIPS, type TransferTrip } from "@/lib/kiosk/transfer";
import type { KioskLocale, LocalizedName } from "@/types/menu";
import type { Session } from "@/types/session";
import { RailMap } from "./RailMap";
import { FOCUS } from "./styles";

const TEXT = {
  map: { ja: "運賃案内", ko: "운임 노선도", en: "Rail fare map" },
  here: { ja: "現在地", ko: "현재 역", en: "You are here" },
  destination: { ja: "目的地", ko: "목적지", en: "Destination" },
  find: { ja: "駅名から探す", ko: "역 이름으로 찾기", en: "Search by station name" },
  allLines: { ja: "すべての路線", ko: "모든 노선", en: "All lines" },
  line: { ja: "路線", ko: "노선", en: "Line" },
  adult: { ja: "大人", ko: "어른", en: "Adults" },
  child: { ja: "こども", ko: "어린이", en: "Children" },
  one_way: { ja: "片道", ko: "편도", en: "One way" },
  round_trip: { ja: "往復", ko: "왕복", en: "Round trip" },
  transfer: { ja: "乗換", ko: "환승", en: "Transfers" },
  via: { ja: "乗換駅", ko: "지정 환승역", en: "Transfer station" },
  anyVia: { ja: "乗換駅を指定しない", ko: "환승역 지정 안 함", en: "Any transfer station" },
  express: { ja: "特急を含む", ko: "특급 포함", en: "Include express" },
  route: { ja: "経路と運賃を比較", ko: "경로와 운임 비교", en: "Compare routes and fares" },
  noMatch: { ja: "条件に合う経路がありません", ko: "조건에 맞는 경로가 없어요", en: "No route meets these conditions" },
  noStations: { ja: "一致する駅がありません", ko: "일치하는 역이 없어요", en: "No matching stations" },
  fastest: { ja: "最速", ko: "가장 빠름", en: "Fastest" },
  cheapest: { ja: "最安", ko: "가장 저렴", en: "Cheapest" },
  alternative: { ja: "別経路", ko: "다른 경로", en: "Alternate" },
  add: { ja: "この経路のきっぷを追加", ko: "이 경로로 승차권 담기", en: "Add tickets for this route" },
  tripType: { ja: "片道・往復", ko: "편도·왕복", en: "One way or round trip" },
  edit: { ja: "検索条件を変更", ko: "검색 조건 바꾸기", en: "Change search" },
} satisfies Record<string, LocalizedName>;

const control = `k-text-40 min-h-16 rounded-[20px] border-4 px-4 py-2 font-semibold ${FOCUS}`;
const field = `${control} min-h-[calc(88px*var(--k-fs,1))]`;
const idle = "border-[#DCD3DF] bg-white text-[#211A22]";
const selected = "border-(--k-primary) bg-(--k-primary-tint) text-(--k-primary-dark)";
const primary = "border-(--k-primary) bg-(--k-primary) text-white disabled:opacity-50";

interface Props {
  locale: KioskLocale;
  session: Session;
  onPlan(args: { destination: string; via?: string; adults: number; children: number; trip: TransferTrip; maxTransfers: number; allowExpress: boolean }): Promise<CommandReply | null>;
  onBook(routeId: string, quoteAt: number): Promise<CommandReply | null>;
}

export function TransferMenu({ locale, session, onPlan, onBook }: Props) {
  const [query, setQuery] = useState("");
  const [lineId, setLineId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [trip, setTrip] = useState<TransferTrip>("one_way");
  const [viaId, setViaId] = useState("");
  const [maxTransfers, setMaxTransfers] = useState(MAX_RAIL_TRANSFERS);
  const [allowExpress, setAllowExpress] = useState(true);
  const [selectedRoute, setSelectedRoute] = useState<string>();
  const [hiddenQuoteAt, setHiddenQuoteAt] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [noRoutes, setNoRoutes] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const t = (key: keyof typeof TEXT) => localName(TEXT[key], locale);
  const name = (value: LocalizedName) => localName(value, locale);

  const quote = session.railTrip && session.railTrip.at !== hiddenQuoteAt ? session.railTrip : null;
  const routes = quote?.routeIds.flatMap((id) => resolveRailRoute(id) ?? []) ?? [];
  const chosen = routes.find((route) => route.id === selectedRoute);
  const booked = !quote && session.screen.itemId && session.cart.some((line) => line.itemId === session.screen.itemId)
    ? resolveRailRoute(session.screen.itemId) : undefined;
  const cheapest = quote && routes.toSorted((a, b) => railPartyFare(a, quote) - railPartyFare(b, quote))[0];
  const fastest = routes[0];
  const station = stationById(quote?.destinationId ?? destinationId);
  const found = stationsMatching(query, lineId || undefined);
  const matches = query || lineId ? found : found.slice(0, 6);
  const origin = stationById(ORIGIN_ID);

  useEffect(() => {
    if (quote) heading.current?.focus({ preventScroll: true });
  }, [quote]);

  function chooseStation(id: string) {
    const next = stationById(id);
    if (!next) return;
    setDestinationId(id);
    if (lineId && !railLines.find((line) => line.id === lineId)?.stops.some((station) => station.id === id)) setLineId("");
    if (id === viaId) setViaId("");
    setQuery(name(next.name));
    setHiddenQuoteAt(session.railTrip?.at);
    setNoRoutes(false);
  }

  async function plan() {
    if (!destinationId || adults + children === 0 || busy) return;
    setBusy(true);
    setNoRoutes(false);
    setSelectedRoute(undefined);
    try {
      const reply = await onPlan({ destination: destinationId, ...(viaId ? { via: viaId } : {}), adults, children, trip, maxTransfers, allowExpress });
      if (reply) {
        setHiddenQuoteAt(undefined);
        setNoRoutes(!reply.result?.railTrip);
      }
    } finally {
      setBusy(false);
    }
  }

  function editQuote() {
    if (!quote) return;
    if (station) chooseStation(station.id);
    setAdults(quote.adults);
    setChildren(quote.children);
    setTrip(quote.trip);
    setMaxTransfers(quote.maxTransfers);
    setAllowExpress(quote.allowExpress);
    setViaId(quote.viaId ?? "");
  }

  async function book() {
    if (!chosen || !quote || busy) return;
    setBusy(true);
    try {
      if (await onBook(chosen.id, quote.at)) setSelectedRoute(undefined);
    } finally {
      setBusy(false);
    }
  }

  const currency = (value: number) => formatPrice(value, locale, "JPY");
  const minutes = (count: number) => locale === "ja" ? `${count}分` : locale === "ko" ? `${count}분` : `${count} min`;
  const transfers = (count: number) => locale === "ja" ? `乗換 ${count}回` : locale === "ko" ? `환승 ${count}회` : `${count} transfers`;

  return (
    <div data-transfer-phase={quote ? "routes" : "search"} className="flex min-h-0 flex-1 flex-col bg-(--k-bg)">
      <div className="min-h-0 flex-1 overflow-y-auto scroll-py-8 px-6 pt-6 pb-4">
        <section aria-labelledby="transfer-map" className="rounded-[24px] border-4 border-(--k-primary-dark) bg-white p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-4 px-3">
            <h2 id="transfer-map" className="k-text-48 font-bold text-(--k-primary-dark)">{t("map")}</h2>
            {origin && <p className="k-text-40 font-semibold">{t("here")} · {name(origin.name)}</p>}
          </div>
          <RailMap locale={locale} route={chosen ?? booked} onStation={chooseStation} />
        </section>

        {quote ? (
          <section className="mt-4" aria-labelledby="rail-results">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 ref={heading} tabIndex={-1} id="rail-results" className="k-text-48 font-bold">{station && name(station.name)}</h2>
              <button type="button" onClick={editQuote} className={`${control} ${idle}`}>{t("edit")}</button>
            </div>
            <p className="k-text-40">{t(quote.trip)} · {t("adult")} {quote.adults} · {t("child")} {quote.children}</p>
            <div className="mt-3 grid gap-3">
              {routes.map((route) => (
                <button key={route.id} type="button" data-route-option={route.id} aria-pressed={chosen?.id === route.id}
                  onClick={() => setSelectedRoute(route.id)} className={`${control} ${chosen?.id === route.id ? selected : idle} text-left`}>
                  <span className="grid grid-cols-[1fr_.72fr_1.12fr_1fr] items-baseline gap-x-3">
                    <span>{t(route.id === fastest?.id ? "fastest" : route.id === cheapest?.id ? "cheapest" : "alternative")}</span>
                    <span className="tabular-nums">{minutes(route.minutes)}</span>
                    <span className="tabular-nums">{transfers(route.legs.length - 1)}</span>
                    <strong className="text-right tabular-nums">{currency(railPartyFare(route, quote))}</strong>
                  </span>
                  <span className="grid grid-cols-2 gap-x-4 gap-y-1 font-medium">
                    {route.legs.map((leg, index) => {
                      const line = railLines[leg.lineIndex];
                      const previous = route.legs[index - 1];
                      return (
                        <span key={line.id} className="flex items-baseline gap-2">
                          <span aria-hidden className="relative -top-1 size-4 shrink-0 rounded-full" style={{ background: line.color }} />
                          <span>
                            {name(line.name)}
                            {previous && <> · {name(railLines[previous.lineIndex].stops[previous.to].name)} {t("transfer")}</>}
                          </span>
                        </span>
                      );
                    })}
                  </span>
                </button>
              ))}
            </div>
            {chosen && (
              <div className="mt-4 rounded-[20px] border-4 border-(--k-primary) bg-white p-4">
                <ol className="k-text-40 space-y-2">
                  {chosen.legs.map((leg) => {
                    const line = railLines[leg.lineIndex];
                    return <li key={line.id}><b>{name(line.stops[leg.from].name)} → {name(line.stops[leg.to].name)}</b> · {name(line.operator)} {name(line.name)}</li>;
                  })}
                </ol>
              </div>
            )}
          </section>
        ) : (
          <section className="mt-4" aria-labelledby="rail-search">
            <h2 id="rail-search" className="k-text-48 font-bold">{t("destination")}{station ? ` · ${name(station.name)}` : ""}</h2>
            <div className="mt-3 grid grid-cols-[2fr_1fr] gap-3">
              <input type="search" aria-label={t("find")} placeholder={t("find")} value={query}
                onChange={(event) => { setQuery(event.target.value); setDestinationId(""); setNoRoutes(false); setHiddenQuoteAt(session.railTrip?.at); }}
                className={`${field} ${idle} min-w-0`} />
              <select aria-label={t("line")} value={lineId} onChange={(event) => { setLineId(event.target.value); setQuery(""); setDestinationId(""); }}
                className={`${field} ${idle} min-w-0`}>
                <option value="">{t("allLines")}</option>
                {railLines.map((line) => <option key={line.id} value={line.id}>{name(line.name)}</option>)}
              </select>
            </div>
            {matches.length ? (
              <div className="mt-3 flex max-h-44 flex-wrap gap-2 overflow-y-auto p-2">
                {matches.map((choice) => (
                  <button key={choice.id} type="button" aria-pressed={destinationId === choice.id}
                    className={`${control} ${destinationId === choice.id ? selected : idle}`} onClick={() => chooseStation(choice.id)}>
                    {name(choice.name)}
                  </button>
                ))}
              </div>
            ) : <p className="k-text-40 mt-2">{t("noStations")}</p>}
            <div className="mt-3 flex flex-wrap gap-3">
              {([{ key: "adult", count: adults, other: children, set: setAdults }, { key: "child", count: children, other: adults, set: setChildren }] as const).map((group) => (
                <label key={group.key} className="k-text-40 flex items-center gap-3">
                  {t(group.key)}
                  <select value={group.count} onChange={(event) => group.set(Number(event.target.value))} className={`${field} ${idle}`}>
                    {Array.from({ length: MAX_TRANSFER_PASSENGERS + 1 }, (_, n) => <option value={n} key={n} disabled={n + group.other > MAX_TRANSFER_PASSENGERS}>{n}</option>)}
                  </select>
                </label>
              ))}
              <select aria-label={t("tripType")} value={trip} onChange={(event) => setTrip(event.target.value === "round_trip" ? "round_trip" : "one_way")}
                className={`${field} ${idle}`}>
                {TRANSFER_TRIPS.map((value) => <option key={value} value={value}>{t(value)}</option>)}
              </select>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="k-text-40 flex items-center gap-3">
                {t("transfer")} ≤
                <select value={maxTransfers} onChange={(event) => setMaxTransfers(Number(event.target.value))} className={`${field} ${idle}`}>
                  {Array.from({ length: MAX_RAIL_TRANSFERS + 1 }, (_, n) => <option key={n}>{n}</option>)}
                </select>
              </label>
              <label className={`${field} ${allowExpress ? selected : idle} inline-flex items-center gap-2`}>
                <input className={`size-14 accent-(--k-primary) ${FOCUS}`} type="checkbox" checked={allowExpress} onChange={(event) => setAllowExpress(event.target.checked)} />
                {t("express")}
              </label>
            </div>
            <select aria-label={t("via")} value={viaId} onChange={(event) => setViaId(event.target.value)}
              className={`${field} ${idle} mt-3 w-full`}>
              <option value="">{t("anyVia")}</option>
              {railHubs.filter((hub) => hub.id !== ORIGIN_ID && hub.id !== destinationId).map((hub) => (
                <option key={hub.id} value={hub.id}>{t("via")} · {name(hub.name)}</option>
              ))}
            </select>
            {noRoutes && <p role="status" className="k-text-40 mt-3">{t("noMatch")}</p>}
          </section>
        )}
      </div>
      <div className="flex-none border-t-4 border-(--k-panel) px-6 py-4">
        {quote ? (
          <button type="button" disabled={busy || !chosen} className={`${control} ${primary} w-full`} onClick={() => void book()}>
            {t("add")}{chosen && ` · ${currency(railPartyFare(chosen, quote))}`}
          </button>
        ) : (
          <button type="button" className={`${control} ${primary} w-full`} disabled={busy || !destinationId || adults + children === 0}
            onClick={() => void plan()}>{t("route")}</button>
        )}
      </div>
    </div>
  );
}
