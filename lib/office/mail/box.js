// What the Gmail script may ask for. It proves which mailbox it is with a key,
// and it can only see and change that mailbox's own mail.
//
// The text of an email is never written to the server's logs.
import { createHash, randomBytes } from "node:crypto";
import { addEntry } from "../log.js";
import { officeTables } from "../tables.js";
import { openTimes } from "../times.js";
import { accountProblem, claudeReady, isOutage } from "./claude.js";
import { draftReply } from "./draft.js";
import { addressesIn, answersTo, insideOf, parseAddress } from "./sender.js";

const MIN = 60_000;
const DAY = 864e5;
const now = () => new Date().toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();
export const newKey = () => randomBytes(32).toString("base64url");
export const fingerprint = (key) => createHash("sha256").update(String(key)).digest("hex");
export const DRAFTS_A_DAY = 150;
export const MAX_TRIES = 3;
export const OPEN = ["waiting", "ready", "sending"];

export async function boxForKey(key) {
  if (!/^[\w-]{40,60}$/.test(key || "")) return null;
  return (await officeTables().mailboxes.list({ key_hash: fingerprint(key) }))[0] || null;
}

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function hello(t, box, { me, aliases }) {
  const mine = [me, ...(aliases || [])].map((a) => String(a).toLowerCase());
  // Only the account's own address will do. One it can merely send as would mean
  // reading the wrong inbox and sending from the wrong account.
  if (mine[0] !== box.address) throw fail(mine.includes(box.address)
    ? `This script is for ${box.address}, but this account is ${mine[0]}. If mail to ${box.address} already comes into this inbox, use the script for ${mine[0]} here and that covers both.`
    : `This script is for ${box.address}, but this account is ${mine[0]}. Open script.google.com signed in as ${box.address} and paste it there.`);
  // The day before counts too, so the list isn't empty the first time. When it was
  // connected before, mail_at still says where the gap began.
  await t.mailboxes.change({ address: box.address }, { aliases: mine, connected_at: box.connected_at || now(), seen_at: now(), mail_at: box.mail_at || now() });
  // The drafts an earlier copy of the script saved, so this one knows them as ours.
  const had = await t.mail.list({ mailbox: box.address, status: ["ready", "sending", "done", "answered"] }, { newest: "received_at", limit: 200 });
  return { ok: true, drafts: had.filter((m) => (m.extra?.saved || m.reply) && m.gmail_draft && m.gmail_draft !== "none").map((m) => ({ id: m.id, draftId: m.gmail_draft, reply: m.extra?.saved || m.reply })) };
}

async function check(t, box, { busy, aliases }) {
  const patch = { seen_at: now() };
  if (Array.isArray(aliases)) patch.aliases = [box.address, ...aliases.map((a) => String(a).toLowerCase())].slice(0, 30);
  if (box.calendar && Array.isArray(busy)) {
    patch.busy = busy.filter((b) => Array.isArray(b) && b.every((x) => !Number.isNaN(Date.parse(x)))).map((b) => b.slice(0, 2)).slice(0, 500);
    patch.busy_at = now();
  }
  await t.mailboxes.change({ address: box.address }, patch);
  const open = await t.mail.list({ mailbox: box.address, status: ["waiting", "ready"] });
  // After a gap it looks back to where the email stopped, up to a month.
  const days = Math.min(30, Math.max(3, Math.ceil((Date.now() - Date.parse(box.mail_at || now())) / DAY) + 2));
  const line = (m) => ({ id: m.id, threadId: m.thread_id, messageId: m.message_id });
  return {
    since: Math.max(Date.parse(box.connected_at || now()) - DAY, Date.now() - days * DAY), days,
    open: open.filter((m) => !putBack(m)).map(line), back: open.filter(putBack).map((m) => ({ ...line(m), again: putBack(m) })),
  };
}

// When somebody pressed "Put it back to answer". What was in Gmail before that
// moment doesn't close it again.
const putBack = (m) => Date.parse(m.extra?.reopened || "") || 0;

// A newer email takes the place of an older one when it's from the same person or
// they were copied on it. The contractor an email was forwarded to writes in the
// same conversation, and that isn't the tenant getting an answer.
function follows(newer, older, box) {
  if (unopened(older)) return newer.received_at > older.received_at;
  const mine = [box.address, ...(box.aliases || [])];
  // The script says who wrote it. Without that, it's whoever the replies go to: a
  // website form sends everybody's email from one address.
  const who = (m) => {
    if (m.extra?.by) return m.extra.by;
    const back = addressesIn(m.extra?.replyTo).filter((a) => !mine.includes(a));
    return back.length ? back : [m.from_email].filter((a) => a && !mine.includes(a));
  };
  const there = [...who(newer), ...(newer.extra?.others || [])];
  if (who(older).some((a) => there.includes(a))) return true;
  // The same person, going on from a second address of their own.
  const name = (m) => (m.extra?.notice || goesTo(m).differs ? "" : String(m.from_name || "").toLowerCase());
  return name(newer) !== "" && name(newer) === name(older);
}
const goesTo = (m) => answersTo(m.extra?.from || m.from_email, m.extra?.replyTo);
// A conversation Gmail couldn't open just then, listed without its sender.
const unopened = (m) => m.message_id.startsWith("unread-");

// Cut to length, without the half characters and blanks the database refuses.
const text = (v, n) => String(v ?? "").slice(0, n).toWellFormed().replaceAll("\u0000", "");

async function mail(t, box, { messages, more }) {
  const rows = (Array.isArray(messages) ? messages : []).slice(0, 50).filter((m) => m?.id && m.threadId && Number(m.at)).map((m) => {
    const from = parseAddress(m.from);
    const row = {
      mailbox: box.address, message_id: text(m.id, 80), thread_id: text(m.threadId, 80), received_at: new Date(Number(m.at)).toISOString(),
      from_name: text(from.name, 200) || null, from_email: from.email || text(m.from, 200), subject: text(m.subject, 300),
      link: /^https:\/\/mail\.google\.com\//.test(m.link) ? text(m.link, 300) : null, status: m.skip ? "skipped" : "waiting",
    };
    if (m.skip) return row;
    // The script couldn't pass this one on whole, so it's listed for him to open in Gmail.
    if (m.partial) return { ...row, body: "", tries: MAX_TRIES, extra: { from: text(m.from, 300), partial: true } };
    return {
      ...row, body: text(m.body, 20_000), tries: m.started ? MAX_TRIES : 0,
      extra: {
        to: text(m.to, 200), from: text(m.from, 300), replyTo: text(m.replyTo, 300), authResults: text(m.authResults, 4000), date: text(m.date, 60), notice: Boolean(m.notice), started: Boolean(m.started),
        others: (Array.isArray(m.others) ? m.others : []).slice(0, 20).map((a) => text(a, 200)),
        ...(Array.isArray(m.by) ? { by: m.by.slice(0, 20).map((a) => text(a, 200)) } : {}),
        attachments: (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 10).map((a) => text(a, 120)),
        earlier: (Array.isArray(m.earlier) ? m.earlier : []).slice(-4).map((e) => ({ from: text(e?.from, 300), date: text(e?.date, 60), body: text(e?.body, 3000) })),
      },
    };
  });
  const added = rows.length ? await t.mail.addNew(rows, "mailbox,message_id") : [];
  // A newer email takes the place of an older one still waiting in the same conversation.
  // The oldest goes first, because what he wrote can move from one to the next.
  const inOrder = (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at);
  for (const m of added.filter((x) => x.status === "waiting").sort(inOrder)) {
    const older = (await t.mail.list({ mailbox: box.address, thread_id: m.thread_id, status: ["waiting", "ready"] })).filter((x) => x.id !== m.id && x.received_at <= m.received_at && follows(m, x, box)).sort(inOrder);
    if (!older.length) continue;
    // Nobody answered the older one, so the new one carries that with it: a
    // "thanks" on top of a question must not make the question disappear.
    // Unless the office wrote in between, and only this check hadn't seen it yet.
    // One he put back himself still wants an answer either way.
    const before = parseAddress(m.extra?.earlier?.at(-1)?.from).email;
    const owed = older.some(putBack) || ![box.address, ...(box.aliases || [])].includes(before) && older.some((x) => x.status === "ready" || !x.extra?.notice);
    if (owed) await t.mail.change({ id: m.id }, { extra: { ...m.extra, unanswered: true, urgent: older.some((x) => x.extra?.urgent || x.urgency === "urgent" || x.category === "emergency") } });
    const over = [];
    for (const x of older) if (!(await keep(t, box, x.id))) over.push(x.id);
    if (over.length) await t.mail.change({ id: over, status: ["waiting", "ready"] }, { status: "done", handled_at: now() });
  }
  // The emails in a conversation that couldn't be opened before are listed themselves now.
  const opened = [...new Set(rows.filter((r) => !unopened(r)).map((r) => r.thread_id))];
  const blank = opened.length ? (await t.mail.list({ mailbox: box.address, thread_id: opened, status: "waiting" })).filter(unopened) : [];
  if (blank.length) await t.mail.change({ id: blank.map((x) => x.id), status: "waiting" }, { status: "done", handled_at: now() });
  // With more still to come, the next check has to look back just as far.
  if (more !== true) await t.mailboxes.change({ address: box.address }, { mail_at: now() });
  return { added: added.length, draft: await needDrafts(t, box) };
}

// He pressed Send on this one and it didn't go. What surely wasn't sent moves to
// their newer email. When it can't, or it may have gone, it stays where it is with
// the reason next to it. False when there's nothing of his to keep.
async function keep(t, box, id) {
  const [m] = await t.mail.list({ id, status: "ready" });
  const why = m && (await unsent(t, m));
  if (!why) return false;
  if (/^(They|Somebody else) wrote|^This account was disconnected/.test(why)) await handOver(t, box, { mail_id: m.id, body: m.reply });
  return true;
}
// Why the reply on this email didn't go when he pressed Send. Empty when he didn't,
// or when he answered in Gmail instead.
async function unsent(t, m) {
  const [o] = await t.outbox.list({ mail_id: m.id }, { newest: "created_at", limit: 1 });
  const why = o?.status === "failed" && o.body === m.reply ? o.problem : m.notes?.moved ? "They wrote again" : "";
  return /^You already answered/.test(why) ? "" : why;
}

async function needDrafts(t, box) {
  if (!claudeReady()) return [];
  const [claude] = await t.saved.list({ part: "claude" });
  if (claude?.problem && claude.problem_at > ago(20 * MIN)) return []; // out of credit: look again a little later
  const recent = await t.mail.list({ mailbox: box.address }, { newest: "received_at", limit: 500 });
  const today = recent.filter((m) => m.drafted_at > ago(DAY)).length;
  return recent
    .filter((m) => m.status === "waiting" && m.tries < MAX_TRIES && m.received_at > ago(4 * DAY) && !(m.working_at > ago(4 * MIN)))
    .slice(0, Math.min(9, Math.max(0, DRAFTS_A_DAY - today))).map((m) => m.id);
}

// Times already offered to somebody else this week aren't offered twice. The ones
// offered in this same conversation stay, so a time they pick can be confirmed.
async function calendarFor(t, owner, m) {
  const boxes = await t.mailboxes.list({ owner_email: owner });
  const cal = freshCalendar(boxes);
  if (!cal) return { boxes, times: null };
  return { boxes, times: openTimes(cal.busy, { taken: offeredElsewhere(m, await offers(t, boxes)) }) };
}
const freshCalendar = (boxes) => boxes.find((b) => b.calendar && b.busy_at > ago(2 * 36e5));
const OFFERING = ["ready", "sending", "sent", "answered"];
export const offers = (t, boxes) => t.mail.list({ mailbox: boxes.map((b) => b.address), status: OFFERING }, { newest: "received_at", limit: 300 });
const offeredElsewhere = (m, mail) => mail
  .filter((x) => OFFERING.includes(x.status) && x.drafted_at > ago(7 * DAY) && !(x.mailbox === m.mailbox && x.thread_id === m.thread_id))
  .flatMap((x) => (x.notes?.offered || []).filter((time) => x.reply?.includes(time)));

// What to say about times in a reply that were open when it was written and
// aren't now. Three replies can be written at the same moment, so two of them can
// offer the same hour. The one written first keeps it. A time that's taken on the
// calendar may be this very meeting, put there before the reply went out.
export function lostTimes(reply, m, boxes, mail) {
  const said = (m.notes?.offered || []).filter((time) => String(reply || "").includes(time));
  if (!said.length) return [];
  const { first, other } = openTimes((freshCalendar(boxes) || boxes.find((b) => b.calendar))?.busy, { from: 0 });
  const theirs = offeredElsewhere(m, mail.filter((x) => x.status !== "ready" || `${x.drafted_at}${x.id}` < `${m.drafted_at}${m.id}`));
  const all = openTimes([], { from: 0 });
  return said.flatMap((time) => (![...all.first, ...all.other].includes(time) ? [`${time} isn't open any more.`] : ![...first, ...other].includes(time) ? [`There's something on your calendar for ${time}. If it's this meeting, that's fine.`] : theirs.includes(time) ? [`${time} was also offered to someone else.`] : []));
}

async function draft(t, box, { id }) {
  const [m] = await t.mail.list({ id: text(id, 60), mailbox: box.address });
  if (!m || m.status !== "waiting" || m.tries >= MAX_TRIES || m.working_at > ago(4 * MIN) || !claudeReady()) return { ok: false };
  if (!(await t.mail.change({ id: m.id, status: "waiting", working_at: m.working_at ?? null }, { working_at: now(), tries: m.tries + 1 })).length) return { ok: false };
  try {
    const [{ boxes, times }, rules] = await Promise.all([calendarFor(t, box.owner_email, m), t.rules.list()]);
    const d = await draftReply({ ...m.extra, subject: m.subject, body: m.body }, {
      // Mail to another of Steve's addresses that lands here is answered as that business.
      box: boxes.find((b) => b.address === m.extra?.to) || box, rules, times, inside: insideOf(boxes.map((b) => b.address)),
    });
    // One he put back himself stays for him to answer, whatever Claude makes of it.
    const [still] = await t.mail.list({ id: m.id });
    // One saying an email of his didn't arrive stays too, or he'd think it did.
    const bounce = /^(mailer-daemon|postmaster)@/i.test(m.from_email);
    const quiet = !putBack(still || m) && (d.category === "spam_or_phishing" || (!bounce && ((d.category === "no_reply_needed" && !m.extra?.unanswered) || m.extra?.notice)));
    const saved = await t.mail.change({ id: m.id, status: "waiting" }, {
      status: d.reply ? "ready" : quiet ? "done" : "waiting", ...(d.reply || quiet ? {} : { tries: MAX_TRIES }), working_at: null,
      category: d.category, urgency: m.extra?.urgent ? "urgent" : d.urgency, summary: text(d.summary, 400), reply: d.reply || null, who: text(d.who, 500), decide: d.decide && text(d.decide, 500),
      check_first: d.checkFirst, notes: d.notes, cost: d.cost, drafted_at: now(), ...(quiet && !d.reply ? { handled_at: now() } : {}),
    });
    // Answered in Gmail while this was being written: the tasks in it still count.
    // One that's on the list already, from the first time this was read, isn't added again.
    const listed = d.tasks.length ? await t.tasks.list({ mail_id: m.id }) : [];
    for (const task of d.tasks.filter((x) => !listed.some((y) => y.quote === x.quote))) await t.tasks.add({ owner_email: box.owner_email, title: task.title, quote: task.quote, due: task.due, mail_id: m.id, mail_from: m.from_name || m.from_email, link: m.link });
    await t.saved.put({ part: "claude", problem: null, problem_at: null, at: now() }, "part");
    return { ok: saved.length > 0 };
  } catch (e) {
    const account = accountProblem(e);
    console.error("[office mail] draft failed:", e?.constructor?.name, e?.status ?? "", /^(Buildium|Claude stopped|The answer)/.test(e?.message) ? e.message.slice(0, 200) : "");
    await t.mail.change({ id: m.id, status: "waiting" }, account || isOutage(e) ? { tries: m.tries } : {}); // working_at stays, so it waits a few minutes
    if (account) await t.saved.put({ part: "claude", problem: account, problem_at: now() }, "part");
    throw fail("Couldn't draft this one.", 502);
  }
}

async function ready(t, box) {
  const rows = await t.mail.list({ mailbox: box.address, status: "ready", gmail_draft: null }, { limit: 20 });
  // Drafts still sitting in Gmail for email that turned out not to need them.
  const over = (await t.mail.list({ mailbox: box.address, status: ["done", "answered"] }, { newest: "handled_at", limit: 200 })).filter((m) => m.gmail_draft && m.gmail_draft !== "none");
  return { gone: over.map((m) => m.id), replies: rows.map((m) => ({ id: m.id, messageId: m.message_id, threadId: m.thread_id, reply: m.reply, again: putBack(m) })) };
}

async function made(t, box, { id, draftId }) {
  // The words as they went into Gmail are kept: his own replace the reply when he sends,
  // and a script set up again knows its old drafts only by their words.
  const [m] = await t.mail.list({ id: text(id, 60), mailbox: box.address });
  const draft = text(draftId, 80) || "none", saved = draft === "none" ? null : m?.extra?.saved || m?.reply || null;
  await t.mail.change({ id: text(id, 60), mailbox: box.address }, { gmail_draft: draft, ...(m && saved !== (m.extra?.saved || null) ? { extra: { ...m.extra, saved } } : {}) });
  return { ok: true };
}

async function answered(t, box, { ids }) {
  let list = (Array.isArray(ids) ? ids : []).slice(0, 200).map((x) => text(x, 60));
  // A reply of his that didn't go stays where he can see it when the answer was
  // another email he sent from here. He may still want to say it.
  const mine = list.length ? await t.mail.list({ id: list, mailbox: box.address, status: "ready" }) : [];
  for (const m of mine) {
    if (!/^(They|Somebody else) wrote|^This account was disconnected|^Gmail did not send it/.test(await unsent(t, m))) continue;
    const [o] = await t.outbox.list({ mail_id: m.id }, { newest: "created_at", limit: 1 });
    const since = o?.created_at || m.drafted_at || m.received_at;
    const others = await t.mail.list({ mailbox: box.address, thread_id: m.thread_id, status: "sent" });
    if (!others.some((x) => x.handled_at > since && x.handled_at > (m.extra?.reopened || ""))) continue;
    list = list.filter((id) => id !== m.id);
    // As if he had put it back himself, so what he already sent doesn't answer it.
    await t.mail.change({ id: m.id, status: "ready" }, { extra: { ...m.extra, reopened: now() } });
  }
  if (list.length) await t.mail.change({ id: list, mailbox: box.address, status: ["waiting", "ready"] }, { status: "answered", handled_at: now() });
  return { ok: true };
}

export const UNSURE = "Gmail did not confirm this one. Look in your Sent mail before sending it again.";

async function outbox(t, box) {
  // Asked every minute, so it doubles as the sign that this account is still connected.
  if (!(box.seen_at > ago(4 * MIN))) await t.mailboxes.change({ address: box.address }, { seen_at: now() });
  const rows = await t.outbox.list({ mailbox: box.address, status: ["queued", "claimed"] }, { limit: 100 });
  const send = []; const fresh = [];
  // After hours without a connection, somebody should read it again before it goes.
  // One the script had already picked up may have gone out without word of it.
  const old = (o) => o.send_after < ago(6 * 60 * MIN);
  for (const o of rows.filter(old)) await finish(t, box, o, { problem: o.status === "claimed" ? UNSURE : "This account was disconnected when you pressed Send, so it was held back. Read it again before sending." });
  for (const o of rows.filter((o) => !old(o)).filter((o) => (o.status === "queued" ? o.send_after <= now() : o.claimed_at < ago(3 * MIN))).slice(0, 20)) {
    const [mine] = await t.outbox.change({ id: o.id, status: o.status }, { status: "claimed", claimed_at: now() });
    if (!mine) continue; // taken back a moment ago
    if (o.status === "queued") fresh.push(o.id);
    const [m] = o.mail_id ? await t.mail.list({ id: o.mail_id }) : [];
    send.push({ id: o.id, to: o.sent_to, subject: o.subject, text: o.body, all: o.reply_all, ...(m ? { mailId: m.id, messageId: m.message_id, threadId: m.thread_id, again: putBack(m) } : {}) });
  }
  // A new script was made this very moment. It gets these, and not the old one too.
  // One handed out before stays as it is, because it may have gone.
  if (send.length && !(await t.mailboxes.list({ address: box.address, key_hash: box.key_hash })).length) {
    if (fresh.length) await t.outbox.change({ id: fresh, status: "claimed" }, { status: "queued", claimed_at: null });
    throw fail("This script's key doesn't work any more. Copy a new one from the dashboard.", 401);
  }
  return { send };
}

// Everything else is written down before the outbox line is closed. If one of
// these fails, the script reports the same email again in a few minutes.
async function finish(t, box, o, { ok, problem }) {
  if (o.mail_id && !ok && /^They wrote again/.test(problem) && (await handOver(t, box, o))) { /* it's with their newer email now */ }
  else if (o.mail_id) await t.mail.change({ id: o.mail_id, status: "sending" }, ok ? { status: "sent", handled_at: now() } : { status: "ready", reply: o.body, handled_at: null });
  else if (ok && o.kind && !(await addEntry({ email: box.owner_email, name: o.by_name }, { action: "email", kind: o.kind, ref: o.ref, sentTo: o.sent_to, subject: o.subject }))) throw fail("Couldn't note that it was sent.", 502);
  await t.outbox.change({ id: o.id, status: o.status }, ok ? { status: "sent", sent_at: now(), problem: null } : { status: "failed", problem: text(problem, 300) || "Gmail didn't send it." });
}
// They wrote again while the reply was on its way out. Their newer email may be a
// "thanks" that nobody has to answer, and the first one can't be answered under
// it, so what he wrote moves to the newer one for him to send from there. Only
// when an answer to that one goes to the same address, so it never reaches
// somebody it wasn't written for.
async function handOver(t, box, o) {
  const [m] = await t.mail.list({ id: o.mail_id });
  const x = m && (await t.mail.list({ mailbox: box.address, thread_id: m.thread_id, status: ["waiting", "ready", "done"] }, { newest: "received_at" }))
    .find((x) => x.received_at > m.received_at && follows(x, m, box) && goesTo(x).to === goesTo(m).to);
  if (!x || x.extra?.partial) return false;
  const n = x.notes || {};
  // Another one of his that didn't go is kept as a note, and so are any before it.
  const also = "You also wrote this, and it didn't go out either: ";
  const more = [...(n.more || []), ...(m.notes?.more || []).filter((s) => s.startsWith(also))];
  if (x.reply && x.reply !== o.body) more.push(`${(await unsent(t, x)) ? also : "This was written for the new email: "}${x.reply}`);
  // Already done when only the answer to the script got lost.
  const moved = x.reply === o.body || (await t.mail.change({ id: x.id, status: ["waiting", "ready", "done"] }, {
    status: "ready", reply: o.body, handled_at: null, check_first: true, drafted_at: x.drafted_at || m.drafted_at, decide: x.decide || m.decide,
    urgency: m.urgency === "urgent" || m.category === "emergency" ? "urgent" : x.urgency,
    notes: { ...n, moved: true, movedText: o.body, offered: m.notes?.offered || [], check: ["They wrote again before your reply went out, so it wasn't sent. This is what you wrote. Read their new email, then send it from here.", ...(n.check || [])], more },
  })).length > 0;
  if (!moved) return false; // that one was sent or handled this very moment
  // It's only in one place now, so putting the old email back can't send it again.
  await t.mail.change({ id: m.id, status: ["sending", "ready"] }, { status: "done", reply: null, handled_at: now() });
  return true;
}
async function sent(t, box, { id, ok, problem }) {
  const [o] = await t.outbox.list({ id: text(id, 60), mailbox: box.address, status: "claimed" });
  if (o) await finish(t, box, o, { ok: ok === true, problem });
  return { ok: true };
}

const ACTIONS = { hello, check, mail, draft, ready, made, answered, outbox, sent };
export async function fromGmail(box, input) {
  const action = Object.hasOwn(ACTIONS, input?.do) ? ACTIONS[input.do] : null;
  if (!action) throw fail("Unknown request.");
  return action(officeTables(), box, input);
}

// Mail that has been dealt with is deleted after a month. Open mail stays.
export async function clearOld() {
  const t = officeTables();
  const month = ago(30 * DAY);
  await t.mail.removeOlder({ status: ["sent", "answered", "done"] }, "received_at", month);
  await t.mail.removeOlder({ status: "skipped" }, "received_at", ago(7 * DAY));
  await t.outbox.removeOlder({ status: ["sent", "cancelled"] }, "created_at", month);
}
