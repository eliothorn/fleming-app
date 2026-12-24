// The email tab, for the person signed in. Somebody's mail is only ever shown to
// the sign-in that connected the account; the rest of the office can't see it.
import { createHash } from "node:crypto";
import { isSample, tables } from "../tables.js";
import { claudeReady } from "./claude.js";
import { DRAFTS_A_DAY, fingerprint, lostTimes, MAX_TRIES, newKey, offers, OPEN, UNSURE } from "./box.js";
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
      const lost = m.status === "ready" ? lostTimes(m.reply, m, mine, mail) : [];
      return {
        ...m, subject: m.subject || "(no subject)", ...(lost.length ? { notes: { ...m.notes, check: [...lost, ...(m.notes.check || [])] } } : {}), to, differs, check_first: m.check_first || differs || lost.length > 0, partial: Boolean(extra?.partial), body: String(m.body || "").slice(0, 12_000), others: extra?.others || [], attachments: extra?.attachments || [], earlier: extra?.earlier || [],
        started: Boolean(extra?.started), stuck: m.status === "waiting" && tries >= MAX_TRIES && !(working_at > ago(4 * MIN)), outbox: out?.id || null,
        problem: m.status === "ready" ? failed.find((o) => o.mail_id === m.id)?.problem || null : null,
      };
    }),
    // Sent, or on their way out from Gmail, so the lists can say so right away.
    queued: outbox.filter((o) => !o.mail_id && o.status !== "failed").map((o) => ({ action: "email", kind: o.kind, ref: o.ref, at: o.created_at, by: o.by_name })),
    failed: failed.filter((o) => !o.mail_id).map((o) => ({ id: o.id, to: o.sent_to, subject: o.subject, problem: o.problem, kind: o.kind, ref: o.ref, text: o.body })),
    late: going.filter((o) => o.created_at < ago(LATE)).map((o) => ({ id: o.id, to: o.sent_to, subject: o.subject || "(no subject)", from: o.mailbox, queued: o.status === "queued" })),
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
// A little longer than the page shows Undo for, so Undo always works while it's there.
export const UNDO_MS = 65_000;

async function sendReply(me, { id, text, all, checked, was }) {
  const t = tables(me);
  const m = await find(me, t, id);
  const body = String(text || "").trim();
  if (!body || body.length > 10_000) throw fail("Write the reply first.");
  if (!["waiting", "ready"].includes(m.status)) throw fail("This one has already been handled.", 409);
  if (m.extra?.partial) throw fail("This one couldn't be read here. Answer it in Gmail.");
  // What he wrote for their last email has moved here since the page was loaded.
  if (m.notes?.movedText && was !== undefined && (was || "") !== (m.reply || "")) throw fail("They wrote again before your last reply went out, so it's here now. Look at it before you send.", 409);
  if ((m.check_first || answersTo(m.extra?.from || m.from_email, m.extra?.replyTo).differs) && checked !== true) throw fail("Tick the box to say you've checked it first.");
  if (checked !== true && m.notes?.offered?.length) {
    const mine = await boxes(me, t);
    const lost = lostTimes(body, m, mine, await offers(t, mine));
    if (lost.length) throw fail(`${lost.join(" ")} Change it, or refresh the page to check it and send it anyway.`);
  }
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
  const every = await t.mailboxes.list(owned(me));
  if (!every.length) return null;
  const mine = every.filter((b) => canSend(b) && (!b.business || b.business === OFFICE.name));
  const box = mine.find((b) => b.address === lower(me.email)) || mine[0];
  // The same email pressed twice, or sent again after the connection dropped.
  // Looked for in every account, also one that has stopped since, and counted as
  // the same for a day after it went.
  const mark = createHash("sha256").update(`${kind}:${ref}:${to}:${text}`).digest("hex");
  const before = await t.outbox.list({ mailbox: every.map((b) => b.address), status: ["queued", "claimed", "sent"], kind, ref: String(ref) }, { since: ["created_at", ago(DAY)] });
  const twin = before.find((o) => createHash("sha256").update(`${o.kind}:${o.ref}:${o.sent_to}:${o.body}`).digest("hex") === mark);
  const going = () => new Date(Date.now() + UNDO_MS).toISOString();
  if (twin) {
    if (twin.status === "queued" && !canSend(every.find((b) => b.address === twin.mailbox))) throw fail(`This one is already waiting to go out from ${twin.mailbox}, which has stopped checking in. Reconnect that account in Settings and it goes out by itself.`, 409);
    // The page shows Undo for it again, so it waits that long again.
    const [again] = twin.status === "queued" ? await t.outbox.change({ id: twin.id, status: "queued" }, { send_after: going() }) : [];
    return { from: twin.mailbox, outbox: twin.id, already: !again };
  }
  if (!box) return null;
  const row = await t.outbox.add({ mailbox: box.address, kind, ref: String(ref), sent_to: to, subject, body: text, send_after: going(), by_name: me.name || me.email });
  return { from: row.mailbox, outbox: row.id, already: false };
}

// ── Everything else on the tab ───────────────────────────────────────────────
async function handled(me, { id }) {
  const t = tables(me);
  const m = await find(me, t, id);
  const [mine] = await t.mail.change({ id: m.id, status: ["waiting", "ready"] }, { status: "done", handled_at: now() });
  // Send was pressed on it in another window. Read again, because that may be a moment ago.
  if (!mine && ["sending", "sent"].includes((await find(me, t, id)).status)) throw fail("The reply to this one is already on its way out.", 409);
  return { ok: true };
}
// It stays put back: box.js won't close it again for what was there before now,
// and one that has been read already is his to write, not Claude's to judge again.
async function reopen(me, { id }) {
  const t = tables(me);
  const m = await find(me, t, id);
  const his = m.drafted_at || m.extra?.partial || m.extra?.started;
  await t.mail.change({ id: m.id, status: ["done", "answered"] }, { status: m.reply ? "ready" : "waiting", handled_at: null, ...(m.gmail_draft === "none" ? { gmail_draft: null } : {}), tries: m.reply ? m.tries : his ? MAX_TRIES : 0, extra: { ...m.extra, reopened: now() } });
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
  // Adding it again would stop the script that's in there now, without a word.
  if (had && business !== undefined) throw fail("That account is already on your list. To set it up again, open its steps there.", 409);
  const key = newKey();
  const name = String(business ?? had?.business ?? OFFICE.name).trim().slice(0, 100) || OFFICE.name;
  const row = {
    address: to, ...owned(me), business: name, calendar: calendar === undefined ? Boolean(had?.calendar) : Boolean(calendar),
    sign_off: had && had.business === name && had.sign_off ? had.sign_off : ["Thank you,", me.name || "", name].filter(Boolean).join("\n"),
    key_hash: fingerprint(key),
  };
  if (isSample(me)) return { script: gmailScript({ server: `${site()}/api/office/gmail`, key: "sample-key-that-does-not-work", calendar: row.calendar }) };
  await t.mailboxes.put(row, "address");
  // Only the old script knows whether these went, so the new one never gets them.
  // An answer to somebody is safe: the new script can see it in the conversation.
  await t.outbox.change({ mailbox: to, status: "claimed", mail_id: null }, { status: "failed", problem: UNSURE });
  return { script: gmailScript({ server: `${site()}/api/office/gmail`, key, calendar: row.calendar }) };
}

// Takes an account off the dashboard. Its saved email goes with it and stays in Gmail.
async function disconnect(me, { address }) {
  const t = tables(me);
  const box = (await boxes(me, t)).find((b) => b.address === lower(address));
  if (!box) return { ok: true }; // pressed again because the first answer got lost
  const going = await t.outbox.list({ mailbox: box.address, status: ["queued", "claimed"] });
  if (going.some((o) => o.status === "queued" || o.claimed_at > ago(10 * MIN))) throw fail(`An email from ${box.address} hasn't gone out yet. Undo it, or wait until it has gone, then remove the account.`, 409);
  await t.mailboxes.remove({ address: box.address, ...owned(me) });
  // The database clears these by itself. The sample's copy in memory doesn't.
  if (isSample(me)) for (const x of [t.mail, t.outbox]) await x.remove({ mailbox: box.address });
  return { ok: true };
}

async function dismiss(me, { id }) {
  const t = tables(me);
  const names = (await boxes(me, t)).map((b) => b.address);
  if (names.length) await t.outbox.change({ id: String(id), mailbox: names, status: "failed" }, { status: "cancelled" });
  return { ok: true };
}

const ACTIONS = { send: sendReply, undo, handled, reopen, addTask, task, answer, connect, disconnect, dismiss };
export async function atDesk(me, input) {
  const action = Object.hasOwn(ACTIONS, input?.do) ? ACTIONS[input.do] : null;
  if (!action) throw fail("That isn't something this page can do.");
  return action(me, input);
}
