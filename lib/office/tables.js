// The dashboard's own tables (supabase/office-daily.sql), and the same thing in
// memory for sample sign-ins and for running without a database. A sample
// sign-in never touches a real row.
import { randomUUID } from "node:crypto";
import { getAdminSupabase } from "../auth/supabase.js";
import { isSupabaseConfigured } from "../env.js";

const CAP = 1000; // the most Supabase hands back at once

function database(name) {
  const where = (q, match) => Object.entries(match).reduce((q, [k, v]) =>
    (Array.isArray(v) ? q.in(k, v) : v === null ? q.is(k, null) : q.eq(k, v)), q);
  const run = async (q) => {
    const { data, error } = await q;
    if (error) throw new Error(`${name}: ${error.message}`);
    return data;
  };
  const from = () => getAdminSupabase().from(name);
  return {
    list: (match = {}, { newest, limit = CAP, since } = {}) => {
      let q = where(from().select("*"), match);
      if (since) q = q.gte(...since);
      if (newest) q = q.order(newest, { ascending: false });
      return run(q.limit(limit));
    },
    add: async (row) => (await run(from().insert(row).select()))[0],
    put: async (row, key) => (await run(from().upsert(row, { onConflict: key }).select()))[0],
    // Adds only the rows that aren't there yet, and hands those back.
    addNew: (rows, key) => run(from().upsert(rows, { onConflict: key, ignoreDuplicates: true, defaultToNull: false }).select()),
    // Changes the rows that still match at that moment, and hands those back.
    change: (match, patch) => run(where(from().update(patch), match).select()),
    remove: (match) => run(where(from().delete(), match).select()),
    removeOlder: (match, column, before) => run(where(from().delete(), match).lt(column, before).select("*")),
  };
}

const DEFAULTS = {
  office_mail: { status: "waiting", tries: 0, check_first: false, reply: null, gmail_draft: null },
  office_outbox: { status: "queued", reply_all: false, mail_id: null },
  office_tasks: { done_at: null },
  office_mailboxes: { calendar: false },
};

function memory(name) {
  const all = () => ((globalThis.__flOfficeTables ||= {})[name] ||= []);
  const hit = (r, match) => Object.entries(match).every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : (r[k] ?? null) === v));
  const make = (row) => { const r = { id: randomUUID(), created_at: new Date().toISOString(), ...DEFAULTS[name], ...row }; all().push(r); return { ...r }; };
  const same = (row, key) => all().find((r) => key.split(",").every((k) => r[k] === row[k]));
  const take = (test) => { const out = all().filter(test); globalThis.__flOfficeTables[name] = all().filter((r) => !test(r)); return out; };
  return {
    async list(match = {}, { newest, limit = CAP, since } = {}) {
      const out = all().filter((r) => hit(r, match) && (!since || r[since[0]] >= since[1])).map((r) => ({ ...r }));
      if (newest) out.sort((a, b) => String(b[newest]).localeCompare(String(a[newest])));
      return out.slice(0, limit);
    },
    add: async (row) => make(row),
    async put(row, key) { const had = same(row, key); return had ? { ...Object.assign(had, row) } : make(row); },
    addNew: async (rows, key) => rows.filter((r) => !same(r, key)).map(make),
    change: async (match, patch) => all().filter((r) => hit(r, match)).map((r) => ({ ...Object.assign(r, patch) })),
    remove: async (match) => take((r) => hit(r, match)),
    removeOlder: async (match, column, before) => take((r) => hit(r, match) && r[column] && r[column] < before),
  };
}

const NAMES = ["saved", "marks", "mailboxes", "mail", "outbox", "tasks", "rules", "checkins"];
const set = (kind) => Object.fromEntries(NAMES.map((n) => [n, kind(`office_${n}`)]));
// `me` is null for the scheduler, which works on the real tables.
export const isSample = (me) => Boolean(me?.demo) || /@fleming\.test$/.test(me?.email || "") || !isSupabaseConfigured();
export const tables = (me) => (isSample(me) ? set(memory) : set(database));
// For the scheduler and the Gmail script, which have no signed-in person.
export const officeTables = () => (isSupabaseConfigured() ? set(database) : set(memory));
