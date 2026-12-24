// Inspection templates — the checklists staff inspect against.
//
// These were held in server memory, so a checklist someone built for the
// broker's properties disappeared on the next restart. They are the company's
// own working documents, not Buildium data, so they live in this database
// alongside the inspection reports that use them.
//
// Mirrors lib/inspections.js: durable in Supabase, and in memory only in demo
// mode (no Supabase). Needs supabase/templates.sql to have been run.

import { isSupabaseConfigured } from "./env.js";
import { getAdminSupabase } from "./auth/supabase.js";
import { mockStore } from "./buildium/store.js";

// Once the database is set up it is the only place a record may live. Falling
// back to server memory when it refused a request told people a checklist was saved that
// was gone minutes later, and showed made-up samples as if they were real.
function unavailable(error) {
  console.error("[templates] database:", error.message || error);
  return new Error("Our records can't be reached just now. Please try again in a minute.");
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Shape the screens already expect: { id, name, desc, items:[{id,category,label,critical}] }
function toTemplate(row, items = []) {
  return {
    id: row.id,
    name: row.name,
    desc: row.description || "",
    items: items.map((i) => ({
      id: i.id,
      category: i.category || "General",
      label: i.label,
      critical: Boolean(i.critical),
    })),
  };
}

// The editor sends whole items; store them positionally so order is preserved.
function toRows(templateId, items) {
  return (items || [])
    .filter((i) => String(i?.label || "").trim())
    .map((i, position) => ({
      template_id: templateId,
      label: String(i.label).trim().slice(0, 300),
      category: i.category || null,
      critical: Boolean(i.critical),
      position,
    }));
}

export async function listTemplates() {
  if (!isSupabaseConfigured()) return mockStore.listTemplates();
  const admin = getAdminSupabase();
  const { data: rows, error } = await admin
    .from("inspection_templates")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw unavailable(error);
  if (!rows?.length) return [];

  // One query for every template's items, then grouped — a per-template query
  // would be a request per checklist on every app load.
  const { data: items, error: unread } = await admin
    .from("inspection_template_items")
    .select("*")
    .in("template_id", rows.map((r) => r.id))
    .order("position", { ascending: true });
  // Checklists shown empty would be saved back empty by the next edit.
  if (unread) throw unavailable(unread);

  const byTemplate = new Map();
  for (const it of items || []) {
    const list = byTemplate.get(it.template_id) || [];
    list.push(it);
    byTemplate.set(it.template_id, list);
  }
  return rows.map((r) => toTemplate(r, byTemplate.get(r.id) || []));
}

export async function createTemplate(input) {
  if (!isSupabaseConfigured()) return mockStore.createTemplate(input);

  // The editor generates the id client-side; keep it so its React keys and any
  // optimistic row already on screen still line up.
  const id = String(input.id || `t-${Math.random().toString(36).slice(2, 8)}`);
  const name = String(input.name || "Untitled checklist").slice(0, 200);
  const admin = getAdminSupabase();
  const { data: row, error } = await admin
    .from("inspection_templates")
    .insert({ id, name, description: input.desc || null })
    .select()
    .single();
  // Already there: the first try did save and only its answer was lost on the way
  // back, so this is the same checklist sent again, perhaps renamed since. An
  // older copy of the page sends a short id that could match a coworker's
  // checklist by chance, so for those the name has to match too.
  if (error?.code === "23505" && (UUID.test(id) || (await getTemplate(id))?.name === name)) {
    const again = await updateTemplate(id, input);
    if (again) return again;
  }
  if (error) throw unavailable(error);
  const rows = toRows(id, input.items);
  if (rows.length) {
    const { error: lost } = await admin.from("inspection_template_items").insert(rows);
    if (lost) {
      // Take the empty checklist away again, so the same one can be sent again.
      await admin.from("inspection_templates").delete().eq("id", id);
      throw unavailable(lost);
    }
  }
  // It is saved by now, so failing to read it back is not a failure to save.
  return (await getTemplate(id).catch(() => null)) || toTemplate(row, rows);
}

export async function getTemplate(id) {
  if (!isSupabaseConfigured()) return null;
  const admin = getAdminSupabase();
  const { data: row, error } = await admin.from("inspection_templates").select("*").eq("id", id).maybeSingle();
  if (error) throw unavailable(error);
  if (!row) return null;
  const { data: items, error: unread } = await admin
    .from("inspection_template_items")
    .select("*")
    .eq("template_id", id)
    .order("position", { ascending: true });
  if (unread) throw unavailable(unread);
  return toTemplate(row, items || []);
}

export async function updateTemplate(id, patch) {
  if (!isSupabaseConfigured()) return mockStore.updateTemplate(id, patch);
  const admin = getAdminSupabase();
  const fields = {};
  if (patch.name != null) fields.name = String(patch.name).slice(0, 200);
  if (patch.desc != null) fields.description = patch.desc;
  fields.updated_at = new Date().toISOString();

  const { data: row, error } = await admin
    .from("inspection_templates").update(fields).eq("id", id).select().maybeSingle();
  if (error) throw unavailable(error);
  if (!row) return null;

  // Items arrive as the complete list. Replacing them wholesale keeps order
  // and deletions correct without diffing, and the editor never sends a
  // partial list. The new ones go in before the old ones come out, so a refused
  // save leaves the old checklist rather than an empty one. Only the lines that
  // were there at the start come out: two people saving at the same moment would
  // otherwise each delete the other's and leave none.
  if (Array.isArray(patch.items)) {
    const table = () => admin.from("inspection_template_items");
    const { data: old, error: unread } = await table().select("id").eq("template_id", id);
    if (unread) throw unavailable(unread);
    const rows = toRows(id, patch.items);
    if (rows.length) {
      const { error: lost } = await table().insert(rows);
      if (lost) throw unavailable(lost);
    }
    if (old?.length) {
      const { error: kept } = await table().delete().in("id", old.map((r) => r.id));
      if (kept) throw unavailable(kept);
    }
  }
  // It is saved by now, so failing to read it back is not a failure to save.
  return (await getTemplate(id).catch(() => null)) || toTemplate(row, patch.items || []);
}

export async function deleteTemplate(id) {
  if (!isSupabaseConfigured()) return mockStore.deleteTemplate(id);
  // Items go with it via the foreign key's cascade.
  const { data, error } = await getAdminSupabase().from("inspection_templates").delete().eq("id", id).select("id");
  if (error) throw unavailable(error);
  return Boolean(data?.length);
}
