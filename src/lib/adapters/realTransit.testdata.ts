// Test data, not app code: real Japanese transit names the metro ticket machine (jp_metro) must never show or say. Its
// place names are real, every mark is invented (R-015). Used by catalog.test.ts (the kiosk's data) and by
// src/lib/demo/metroWords.test.ts (its instructions, scenarios, examples and UI copy). Latin words match whole words,
// case does not count; the others match anywhere.

export const REAL_TRANSIT = [
  // Operators, lines and services.
  "jr", "toei", "tobu", "keio", "sotetsu", "yurikamome", "rinkai", "tsukuba express", "skyliner", "narita express", "romancecar",
  "chuo", "sobu", "saikyo", "joban", "tokaido", "keihin", "shonan", "toyoko", "den-en-toshi", "inokashira", "mita",
  "ゆりかもめ", "りんかい", "つくばエクスプレス", "スカイライナー", "成田エクスプレス", "ロマンスカー", "湘南", "東横", "田園都市", "井の頭",
  "地下鉄",
  "유리카모메", "린카이", "스카이라이너", "나리타 익스프레스", "로망스카", "도에이", "지하철",
  // Passes and IC cards.
  "suica", "pasmo", "icoca", "tokunai", "subway ticket", "free kippu",
  "スイカ", "パスモ", "都区内", "フリーきっぷ",
  "스이카", "파스모", "이코카",
  // Added after the independent check of 11-27.
  "tokyo monorail", "toden", "toneri", "minatomirai", "minato mirai", "municipal subway", "eidan", "keiyo", "musashino", "nambu", "nanbu", "yokosuka",
  "kitaca", "toica", "manaca", "pitapa", "rail pass", "wide pass", "seishun 18",
  "東京モノレール", "都電", "舎人", "みなとみらい", "市営地下鉄", "営団", "京葉", "武蔵野", "南武", "横須賀",
  "24時間券", "青春18", "レールパス", "レール・パス", "ワイドパス", "キタカ", "トイカ", "マナカ", "ピタパ",
  "도큐", "게이오", "세이부", "도부", "게이세이", "제이알", "모노레일", "미나토미라이", "게이요", "무사시노", "요코스카",
  "키타카", "토이카", "마나카", "피타파", "레일 패스", "레일패스", "와이드 패스",
];

/**
 * Whole names of real operators and lines, matched anywhere. catalog.test.ts runs these over every kiosk's data with
 * its brand list (a short fragment such as "toei" or "jr" would match unrelated words in another kiosk's data, R-016).
 */
export const REAL_TRANSIT_NAMES = [
  "tokyo metro", "osaka metro", "yamanote", "shinkansen", "odakyu", "keikyu", "tokyu", "hankyu", "hanshin",
  "kintetsu", "meitetsu", "nankai", "keisei", "seibu", "ginza line", "marunouchi", "hibiya", "tozai", "chiyoda",
  "yurakucho", "hanzomon", "namboku", "fukutoshin", "midosuji", "asakusa line", "oedo line",
  "東京メトロ", "大阪メトロ", "都営", "山手線", "新幹線", "小田急", "京急", "東急", "阪急", "阪神", "近鉄", "名鉄", "南海",
  "京成", "西武", "東武", "京王", "相鉄", "jr東日本", "jr西日本", "jr東海", "銀座線", "丸ノ内線", "日比谷線", "東西線",
  "千代田線", "有楽町線", "半蔵門線", "南北線", "副都心線", "御堂筋線", "浅草線", "大江戸線", "中央線", "総武線",
  "도쿄메트로", "도쿄 메트로", "오사카메트로", "오사카 메트로", "야마노테", "신칸센", "오다큐", "게이큐", "긴테쓰", "난카이",
];

/** Kinds of real name no list can hold. They read the text as written (case counts for a station code). */
export const REAL_TRANSIT_PATTERNS: [string, RegExp][] = [
  // A line named "…ライン" / "…라인" (a through service, a branded line). オンライン / 온라인 is "online".
  ["a ライン line name", /(?<!オン)ライン/u],
  ["a 라인 line name", /(?<!온)라인/u],
  // A station code: one or two capital letters and two digits ("G19", "JY05"). Not a hex colour or an id.
  ["a station code", /(?<![A-Za-z0-9#_-])[A-Z]{1,2}\d{2}(?![A-Za-z0-9_-])/u],
];

/** Every real transit name found in `text`. */
export function realTransitIn(text: string): string[] {
  const lower = text.toLowerCase();
  return [
    ...REAL_TRANSIT_NAMES.filter((w) => lower.includes(w)),
    ...REAL_TRANSIT.filter((w) => (/^[a-z0-9 -]+$/.test(w) ? new RegExp(`\\b${w}\\b`).test(lower) : lower.includes(w))),
    ...REAL_TRANSIT_PATTERNS.filter(([, re]) => re.test(text)).map(([name, re]) => `${name}: ${text.match(re)?.[0]}`),
  ];
}
