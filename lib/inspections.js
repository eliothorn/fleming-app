// Inspection records. Durable in Supabase; demo mode (no Supabase) keeps them in
// memory. Needs supabase/inspections.sql to have been run.
//
// Photo paths point at objects in the private fleming-photos bucket; the rows
// only ever store the path, never a URL, so access always goes back through the
// signed-URL route.

import { createHash } from "node:crypto";
import { isSupabaseConfigured } from "./env.js";
import { getAdminSupabase } from "./auth/supabase.js";
import { mockStore } from "./buildium/store.js";
import { officeDate } from "./buildium/renewals.js";

// Once the database is set up it is the only place a record may live. Falling
// back to server memory when it refused a request told people a report was saved that
// was gone minutes later, and showed made-up samples as if they were real.
function unavailable(error) {
  console.error("[inspections] database:", error.message || error);
  return new Error("Our records can't be reached just now. Please try again in a minute.");
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Shape returned to the UI, matching what the screens already expect.
function toRecord(row, items = []) {
  return {
    id: row.id,
    property: row.property,
    scope: row.scope,
    by: row.performed_by_name || "Employee",
    date: row.performed_on,
    nextDate: row.next_date,
    passed: row.passed,
    failed: row.failed,
    createdAt: row.created_at,
    items: items.map((i) => ({
      id: i.id,
      label: i.label,
      category: i.category,
      critical: i.critical,
      result: i.result,
      note: i.note,
      photoPath: i.photo_path,
    })),
  };
}

export async function listInspections({ limit = 50 } = {}) {
  if (!isSupabaseConfigured()) return mockStore.listInspections();
  const { data, error } = await getAdminSupabase()
    .from("inspections")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw unavailable(error);
  return (data || []).map((r) => toRecord(r));
}

export async function getInspection(id) {
  if (!isSupabaseConfigured()) return null;
  const admin = getAdminSupabase();
  const { data: row, error } = await admin.from("inspections").select("*").eq("id", id).maybeSingle();
  // 22P02 is an id that isn't one, so there is no such report.
  if (error && error.code !== "22P02") throw unavailable(error);
  if (!row) return null;
  return toRecord(row, await itemsOf(id));
}

async function itemsOf(id) {
  const { data: items, error } = await getAdminSupabase()
    .from("inspection_items")
    .select("*")
    .eq("inspection_id", id)
    .order("position", { ascending: true });
  // A report without its checklist would read as a finished one with no detail.
  if (error) throw unavailable(error);
  return items || [];
}

// The form makes the id when it opens, so a report sent again after its answer
// was lost on the way back is the same report and not a second one.
// input: { id, property, scope, nextDate, passed, failed, items:[{label,category,critical,result,note,photoPath}] }
export async function createInspection(input, me) {
  if (!isSupabaseConfigured()) {
    return mockStore.addInspection({
      property: input.property,
      scope: input.scope,
      date: "Today",
      nextDate: input.nextDate,
      passed: input.passed,
      failed: input.failed,
      by: me?.entity?.name || "Employee",
    });
  }

  const admin = getAdminSupabase();
  let { data: row, error } = await admin
    .from("inspections")
    .insert({
      ...(UUID.test(input.id) ? { id: input.id } : {}),
      property: input.property,
      scope: input.scope,
      performed_by: me?.id ?? null,
      performed_by_name: me?.entity?.name || me?.email || "Employee",
      // The database's own date is UTC, which is already tomorrow in the evening here.
      performed_on: officeDate(),
      next_date: input.nextDate || null,
      passed: Number(input.passed) || 0,
      failed: Number(input.failed) || 0,
    })
    .select()
    .single();
  const again = error?.code === "23505";
  if (again) ({ data: row, error } = await admin.from("inspections").select("*").eq("id", input.id).maybeSingle());
  if (error) throw unavailable(error);
  // Only ever hand back a report to the person who filed it.
  if (!row || (again && (!me?.id || row.performed_by !== me.id))) throw unavailable({ message: "that id belongs to another report" });
  // Sent again after a lost answer, maybe with something corrected first. What he
  // sees on the form now is what the record has to say.
  if (again) {
    ({ data: row, error } = await admin.from("inspections").update({
      property: input.property, scope: input.scope, next_date: input.nextDate || null,
      passed: Number(input.passed) || 0, failed: Number(input.failed) || 0,
    }).eq("id", row.id).select().single());
    if (error) throw unavailable(error);
  }

  // Each line's id comes from the report and its place in the list, so two sends
  // that overlap can't put the checklist in twice.
  const lineId = (i) => createHash("sha256").update(`${row.id}:${i}`).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, "$1-$2-$3-$4-$5");
  const items = (input.items || []).map((it, i) => ({
    id: lineId(i),
    inspection_id: row.id,
    label: String(it.label || "").slice(0, 300),
    category: it.category || null,
    critical: Boolean(it.critical),
    result: it.result === "fail" ? "fail" : it.result === "pass" ? "pass" : null,
    note: it.note || null,
    photo_path: it.photoPath || null,
    position: i,
  }));
  if (items.length) {
    const { error: lost } = await admin.from("inspection_items").upsert(items);
    if (lost) {
      // Take the empty report away again, so sending it a second time doesn't
      // leave two for the same visit. One that was there before stays, and so
      // does one that a second try has filled in the meantime.
      const { data: filled, error: unread } = again ? {} : await admin.from("inspection_items").select("id").eq("inspection_id", row.id).limit(1);
      if (!again && !unread && !filled?.length) await admin.from("inspections").delete().eq("id", row.id);
      throw unavailable(lost);
    }
    if (again) {
      const { error: left } = await admin.from("inspection_items").delete().eq("inspection_id", row.id).gte("position", items.length);
      if (left) throw unavailable(left);
    }
  }

  return toRecord(row, items);
}
