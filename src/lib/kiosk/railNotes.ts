// One line on what a district is known for, for a visitor who asks where to go (owner 12-01). Written by us, in
// plain words: no building, temple, shop, brand or attraction is named, so the assistant has nothing of that kind to
// repeat. Keyed by the station's English name (railNetwork.ts, railStops.ts). The assistant recommends from these
// lines only; a station without one has no note.

export const railNotes: Record<string, string> = {
  // In the order the assistant tends to name them: the first ten are on a line through Ueno (no transfer).
  Akihabara: "electronics, anime and game shops",
  Yanaka: "quiet old streets and small shops",
  Shibuya: "shopping, youth fashion and nightlife",
  Shinjuku: "big shops, food alleys and nightlife",
  Nihonbashi: "the old merchant quarter and long-standing shops",
  Tsukiji: "seafood and a sushi breakfast",
  Roppongi: "art galleries and nightlife",
  Ryogoku: "the sumo district",
  Kuramae: "craft workshops and cafes",
  Shimokitazawa: "second-hand clothes and live music",
  Asakusa: "old-town streets, traditional snacks and crafts",
  Harajuku: "street fashion and sweets",
  Ikebukuro: "shopping and anime shops",
  Kagurazaka: "stone-paved lanes and restaurants",
  Jinbocho: "second-hand bookshops and curry",
  Daiba: "seaside walks and views of the bay",
  Narita: "where the airport is",
};
