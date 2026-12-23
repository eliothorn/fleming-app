// The daily to-do list: everything waiting on Steve, from every source, in one
// place. A plain function of what has been loaded, so it can be tested.
//
// Nothing is left out quietly. The short lists show every line. The long ones,
// repairs above all, give a few a day, oldest first, and say how many are left.
// A line that is checked off while Buildium still shows it open comes back a
// week later and says so.
import { addDays, eastern } from "./times.js";

const DAY_LIMIT = { renewals: 3, repairs: 5, contractors: 3, loose: 3 };
const COMES_BACK = 7;
const QUIET = new Set(["spam_or_phishing", "no_reply_needed"]);
export const askFor = (v) => (v.needsW9 ? (v.needsInsurance ? "Ask for both" : "Ask for W-9") : "Ask for insurance");
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const short = (d) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const dayOf = (at) => eastern(new Date(at)).date;
const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const since = (days) => (days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);

// January 31, or the Monday after when that is a weekend.
function dueSoon(year, today) {
  const at = new Date(Date.UTC(year + 1, 0, 31));
  while ([0, 6].includes(at.getUTCDay())) at.setUTCDate(at.getUTCDate() + 1);
  const due = at.toISOString().slice(0, 10);
  const days = between(today, due);
  return days >= 0 && days <= 120 ? `1099s are due ${short(due)}` : "";
}

export function buildDay({ today = eastern().date, lists, leases, mail, tasks = [], chats, alerts, checkin, notices = [], marks = [], log = [], more = {} }) {
  const marked = new Map(marks.map((m) => [m.key, m]));
  const mailed = new Map();
  for (const e of log) if (e.action === "email" && !mailed.has(`${e.kind}:${e.ref}`)) mailed.set(`${e.kind}:${e.ref}`, dayOf(e.at));
  const off = new Set(log.filter((e) => e.action === "done").map((e) => `${e.kind}:${e.ref}`));

  // Hidden, or shown with a word about what already happened.
  const place = (item) => {
    const m = marked.get(item.key);
    // Putting something off doesn't outlast its due date.
    const dueNow = m?.state === "later" && item.due && item.due <= today && dayOf(m.at) < item.due;
    if (m && !dueNow && (!m.until || m.until > today)) return null;
    const sent = mailed.get(item.key);
    if (sent && between(sent, today) < COMES_BACK) return null;
    const last = m && (!sent || dayOf(m.at) >= sent) ? (m.state === "done" ? `You checked this off on ${short(dayOf(m.at))}, but it's still open in Buildium` : null)
      : sent ? `You emailed them on ${short(sent)}` : null;
    // `brief` is the second line where the date or amount already stands beside it.
    return { ...item, last, sub: [item.sub, last].filter(Boolean).join(". "), brief: [item.brief ?? item.sub, last].filter(Boolean).join(". ") };
  };
  const keep = (items) => items.map(place).filter(Boolean);
  const finishedToday = (prefix) => new Set([
    ...marks.filter((m) => m.state === "done" && m.key.startsWith(prefix) && dayOf(m.at) === today).map((m) => m.key),
    ...[...mailed].filter(([k, d]) => k.startsWith(prefix) && d === today).map(([k]) => k),
  ]).size;

  const first = [...notices.map((x) => ({ ...x, late: true }))];
  const groups = [];
  const add = (k, label, items, rest = [], extra = {}) => {
    const limit = DAY_LIMIT[k] ?? 0;
    const room = Math.max(0, limit - (extra.prefixes || []).reduce((s, p) => s + finishedToday(p), 0)) + (more[k] || 0);
    const shown = [...items, ...rest.slice(0, room)];
    const left = rest.length - Math.min(room, rest.length);
    if (shown.length || left) groups.push({ k, label, items: shown, left, ...extra });
  };

  // ── Email ──
  const open = (mail || []).filter((m) => ["waiting", "ready"].includes(m.status));
  const letters = keep(open.map((m) => ({
    key: `mail:${m.id}`, title: `${m.category === "meeting" ? "Set a time with" : "Answer"} ${m.from_name || m.from_email}`,
    sub: m.summary || m.subject, tag: m.decide ? "Your decision" : m.category === "meeting" ? "Wants to meet" : "",
    open: ["email", null, m.id], act: m.status === "ready" ? "Read reply" : "See email", mail: m,
  })));
  const pressing = (m) => Boolean(m) && (m.urgency === "urgent" || m.category === "emergency");
  const hot = (x) => pressing(x.mail);
  first.push(...letters.filter(hot).map((x) => ({ ...x, late: true })));
  add("email", "Emails to answer", letters.filter((x) => !hot(x)), [], { to: ["email"] });

  // ── Tasks from email, and ones typed in ──
  const jobs = keep(tasks.filter((t) => !t.done_at).map((t) => ({
    key: `task:${t.id}`, title: t.title, task: t, late: Boolean(t.due && t.due < today),
    sub: [t.due && (t.due < today ? `Was due ${short(t.due)}` : t.due === today ? "Due today" : `Due ${short(t.due)}`), t.mail_from && `From ${t.mail_from}'s email`].filter(Boolean).join(". "),
    brief: t.mail_from ? `From ${t.mail_from}'s email` : "",
    open: t.mail_id ? ["email", null, t.mail_id] : null, act: t.mail_id ? "See email" : "", due: t.due,
  }))).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  // Due by today, or out of an urgent email, even one that's been answered.
  const rush = (t) => (t.due && t.due <= today) || (t.task.mail_id && pressing((mail || []).find((m) => m.id === t.task.mail_id)));
  first.push(...jobs.filter(rush).map((t) => ({ ...t, late: true })));
  add("tasks", "Tasks", jobs.filter((t) => !rush(t)));

  // ── The app ──
  first.push(...keep((alerts || []).filter((a) => a.kind === "report").map((a) => ({ key: `alert:${a.id}`, title: a.title, sub: a.sub, open: ["messages"], act: "See alert" }))));
  add("messages", "Messages in the app", keep([
    ...(chats || []).filter((c) => c.waiting).map((c) => ({
      key: `chat:${c.id}:${c.at}`, title: `Answer ${c.title}`, sub: `"${c.preview.length > 110 ? `${c.preview.slice(0, 107)}...` : c.preview}" ${since(between(dayOf(c.at), today))}`,
      open: ["messages", null, c.id], act: "Read message",
    })),
    ...(alerts || []).filter((a) => a.kind === "failed" || a.kind === "unmatched").map((a) => ({ key: `alert:${a.id}`, title: a.title, sub: a.sub, open: ["messages"], act: "See alert" })),
  ]), [], { to: ["messages"] });

  // ── Lease renewals ──
  if (leases) {
    // The letter opens right here when there's an end date and somewhere to send it.
    const line = (r, title, sub, filter, brief) => {
      const write = r.ends && r.email && ["needs", "waiting"].includes(r.group);
      return {
        key: `renewal:${r.id}-${r.ends || "open"}`, title, sub, brief, open: ["renewals", filter, r.id], days: r.daysLeft, r,
        ...(write ? { write: "renewal" } : {}), act: !write ? "See lease" : r.group === "needs" ? "Write offer" : "Follow up",
      };
    };
    const ends = (r) => (r.daysLeft < 0 ? `ended ${short(r.ends)}` : r.daysLeft === 0 ? "ends today" : `ends ${short(r.ends)}, in ${n(r.daysLeft, "day")}`);
    const g = (k) => leases.filter((r) => r.group === k);
    const already = (r) => (r.offerSent ? `. The office already emailed an offer on ${short(r.offerSent)}` : "");
    const soon = (r) => (r.daysLeft < 0 ? `${n(-r.daysLeft, "day")} ago` : r.daysLeft === 0 ? "today" : `in ${n(r.daysLeft, "day")}`);
    const needs = keep(g("needs").map((r) => line(r, `Send ${r.who} a renewal offer`, `${r.place} ${ends(r)}${already(r)}`, "needs", `${r.place}, ${soon(r)}${already(r)}`)));
    first.push(...needs.filter((x) => x.days <= 30).map((x) => ({ ...x, late: true })));
    add("renewals", "Lease renewals", [
      ...needs.filter((x) => x.days > 30 && x.days <= 60),
      ...keep(g("review").map((r) => line(r, `Review ${r.who}'s renewal`, `${r.place}. Buildium is waiting on the office`, "look"))),
      ...keep(g("accepted").map((r) => line(r, `Finish ${r.who}'s renewal`, `${r.place}. They said yes, but the lease still has its old end date`, "look"))),
    ], [
      ...keep(g("waiting").filter((r) => !r.offerSent || between(r.offerSent, today) >= 14).map((r) => line(r, `Follow up with ${r.who}`, `${r.place}. No answer to the renewal offer${r.offerSent ? ` sent ${short(r.offerSent)}` : ""}`, "waiting"))),
      ...needs.filter((x) => x.days > 60),
      ...keep(g("declined").map((r) => line(r, `Plan for ${r.who} leaving`, `${r.place}. They turned down the offer, and the lease ${ends(r)}`, "look"))),
      ...keep(g("check").map((r) => line(r, `Check ${r.who}'s renewal status`, `${r.place}. Buildium shows an open offer, but it looks renewed`, "look"))),
    ], { to: ["renewals"], prefixes: ["renewal:"] });
  }

  if (lists) {
    // ── Repairs ──
    const fix = (r) => ({
      key: `repair:${r.id}`, title: r.title, tag: r.urgent ? "High priority" : "", open: ["repairs", null, r.id], act: "See repair", r,
      sub: `${r.place || "No address"}. Reported ${since(r.age)}${r.idle < r.age ? `, last update ${since(r.idle)}` : ""}${r.contractor ? `. ${r.contractor} has it` : r.assigned ? "" : ". Nobody is assigned"}`,
      brief: `${r.place || "No address"}${r.contractor ? `. ${r.contractor} has it` : r.assigned ? "" : ". Nobody is assigned"}`,
    });
    const all = keep(lists.repairs.map(fix));
    const now = (x) => x.r.urgent && x.r.age <= 7;
    first.push(...all.filter(now).map((x) => ({ ...x, late: true })));
    const fresh = (x) => !now(x) && (x.r.urgent || (x.r.age <= 7 && !x.r.assigned));
    add("repairs", "Repairs", all.filter(fresh).sort((a, b) => a.r.age - b.r.age), all.filter((x) => !now(x) && !fresh(x)), { to: ["repairs"], prefixes: ["repair:"], note: "New and high priority first, then oldest" });

    // ── Paperwork ──
    const papers = lists.contractors.filter((v) => !off.has(`contractor:${v.id}-${lists.taxYear}`)).map((v) => ({
      key: `contractor:${v.id}-${lists.taxYear}`, title: `Ask ${v.name} for ${v.needsW9 ? (v.needsInsurance ? "a W-9 and insurance" : "a W-9") : "an insurance certificate"}`,
      sub: `Paid $${v.paid.toLocaleString("en-US")} in ${lists.taxYear}${v.email ? "" : v.phone ? ". No email in Buildium, so it's a phone call" : ". No email or phone in Buildium"}`,
      brief: v.email ? `Paid in ${lists.taxYear}` : v.phone ? "No email in Buildium, so it's a phone call" : "No email or phone in Buildium",
      open: ["contractors", v.needsW9 ? "w9" : "insurance", v.id], r: v,
      ...(v.email ? { write: "contractor" } : {}), act: v.email ? askFor(v) : "See contractor",
    }));
    add("contractors", "W-9s and insurance", [], keep(papers), { to: ["contractors"], prefixes: ["contractor:"], note: dueSoon(lists.taxYear, today) });

    // ── Loose ends ──
    add("loose", "Loose ends", keep(lists.todos.filter((t) => t.contact && t.idle <= 7).map((t) => ({ key: `todo:${t.id}`, title: t.title, sub: `Message from someone, ${since(t.idle)}. ${t.place}`, brief: `Message from someone. ${t.place}`, r: t, open: ["loose", "todos", t.id], act: "See to-do" }))), keep([
      ...lists.todos.filter((t) => !(t.contact && t.idle <= 7)).map((t) => ({ key: `todo:${t.id}`, title: t.title, sub: `To-do in Buildium${t.place ? ` for ${t.place}` : ""}, last touched ${since(t.idle)}`, brief: `To-do in Buildium${t.place ? ` for ${t.place}` : ""}`, r: t, open: ["loose", "todos", t.id], act: "See to-do" })),
      ...lists.bills.filter((b) => b.late > 365).map((b) => ({ key: `bill:${b.id}`, title: `Clear up an old ${b.vendor} bill`, sub: `$${b.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}, due ${b.due.slice(0, 4)}${b.memo ? `, for ${b.memo}` : ""}. It may just need to be closed`, brief: `Due ${b.due.slice(0, 4)}${b.memo ? `, for ${b.memo}` : ""}. It may just need to be closed`, r: b, open: ["loose", "bills", b.id], act: "See bill" })),
    ]), { to: ["loose"], prefixes: ["todo:", "bill:"], note: "New messages first, then oldest" });
  }

  // ── Quarterly owner emails ──
  if (checkin?.due && checkin.left > 0) {
    add("owners", "Owner check-ins", keep([{
      key: `owners:${checkin.key}`, title: `Send the ${checkin.name} check-in to ${n(checkin.left, "owner")}`,
      sub: checkin.approved ? "They're written and ready" : "Read the market part first. It's the same in every email", open: ["owners"], act: "See check-ins",
    }]), [], { to: ["owners"] });
  }

  if (first.length) groups.unshift({ k: "first", label: "Do these first", items: first, left: 0 });
  const now = (at) => at && dayOf(at) === today;
  const replaced = (m) => Boolean(m.thread_id) && mail.some((x) => x.thread_id === m.thread_id && x.mailbox === m.mailbox && x.received_at > m.received_at);
  const done = [
    ...marks.filter((m) => m.state === "done" && now(m.at)).map((m) => ({ key: m.key, title: m.title || "Something", by: m.by_name, undo: !m.key.startsWith("closed:") })),
    ...tasks.filter((t) => now(t.done_at)).map((t) => ({ key: `task:${t.id}`, title: t.title, undo: true })),
    ...(mail || []).filter((m) => m.status === "sent" && now(m.handled_at)).map((m) => ({ key: `mail:${m.id}`, title: `Answered ${m.from_name || m.from_email}` })),
    // Junk, and email a newer one took the place of, wasn't checked off by anybody.
    ...(mail || []).filter((m) => m.status === "done" && (m.reply || !QUIET.has(m.category)) && now(m.handled_at) && !replaced(m)).map((m) => ({ key: `mail:${m.id}`, title: `${m.from_name || m.from_email}, no reply needed`, undo: true })),
  ];
  const putOff = marks.filter((m) => m.state === "later" && m.until > today).sort((a, b) => a.until.localeCompare(b.until))
    .map((m) => ({ key: m.key, title: m.title || "Something", sub: `back ${short(m.until)}`, later: true, undo: true }));
  return { groups, done, putOff, count: groups.reduce((s, g) => s + g.items.length, 0) };
}

// How long a checked-off line stays away. Email, chats, alerts and tasks are
// finished for good; anything read from Buildium comes back if it's still open.
export const doneUntil = (key, today = eastern().date) =>
  (/^(repair|renewal|contractor|todo|bill):/.test(key) ? addDays(today, COMES_BACK) : null);
export const KEY = /^(closed|repair|renewal|contractor|todo|bill|chat|alert|mail|task|owners):[\w:.+-]{1,120}$/;
