import type { LocalizedName } from "@/types/menu";

export const ORIGIN_ID = "central";
export const AIRPORT_ID = "airport";
export const MAX_RAIL_TRANSFERS = 3;
export const RAIL_MAP_SIZE = { width: 1000, height: 430 };

type MapPoint = { x: number; y: number };
type TrackPoint = readonly [x: number, y: number];

interface RailStation extends MapPoint {
  id: string;
  name: LocalizedName;
  kana: string;
}

const hubs: RailStation[] = [
  { id: ORIGIN_ID, name: { ja: "こはく中央", ko: "코하쿠 중앙", en: "Kohaku Central" }, kana: "こはくちゅうおう", x: 440, y: 247 },
  { id: "north", name: { ja: "杜ヶ丘", ko: "모리가오카", en: "Morigaoka" }, kana: "もりがおか", x: 475, y: 83 },
  { id: "east", name: { ja: "東雲台", ko: "시노노메다이", en: "Shinonome Heights" }, kana: "しののめだい", x: 738, y: 103 },
  { id: AIRPORT_ID, name: { ja: "白波空港", ko: "시라나미 공항", en: "Shiranami Airport" }, kana: "しらなみくうこう", x: 926, y: 188 },
  { id: "west", name: { ja: "西門", ko: "니시몬", en: "Nishimon" }, kana: "にしもん", x: 135, y: 201 },
  { id: "river", name: { ja: "藤見橋", ko: "후지미바시", en: "Fujimibashi" }, kana: "ふじみばし", x: 241, y: 91 },
  { id: "yuzukawa", name: { ja: "柚川", ko: "유즈카와", en: "Yuzukawa" }, kana: "ゆずかわ", x: 320, y: 226 },
  { id: "shiraho", name: { ja: "白帆", ko: "시라호", en: "Shiraho" }, kana: "しらほ", x: 610, y: 198 },
  { id: "bay", name: { ja: "凪浜", ko: "나기하마", en: "Nagihama" }, kana: "なぎはま", x: 813, y: 322 },
  { id: "port", name: { ja: "汐あかり", ko: "시오아카리", en: "Shioakari" }, kana: "しおあかり", x: 576, y: 349 },
  { id: "south", name: { ja: "南森", ko: "미나미모리", en: "Minamimori" }, kana: "みなみもり", x: 301, y: 353 },
  { id: "hill", name: { ja: "月見台", ko: "쓰키미다이", en: "Tsukimidai" }, kana: "つきみだい", x: 91, y: 303 },
];

const operators = {
  kohaku: { ja: "こはく鉄道", ko: "코하쿠 철도", en: "Kohaku Railway" },
  shiranami: { ja: "白波電鉄", ko: "시라나미 전철", en: "Shiranami Rail" },
  midori: { ja: "みどり交通", ko: "미도리 교통", en: "Midori Transit" },
};

interface LineSeed {
  id: string;
  district: { ja: string; ko: string; en: string; kana: string };
  hubs: string[];
  color: string;
  operator: keyof typeof operators;
  minutesPerStop: number;
  express?: true;
}

const seeds: LineSeed[] = [
  { id: "momiji", district: { ja: "紅葉", ko: "모미지", en: "Momiji", kana: "もみじ" }, hubs: ["hill", "west", ORIGIN_ID, "yuzukawa"], color: "#B92E49", operator: "kohaku", minutesPerStop: 2 },
  { id: "shiranami", district: { ja: "白波", ko: "시라나미", en: "Shiranami", kana: "しらなみ" }, hubs: ["yuzukawa", AIRPORT_ID], color: "#185595", operator: "shiranami", minutesPerStop: 2 },
  { id: "aoba", district: { ja: "青葉", ko: "아오바", en: "Aoba", kana: "あおば" }, hubs: ["south", ORIGIN_ID, "shiraho"], color: "#246849", operator: "kohaku", minutesPerStop: 2 },
  { id: "asahi", district: { ja: "朝日", ko: "아사히", en: "Asahi", kana: "あさひ" }, hubs: ["port", "shiraho", AIRPORT_ID], color: "#925D0C", operator: "shiranami", minutesPerStop: 1.6 },
  { id: "fujimi", district: { ja: "藤見", ko: "후지미", en: "Fujimi", kana: "ふじみ" }, hubs: ["west", "river", "north", "east", AIRPORT_ID], color: "#65418B", operator: "midori", minutesPerStop: 2.8 },
  { id: "kuko", district: { ja: "空港特急", ko: "공항 특급", en: "Airport Express", kana: "くうこうとっきゅう" }, hubs: ["north", AIRPORT_ID, "bay"], color: "#956628", operator: "shiranami", minutesPerStop: 0.8, express: true },
  { id: "kawabe", district: { ja: "川辺", ko: "가와베", en: "Kawabe", kana: "かわべ" }, hubs: ["south", "yuzukawa", "river"], color: "#12706C", operator: "midori", minutesPerStop: 2 },
  { id: "minato", district: { ja: "みなと", ko: "미나토", en: "Minato", kana: "みなと" }, hubs: ["bay", "port", "south", "hill"], color: "#415A85", operator: "midori", minutesPerStop: 2 },
  { id: "tsukimi", district: { ja: "月見", ko: "쓰키미", en: "Tsukimi", kana: "つきみ" }, hubs: ["hill", "yuzukawa", ORIGIN_ID, "north"], color: "#894E1F", operator: "kohaku", minutesPerStop: 2 },
  { id: "seaside", district: { ja: "潮風", ko: "시오카제", en: "Shiokaze", kana: "しおかぜ" }, hubs: ["port", "east"], color: "#007895", operator: "shiranami", minutesPerStop: 2 },
  { id: "hidamari", district: { ja: "陽だまり", ko: "히다마리", en: "Hidamari", kana: "ひだまり" }, hubs: ["west", "river", "north"], color: "#A06066", operator: "kohaku", minutesPerStop: 2 },
  { id: "sakura", district: { ja: "さくら", ko: "사쿠라", en: "Sakura", kana: "さくら" }, hubs: ["river", "east", "shiraho"], color: "#934371", operator: "midori", minutesPerStop: 2 },
  { id: "nagisa", district: { ja: "なぎさ", ko: "나기사", en: "Nagisa", kana: "なぎさ" }, hubs: [ORIGIN_ID, "port", "bay"], color: "#6A651B", operator: "kohaku", minutesPerStop: 2 },
];

// Each group gives the map bends between a line's consecutive hubs. These points are not stations.
const schematicBends: Record<string, TrackPoint[][]> = {
  momiji: [[[135, 259]], [[195, 201], [241, 247]], [[402, 285], [379, 285]]],
  shiranami: [[[371, 175], [513, 175], [570, 232], [761, 232], [805, 188]]],
  aoba: [[[337, 353], [398, 292], [404, 292]], [[529, 247], [578, 198]]],
  asahi: [[[576, 274], [610, 240]], [[681, 198], [729, 150], [888, 150]]],
  fujimi: [[[135, 156], [200, 91]], [[320, 91], [350, 121], [437, 121]], [[495, 63], [638, 63], [678, 103]], [[837, 103], [903, 169], [926, 169]]],
  kuko: [[[538, 83], [651, 196], [761, 196], [815, 250], [864, 250]], [[926, 242], [846, 322]]],
  kawabe: [[[286, 338], [286, 260]], [[320, 196], [241, 117]]],
  minato: [[[786, 349]], [[550, 375], [333, 375]], [[230, 353], [180, 303]]],
  tsukimi: [[[134, 346], [200, 346]], [[361, 185], [395, 185], [440, 230]], [[467, 220], [467, 155], [475, 147]]],
  seaside: [[[639, 286], [694, 286], [734, 246], [734, 151]]],
  hidamari: [[[169, 201], [241, 129]], [[265, 67], [401, 67], [417, 83]]],
  sakura: [[[303, 153], [614, 153], [664, 103]], [[706, 135], [706, 171], [667, 210], [622, 210]]],
  nagisa: [[[454, 261], [530, 261], [555, 286], [555, 328]], [[623, 302], [758, 302], [778, 322]]],
};

function trackBetweenHubs(points: MapPoint[], count: number) {
  let length = 0;
  const corners = points.map((point, index) => {
    if (index > 0) {
      const prev = points[index - 1];
      length += Math.hypot(point.x - prev.x, point.y - prev.y);
    }
    return { point, length };
  });
  const stations = Array.from({ length: count }, (_, index) => {
    const distance = length * (index + 1) / (count + 1);
    const end = corners.findIndex((corner) => corner.length >= distance);
    const a = corners[end - 1];
    const b = corners[end];
    const at = (distance - a.length) / (b.length - a.length);
    return {
      length: distance,
      point: { x: a.point.x + at * (b.point.x - a.point.x), y: a.point.y + at * (b.point.y - a.point.y) },
    };
  });
  const anchors = [corners[0], ...stations, corners[corners.length - 1]];
  const tracks = anchors.slice(1).map((end, index) => {
    const start = anchors[index];
    const bends = corners.filter((corner) => start.length < corner.length && corner.length < end.length);
    return [start.point, ...bends.map((corner) => corner.point), end.point];
  });
  return { stations: stations.map((station) => station.point), tracks };
}

const areas = [
  { ja: "緑町", ko: "미도리마치", en: "Midorimachi", kana: "みどりまち" },
  { ja: "一本松", ko: "잇폰마쓰", en: "Ipponmatsu", kana: "いっぽんまつ" },
  { ja: "小径", ko: "고미치", en: "Komichi", kana: "こみち" },
  { ja: "上町", ko: "우에마치", en: "Uemachi", kana: "うえまち" },
  { ja: "桜園", ko: "사쿠라엔", en: "Sakura Park", kana: "さくらえん" },
  { ja: "中原", ko: "나카하라", en: "Nakahara", kana: "なかはら" },
  { ja: "学園前", ko: "가쿠엔마에", en: "Campus Front", kana: "がくえんまえ" },
  { ja: "谷口", ko: "다니구치", en: "Taniguchi", kana: "たにぐち" },
  { ja: "神田", ko: "간다", en: "Kanda", kana: "かんだ" },
  { ja: "みずき", ko: "미즈키", en: "Mizuki", kana: "みずき" },
  { ja: "水門", ko: "스이몬", en: "Suimon", kana: "すいもん" },
  { ja: "市場前", ko: "이치바마에", en: "Market Front", kana: "いちばまえ" },
  { ja: "並木", ko: "나미키", en: "Namiki", kana: "なみき" },
  { ja: "新道", ko: "신도", en: "Shindo", kana: "しんどう" },
  { ja: "千草", ko: "치구사", en: "Chigusa", kana: "ちぐさ" },
  { ja: "野原", ko: "노하라", en: "Nohara", kana: "のはら" },
];

export interface RailLine {
  id: string;
  name: LocalizedName;
  operator: LocalizedName;
  color: string;
  express: boolean;
  stops: RailStation[];
  /** Map path from stops[i] to stops[i + 1], including any bends. */
  tracks: MapPoint[][];
}

const hubsById = new Map(hubs.map((station) => [station.id, station]));
const stationsById = new Map(hubsById);
export const railLines: RailLine[] = seeds.map((seed) => {
  let n = 0;
  const tracks: MapPoint[][] = [];
  const stops = seed.hubs.flatMap((id, segment) => {
    const start = hubsById.get(id);
    const end = hubsById.get(seed.hubs[segment + 1]);
    if (!start) throw new Error(`Missing rail hub ${id}`);
    if (!end) return [start];
    const count = Math.floor(areas.length * (segment + 1) / (seed.hubs.length - 1)) - n;
    const bends = schematicBends[seed.id][segment].map(([x, y]) => ({ x, y }));
    const path = trackBetweenHubs([start, ...bends, end], count);
    tracks.push(...path.tracks);
    const intermediate = path.stations.map((point) => {
      const area = areas[n];
      const station = {
        id: `${seed.id}_${++n}`,
        name: { ja: seed.district.ja + area.ja, ko: `${seed.district.ko} ${area.ko}`, en: `${seed.district.en} ${area.en}` },
        kana: seed.district.kana + area.kana,
        ...point,
      };
      stationsById.set(station.id, station);
      return station;
    });
    return [start, ...intermediate];
  });
  return {
    id: seed.id,
    name: { ja: seed.district.ja + (seed.express ? "" : "線"), ko: seed.district.ko + (seed.express ? "" : "선"), en: seed.district.en + (seed.express ? "" : " Line") },
    operator: operators[seed.operator],
    color: seed.color,
    express: Boolean(seed.express),
    stops,
    tracks,
  };
});

export const railStations = [...stationsById.values()];
export const railHubs: readonly RailStation[] = hubs;
export const stationCount = railStations.length;
export const stationById = (id: string) => stationsById.get(id);

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[\s_-]/g, "");
const airportAliases = new Set(["airport", "空港", "くうこう", "공항"].map(normalize));

export function stationByName(query: string) {
  const key = normalize(query);
  if (!key) return undefined;
  if (airportAliases.has(key)) return stationById(AIRPORT_ID);
  const exact = railStations.filter((station) => normalize(station.id) === key
    || [station.kana, ...Object.values(station.name)].some((name) => normalize(name) === key));
  return exact.length === 1 ? exact[0] : undefined;
}

export function stationsMatching(query: string, lineId?: string) {
  const key = normalize(query);
  const matches = lineId ? railLines.find((line) => line.id === lineId)?.stops ?? [] : key ? railStations : railHubs;
  return matches.filter((station) => station.id !== ORIGIN_ID && (
    [station.kana, ...Object.values(station.name)].some((name) => normalize(name).includes(key))
    || (station.id === AIRPORT_ID && airportAliases.has(key))
  ));
}

export interface RailLeg {
  lineIndex: number;
  from: number;
  to: number;
}

export interface RailRoute {
  id: string;
  destinationId: string;
  legs: RailLeg[];
  minutes: number;
  adultOneWay: number;
  childOneWay: number;
  express: boolean;
}

function routeFromLegs(legs: RailLeg[]): RailRoute | undefined {
  if (legs.length === 0) return undefined;
  let stationId = ORIGIN_ID;
  let minutes = 0;
  let adultOneWay = 0;
  let express = false;
  let lastOperator: keyof typeof operators | undefined;
  const visited = new Set([ORIGIN_ID]);
  const usedLines = new Set<number>();
  for (const leg of legs) {
    const line = railLines[leg.lineIndex];
    if (usedLines.has(leg.lineIndex) || line?.stops[leg.from]?.id !== stationId || !line.stops[leg.to] || leg.from === leg.to) return undefined;
    const direction = Math.sign(leg.to - leg.from);
    for (let stop = leg.from + direction; stop !== leg.to + direction; stop += direction) {
      stationId = line.stops[stop].id;
      if (visited.has(stationId)) return undefined;
      visited.add(stationId);
    }
    const seed = seeds[leg.lineIndex];
    const distance = Math.abs(leg.to - leg.from);
    if (lastOperator !== seed.operator) {
      adultOneWay += seed.operator === "midori" ? 150 : seed.operator === "shiranami" ? 190 : 170;
    }
    minutes += Math.ceil(distance * seed.minutesPerStop) + (lastOperator ? lastOperator === seed.operator ? 3 : 6 : 0);
    adultOneWay += distance * (seed.operator === "shiranami" ? 20 : 10) + (seed.express ? 340 : 0);
    express ||= line.express;
    usedLines.add(leg.lineIndex);
    lastOperator = seed.operator;
  }
  const id = "rail_" + legs.map(({ lineIndex, to }) => lineIndex.toString(36) + to.toString(36)).join("");
  return { id, destinationId: stationId, legs, minutes, adultOneWay, childOneWay: Math.floor(adultOneWay / 20) * 10, express };
}

/** Route ids encode the line and alighting stop of each leg. Each leg boards at the preceding stop. */
export function resolveRailRoute(id: string): RailRoute | undefined {
  if (!/^rail_(?:[0-9a-z]{2}){1,4}$/.test(id)) return undefined;
  let board = ORIGIN_ID;
  const legs: RailLeg[] = [];
  for (let i = 5; i < id.length; i += 2) {
    const lineIndex = parseInt(id[i], 36);
    const to = parseInt(id[i + 1], 36);
    const line = railLines[lineIndex];
    const from = line?.stops.findIndex((station) => station.id === board) ?? -1;
    if (from < 0 || !line.stops[to]) return undefined;
    legs.push({ lineIndex, from, to });
    board = line.stops[to].id;
  }
  return routeFromLegs(legs);
}

export function routesTo(destinationId: string, options: { maxTransfers?: number; allowExpress?: boolean; viaId?: string } = {}): RailRoute[] {
  if (!stationById(destinationId) || destinationId === ORIGIN_ID) return [];
  const maxLegs = 1 + (options.maxTransfers ?? MAX_RAIL_TRANSFERS);
  const candidates: RailRoute[] = [];
  function search(board: string, legs: RailLeg[]) {
    if (legs.length >= maxLegs) return;
    railLines.forEach((line, lineIndex) => {
      if ((options.allowExpress === false && line.express) || legs.some((leg) => leg.lineIndex === lineIndex)) return;
      const from = line.stops.findIndex((stop) => stop.id === board);
      if (from < 0) return;
      line.stops.forEach((station, to) => {
        if (from === to || (station.id !== destinationId && !hubsById.has(station.id))) return;
        const candidate = routeFromLegs([...legs, { lineIndex, from, to }]);
        if (!candidate) return;
        if (station.id === destinationId) {
          if (!options.viaId || transferStations(candidate).some((stop) => stop.id === options.viaId)) candidates.push(candidate);
        } else search(station.id, candidate.legs);
      });
    });
  }
  search(ORIGIN_ID, []);
  const byTime = (a: RailRoute, b: RailRoute) => a.minutes - b.minutes || a.adultOneWay - b.adultOneWay || a.id.localeCompare(b.id);
  const byFare = (a: RailRoute, b: RailRoute) => a.adultOneWay - b.adultOneWay || byTime(a, b);
  candidates.sort(byTime);
  const bestFare = candidates.toSorted(byFare)[0];
  const ranked = [candidates[0], bestFare, ...candidates].filter((route): route is RailRoute => route !== undefined);
  return [...new Map(ranked.map((route) => [route.id, route])).values()].slice(0, 3);
}

export function transferStations(route: RailRoute) {
  return route.legs.slice(0, -1).map((leg) => railLines[leg.lineIndex].stops[leg.to]);
}
