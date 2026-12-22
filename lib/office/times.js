// Dates and clock times in Pennsylvania, whatever the server's own clock says.
const ZONE = "America/New_York";
const DAY = 864e5;
export const addDays = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);

const parts = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
export function eastern(at = new Date()) {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

// The moment a Pennsylvania clock reads `hour` on `date`.
export function clock(date, hour) {
  const guess = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  for (const offset of [5, 4]) {
    const at = new Date(guess.getTime() + offset * 36e5);
    const t = eastern(at);
    if (t.date === date && t.hour === hour) return at;
  }
  return new Date(guess.getTime() + 5 * 36e5);
}

// Buildium is checked at 6 in the morning and 6 in the evening. This is the
// most recent of those, so a check that was missed can be spotted and made up.
export function lastCheckTime(now = new Date()) {
  const t = eastern(now);
  if (t.hour >= 18) return clock(t.date, 18);
  if (t.hour >= 6) return clock(t.date, 6);
  return clock(addDays(t.date, -1), 18);
}

const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const nth = (year, month, day, n) => { // nth weekday of a month; n = -1 is the last one
  const days = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(year, month, i + 1))).filter((d) => d.getUTCMonth() === month && d.getUTCDay() === day);
  return days.at(n > 0 ? n - 1 : n).toISOString().slice(0, 10);
};
export function isHoliday(date) {
  const y = Number(date.slice(0, 4));
  return ["01-01", "07-04", "12-24", "12-25"].includes(date.slice(5))
    || [nth(y, 4, 1, -1), nth(y, 8, 1, 1), nth(y, 10, 4, 4)].includes(date); // Memorial Day, Labor Day, Thanksgiving
}

export const slotLabel = (date, hour) =>
  `${new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })} at ${hour % 12 || 12}:00 ${hour < 12 ? "AM" : "PM"}`;

// Hours that are free on the calendar over the next three weeks, starting
// tomorrow. Tuesday to Thursday between 9 and 2 come first; the rest of the
// working week is only for someone who can't make those.
export function openTimes(busy, { now = new Date(), taken = [] } = {}) {
  const blocks = (busy || []).map(([a, b]) => [Date.parse(a), Date.parse(b)]);
  const today = eastern(now).date;
  const first = []; const other = [];
  const days = { first: new Set(), other: new Set() };
  for (let i = 1; i <= 21; i++) {
    const date = addDays(today, i);
    const d = weekday(date);
    if (d === 0 || d === 6 || isHoliday(date)) continue;
    for (let hour = 9; hour < 17; hour++) {
      const from = clock(date, hour).getTime();
      if (blocks.some(([a, b]) => a < from + 36e5 && b > from)) continue;
      const label = slotLabel(date, hour);
      if (taken.includes(label)) continue;
      const best = d >= 2 && d <= 4 && hour < 14;
      const list = best ? "first" : "other";
      if (!days[list].has(date) && days[list].size >= 5) continue;
      days[list].add(date);
      (best ? first : other).push(label);
    }
  }
  return { first, other };
}
