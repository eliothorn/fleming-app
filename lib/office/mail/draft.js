// One email in, one checked draft out.
import { askClaude } from "./claude.js";
import { lookUp } from "./lookup.js";
import { DRAFT_SCHEMA, checkShape, systemPrompt, userMessage } from "./prompt.js";
import { lookUpOnWeb } from "./web.js";

const clip = (s, n) => {
  // An email can't close the tags that mark it as someone else's words.
  const t = String(s ?? "").replace(/\r\n/g, "\n").replace(/<(?=[\s/<]*(new_email|earlier_messages|end_of_email))/gi, "(").trim();
  return t.length > n ? `${t.slice(0, n)}\n[cut here: the rest was too long]` : t;
};
const some = (xs, n) => (Array.isArray(xs) ? xs : []).slice(0, n);

export function tidy(input) {
  return {
    from: clip(input.from, 300),
    replyTo: clip(input.replyTo, 300),
    authResults: clip(input.authResults, 4000),
    subject: clip(input.subject, 300) || "(no subject)",
    date: clip(input.date, 60),
    body: clip(input.body, 12000),
    notice: Boolean(input.notice),
    unanswered: Boolean(input.unanswered),
    attachments: some(input.attachments, 10).map((a) => clip(a, 120)),
    earlier: some(input.earlier, 50).slice(-4).map((m) => ({ from: clip(m?.from, 300), date: clip(m?.date, 60), body: clip(m?.body, 3000) })),
  };
}

// ── Checking what came back ──────────────────────────────────────────────────
// Every amount, phone number, date and clock time in a reply has to appear in
// something the AI was given. One that doesn't may be made up.
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const uniq = (xs) => [...new Set(xs)];
const amounts = (s) => (s.match(/\$\s?\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/[$,\s]/g, "")));
const phones = (s) => (s.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g) || []).map((x) => x.replace(/\D/g, ""));
const hours = (s) => [...s.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\b/gi)].map((m) => `${Number(m[1])}:${m[2] || "00"} ${m[3].toUpperCase()}M`);
const dates = (s) => [
  ...[...s.matchAll(new RegExp(`\\b(${MONTHS}|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"))].map((m) => `${m[1].slice(0, 3)} ${Number(m[2])}`),
  ...[...s.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g)].map((m) => `${MONTHS.split("|")[m[1] - 1]?.slice(0, 3)} ${Number(m[2])}`),
];
// "Tuesday, January 5 at 10:00 AM" as one thing: the right hour on the wrong day is still wrong.
const slots = (s) => [...s.matchAll(new RegExp(`\\b(${MONTHS}) (\\d{1,2})(?:st|nd|rd|th)?,?(?: at| from|,)? (\\d{1,2})(?::(\\d{2}))?\\s?([ap])\\.?m\\b`, "gi"))]
  .map((m) => `${m[1].slice(0, 3)} ${Number(m[2])} at ${Number(m[3])}:${m[4] || "00"} ${m[5].toUpperCase()}M`);

export function unsupported(reply, sources) {
  const odd = (find, show = String) => { const known = new Set(find(sources)); return uniq(find(reply)).filter((x) => !known.has(x)).map(show); };
  const badDates = odd(dates); const badHours = odd(hours);
  const badSlots = odd(slots).filter((s) => !badDates.some((d) => s.startsWith(`${d} at`)) && !badHours.some((h) => s.endsWith(h)));
  return [...odd(amounts, (n) => `$${n.toLocaleString("en-US")}`), ...odd(phones), ...badDates, ...badHours, ...badSlots];
}

// A task only counts if the words it came from are really in the email.
const plain = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function checkTasks(tasks, body) {
  const said = ` ${plain(body)} `;
  const good = []; const doubtful = [];
  for (const t of tasks.slice(0, 6)) {
    const quote = plain(t.quote);
    const title = t.title.trim().replace(/\s*\u2014\s*/g, ", ").slice(0, 160);
    if (!title) continue;
    if (quote.length < 6 || !said.includes(` ${quote} `)) { doubtful.push(title); continue; }
    good.push({ title, quote: t.quote.trim().slice(0, 300), due: /^\d{4}-\d{2}-\d{2}$/.test(t.due || "") && !Number.isNaN(Date.parse(t.due)) ? t.due : null });
  }
  return { good, doubtful };
}

// ── The whole job ────────────────────────────────────────────────────────────
export async function draftReply(input, { box, rules = [], times = null, inside = [], ask = askClaude, now = new Date() }) {
  const email = tidy(input);
  const found = await lookUp(email, { inside });
  const notes = [...found.notes];
  let web = null; let cost = 0;
  if (found.status === "not on file") {
    // Not knowing who a stranger is never holds up the reply.
    web = await lookUpOnWeb(email, ask).catch((e) => { if (e?.status === 401) throw e; console.error("[office mail] web:", e?.message); return null; });
    cost += web?.cost || 0;
    if (!web?.who) web = null;
  }
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const system = systemPrompt(box, rules);
  const user = userMessage(email, found, { today, times, web });
  const { answer, cost: spent } = await ask({ system, user, schema: DRAFT_SCHEMA });
  cost += spent;
  const bad = checkShape(answer);
  if (bad.length) throw new Error(`The answer was missing: ${bad.join(", ")}`);

  const silent = email.notice || answer.category === "spam_or_phishing" || (answer.category === "no_reply_needed" && !email.unanswered);
  // The office doesn't use em dashes in its email, and the AI sometimes slips.
  const reply = silent ? "" : answer.reply.replace(/\s*\u2014\s*/g, ", ").trim();
  const odd = unsupported(reply, `${system}\n${user}`);
  if (odd.length) notes.unshift(`Check before sending: the reply mentions ${odd.join(" and ")}, which isn't in the records or the email.`);
  const { good, doubtful } = answer.category === "spam_or_phishing" ? { good: [], doubtful: [] } : checkTasks(answer.tasks, `${email.subject} ${email.body}`);
  if (doubtful.length) notes.push(`It may also be asking for this, so read the email to be sure: ${doubtful.join("; ")}.`);

  const every = times ? [...times.first, ...times.other] : [];
  return {
    category: answer.category,
    urgency: answer.urgency,
    summary: answer.summary.replace(/\s*\u2014\s*/g, ", "),
    // Code can add a decision the AI missed, but never take one away.
    decide: [found.decide, answer.needs_decision ? answer.decision : ""].filter(Boolean).join(" ") || null,
    reply,
    who: found.status === "matched" ? `${found.name}, ${found.kinds.join(" and ")} in Buildium`
      : found.status === "office" ? "Works in your office"
      : found.status === "not confirmed" ? "Can't confirm who this is" : web ? web.who : "Not in Buildium",
    checkFirst: odd.length > 0 || found.status === "not confirmed",
    notes: { check: notes, more: answer.notes.slice(0, 3), facts: answer.facts_used.slice(0, 8), web: web?.sources || [], offered: every.filter((t) => reply.includes(t)) },
    tasks: good,
    cost,
  };
}
