// Where chat lives once Supabase is configured. See supabase/messages.sql.
//
// Nothing here decides who may see what; lib/messages/index.js does that. This
// file and memory.js offer the same functions so the rules are written once.
import { getAdminSupabase } from "../auth/supabase.js";

let client = null;
const db = () => (client ||= getAdminSupabase());

const CHUNK = 100; // ids per `in` filter; they travel in the URL
const chunks = (list) => {
  const all = [...new Set(list)].filter(Boolean);
  const out = [];
  for (let i = 0; i < all.length; i += CHUNK) out.push(all.slice(i, i + CHUNK));
  return out;
};

const missing = (e) => e && (e.code === "PGRST205" || e.code === "42P01" || /schema cache|does not exist/i.test(e.message || ""));

function must({ data, error }, doing) {
  if (!error) return data;
  const e = new Error(missing(error) ? "Messages aren't switched on yet." : `Couldn't ${doing}. Please try again.`);
  e.status = missing(error) ? 503 : 502;
  console.error(`[messages] ${doing}:`, error.message);
  throw e;
}

const PERSON = "id, email, role, entity, matched, demo";

export const dbStore = {
  async people() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = must(await db().from("profiles").select(PERSON).order("id").range(from, from + 999), "load the people on the app");
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  },
  async peopleByIds(ids) {
    const parts = await Promise.all(chunks(ids).map((c) => db().from("profiles").select(PERSON).in("id", c)));
    return parts.flatMap((p) => must(p, "load the people on the app"));
  },

  async conversation(id) {
    return must(await db().from("conversations").select("*").eq("id", id).maybeSingle(), "open that conversation");
  },
  async conversationByKey(key) {
    return must(await db().from("conversations").select("*").eq("key", key).maybeSingle(), "open that conversation");
  },
  async ensureConversations(rows) {
    for (let i = 0; i < rows.length; i += 500) {
      must(await db().from("conversations").upsert(rows.slice(i, i + 500), { onConflict: "key", ignoreDuplicates: true }), "start that conversation");
    }
    const parts = await Promise.all(chunks(rows.map((r) => r.key)).map((c) => db().from("conversations").select("*").in("key", c)));
    return parts.flatMap((p) => must(p, "start that conversation"));
  },
  async conversationsFor(userId, { office }) {
    const mine = db().from("conversations").select("*").or(`user_a.eq.${userId},user_b.eq.${userId}`)
      .not("last_at", "is", null).order("last_at", { ascending: false }).limit(200);
    const shared = office
      ? db().from("conversations").select("*").eq("kind", "office").not("chat_at", "is", null).neq("user_a", userId)
          .order("chat_at", { ascending: false }).limit(200)
      : null;
    const [a, b] = await Promise.all([mine, shared || { data: [] }]);
    return [...must(a, "load your messages"), ...must(b, "load your messages")];
  },

  async messages(conversationId, { since, limit = 200 } = {}) {
    let q = db().from("messages").select("*").eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).limit(limit);
    if (since) q = q.gte("created_at", since);
    return must(await q, "load that conversation").reverse();
  },
  async message(id) {
    return must(await db().from("messages").select("*").eq("id", id).maybeSingle(), "find that message");
  },
  async addMessages(rows) {
    must(await db().from("messages").insert(rows), "send that");
  },
  async countSent(userId, since) {
    const { count, error } = await db().from("messages").select("id", { count: "exact", head: true })
      .eq("sender_id", userId).gte("created_at", since);
    must({ data: true, error }, "send that");
    return count || 0;
  },

  async reads(userId, ids) {
    const parts = await Promise.all(chunks(ids).map((c) =>
      db().from("conversation_reads").select("conversation_id, read_at").eq("user_id", userId).in("conversation_id", c)));
    return new Map(parts.flatMap((p) => must(p, "load your messages")).map((r) => [r.conversation_id, r.read_at]));
  },
  async setRead(conversationId, userId, at) {
    must(await db().from("conversation_reads")
      .upsert({ conversation_id: conversationId, user_id: userId, read_at: at }, { onConflict: "conversation_id,user_id" }), "save that");
  },

  async findable() {
    const out = new Map();
    for (let from = 0; ; from += 1000) {
      const rows = must(await db().from("message_prefs").select("user_id, findable").order("user_id").range(from, from + 999), "load the people on the app");
      for (const r of rows) out.set(r.user_id, r.findable);
      if (rows.length < 1000) return out;
    }
  },
  async findableFor(userId) {
    return must(await db().from("message_prefs").select("findable").eq("user_id", userId).maybeSingle(), "load your settings")?.findable ?? null;
  },
  async setFindable(userId, findable) {
    must(await db().from("message_prefs").upsert({ user_id: userId, findable, updated_at: new Date().toISOString() }, { onConflict: "user_id" }), "save that");
  },

  async blocks(userId) {
    return must(await db().from("message_blocks").select("blocker, blocked").or(`blocker.eq.${userId},blocked.eq.${userId}`), "load your messages");
  },
  async setBlock(blocker, blocked, on) {
    const t = db().from("message_blocks");
    must(on
      ? await t.upsert({ blocker, blocked }, { onConflict: "blocker,blocked" })
      : await t.delete().eq("blocker", blocker).eq("blocked", blocked), "save that");
  },
  async addReport(row) {
    must(await db().from("message_reports").insert(row), "send that report");
  },

  async reportsByNotice(ids) {
    const parts = await Promise.all(chunks(ids).map((c) => db().from("message_reports").select("notice_id, reported_id").in("notice_id", c)));
    return new Map(parts.flatMap((p) => must(p, "load that conversation")).map((r) => [r.notice_id, r.reported_id]));
  },

  // False when this announcement was already sent: the id is the sender's.
  async addBroadcast(row) {
    const res = await db().from("broadcasts").insert(row);
    if (res.error?.code === "23505") return false;
    must(res, "send that");
    return true;
  },
  async updateBroadcast(id, patch) {
    must(await db().from("broadcasts").update(patch).eq("id", id), "save that");
  },
  async removeBroadcast(id) {
    must(await db().from("broadcasts").delete().eq("id", id), "undo that");
  },
  async broadcast(id) {
    return must(await db().from("broadcasts").select("*").eq("id", id).maybeSingle(), "find that announcement");
  },
  async broadcasts(limit = 10) {
    return must(await db().from("broadcasts").select("*").order("created_at", { ascending: false }).limit(limit), "load the announcements");
  },

  async emailsSince(since) {
    const { count, error } = await db().from("message_emails").select("id", { count: "exact", head: true }).gte("created_at", since);
    must({ data: true, error }, "check the email allowance");
    return count || 0;
  },
  async lastEmails(conversationId, userIds) {
    const parts = await Promise.all(chunks(userIds).map((c) =>
      db().from("message_emails").select("user_id, created_at").eq("conversation_id", conversationId).in("user_id", c)));
    const out = new Map();
    for (const r of parts.flatMap((p) => must(p, "check the email allowance"))) {
      if (!out.has(r.user_id) || out.get(r.user_id) < r.created_at) out.set(r.user_id, r.created_at);
    }
    return out;
  },
  async readsIn(conversationId, userIds) {
    const parts = await Promise.all(chunks(userIds).map((c) =>
      db().from("conversation_reads").select("user_id, read_at").eq("conversation_id", conversationId).in("user_id", c)));
    return new Map(parts.flatMap((p) => must(p, "load that conversation")).map((r) => [r.user_id, r.read_at]));
  },
  async logEmails(rows) {
    if (rows.length) must(await db().from("message_emails").insert(rows), "record the email");
  },
};
