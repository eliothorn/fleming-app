// Chat for the practice copy (no Supabase configured). Same functions as db.js,
// held in memory, so it is empty again whenever the server restarts.
import { devPeople } from "../auth/devStore.js";
import { randomUUID } from "node:crypto";

function mem() {
  if (!globalThis.__flMessages) {
    globalThis.__flMessages = {
      conversations: new Map(), messages: [], reads: new Map(), findable: new Map(),
      blocks: new Set(), reports: [], broadcasts: [], emails: [],
    };
  }
  return globalThis.__flMessages;
}
const copy = (v) => (v ? { ...v } : null);

function touch(m) {
  const c = mem().conversations.get(m.conversation_id);
  if (!c) return;
  const body = m.body.slice(0, 160);
  if (!c.last_at || c.last_at <= m.created_at) Object.assign(c, { last_at: m.created_at, last_sender: m.sender_id, last_body: body });
  if (!m.broadcast_id && (!c.chat_at || c.chat_at <= m.created_at)) {
    Object.assign(c, { chat_at: m.created_at, chat_sender: m.sender_id, chat_from_office: m.from_office, chat_body: body });
  }
}

export const memoryStore = {
  async people() { return devPeople(); },
  async peopleByIds(ids) { const want = new Set(ids); return devPeople().filter((p) => want.has(p.id)); },

  async conversation(id) { return copy(mem().conversations.get(id)); },
  async conversationByKey(key) { return copy([...mem().conversations.values()].find((c) => c.key === key)); },
  async ensureConversations(rows) {
    const out = [];
    for (const r of rows) {
      let c = [...mem().conversations.values()].find((x) => x.key === r.key);
      if (!c) {
        c = { id: randomUUID(), user_b: null, last_at: null, last_sender: null, last_body: null, chat_at: null, chat_sender: null, chat_from_office: false, chat_body: null, ...r };
        mem().conversations.set(c.id, c);
      }
      out.push(copy(c));
    }
    return out;
  },
  async conversationsFor(userId, { office }) {
    return [...mem().conversations.values()]
      .filter((c) => c.last_at && (c.user_a === userId || c.user_b === userId || (office && c.kind === "office" && c.chat_at)))
      .map(copy);
  },

  async messages(conversationId, { since, limit = 200 } = {}) {
    return mem().messages.filter((m) => m.conversation_id === conversationId && (!since || m.created_at >= since))
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).slice(-limit).map(copy);
  },
  async message(id) { return copy(mem().messages.find((m) => m.id === id)); },
  async addMessages(rows) { for (const m of rows) { mem().messages.push(m); touch(m); } },
  async countSent(userId, since) { return mem().messages.filter((m) => m.sender_id === userId && m.created_at >= since).length; },

  async reads(userId, ids) {
    return new Map(ids.filter((id) => mem().reads.has(`${id}|${userId}`)).map((id) => [id, mem().reads.get(`${id}|${userId}`)]));
  },
  async readsIn(conversationId, userIds) {
    return new Map(userIds.filter((u) => mem().reads.has(`${conversationId}|${u}`)).map((u) => [u, mem().reads.get(`${conversationId}|${u}`)]));
  },
  async setRead(conversationId, userId, at) { mem().reads.set(`${conversationId}|${userId}`, at); },

  async findable() { return new Map(mem().findable); },
  async findableFor(userId) { return mem().findable.get(userId) ?? null; },
  async setFindable(userId, findable) { mem().findable.set(userId, findable); },

  async blocks(userId) {
    return [...mem().blocks].map((k) => { const [blocker, blocked] = k.split("|"); return { blocker, blocked }; })
      .filter((b) => b.blocker === userId || b.blocked === userId);
  },
  async setBlock(blocker, blocked, on) { mem().blocks[on ? "add" : "delete"](`${blocker}|${blocked}`); },
  async addReport(row) { mem().reports.push(row); },
  async reportsByNotice(ids) { return new Map(mem().reports.filter((r) => ids.includes(r.notice_id)).map((r) => [r.notice_id, r.reported_id])); },

  async addBroadcast(row) {
    if (mem().broadcasts.some((b) => b.id === row.id)) return false;
    mem().broadcasts.unshift({ ...row }); return true;
  },
  async updateBroadcast(id, patch) { Object.assign(mem().broadcasts.find((b) => b.id === id) || {}, patch); },
  async removeBroadcast(id) { mem().broadcasts = mem().broadcasts.filter((b) => b.id !== id); },
  async broadcast(id) { return copy(mem().broadcasts.find((b) => b.id === id)); },
  async broadcasts(limit = 10) { return mem().broadcasts.slice(0, limit).map(copy); },

  async emailsSince(since) { return mem().emails.filter((e) => e.created_at >= since).length; },
  async lastEmails(conversationId, userIds) {
    const out = new Map();
    for (const e of mem().emails) if (e.conversation_id === conversationId && userIds.includes(e.user_id)) out.set(e.user_id, e.created_at);
    return out;
  },
  async logEmails(rows) { mem().emails.push(...rows.map((r) => ({ created_at: new Date().toISOString(), ...r }))); },
};
