// Chat and announcements: every rule about who may see or send what is here.
//
//   Staff          can message anyone on the app, and send announcements.
//   Everyone else  can always message the office and any member of staff, and
//                  can message other residents, owners and contractors once
//                  BOTH people have chosen to be findable.
//   Not linked     (the office hasn't matched their email to a person) can only
//                  reach the office. Anybody can sign up with any address, so
//                  an unmatched account must never see who else lives here.
//
// People who aren't staff see each other as a first name and last initial.
// Units, emails and phone numbers are only ever sent to staff.
import { randomUUID } from "node:crypto";
import { isSupabaseConfigured } from "../env.js";
import { sendPushMany, reachableUsers } from "../push.js";
import { sendEmailBatch, emailConfigured, wrap, button, esc } from "../notify.js";
import { dbStore } from "./db.js";
import { memoryStore } from "./memory.js";

const store = () => (isSupabaseConfigured() ? dbStore : memoryStore);

export const OFFICE = "Stephen Fleming Realty";
export const MAX_BODY = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The email plan allows 100 a day for the whole app, and sign-in links come out
// of the same 100. Chat stops here so nobody is locked out by an announcement.
const EMAILS_PER_DAY = () => {
  const n = Number(process.env.MESSAGE_EMAILS_PER_DAY);
  return Number.isFinite(n) && n >= 0 && process.env.MESSAGE_EMAILS_PER_DAY ? Math.trunc(n) : 60;
};

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();

// ── People ────────────────────────────────────────────────────────────────────
const isStaff = (p) => p?.role === "employee";
const linked = (p) => isStaff(p) || p?.matched === true;
const sameWorld = (a, b) => Boolean(a?.demo) === Boolean(b?.demo);
// The seeded logins share a published password; they are not people.
const isSeed = (p) => isSupabaseConfigured() && String(p?.email || "").toLowerCase().endsWith("@fleming.test");

const ROLE_WORD = { employee: "Office staff", resident: "Resident", owner: "Owner", vendor: "Contractor", applicant: "Applicant" };
const rawName = (p) => {
  const n = String(p?.entity?.name || "").trim();
  return n.includes("@") ? "" : n;
};
const COMPANY = /\b(llc|l\.l\.c|inc|corp|company|co|lp|llp|trust|properties|realty|holdings|group|partners|services|hvac|plumbing|electric|construction)\b\.?/i;

function shortName(p) {
  const n = rawName(p);
  if (!n) return ROLE_WORD[p?.role] || "Someone";
  if (p.role === "vendor" || COMPANY.test(n)) return n;
  const parts = n.split(/\s+/);
  return parts.length < 2 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
// What `viewer` is shown for `p`.
const nameFor = (viewer, p) => {
  if (!p) return "Someone who left";
  if (isStaff(viewer)) return rawName(p) || p.email;
  return isStaff(p) ? rawName(p) || "Office staff" : shortName(p);
};
const subFor = (viewer, p) => {
  if (!p) return "";
  const role = isStaff(p) ? OFFICE : ROLE_WORD[p.role] || "";
  if (!isStaff(viewer) || isStaff(p)) return role;
  if (!linked(p)) return "Not linked to a unit yet";
  const where = [p.entity?.unit, p.entity?.address].filter((x) => x && !/^[-—]$/.test(x) && x !== "Pending assignment").join(" · ");
  return [role, where || (p.role === "vendor" ? p.entity?.sub : "")].filter(Boolean).join(" · ");
};
const card = (viewer, p) => ({ id: p.id, name: nameFor(viewer, p), sub: subFor(viewer, p), role: p.role });

// ── Who may reach whom ────────────────────────────────────────────────────────
const blockedBetween = (blocks, a, b) =>
  blocks.some((x) => (x.blocker === a && x.blocked === b) || (x.blocker === b && x.blocked === a));

// Why `me` cannot START a chat with `p`, or null when they can.
async function cannotStart(me, p) {
  if (!p || p.id === me.id || !sameWorld(me, p) || isSeed(p)) return "That person isn't on the app.";
  if (isStaff(me)) return null;
  if (!linked(me)) return "Your account isn't linked to a unit yet. You can message the office in the meantime.";
  if (isStaff(p)) return null;
  const s = store();
  const [mine, theirs, blocks] = await Promise.all([s.findableFor(me.id), s.findableFor(p.id), s.blocks(me.id)]);
  if (!linked(p) || theirs !== true || blockedBetween(blocks, me.id, p.id)) return "That person isn't taking messages.";
  if (mine !== true) return "Turn on chats with other people first.";
  return null;
}

function canRead(me, conv, people) {
  if (!conv) return false;
  if (conv.user_a === me.id || conv.user_b === me.id) return true;
  if (conv.kind !== "office" || !isStaff(me)) return false;
  const subject = people.get(conv.user_a);
  return Boolean(subject) && sameWorld(me, subject);
}

const byId = (list) => new Map(list.map((p) => [p.id, p]));
const otherId = (conv, meId) => (conv.user_a === meId ? conv.user_b : conv.user_a);

async function readable(me, id) {
  if (!UUID.test(String(id || ""))) throw fail("That conversation isn't available.", 404);
  const conv = await store().conversation(id);
  const people = conv ? byId(await store().peopleByIds([conv.user_a, conv.user_b].filter(Boolean))) : new Map();
  // One answer for "doesn't exist" and "isn't yours", so an id can't be probed.
  if (!canRead(me, conv, people)) throw fail("That conversation isn't available.", 404);
  return { conv, people };
}

const officeRow = (userId) => ({ key: `office:${userId}`, kind: "office", user_a: userId, user_b: null });
const directRow = (a, b) => {
  const [x, y] = [a, b].sort();
  return { key: `direct:${x}:${y}`, kind: "direct", user_a: x, user_b: y };
};

// ── Reading ───────────────────────────────────────────────────────────────────
// The last thing said, as `me` should see it. Staff looking at somebody else's
// office conversation skip announcements: a question is still waiting for an
// answer after one has gone out on top of it.
function latest(conv, me) {
  return conv.kind === "office" && conv.user_a !== me.id
    ? { at: conv.chat_at, sender: conv.chat_sender, body: conv.chat_body, answered: conv.chat_from_office }
    : { at: conv.last_at, sender: conv.last_sender, body: conv.last_body, answered: false };
}

// `answered`: a colleague has already dealt with it.
const isUnread = (last, me, readAt) =>
  Boolean(last.at) && last.sender !== me.id && !last.answered && (!readAt || new Date(last.at) > new Date(readAt));

function describe(me, conv, people) {
  if (conv.kind === "office" && conv.user_a === me.id) {
    return { title: OFFICE, sub: isStaff(me) ? "Announcements to you" : "Everyone in the office can answer", role: "office", personId: null };
  }
  const p = people.get(conv.kind === "office" ? conv.user_a : otherId(conv, me.id));
  return { title: nameFor(me, p), sub: subFor(me, p), role: p?.role || "resident", personId: p?.id || null };
}

export async function inbox(me) {
  const s = store();
  const all = await s.conversationsFor(me.id, { office: isStaff(me) && !me.demo });
  const [people, reads, blocks, findable, sent] = await Promise.all([
    s.peopleByIds(all.flatMap((c) => [c.user_a, c.user_b])).then(byId),
    s.reads(me.id, all.map((c) => c.id)),
    s.blocks(me.id),
    isStaff(me) ? null : s.findableFor(me.id),
    isStaff(me) && !me.demo ? s.broadcasts(10) : [],
  ]);

  const conversations = all
    .filter((c) => canRead(me, c, people))
    .map((c) => ({ c, blocked: c.kind === "direct" && blocks.some((b) => b.blocker === me.id && b.blocked === otherId(c, me.id)) }))
    .map(({ c, blocked }) => ({ c, blocked, last: latest(c, me) }))
    .map(({ c, blocked, last }) => ({
      id: c.id,
      kind: c.kind,
      ...describe(me, c, people),
      preview: last.body || "",
      mine: last.sender === me.id,
      at: last.at,
      // Still listed, quietly and last: it's the only way back to "Unblock".
      blocked,
      unread: !blocked && isUnread(last, me, reads.get(c.id)),
      // Read or not, nobody in the office has answered it yet. What the office sent
      // to one of its own staff, like an announcement, doesn't need an answer.
      waiting: isStaff(me) && !blocked && !(c.kind === "office" && c.user_a === me.id) && isUnread(last, me, null),
    }))
    .sort((a, b) => a.blocked - b.blocked || new Date(b.at) - new Date(a.at));

  return {
    conversations,
    unread: conversations.filter((c) => c.unread).length,
    canAnnounce: isStaff(me) && !me.demo,
    // null: not asked yet. Nobody unlinked is asked, because it wouldn't apply.
    findable,
    canBeFindable: !isStaff(me) && linked(me),
    myShortName: shortName(me),
    announcements: sent.map((b) => ({
      id: b.id, body: b.body, audience: b.audience, recipients: b.recipients,
      notified: b.notified, emailed: b.emailed, by: b.sender_name, at: b.created_at,
    })),
  };
}

export async function directory(me) {
  const s = store();
  const all = (await s.people()).filter((p) => p.id !== me.id && sameWorld(me, p) && !isSeed(p));
  const order = { employee: 0, vendor: 1, owner: 2, resident: 3, applicant: 4 };
  const sorted = (list) => list.sort((a, b) =>
    (order[a.role] - order[b.role]) || nameFor(me, a).localeCompare(nameFor(me, b)));

  if (isStaff(me)) {
    return { people: sorted(all).map((p) => ({ ...card(me, p), linked: linked(p) })) };
  }
  if (!linked(me)) return { people: [] };
  const staff = all.filter(isStaff);

  const [findable, blocks] = await Promise.all([s.findable(), s.blocks(me.id)]);
  const others = findable.get(me.id) === true
    ? all.filter((p) => !isStaff(p) && linked(p) && findable.get(p.id) === true && !blockedBetween(blocks, me.id, p.id))
    : [];
  return { people: sorted([...staff, ...others]).map((p) => card(me, p)) };
}

// `conversation` is an id; `to` is "office" or a person's id, for a chat that
// may not exist yet. Opening one marks it read, except with `peek`: the office
// page opens the newest one by itself, and nobody has read it then.
export async function thread(me, { conversation, to, since, peek }) {
  const s = store();
  let conv = null, people = new Map();
  if (conversation) ({ conv, people } = await readable(me, conversation));
  else if (to === "office") {
    conv = await s.conversationByKey(officeRow(me.id).key);
    people = byId(await s.peopleByIds([me.id]));
  } else {
    const [p] = UUID.test(String(to || "")) || !isSupabaseConfigured() ? await s.peopleByIds([String(to)]) : [];
    conv = p ? await s.conversationByKey(directRow(me.id, p.id).key) : null;
    const why = conv ? null : await cannotStart(me, p);
    if (why) throw fail(why, 403);
    people = byId([p]);
  }

  const header = conv
    ? { id: conv.id, kind: conv.kind, ...describe(me, conv, people) }
    : to === "office"
      ? { id: null, kind: "office", title: OFFICE, sub: "Everyone in the office can answer", role: "office", personId: null }
      : { ...card(me, people.get(to)), id: null, kind: "direct", title: nameFor(me, people.get(to)), personId: to };

  const other = conv?.kind === "direct" || !conv ? people.get(header.personId) : null;
  const blocks = other && !isStaff(other) && !isStaff(me) ? await s.blocks(me.id) : [];
  const iBlocked = blocks.some((b) => b.blocker === me.id && b.blocked === other?.id);
  const closed = iBlocked ? "You blocked this person."
    : blockedBetween(blocks, me.id, other?.id) ? "This person isn't taking messages." : null;

  const rows = conv ? await s.messages(conv.id, { since: since && !Number.isNaN(Date.parse(since)) ? since : undefined }) : [];
  const newest = rows[rows.length - 1]?.created_at;
  if (newest && !peek && (!since || new Date(newest) > new Date(since))) {
    // The newest message actually sent to this screen, not "now": one that
    // lands a moment later must still show as unread.
    await s.setRead(conv.id, me.id, newest);
  }

  // In an office conversation staff answer by name, so the resident knows who.
  // Staff reading a report are told exactly who it is about; the resident who
  // raised it only ever sees the short name.
  const reported = isStaff(me) && conv?.kind === "office" && conv.user_a !== me.id
    ? await s.reportsByNotice(rows.map((m) => m.id)) : new Map();
  const authors = byId(await s.peopleByIds([...rows.map((m) => m.sender_id), ...reported.values()].filter((id) => id && !people.has(id))));
  const who = (id) => people.get(id) || authors.get(id);

  return {
    conversation: {
      ...header,
      closed,
      iBlocked,
      // Blocking the office would mean missing notices about your own home.
      canBlock: Boolean(other) && !isStaff(me) && !isStaff(other),
      canReport: !isStaff(me),
    },
    messages: rows.map((m) => ({
      id: m.id,
      body: m.body,
      at: m.created_at,
      mine: m.sender_id === me.id,
      fromOffice: m.from_office,
      announcement: Boolean(m.broadcast_id),
      about: who(reported.get(m.id)) ? card(me, who(reported.get(m.id))) : null,
      author: m.sender_id === me.id ? "You"
        : m.broadcast_id && !isStaff(me) ? OFFICE
        : who(m.sender_id) ? nameFor(me, who(m.sender_id)) : m.from_office ? OFFICE : "Someone who left",
    })),
  };
}

// ── Sending ───────────────────────────────────────────────────────────────────
const cleanBody = (body) => {
  const text = String(body ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) throw fail("Write a message first.");
  if (text.length > MAX_BODY) throw fail(`That's too long. Keep it under ${MAX_BODY.toLocaleString("en-US")} characters.`);
  return text;
};
const cleanId = (id) => (UUID.test(String(id || "")) ? String(id).toLowerCase() : randomUUID());

export async function send(me, { conversation, to, id, body }) {
  const s = store();
  const text = cleanBody(body);
  const messageId = cleanId(id);

  if (!isStaff(me) && (await s.countSent(me.id, ago(5 * 60e3))) >= 30) {
    throw fail("That's a lot of messages at once. Wait a few minutes and try again.", 429);
  }

  let conv, people;
  if (conversation) {
    ({ conv, people } = await readable(me, conversation));
    const other = conv.kind === "direct" ? people.get(otherId(conv, me.id)) : null;
    if (other && !isStaff(me) && !isStaff(other) && blockedBetween(await s.blocks(me.id), me.id, other.id)) {
      throw fail("This person isn't taking messages.", 403);
    }
  } else if (to === "office") {
    [conv] = await s.ensureConversations([officeRow(me.id)]);
    people = byId(await s.peopleByIds([me.id]));
  } else {
    const [p] = UUID.test(String(to || "")) || !isSupabaseConfigured() ? await s.peopleByIds([String(to)]) : [];
    const why = await cannotStart(me, p);
    // Someone already in a chat can carry it on after either side stops being
    // findable; only a block ends it.
    const existing = p ? await s.conversationByKey(directRow(me.id, p.id).key) : null;
    if (existing) return send(me, { conversation: existing.id, id, body });
    if (why) throw fail(why, 403);
    [conv] = await s.ensureConversations([directRow(me.id, p.id)]);
    people = byId([p]);
  }

  // Pressed twice, or retried after the connection dropped on the way back.
  const before = await s.message(messageId);
  if (before) {
    if (before.sender_id !== me.id || before.conversation_id !== conv.id) throw fail("Couldn't send that. Please try again.", 409);
    return { conversation: conv.id, id: messageId, at: before.created_at };
  }

  const at = now();
  const fromOffice = conv.kind === "office" && conv.user_a !== me.id;
  await s.addMessages([{
    id: messageId, conversation_id: conv.id, sender_id: me.id, from_office: fromOffice, body: text, broadcast_id: null, created_at: at,
  }]);
  await s.setRead(conv.id, me.id, at).catch(() => {});
  // Already sent by this point. Failing to ring someone's phone is not a reason
  // to tell the sender it didn't go.
  await tellRecipients(me, conv, people, text).catch((e) => console.error("[messages] notify:", e?.message || e));
  return { conversation: conv.id, id: messageId, at };
}

async function tellRecipients(me, conv, people, text) {
  const s = store();
  let to;
  if (conv.kind === "direct") to = [people.get(otherId(conv, me.id))];
  else if (conv.user_a !== me.id) to = [people.get(conv.user_a)];
  // A question for the office rings everyone in it. The review account's
  // questions ring nobody: they aren't real.
  else to = me.demo ? [] : (await s.people()).filter((p) => isStaff(p) && p.id !== me.id && !p.demo && !isSeed(p));
  to = to.filter(Boolean);
  if (!to.length) return;

  const title = (p) => (conv.kind === "office" && conv.user_a === p.id ? OFFICE : nameFor(p, me));
  const rung = await sendPushMany(to.map((p) => p.id), (userId) => ({
    title: title(to.find((p) => p.id === userId)),
    body: text.length > 180 ? `${text.slice(0, 177)}...` : text,
    url: `/app?chat=${conv.id}`,
    tag: `chat-${conv.id}`,
  }));

  const quiet = to.filter((p) => !rung.get(p.id) && p.email);
  if (!quiet.length) return;
  // One email per conversation until they've read it. Ten quick messages are
  // ten emails otherwise.
  const ids = quiet.map((p) => p.id);
  const [emailed, read] = await Promise.all([s.lastEmails(conv.id, ids), s.readsIn(conv.id, ids)]);
  const due = quiet.filter((p) => {
    const last = emailed.get(p.id);
    return !last || (read.get(p.id) && new Date(read.get(p.id)) > new Date(last));
  });
  await emailPeople(due, conv.id, (p) => ({
    subject: `New message from ${title(p)}`,
    heading: `New message from ${esc(title(p))}`,
    text,
    link: `/app?chat=${conv.id}`,
    foot: "You won't get another email about this conversation until you've opened it.",
  }));
}

const site = () => String(process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/$/, "") || "https://www.flemingrealty.org";

const emailsLeft = async () => Math.max(0, EMAILS_PER_DAY() - (await store().emailsSince(ago(864e5))));

// Returns how many were accepted by the email service. `conversationId` is the
// chat the email is about, or null for an announcement: one of those sitting
// unread must not stop somebody hearing that their question was answered.
async function emailPeople(people, conversationId, build) {
  if (!people.length || !emailConfigured()) return 0;
  const batch = people.slice(0, await emailsLeft());
  let sent = 0;
  for (let i = 0; i < batch.length; i += 100) {
    const part = batch.slice(i, i + 100);
    const res = await sendEmailBatch(part.map((p) => {
      const m = build(p);
      return {
        to: p.email,
        subject: m.subject,
        html: wrap({
          heading: m.heading,
          intro: esc(m.text).replace(/\n/g, "<br>"),
          bodyHtml: button(`${site()}${m.link}`, "Open in the app"),
          footNote: `${m.foot} Please don't reply to this email; it doesn't reach anyone.`,
        }),
      };
    }));
    if (!res.ok) { console.error("[messages] email:", res.error); break; }
    sent += res.sent;
    await store().logEmails(part.map((p) => ({ user_id: p.id, conversation_id: conversationId })));
  }
  return sent;
}

// ── Announcements ─────────────────────────────────────────────────────────────
const AUDIENCE = {
  everyone: { label: "Everyone on the app", pick: () => true },
  resident: { label: "Residents", pick: (p) => p.role === "resident" && linked(p) },
  owner: { label: "Owners", pick: (p) => p.role === "owner" },
  vendor: { label: "Contractors", pick: (p) => p.role === "vendor" },
  employee: { label: "Office staff", pick: isStaff },
};

async function audienceOf(me, { audience, userIds }) {
  const all = (await store().people()).filter((p) => p.id !== me.id && !p.demo && !isSeed(p));
  if (audience === "custom") {
    const want = new Set(Array.isArray(userIds) ? userIds.map(String) : []);
    const people = all.filter((p) => want.has(p.id));
    const names = people.slice(0, 2).map((p) => nameFor(me, p)).join(", ");
    return { people, label: people.length > 2 ? `${names} and ${people.length - 2} more` : names };
  }
  const a = Object.hasOwn(AUDIENCE, audience) ? AUDIENCE[audience] : null;
  if (!a) throw fail("Choose who should get this.");
  return { people: all.filter(a.pick), label: a.label };
}

const officeOnly = (me) => {
  if (!isStaff(me) || me.demo) throw fail("Only the office can send announcements.", 403);
};

// What sending would do, so the confirm screen can say it before it happens.
export async function previewAnnouncement(me, input) {
  officeOnly(me);
  const { people, label } = await audienceOf(me, input);
  const rung = await reachableUsers(people.map((p) => p.id));
  const byEmail = people.filter((p) => !rung.has(p.id) && p.email).length;
  const left = emailConfigured() ? await emailsLeft() : 0;
  return {
    label, people: people.length, notify: people.filter((p) => rung.has(p.id)).length,
    canEmail: emailConfigured(), email: Math.min(byEmail, left), noEmailLeft: Math.max(0, byEmail - left),
  };
}

export async function announce(me, input) {
  officeOnly(me);
  const s = store();
  const text = cleanBody(input.body);
  if (!UUID.test(String(input.id || ""))) throw fail("Couldn't send that. Please try again.");
  const id = String(input.id).toLowerCase();
  const { people, label } = await audienceOf(me, input);
  if (!people.length) throw fail("Nobody is in that group yet.");

  const at = now();
  const isNew = await s.addBroadcast({
    id, sender_id: me.id, sender_name: rawName(me) || me.email, body: text, audience: label, recipients: people.length, created_at: at,
  });
  if (!isNew) {
    const b = await s.broadcast(id);
    return { already: true, label: b.audience, people: b.recipients, notified: b.notified, emailed: b.emailed };
  }

  let convOf;
  try {
    const convs = await s.ensureConversations(people.map((p) => officeRow(p.id)));
    convOf = new Map(convs.map((c) => [c.user_a, c.id]));
    // One insert, so it reaches everybody or nobody.
    await s.addMessages(people.map((p) => ({
      id: randomUUID(), conversation_id: convOf.get(p.id), sender_id: me.id, from_office: true, body: text, broadcast_id: id, created_at: at,
    })));
  } catch (e) {
    // Nothing was delivered; clear the record so pressing Send again works.
    await s.removeBroadcast(id).catch(() => {});
    throw e;
  }

  let notified = 0, emailed = 0;
  try {
    const rung = await sendPushMany(people.map((p) => p.id), (userId) => ({
      title: OFFICE,
      body: text.length > 180 ? `${text.slice(0, 177)}...` : text,
      url: `/app?chat=${convOf.get(userId)}`,
      tag: `news-${id}`,
    }));
    notified = people.filter((p) => rung.get(p.id)).length;
    if (input.email !== false) {
      emailed = await emailPeople(people.filter((p) => !rung.get(p.id) && p.email), null, (p) => ({
        subject: `A message from ${OFFICE}`,
        heading: `A message from ${OFFICE}`,
        text,
        link: `/app?chat=${convOf.get(p.id)}`,
        foot: "Reply in the app and only the office will see it.",
      }));
    }
  } catch (e) { console.error("[messages] announcement notify:", e?.message || e); }
  await s.updateBroadcast(id, { notified, emailed }).catch(() => {});
  return { label, people: people.length, notified, emailed };
}

// ── Safety and settings ───────────────────────────────────────────────────────
export async function setFindable(me, on) {
  if (isStaff(me) || !linked(me)) throw fail("That setting doesn't apply to your account.", 403);
  await store().setFindable(me.id, Boolean(on));
  return { findable: Boolean(on) };
}

export async function setBlock(me, { personId, on }) {
  const [p] = UUID.test(String(personId || "")) || !isSupabaseConfigured() ? await store().peopleByIds([String(personId)]) : [];
  if (!p || p.id === me.id || isStaff(me) || isStaff(p)) throw fail("You can't block that account.", 403);
  await store().setBlock(me.id, p.id, Boolean(on));
  return { blocked: Boolean(on) };
}

// A report lands in the reporter's own conversation with the office: staff are
// notified the usual way, and can answer the person who raised it.
export async function report(me, { messageId }) {
  if (isStaff(me)) throw fail("Only residents, owners and contractors report messages.", 403);
  const s = store();
  const m = UUID.test(String(messageId || "")) ? await s.message(messageId) : null;
  if (!m) throw fail("That message isn't available.", 404);
  await readable(me, m.conversation_id);
  if (m.sender_id === me.id) throw fail("That's your own message.");
  const [author] = m.sender_id ? await s.peopleByIds([m.sender_id]) : [];
  const notice = randomUUID();
  await s.addReport({ message_id: m.id, notice_id: notice, reporter_id: me.id, reported_id: m.sender_id, body: m.body, created_at: now() });
  const quote = m.body.length > 600 ? `${m.body.slice(0, 597)}...` : m.body;
  await send(me, { to: "office", id: notice, body: `I'm reporting a message from ${author ? `${nameFor(me, author)} (${ROLE_WORD[author.role] || "on the app"})` : "someone who left"}:\n\n"${quote}"` });
  return { ok: true };
}

// For a work order: are the resident and the contractor on it reachable here?
export async function orderPeople(me, { tenantId, vendorId, residentName }) {
  if (!isStaff(me)) throw fail("Not permitted.", 403);
  const all = (await store().people()).filter((p) => p.id !== me.id && sameWorld(me, p) && !isSeed(p));
  const num = (v) => (v == null || v === "" ? null : Number(v));
  const find = (role, key, id) => (num(id) == null ? null : all.find((p) => p.role === role && p.matched && num(p.entity?.[key]) === num(id)));
  // The practice data has no tenant ids, only names. Never match real people
  // by name: two residents can share one.
  const resident = find("resident", "tenantId", tenantId)
    || (!isSupabaseConfigured() && residentName ? all.find((p) => p.role === "resident" && p.entity?.name === residentName) : null);
  const vendor = find("vendor", "vendorId", vendorId);
  return { resident: resident ? card(me, resident) : null, vendor: vendor ? card(me, vendor) : null };
}
