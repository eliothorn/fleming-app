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
import { insideOf, parseAddress } from "./sender.js";

const MIN = 60_000;
const DAY = 864e5;
const now = () => new Date().toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();
export const newKey = () => randomBytes(32).toString("base64url");
export const fingerprint = (key) => createHash("sha256").update(String(key)).digest("hex");
export const DRAFTS_A_DAY = 150;
const MAX_TRIES = 3;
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
  // The day before counts too, so the list isn't empty the first time.
  await t.mailboxes.change({ address: box.address }, { aliases: mine, connected_at: box.connected_at || now(), seen_at: now(), mail_at: now() });
  return { ok: true };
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
  return { since: Date.parse(box.connected_at || now()) - DAY, open: open.map((m) => ({ id: m.id, threadId: m.thread_id, messageId: m.message_id })) };
}

// Cut to length, without the half characters and blanks the database refuses.
const text = (v, n) => String(v ?? "").slice(0, n).toWellFormed().replaceAll("\u0000", "");

async function mail(t, box, { messages }) {
  const rows = (Array.isArray(messages) ? messages : []).slice(0, 10).filter((m) => m?.id && m.threadId && Number(m.at)).map((m) => {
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
        attachments: (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 10).map((a) => text(a, 120)),
        earlier: (Array.isArray(m.earlier) ? m.earlier : []).slice(-4).map((e) => ({ from: text(e?.from, 300), date: text(e?.date, 60), body: text(e?.body, 3000) })),
      },
    };
  });
  const added = rows.length ? await t.mail.addNew(rows, "mailbox,message_id") : [];
  // A newer email takes the place of an older one still waiting in the same conversation.
  for (const m of added.filter((x) => x.status === "waiting")) {
    const older = (await t.mail.list({ mailbox: box.address, thread_id: m.thread_id, status: ["waiting", "ready"] })).filter((x) => x.id !== m.id && x.received_at <= m.received_at);
    if (!older.length) continue;
    // Nobody answered the older one, so the new one carries that with it: a
    // "thanks" on top of a question must not make the question disappear.
    // Unless the office wrote in between, and only this check hadn't seen it yet.
    const before = parseAddress(m.extra?.earlier?.at(-1)?.from).email;
    const owed = ![box.address, ...(box.aliases || [])].includes(before) && older.some((x) => x.status === "ready" || !x.extra?.notice);
    if (owed) await t.mail.change({ id: m.id }, { extra: { ...m.extra, unanswered: true, urgent: older.some((x) => x.extra?.urgent || x.urgency === "urgent" || x.category === "emergency") } });
    await t.mail.change({ id: older.map((x) => x.id), status: ["waiting", "ready"] }, { status: "done", handled_at: now() });
  }
  await t.mailboxes.change({ address: box.address }, { mail_at: now() });
  return { added: added.length, draft: await needDrafts(t, box) };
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
  const cal = boxes.find((b) => b.calendar && b.busy_at > ago(2 * 36e5));
  if (!cal) return { boxes, times: null };
  const recent = await t.mail.list({ mailbox: boxes.map((b) => b.address), status: ["ready", "sending", "sent", "answered"] }, { newest: "received_at", limit: 300 });
  const taken = recent.filter((x) => x.drafted_at > ago(7 * DAY) && !(x.mailbox === m.mailbox && x.thread_id === m.thread_id)).flatMap((x) => x.notes?.offered || []);
  return { boxes, times: openTimes(cal.busy, { taken }) };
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
    const quiet = d.category === "spam_or_phishing" || (d.category === "no_reply_needed" && !m.extra?.unanswered) || m.extra?.notice;
    const saved = await t.mail.change({ id: m.id, status: "waiting" }, {
      status: d.reply ? "ready" : quiet ? "done" : "waiting", ...(d.reply || quiet ? {} : { tries: MAX_TRIES }), working_at: null,
      category: d.category, urgency: m.extra?.urgent ? "urgent" : d.urgency, summary: text(d.summary, 400), reply: d.reply || null, who: text(d.who, 500), decide: d.decide && text(d.decide, 500),
      check_first: d.checkFirst, notes: d.notes, cost: d.cost, drafted_at: now(), ...(quiet && !d.reply ? { handled_at: now() } : {}),
    });
    // Answered in Gmail while this was being written: the tasks in it still count.
    for (const task of d.tasks) await t.tasks.add({ owner_email: box.owner_email, title: task.title, quote: task.quote, due: task.due, mail_id: m.id, mail_from: m.from_name || m.from_email, link: m.link });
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
  const over = (await t.mail.list({ mailbox: box.address, status: "done" }, { newest: "handled_at", limit: 200 })).filter((m) => m.gmail_draft && m.gmail_draft !== "none");
  return { gone: over.map((m) => m.id), replies: rows.map((m) => ({ id: m.id, messageId: m.message_id, threadId: m.thread_id, reply: m.reply })) };
}

async function made(t, box, { id, draftId }) {
  await t.mail.change({ id: text(id, 60), mailbox: box.address }, { gmail_draft: text(draftId, 80) || "none" });
  return { ok: true };
}

async function answered(t, box, { ids }) {
  const list = (Array.isArray(ids) ? ids : []).slice(0, 200).map((x) => text(x, 60));
  if (list.length) await t.mail.change({ id: list, mailbox: box.address, status: ["waiting", "ready"] }, { status: "answered", handled_at: now() });
  return { ok: true };
}

async function outbox(t, box) {
  // Asked every minute, so it doubles as the sign that this account is still connected.
  if (!(box.seen_at > ago(4 * MIN))) await t.mailboxes.change({ address: box.address }, { seen_at: now() });
  const rows = await t.outbox.list({ mailbox: box.address, status: ["queued", "claimed"] }, { limit: 100 });
  const send = [];
  // After hours without a connection, somebody should read it again before it goes.
  for (const o of rows.filter((o) => o.status === "queued" && o.send_after < ago(6 * 60 * MIN))) await finish(t, box, o, { problem: "This account was disconnected when you pressed Send, so it was held back. Read it again before sending." });
  for (const o of rows.filter((o) => o.status === "claimed" || o.send_after >= ago(6 * 60 * MIN)).filter((o) => (o.status === "queued" ? o.send_after <= now() : o.claimed_at < ago(3 * MIN))).slice(0, 20)) {
    const [mine] = await t.outbox.change({ id: o.id, status: o.status }, { status: "claimed", claimed_at: now() });
    if (!mine) continue; // taken back a moment ago
    const [m] = o.mail_id ? await t.mail.list({ id: o.mail_id }) : [];
    send.push({ id: o.id, to: o.sent_to, subject: o.subject, text: o.body, all: o.reply_all, ...(m ? { mailId: m.id, messageId: m.message_id, threadId: m.thread_id } : {}) });
  }
  return { send };
}

// Everything else is written down before the outbox line is closed. If one of
// these fails, the script reports the same email again in a few minutes.
async function finish(t, box, o, { ok, problem }) {
  if (o.mail_id) await t.mail.change({ id: o.mail_id, status: "sending" }, ok ? { status: "sent", handled_at: now() } : { status: "ready", reply: o.body, handled_at: null });
  else if (ok && o.kind && !(await addEntry({ email: box.owner_email, name: o.by_name }, { action: "email", kind: o.kind, ref: o.ref, sentTo: o.sent_to, subject: o.subject }))) throw fail("Couldn't note that it was sent.", 502);
  await t.outbox.change({ id: o.id, status: o.status }, ok ? { status: "sent", sent_at: now(), problem: null } : { status: "failed", problem: text(problem, 300) || "Gmail didn't send it." });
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
