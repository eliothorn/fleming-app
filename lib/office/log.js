// What the office has already emailed or ticked off on the dashboard, so two
// people don't do the same thing twice. Holds who, what and when, never the
// email itself: the sender gets a copy of that in their own inbox.
//
// An email that went out has gone out, so a problem saving the note about it is
// reported back but never treated as a failed send.
import { getAdminSupabase } from "../auth/supabase.js";
import { isSupabaseConfigured } from "../env.js";

const TABLE = "office_log";
const local = () => (globalThis.__flOfficeLog ||= []);
const useLocal = (me) => me.demo || !isSupabaseConfigured();

export async function addEntry(me, { action, kind, ref, sentTo = null, subject = null }) {
  const row = { action, kind, ref: String(ref), by_email: me.email, by_name: me.name || null, sent_to: sentTo, subject };
  if (useLocal(me)) { local().push({ ...row, created_at: new Date().toISOString(), demo: true }); return true; }
  const { error } = await getAdminSupabase().from(TABLE).insert(row);
  if (error) console.error("[office log]", error.message);
  return !error;
}

export async function removeDone(me, { kind, ref }) {
  if (useLocal(me)) {
    globalThis.__flOfficeLog = local().filter((r) => !(r.action === "done" && r.kind === kind && r.ref === String(ref)));
    return true;
  }
  const { error } = await getAdminSupabase().from(TABLE).delete().match({ action: "done", kind, ref: String(ref) });
  if (error) console.error("[office log]", error.message);
  return !error;
}

// Newest first, one year back.
export async function listEntries(me) {
  if (useLocal(me)) return local().map(({ action, kind, ref, by_name, created_at }) => ({ action, kind, ref, by: by_name, at: created_at })).reverse();
  const since = new Date(Date.now() - 365 * 864e5).toISOString();
  const { data, error } = await getAdminSupabase().from(TABLE)
    .select("action, kind, ref, by_name, by_email, created_at").gte("created_at", since)
    .order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  return data.map((r) => ({ action: r.action, kind: r.kind, ref: r.ref, by: r.by_name || r.by_email, at: r.created_at }));
}
