// Take a contractor off the paperwork list, or put them back. Nothing changes in
// Buildium.
import { addEntry, removeDone } from "@/lib/office/log";
import { forStaff, KINDS, refuse } from "@/lib/office/staff";

export const POST = forStaff(async (me, { kind, ref, done }) => {
  if (!KINDS.includes(kind) || !String(ref ?? "") || String(ref).length > 60) throw refuse("That isn't on this page.");
  if (!(await (done ? addEntry(me, { action: "done", kind, ref }) : removeDone(me, { kind, ref })))) throw new Error("not saved");
  return { ok: true };
});
