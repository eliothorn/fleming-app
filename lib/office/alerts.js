// What has happened in the app lately that the office should know about, newest
// first. Chats are separate (lib/messages). Each source is read on its own, so
// one that fails is named on the page instead of quietly leaving a gap.
import { getAdminSupabase } from "../auth/supabase.js";
import { isSample } from "./tables.js";

const DAYS = 14;
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const STATUS = { New: "marked new", InProgress: "marked in progress", Deferred: "put on hold", Completed: "marked completed", Closed: "closed" };
const ROLE = { resident: "Resident", owner: "Owner", vendor: "Contractor", applicant: "Applicant" };

async function rows(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

// Everything the app tried to change in Buildium.
export function fromWrites(list) {
  return list.flatMap((w) => {
    const task = w.request_payload || {};
    const title = task.Title || w.before_snapshot?.Title || "a request";
    const by = w.actor_role === "employee" ? "Someone in the office" : w.actor_role === "vendor" ? "The contractor" : w.actor_role === "resident" ? "A resident" : "The app";
    if (w.outcome === "failed") {
      // The hourly job tries again by itself, so its misses aren't news.
      if (w.actor_role === "system") return [];
      return [{ id: `write-${w.id}`, kind: "failed", at: w.at, title: `"${title}" didn't save to Buildium`, sub: `${by} tried this from the app. Check it in Buildium` }];
    }
    if (w.outcome !== "succeeded" || w.actor_role === "system") return [];
    if (/workorders/i.test(w.path)) return [{ id: `write-${w.id}`, kind: "assigned", at: w.at, title: `A contractor was assigned to "${title}"`, sub: `${by} did this in the app` }];
    if (w.method === "POST") return [{ id: `write-${w.id}`, kind: "request", at: w.at, title: `New repair request: ${title}`, sub: `${by} sent it from the app` }];
    const was = w.before_snapshot?.TaskStatus; const is = task.TaskStatus;
    if (!is || was === is) return [{ id: `write-${w.id}`, kind: "status", at: w.at, title: `"${title}" was updated`, sub: `${by} did this in the app` }];
    return [{ id: `write-${w.id}`, kind: "status", at: w.at, title: `"${title}" was ${STATUS[is] || "updated"}`, sub: `${by} did this in the app` }];
  });
}

export async function loadAlerts(me) {
  if (isSample(me)) return { alerts: sample(), missing: [] };
  const db = getAdminSupabase();
  const since = ago(DAYS);
  const sources = {
    "changes in Buildium": async () => fromWrites(await rows(db.from("buildium_writes")
      .select("id, at, actor_role, method, path, outcome, request_payload, before_snapshot").gte("at", since).order("at", { ascending: false }).limit(300))),
    inspections: async () => (await rows(db.from("inspections").select("id, property, scope, performed_by_name, passed, failed, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(100)))
      .map((i) => ({ id: `inspection-${i.id}`, kind: "inspection", at: i.created_at, title: `Inspection finished at ${[i.property, i.scope].filter(Boolean).join(", ")}`, sub: `${i.failed ? `${n(i.failed, "item")} failed` : "Everything passed"}${i.performed_by_name ? `. Done by ${i.performed_by_name}` : ""}` })),
    "new accounts": async () => (await rows(db.from("profiles").select("id, email, role, entity, matched, created_at").eq("demo", false).neq("role", "employee").gte("created_at", since).order("created_at", { ascending: false }).limit(200)))
      .filter((p) => !/@fleming\.test$/i.test(p.email))
      .map((p) => {
        const name = String(p.entity?.name || "").includes("@") || !p.entity?.name ? p.email : p.entity.name;
        return p.matched ? { id: `account-${p.id}`, kind: "joined", at: p.created_at, title: `${name} joined the app`, sub: ROLE[p.role] || "" }
          : { id: `account-${p.id}`, kind: "unmatched", at: p.created_at, title: `${name} signed up but isn't linked to a home`, sub: `${p.email} isn't in Buildium. Add it to their record there and they'll be linked the next time they sign in` };
      }),
    "reported messages": async () => (await rows(db.from("message_reports").select("*").gte("created_at", since).limit(50)))
      .map((r) => ({ id: `report-${r.id || r.message_id}`, kind: "report", at: r.created_at, title: "Someone reported a message", sub: "It's in Messages, under their name" })),
  };
  const names = Object.keys(sources);
  const got = await Promise.allSettled(names.map((k) => sources[k]()));
  got.forEach((g, i) => { if (g.status === "rejected") console.error(`[office alerts] ${names[i]}:`, g.reason?.message); });
  return {
    alerts: got.flatMap((g) => (g.status === "fulfilled" ? g.value : [])).sort((a, b) => b.at.localeCompare(a.at)),
    missing: names.filter((_, i) => got[i].status === "rejected"),
  };
}

const sample = () => [
  { id: "s1", kind: "request", at: ago(0.1), title: "New repair request: Bathroom fan is loud", sub: "A resident sent it from the app" },
  { id: "s2", kind: "unmatched", at: ago(0.6), title: "jordan.p@example.com signed up but isn't linked to a home", sub: "jordan.p@example.com isn't in Buildium. Add it to their record there and they'll be linked the next time they sign in" },
  { id: "s3", kind: "inspection", at: ago(1.2), title: "Inspection finished at 9 Juniper Row, Unit 2A", sub: "2 items failed. Done by Marcus Johnson" },
  { id: "s4", kind: "status", at: ago(2), title: '"Garage door sensor" was marked completed', sub: "The contractor did this in the app" },
  { id: "s5", kind: "joined", at: ago(3), title: "Tanya R. joined the app", sub: "Resident" },
];
