// The email tab, for the person signed in. Somebody's mail is only ever shown to
// the sign-in that connected the account; the rest of the office can't see it.
import { createHash } from "node:crypto";
import { isSample, tables } from "../tables.js";
import { claudeReady } from "./claude.js";
import { DRAFTS_A_DAY, fingerprint, newKey, OPEN } from "./box.js";
import { gmailScript } from "./gmailScript.js";
import { OFFICE, QUESTIONS } from "./rules.js";
import { answersTo } from "./sender.js";
import { sampleDesk } from "./sample.js";

const now = () => new Date().toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
const DAY = 864e5;
const lower = (s) => String(s || "").trim().toLowerCase();
const ADDRESS = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const site = () => String(process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/$/, "") || "https://www.flemingrealty.org";
const owned = (me) => ({ owner_email: lower(me.email) });

async function boxes(me, t = tables(me)) {
  if (isSample(me)) await sampleDesk(me, t);
  return t.mailboxes.list(owned(me));
}

// Two signs of life: new email getting through (every 5 minutes), and the script
// asking what to send (every minute). One can stop while the other carries on.
const state = (b) => (!b.connected_at ? "off" : b.mail_at > ago(20 * MIN) ? "on" : "quiet");
const canSend = (b) => Boolean(b?.connected_at) && b.seen_at > ago(15 * MIN);
const LATE = 15 * MIN;

export async function loadDesk(me) {
  const t = tables(me);
  const mine = await boxes(me, t);
  const names = mine.map((b) => b.address);
  const [mail, openTasks, doneTasks, rules, [claude], outbox] = await Promise.all([
    // Open mail first and on its own, so a busy week of handled mail can never push an open one out.
    names.length ? Promise.all([
      t.mail.list({ mailbox: names, status: OPEN }, { newest: "received_at" }),
      t.mail.list({ mailbox: names, status: ["sent", "answered", "done"] }, { newest: "received_at", limit: 150 }),
    ]).then((x) => x.flat()) : [],
    t.tasks.list({ ...owned(me), done_at: null }),
    t.tasks.list(owned(me), { since: ["done_at", ago(DAY)] }),
    t.rules.list(),
    t.saved.list({ part: "claude" }),
    names.length ? t.outbox.list({ mailbox: names, status: ["queued", "claimed", "failed", "sent"] }, { newest: "created_at", limit: 1000 }) : [],
  ]);
  const going = outbox.filter((o) => ["queued", "claimed"].includes(o.status));
  // The app stopped between "send this" and putting it in line. Hand it back.
  for (const m of mail.filter((m) => m.status === "sending" && m.handled_at < ago(2 * MIN) && !outbox.some((o) => o.mail_id === m.id && o.status !== "failed"))) {
    await t.mail.change({ id: m.id, status: "sending" }, { status: "ready", handled_at: null }); m.status = "ready";
  }
  const failed = outbox.filter((o) => o.status === "failed" && o.created_at > ago(7 * DAY));
  return {
    boxes: mine.map((b) => ({ address: b.address, business: b.business, calendar: b.calendar, state: state(b), seen: b.mail_at > ago(0) ? ago(0) : b.mail_at,
      // Another connected account that already receives this one's mail.
      through: b.connected_at ? null : mine.find((x) => x !== b && x.connected_at && (x.aliases || []).includes(b.address))?.address || null,
    })),
    claude: { ready: isSample(me) || claudeReady(), problem: claude?.problem || null },
    limit: DRAFTS_A_DAY,
    mail: mail.map(({ extra, working_at, tries, cost, gmail_draft, ...m }) => {
      const out = going.find((o) => o.mail_id === m.id);
      const { to, differs } = answersTo(extra?.from || m.from_email, extra?.replyTo);
      return {
        ...m, to, differs, check_first: m.check_first || differs, partial: Boolean(extra?.partial), body: String(m.body || "").slice(0, 12_000), others: extra?.others || [], attachments: extra?.attachments || [], earlier: extra?.earlier || [],
        started: Boolean(extra?.started), stuck: m.status === "waiting" && tries >= 3 && !(working_at > ago(4 * MIN)), outbox: out?.id || null,
        problem: m.status === "ready" ? failed.find((o) => o.mail_id === m.id)?.problem || null : null,
      };
    }),
    // Sent, or on their way out from Gmail, so the lists can say so right away.
    queued: outbox.filter((o) => !o.mail_id && o.status !== "failed").map((o) => ({ action: "email", kind: o.kind, ref: o.ref, at: o.created_at, by: o.by_name })),
    failed: failed.filter((o) => !o.mail_id).map((o) => ({ id: o.id, to: o.sent_to, subject: o.subject, problem: o.problem, kind: o.kind, ref: o.ref, text: o.body })),
    late: going.filter((o) => o.created_at < ago(LATE)).map((o) => ({ id: o.id, to: o.sent_to, subject: o.subject, from: o.mailbox, queued: o.status === "queued" })),
    tasks: [...openTasks, ...doneTasks],
    questions: QUESTIONS.map((q) => ({ ...q, answer: rules.find((r) => r.topic === q.topic)?.answer || "" })),
  };
}

const find = async (me, t, id) => {
  const names = (await boxes(me, t)).map((b) => b.address);
  const [m] = names.length ? await t.mail.list({ id: String(id), mailbox: names }) : [];
  if (!m) throw fail("That email isn't here any more. Refresh the page.", 404);
  return m;
};

// ── Sending ──────────────────────────────────────────────────────────────────
export const UNDO_MS = 20_000;

async function sendReply(me, { id, text, all, checked }) {
  const t = tables(me);
  const m = await find(me, t, id);
  const body = String(text || "").trim();
  if (!body || body.length > 10_000) throw fail("Write the reply first.");
  if (!["waiting", "ready"].includes(m.status)) throw fail("This one has already been handled.", 409);
  if (m.extra?.partial) throw fail("This one couldn't be read here. Answer it in Gmail.");
  if ((m.check_first || answersTo(m.extra?.from || m.from_email, m.extra?.replyTo).differs) && checked !== true) throw fail("Tick the box to say you've checked it first.");
  if (!isSample(me) && !canSend((await t.mailboxes.list({ address: m.mailbox }))[0])) throw fail(`${m.mailbox} has stopped checking in, so this can't go out from here. Reconnect it in Settings, or answer it in Gmail.`, 409);
  const [mine] = await t.mail.change({ id: m.id, status: ["waiting", "ready"] }, { status: "sending", reply: body, handled_at: now() });
  if (!mine) throw fail("This one has already been handled.", 409);
  if (isSample(me)) { await t.mail.change({ id: m.id }, { status: "sent", handled_at: now() }); return { sample: true }; }
  try {
    const row = await t.outbox.add({
      mailbox: m.mailbox, mail_id: m.id, sent_to: m.extra?.replyTo || m.from_email, subject: m.subject, body,
      reply_all: Boolean(all), send_after: new Date(Date.now() + UNDO_MS).toISOString(), by_name: me.name || me.email,
    });
    return { outbox: row.id };
  } catch (e) {
    // It may have been put in line even though the answer got lost. Only hand
    // the email back when it's certain that it wasn't.
    const [row] = await t.outbox.list({ mail_id: m.id, status: ["queued", "claimed", "sent"] });
    if (row) return { outbox: row.id };
    await t.mail.change({ id: m.id, status: "sending" }, { status: "ready", handled_at: null });
    throw e;
  }
}

async function undo(me, { id }) {
  const t = tables(me);
  const names = (await boxes(me, t)).map((b) => b.address);
  const [mine] = names.length ? await t.outbox.change({ id: String(id), mailbox: names, status: "queued" }, { status: "cancelled" }) : [];
  // Pressed again because the first answer got lost.
  const [o] = mine ? [mine] : names.length ? await t.outbox.list({ id: String(id), mailbox: names, status: "cancelled" }) : [];
  if (!o) throw fail("It already went out.", 409);
  if (mine?.mail_id) await t.mail.change({ id: mine.mail_id, status: "sending" }, { status: "ready", handled_at: null });
  // One of the dashboard's own letters comes back as it was, to open again.
  return { ok: true, ...(o.mail_id ? {} : { letter: { key: `${o.kind}:${o.ref}`, to: o.sent_to, subject: o.subject, text: o.body } }) };
}

// Sends one of the dashboard's own emails from the person's Gmail, when an
// account for the realty office is connected and checking in. Null when it isn't.
export async function sendFromGmail(me, { to, subject, text, kind, ref }) {
  if (isSample(me)) return null;
  const t = tables(me);
  const mine = (await t.mailboxes.list(owned(me))).filter((b) => canSend(b) && (!b.business || b.business === OFFICE.name));
  const box = mine.find((b) => b.address === lower(me.email)) || mine[0];
  if (!box) return null;
  // The same email pressed twice, or sent again after the connection dropped.
  // Looked for in every account, and counted as the same for a day after it went.
  const mark = createHash("sha256").update(`${kind}:${ref}:${to}:${text}`).digest("hex");
  const before = await t.outbox.list({ mailbox: mine.map((b) => b.address), status: ["queued", "claimed", "sent"], kind, ref: String(ref) }, { since: ["created_at", ago(DAY)] });
  const twin = before.find((o) => createHash("sha256").update(`${o.kind}:${o.ref}:${o.sent_to}:${o.body}`).digest("hex") === mark);
  const row = twin || await t.outbox.add({ mailbox: box.address, kind, ref: String(ref), sent_to: to, subject, body: text, send_after: new Date(Date.now() + UNDO_MS).toISOString(), by_name: me.name || me.email });
  return { from: row.mailbox, outbox: row.id, already: row.status === "sent" };
}

// ── Everything else on the tab ───────────────────────────────────────────────
async function handled(me, { id }) {
  const t = tables(me);
  const m = await find(me, t, id);
  await t.mail.change({ id: m.id, status: ["waiting", "ready"] }, { status: "done", handled_at: now() });
  return { ok: true };
}
async function reopen(me, { id }) {
  const t = tables(me);
  const m = await find(me, t, id);
  await t.mail.change({ id: m.id, status: ["done", "answered"] }, { status: m.reply ? "ready" : "waiting", handled_at: null, ...(m.gmail_draft === "none" ? { gmail_draft: null } : {}), tries: m.reply ? m.tries : 0 });
  return { ok: true };
}

async function addTask(me, { title, due }) {
  const text = String(title || "").trim().slice(0, 200);
  if (!text) throw fail("Type what needs doing.");
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw fail("Check the date.");
  return { task: await tables(me).tasks.add({ ...owned(me), title: text, due: due || null }) };
}
async function task(me, { id, done }) {
  const [row] = await tables(me).tasks.change({ id: String(id), ...owned(me) }, { done_at: done ? now() : null });
  if (!row) throw fail("That task isn't here any more.", 404);
  return { ok: true };
}

/** True when a line on the to-do list is this person's own email or task. */
export async function isMine(me, key) {
  const t = tables(me); const [kind, id] = [key.slice(0, 4), key.slice(5)];
  if (kind === "task") return (await t.tasks.list({ id, ...owned(me) })).length > 0;
  return find(me, t, id).then(() => true, (e) => { if (e.status === 404) return false; throw e; });
}

async function answer(me, { topic, text }) {
  const q = QUESTIONS.find((x) => x.topic === topic);
  if (!q) throw fail("That question isn't on the list.");
  const { rules } = tables(me);
  const value = String(text || "").trim().slice(0, 800);
  if (value) await rules.put({ topic, answer: value, by_name: me.name || me.email, at: now() }, "topic");
  else await rules.remove({ topic });
  return { ok: true };
}

// Adds an account, or makes a fresh script for one. The old script stops
// working, so a copy that ended up somewhere it shouldn't is no use to anyone.
async function connect(me, { address, business, calendar }) {
  const t = tables(me);
  const to = lower(address);
  if (!ADDRESS.test(to)) throw fail("Check the email address.");
  const [had] = await t.mailboxes.list({ address: to });
  if (had && had.owner_email !== lower(me.email)) throw fail("Someone else in the office already connected that account.", 409);
  const key = newKey();
  const name = String(business ?? had?.business ?? OFFICE.name).trim().slice(0, 100) || OFFICE.name;
  const row = {
    address: to, ...owned(me), business: name, calendar: calendar === undefined ? Boolean(had?.calendar) : Boolean(calendar),
    sign_off: had && had.business === name && had.sign_off ? had.sign_off : ["Thank you,", me.name || "", name].filter(Boolean).join("\n"),
    key_hash: fingerprint(key),
  };
  if (isSample(me)) return { script: gmailScript({ server: `${site()}/api/office/gmail`, key: "sample-key-that-does-not-work", calendar: row.calendar }) };
  await t.mailboxes.put(row, "address");
  return { script: gmailScript({ server: `${site()}/api/office/gmail`, key, calendar: row.calendar }) };
}

async function dismiss(me, { id }) {
  const t = tables(me);
  const names = (await boxes(me, t)).map((b) => b.address);
  if (names.length) await t.outbox.change({ id: String(id), mailbox: names, status: "failed" }, { status: "cancelled" });
  return { ok: true };
}

const ACTIONS = { send: sendReply, undo, handled, reopen, addTask, task, answer, connect, dismiss };
export async function atDesk(me, input) {
  const action = Object.hasOwn(ACTIONS, input?.do) ? ACTIONS[input.do] : null;
  if (!action) throw fail("That isn't something this page can do.");
  return action(me, input);
}
