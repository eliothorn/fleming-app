// Checking a line off the to-do list, putting it off, or bringing it back.
// Nothing changes in Buildium.
import { doneUntil, KEY } from "@/lib/office/day";
import { isMine } from "@/lib/office/mail/desk";
import { forStaff, refuse } from "@/lib/office/staff";
import { tables } from "@/lib/office/tables";
import { eastern } from "@/lib/office/times";

export const POST = forStaff(async (me, { key, state, until, title }) => {
  if (!KEY.test(key || "")) throw refuse("That isn't on this page.");
  const { marks } = tables(me);
  // Email and the tasks in it belong to one person. Everything else is the office's.
  const own = /^(mail|task):/.test(key);
  if (own && !(await isMine(me, key))) throw refuse("That isn't here any more. Refresh the page.", 404);
  if (state === "clear") { await marks.remove({ key }); return { ok: true }; }
  if (!["done", "later"].includes(state)) throw refuse("That isn't on this page.");
  const today = eastern().date;
  if (state === "later" && !(/^\d{4}-\d{2}-\d{2}$/.test(until || "") && until > today)) throw refuse("Pick a later day.");
  const mark = await marks.put({
    key, state, until: state === "later" ? until : doneUntil(key, today),
    title: String(title || "").slice(0, 200), by_name: me.name || me.email, owner_email: own ? me.email.toLowerCase() : null, at: new Date().toISOString(),
  }, "key");
  return { mark };
});
