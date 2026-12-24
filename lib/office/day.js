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
// Repairs that show every day, on top of the five.
export const everyDay = (r) => r.urgent || (r.age <= 7 && !r.assigned);
// The name a finished one is saved under. Buildium's list drops it at the next
// check, so this is what still says whether it took one of the five.
export const finishedTitle = (r) => `Finished${r.urgent ? ", high priority" : everyDay(r) ? ", new" : ""}: ${r.title}`;
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const short = (d) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }) : "");
const dayOf = (at) => eastern(new Date(at)).date;
export const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const since = (days) => (days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);

// January 31, or the Monday after when that is a weekend.
function dueSoon(year, today) {
  const at = new Date(Date.UTC(year + 1, 0, 31));
  while ([0, 6].includes(at.getUTCDay())) at.setUTCDate(at.getUTCDate() + 1);
  const due = at.toISOString().slice(0, 10);
  const days = between(today, due);
  return days >= 0 && days <= 120 ? `1099s are due ${short(due)}` : "";
}

// `lists.finished` holds repairs marked finished here that Buildium's copy still
// has open. `me` is the name this person's own check-offs and emails carry.
export function buildDay({ today = eastern().date, me, lists, leases, mail, tasks = [], chats, alerts, checkin, notices = [], marks = [], log = [], more = {} }) {
  const marked = new Map(marks.map((m) => [m.key, m]));
  const mailed = new Map();
  for (const e of log) if (e.action === "email" && !mailed.has(`${e.kind}:${e.ref}`)) mailed.set(`${e.kind}:${e.ref}`, e);
  const off = new Set(log.filter((e) => e.action === "done").map((e) => `${e.kind}:${e.ref}`));

  const putAway = new Set(); // put off, and still open when the day comes
  const who = (name) => (!name || !me || name === me ? "You" : name);

  // Hidden, or shown with a word about what already happened.
  const place = (item) => {
    const m = marked.get(item.key);
    // Putting something off doesn't outlast its due date.
    const dueNow = m?.state === "later" && item.due && item.due <= today && dayOf(m.at) < item.due;
    const sent = mailed.get(item.key);
    const wrote = sent && (!m || Date.parse(sent.at) > Date.parse(m.at)); // the email is the newest thing that happened
    if (m && !dueNow && (!m.until || m.until > today)) { if (m.state === "later" && !wrote) putAway.add(item.key); return null; }
    if (sent && between(dayOf(sent.at), today) < COMES_BACK) return null;
    const last = wrote ? `${who(sent.by)} emailed them on ${short(dayOf(sent.at))}`
      : m?.state === "done" ? `${who(m.by_name)} checked this off on ${short(dayOf(m.at))}, but it's still open in Buildium` : null;
    // `brief` is the second line where the date or amount already stands beside it.
    return { ...item, last, sub: [item.sub, last].filter(Boolean).join(". "), brief: [item.brief ?? item.sub, last].filter(Boolean).join(". ") };
  };
  const keep = (items) => items.map(place).filter(Boolean);
  // A finished repair is saved as closed:, and it's the same repair.
  const same = (key) => key.replace(/^closed:/, "repair:");
  // The day's few are used up by what was finished out of the long part. Lines
  // that always show never took one of those places.
  const finishedToday = (prefix, always) => new Set([
    ...marks.filter((m) => m.state === "done" && dayOf(m.at) === today).map((m) => same(m.key)),
    ...[...mailed].filter(([, e]) => dayOf(e.at) === today).map(([k]) => k),
  ].filter((k) => k.startsWith(prefix) && !always.includes(k))).size;

  const first = [...notices.map((x) => ({ ...x, late: true }))];
  const groups = [];
  const add = (k, label, items, rest = [], extra = {}) => {
    const limit = DAY_LIMIT[k] ?? 0;
    const room = Math.max(0, limit - (extra.prefixes || []).reduce((s, p) => s + finishedToday(p, extra.always || []), 0)) + (more[k] || 0);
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
  // Handled email is deleted after a month, and a task from it can still be open.
  const from = (t) => t.mail_id && (!mail || mail.some((m) => m.id === t.mail_id));
  const jobs = keep(tasks.filter((t) => !t.done_at).map((t) => ({
    key: `task:${t.id}`, title: t.title, task: t, late: Boolean(t.due && t.due < today),
    sub: [t.due && (t.due < today ? `Was due ${short(t.due)}` : t.due === today ? "Due today" : `Due ${short(t.due)}`), t.mail_from && `From ${t.mail_from}'s email`].filter(Boolean).join(". "),
    brief: t.mail_from ? `From ${t.mail_from}'s email` : "",
    open: from(t) ? ["email", null, t.mail_id] : null, act: from(t) ? "See email" : "", due: t.due,
  }))).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  // Due by today, or out of an urgent email, even one that's been answered.
  const rush = (t) => (t.due && t.due <= today) || (t.task.mail_id && pressing((mail || []).find((m) => m.id === t.task.mail_id)));
  first.push(...jobs.filter(rush).map((t) => ({ ...t, late: true })));
  add("tasks", "Tasks", jobs.filter((t) => !rush(t)));

  // ── The app ──
  first.push(...keep((alerts || []).filter((a) => a.kind === "report").map((a) => ({ key: `alert:${a.id}`, title: a.title, sub: a.sub, open: ["messages", null, `alert:${a.id}`], act: "See alert" }))));
  add("messages", "Messages in the app", keep([
    ...(chats || []).filter((c) => c.waiting).map((c) => ({
      key: `chat:${c.id}:${c.at}`, title: `Answer ${c.title}`, sub: `"${c.preview.length > 110 ? `${c.preview.slice(0, 107)}...` : c.preview}" ${since(between(dayOf(c.at), today))}`,
      open: ["messages", null, c.id], act: "Read message",
    })),
    ...(alerts || []).filter((a) => a.kind === "failed" || a.kind === "unmatched").map((a) => ({ key: `alert:${a.id}`, title: a.title, sub: a.sub, open: ["messages", null, `alert:${a.id}`], act: "See alert" })),
  ]), [], { to: ["messages"] });

  // ── Lease renewals ──
  if (leases) {
    const keyOf = (r) => `renewal:${r.id}-${r.ends || "open"}`;
    // The letter opens right here when there's an end date and somewhere to send it.
    const line = (r, title, sub, filter, brief) => {
      const write = r.ends && r.email && ["needs", "waiting"].includes(r.group);
      return {
        key: keyOf(r), title, sub, brief, open: ["renewals", filter, r.id], days: r.daysLeft, r,
        ...(write ? { write: "renewal" } : {}), act: !write ? "See lease" : r.group === "needs" ? "Write offer" : "Follow up",
      };
    };
    const ends = (r) => (!r.ends ? "has no end date" : r.daysLeft < 0 ? `ended ${short(r.ends)}` : r.daysLeft === 0 ? "ends today" : `ends ${short(r.ends)}, in ${n(r.daysLeft, "day")}`);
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
    ], { to: ["renewals"], prefixes: ["renewal:"], always: [
      // Once the offer is out the lease is waiting, and once it's renewed it has a new end date.
      ...leases.filter((r) => ["review", "accepted"].includes(r.group) || (r.daysLeft <= 60 && (r.group === "needs" || (r.group === "waiting" && r.offerSent === today)))).map(keyOf),
      ...marks.filter((m) => /^(Review|Finish) .*'s renewal$/.test(m.title)).map((m) => m.key),
    ] });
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
    const fresh = (x) => !now(x) && everyDay(x.r);
    add("repairs", "Repairs", all.filter(fresh).sort((a, b) => a.r.age - b.r.age), all.filter((x) => !now(x) && !fresh(x)), { to: ["repairs"], prefixes: ["repair:"], always: [...[...lists.repairs, ...(lists.finished || [])].filter(everyDay).map((r) => `repair:${r.id}`), ...marks.filter((m) => m.key.startsWith("closed:") && m.title?.startsWith("Finished, ")).map((m) => same(m.key))], note: "New and high priority first, then oldest" });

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
    const fromSomeone = (t) => t.contact && t.idle <= 7;
    add("loose", "Loose ends", keep(lists.todos.filter(fromSomeone).map((t) => ({ key: `todo:${t.id}`, title: t.title, sub: `Message from someone, ${since(t.idle)}. ${t.place}`, brief: `Message from someone. ${t.place}`, r: t, open: ["loose", "todos", t.id], act: "See to-do" }))), keep([
      ...lists.todos.filter((t) => !fromSomeone(t)).map((t) => ({ key: `todo:${t.id}`, title: t.title, sub: `To-do in Buildium${t.place ? ` for ${t.place}` : ""}, last touched ${since(t.idle)}`, brief: `To-do in Buildium${t.place ? ` for ${t.place}` : ""}`, r: t, open: ["loose", "todos", t.id], act: "See to-do" })),
      ...lists.bills.filter((b) => b.late > 365).map((b) => ({ key: `bill:${b.id}`, title: `Clear up an old ${b.vendor} bill`, sub: `$${b.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}, due ${b.due.slice(0, 4)}${b.memo ? `, for ${b.memo}` : ""}. It may just need to be closed`, brief: `Due ${b.due.slice(0, 4)}${b.memo ? `, for ${b.memo}` : ""}. It may just need to be closed`, r: b, open: ["loose", "bills", b.id], act: "See bill" })),
    ]), { to: ["loose"], prefixes: ["todo:", "bill:"], always: lists.todos.filter(fromSomeone).map((t) => `todo:${t.id}`), note: "New messages first, then oldest" });
  }

  // ── Quarterly owner emails ──
  if (checkin?.due && checkin.left > 0) {
    add("owners", "Owner check-ins", keep([{
      key: `owners:${checkin.key}`, title: `Send the ${checkin.name} check-in to ${n(checkin.left, "owner")}`,
      sub: `${checkin.approved ? "They're written and ready" : "Read the market part first. It's the same in every email"}${checkin.noEmail ? `. ${n(checkin.noEmail, "owner")} ${checkin.noEmail === 1 ? "has" : "have"} no email in Buildium` : ""}`, open: ["owners"], act: "See check-ins",
    }]), [], { to: ["owners"] });
  }

  if (first.length) groups.unshift({ k: "first", label: "Do these first", items: first, left: 0 });
  const now = (at) => at && dayOf(at) === today;
  const replaced = (m) => Boolean(m.thread_id) && mail.some((x) => x.thread_id === m.thread_id && x.mailbox === m.mailbox && x.received_at > m.received_at);
  const done = [
    // Checked off and then marked finished is one repair, and it can't be put back.
    ...marks.filter((m) => m.state === "done" && now(m.at) && !(marked.get(m.key.replace(/^repair:/, "closed:"))?.at > m.at)).map((m) => ({ key: m.key, title: m.title || "Something", by: m.by_name, undo: !m.key.startsWith("closed:") })),
    ...tasks.filter((t) => now(t.done_at)).map((t) => ({ key: `task:${t.id}`, title: t.title, undo: true })),
    ...(mail || []).filter((m) => m.status === "sent" && now(m.handled_at)).map((m) => ({ key: `mail:${m.id}`, title: `Answered ${m.from_name || m.from_email}` })),
    // Junk, and email a newer one took the place of, wasn't checked off by anybody.
    ...(mail || []).filter((m) => m.status === "done" && (m.reply || !QUIET.has(m.category)) && now(m.handled_at) && !replaced(m)).map((m) => ({ key: `mail:${m.id}`, title: `${m.from_name || m.from_email}, no reply needed`, undo: true })),
  ];
  // Emails sent today, unless the same thing is in there already. Owner check-ins
  // go out by the dozen, so those are one line.
  const did = new Set(done.map((x) => same(x.key)));
  const written = [...mailed].filter(([k, e]) => now(e.at) && !did.has(k)).map(([, e]) => e);
  const known = { renewal: leases, repair: [...(lists?.repairs || []), ...(lists?.finished || [])], contractor: lists?.contractors };
  for (const e of written.filter((x) => x.kind !== "owner")) {
    const r = (known[e.kind] || []).find((x) => String(e.ref) === String(x.id) || String(e.ref).startsWith(`${x.id}-`));
    const to = r?.who || r?.name || { renewal: "a tenant", contractor: "a contractor" }[e.kind] || "a resident";
    done.push({ key: `sent:${e.kind}:${e.ref}`, title: `Emailed ${to}${e.kind === "repair" && r ? ` about "${r.title}"` : ""}`, by: e.by });
  }
  const owners = written.filter((x) => x.kind === "owner").length;
  if (owners) done.push({ key: "sent:owners", title: `Emailed ${n(owners, "owner")} the check-in` });
  // What's been dealt with since doesn't come back, so it isn't put off any more.
  // While its list is still loading there's no telling, so it stays.
  const loaded = { mail, task: mail, chat: chats, alert: alerts, renewal: leases, repair: lists, contractor: lists, todo: lists, bill: lists, owners: checkin };
  const putOff = marks.filter((m) => m.state === "later" && m.until > today && (putAway.has(m.key) || !loaded[m.key.split(":")[0]])).sort((a, b) => a.until.localeCompare(b.until))
    .map((m) => ({ key: m.key, title: m.title || "Something", sub: `back ${short(m.until)}`, later: true, undo: true }));
  return { groups, done, putOff, count: groups.reduce((s, g) => s + g.items.length, 0) };
}

// How long a checked-off line stays away. Email, chats, alerts and tasks are
// finished for good; anything read from Buildium comes back if it's still open.
export const doneUntil = (key, today = eastern().date) =>
  (/^(repair|renewal|contractor|todo|bill):/.test(key) ? addDays(today, COMES_BACK) : null);
export const KEY = /^(closed|repair|renewal|contractor|todo|bill|chat|alert|mail|task|owners):[\w:.+-]{1,120}$/;
