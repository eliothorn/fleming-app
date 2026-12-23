// Matching for the dashboard's search box, forgiving about how an address or a
// phone number gets typed. "walnut 214" finds "214 Walnut St, Unit 2A", and so
// does "214 Walnut Street #2a".
const SAME = [
  ["street", "st"], ["avenue", "ave", "av"], ["road", "rd"], ["drive", "dr"], ["lane", "ln"], ["court", "ct"], ["boulevard", "blvd"], ["place", "pl"],
  ["circle", "cir"], ["terrace", "ter"], ["highway", "hwy"], ["north", "n"], ["south", "s"], ["east", "e"], ["west", "w"], ["unit", "apt", "apartment", "suite", "ste"],
];
const SPELLED = new Map(SAME.flatMap((set) => set.map((w) => [w, set])));
const SKIP = new Set(["unit", "apt", "apartment", "suite", "ste", "no", "number", "and"]);

const split = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
export const words = (text) => split(text).filter((w) => !SKIP.has(w));

// Everything a row can be found by, with every way of writing each word, so a
// word that's half typed still finds it. Phone numbers go in without dashes too.
export function haystack(parts) {
  const flat = parts.flat(3).filter(Boolean).map(String);
  const digits = flat.filter((x) => /^[\d\s()+.-]{7,}$/.test(x)).map((x) => x.replace(/\D/g, ""));
  return ` ${[...flat.flatMap(split).flatMap((w) => SPELLED.get(w) || [w]), ...digits].join(" ")}`;
}

// Every word has to start a word in the row, in any order.
export const matches = (hay, find) => find.length > 0 && find.every((w) => hay.includes(` ${w}`));
