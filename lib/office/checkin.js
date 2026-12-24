// The quarterly owner check-in. Each email has the owner's own homes in it
// (letters.js), then one part about the market that is the same for everyone.
//
// The market part always comes with the page each fact was read on. Steve reads
// it and approves it before it can go to everybody.
import { askClaude, claudeReady } from "./mail/claude.js";
import { tables } from "./tables.js";
import { addDays, eastern } from "./times.js";

const MONTH = { 1: "January", 4: "April", 7: "July", 10: "October" };

// The edition being worked on: this quarter's for its first 45 days, then next
// quarter's. It is on the to-do list from the first of the quarter.
export function edition(today = eastern().date) {
  const [y, m] = today.split("-").map(Number);
  const q = Math.floor((m - 1) / 3);
  const start = `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`;
  const use = today <= addDays(start, 45) ? { y, q } : { y: q === 3 ? y + 1 : y, q: (q + 1) % 4 };
  const from = `${use.y}-${String(use.q * 3 + 1).padStart(2, "0")}-01`;
  return { key: `${use.y}-Q${use.q + 1}`, name: `${MONTH[use.q * 3 + 1]} ${use.y}`, from, due: today >= from };
}

// Read and checked on December 22, 2026.
const WRITTEN = {
  "2027-Q1": {
    body: `Here's what's going on in the market.

Rents around Harrisburg were up about 3% from a year ago in November, and rents around York were up close to 5%. Across the country, apartment rents were up about half a percent.

For 2026, as reported on December 20, the median sale price was about $329,000 in Cumberland County, up 1% from 2025. It was about $274,000 in Dauphin County, up 3.5%, and $305,000 in York County, up 5%. The average 30-year mortgage rate was 7.15% on December 17, compared to 6.21% a year earlier. For 2027, Zillow expects rents on houses to go up around 2.8% nationally.

Two new Pennsylvania rental laws started on December 21. Application fees now have to be in line with what it actually costs to process the application. Leases also have to say whether parking is included and what it costs.`,
    sources: [
      { fact: "Harrisburg area rents up 2.9% over the year (Zillow figures, November 2026)", url: "https://picksbyproperty.com/metros/harrisburg-pa/" },
      { fact: "York area rents up 4.7% over the year (Zillow figures, November 2026)", url: "https://picksbyproperty.com/metros/york-pa/" },
      { fact: "National apartment rents up 0.5% over the year", url: "https://www.apartmentlist.com/research/national-rent-data" },
      { fact: "County sale prices for 2026, reported December 20", url: "https://finance.yahoo.com/real-estate/articles/housing-market-looking-midstate-ahead-205311705.html" },
      { fact: "Mortgage rate of 7.15% on December 17, 6.21% a year earlier", url: "https://www.freddiemac.com/pmms" },
      { fact: "Zillow's 2027 forecast: house rents up 2.8%", url: "https://investors.zillowgroup.com/news-and-events/news/news-details/2026/Zillow-predicts-2027-will-be-the-slowest-year-for-home-sales-since-the-housing-bust/default.aspx" },
      { fact: "Application fees (Act 67)", url: "https://www.palegis.us/legislation/bills/2025/hb0558" },
      { fact: "Parking in leases (Act 64)", url: "https://www.palegis.us/legislation/bills/2025/hb0344" },
      { fact: "Both laws started December 21", url: "https://www.fox43.com/article/news/politics/pennsylvania-laws-go-into-effect-dec-21-heres-what-to-know-about-the-changes/521-b18b6092-d76b-4208-b394-79564150746d" },
    ],
  },
};

export async function loadCheckIn(me, today) {
  const e = edition(today);
  const [row] = await tables(me).checkins.list({ quarter: e.key });
  const text = row || WRITTEN[e.key];
  return { ...e, body: text?.body || "", sources: text?.sources || [], approved: Boolean(row?.approved_at), approvedBy: row?.approved_by || null, canWrite: claudeReady() };
}

export async function saveCheckIn(me, { quarter, body, approve }) {
  const { checkins } = tables(me);
  const [had] = await checkins.list({ quarter });
  const at = new Date().toISOString();
  return checkins.put({
    quarter, body, sources: had?.sources || WRITTEN[quarter]?.sources || [], at,
    approved_by: approve ? me.name || me.email : null, approved_at: approve ? at : null,
  }, "quarter");
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { topic: { type: "string", enum: ["rents", "sales", "rules", "outlook"] }, sentence: { type: "string" }, source: { type: "string" } },
        required: ["topic", "sentence", "source"],
      },
    },
  },
  required: ["facts"],
};
const TOPICS = ["rents", "sales", "outlook", "rules"];

// Writes the next one from what is on the web now. A sentence only gets in when
// the page it names really came back from the search.
export async function writeCheckIn(me, today = eastern().date) {
  const e = edition(today);
  const { answer, blocks } = await askClaude({
    system: `You gather facts for a quarterly email from a property manager in Mechanicsburg, Pennsylvania to the owners of the rental homes he manages in Cumberland, Dauphin and York counties.

Search the web for the newest figures and rules. Find 6 to 9 facts across these topics:
- rents: what rents are doing around Harrisburg and York, and nationally
- sales: local home prices, and mortgage rates
- outlook: a published forecast for the year ahead, with who made it
- rules: Pennsylvania landlord rules that changed or are about to. Only laws that have passed, with the date they start.

For each fact write one plain sentence a busy owner would understand, with its number and the month it covers. The email can go out up to two months from now, so name the date or month and never write last week, this month or so far this year. Say only what the page says. No advice, no predictions of your own, no em dashes, and nothing about what the property manager has done or will do. source is the full web address of the page. Leave out anything you can't source or that is more than four months old, unless it is a law.`,
    user: `Today is ${today}. This is for the ${e.name} email.`,
    schema: SCHEMA, timeout: 100_000,
    tools: [{ type: "web_search_20260318", name: "web_search", allowed_callers: ["direct"], max_uses: 8, user_location: { type: "approximate", city: "Mechanicsburg", region: "Pennsylvania", country: "US" } }],
  });
  const seen = new Set(blocks.filter((b) => b.type === "web_search_tool_result" && Array.isArray(b.content)).flatMap((b) => b.content.map((r) => r.url)));
  const facts = (answer?.facts || []).filter((f) => f.sentence && seen.has(f.source));
  if (facts.length < 3) throw new Error("Not enough facts with a source came back.");
  const say = (topic) => facts.filter((f) => f.topic === topic).map((f) => f.sentence.trim().replace(/\s*\u2014\s*/g, ", ")).join(" ");
  await tables(me).checkins.put({
    quarter: e.key, body: ["Here's what's going on in the market.", ...TOPICS.map(say)].filter(Boolean).join("\n\n"),
    sources: facts.map((f) => ({ fact: f.sentence, url: f.source })), at: new Date().toISOString(), approved_by: null, approved_at: null,
  }, "quarter");
}
