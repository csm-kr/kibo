// One line on what a district is known for, for a visitor who asks where to go (owner 12-01). Written by us, in
// plain words: no building, temple, shop, brand or attraction is named, so the assistant has nothing of that kind to
// repeat. Keyed by the station's English name (railNetwork.ts, railStops.ts). The assistant recommends from these
// lines only; a station without one has no note.

export const railNotes: Record<string, string> = {
  Asakusa: "old-town streets, traditional snacks and crafts",
  Akihabara: "electronics, anime and game shops",
  Shibuya: "shopping, youth fashion and nightlife",
  Shinjuku: "big shops, food alleys and nightlife",
  Harajuku: "street fashion and sweets",
  Ikebukuro: "shopping and anime shops",
  Roppongi: "art galleries and nightlife",
  Tsukiji: "seafood and a sushi breakfast",
  Nihonbashi: "the old merchant quarter and long-standing shops",
  Daiba: "seaside walks and views of the bay",
  Yanaka: "quiet old streets and small shops",
  Kagurazaka: "stone-paved lanes and restaurants",
  Shimokitazawa: "second-hand clothes and live music",
  Ryogoku: "the sumo district",
  Jinbocho: "second-hand bookshops and curry",
  Kuramae: "craft workshops and cafes",
  Narita: "where the airport is",
};
