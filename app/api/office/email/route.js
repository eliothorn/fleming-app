// Sends one email that someone in the office has read and pressed Send on. It
// goes from their own Gmail when that is connected, and otherwise from the app's
// address, with replies and a copy going to them.
import { createHash } from "node:crypto";
import { sendEmail, esc } from "@/lib/notify";
import { BLANK } from "@/lib/office/letters";
import { addEntry } from "@/lib/office/log";
import { sendFromGmail } from "@/lib/office/mail/desk";
import { forStaff, KINDS, refuse } from "@/lib/office/staff";
import { isSample, tables } from "@/lib/office/tables";

const DAY = 864e5;

export const POST = forStaff(async (me, input) => {
  const [to, subject, text] = ["to", "subject", "text"].map((k) => String(input[k] ?? "").trim());
  if (!KINDS.includes(input.kind) || !String(input.ref ?? "") || String(input.ref).length > 60) throw refuse("That isn't something this page can email about.");
  if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) throw refuse("Check the email address.");
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) throw refuse("Check the subject line.");
  if (!text || text.length > 10_000) throw refuse("Check the email text.");
  if (`${subject}${text}`.includes(BLANK)) throw refuse("Fill in the blanks first.");

  const entry = { action: "email", kind: input.kind, ref: input.ref, sentTo: to, subject };
  // A sample sign-in goes through the motions but nothing leaves the building.
  if (isSample(me)) {
    await addEntry({ ...me, demo: true }, entry);
    return { ok: true, sample: true };
  }
  // If this fails it may still have been put in line, so it never falls through
  // to the other way of sending. Pressing Send again finds the first one.
  const queued = await sendFromGmail(me, { to, subject, text, kind: input.kind, ref: input.ref })
    .catch((e) => { if (e?.status) throw e; console.error("[office email] gmail:", e?.message); throw refuse("That didn't go through. Press Send again in a minute. It won't go out twice.", 409); });
  if (queued) return { ok: true, ...queued };
  if (input.gmailOnly) throw refuse("Your Gmail isn't connected right now, so this one didn't go out.", 409);
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#222;">${esc(text).replace(/\r?\n/g, "<br>")}</div>`;
  // The same letter a second time within a day, from him or from somebody else in
  // the office. The list holds a mark for each one that went, never the letter.
  const { saved } = tables(me);
  const once = createHash("sha256").update(JSON.stringify([input.kind, String(input.ref), to.toLowerCase(), subject, text])).digest("hex");
  const letters = async () => Object.fromEntries(Object.entries((await saved.list({ part: "letters" }))[0]?.data || {}).filter(([, at]) => at > Date.now() - DAY));
  if ((await letters())[once]) return { ok: true, already: true };
  // The key covers what the marks can't: an answer lost on the way, and two people
  // pressing Send together. The second one's copy goes elsewhere, so it's refused.
  const sent = await sendEmail({ to, subject, html, text, replyTo: me.email, bcc: me.email, once });
  if (sent.status === 409) throw refuse("This same email is already going out, so it wasn't sent again. Refresh the page in a minute to see it on the list.", 409);
  if (!sent.ok) throw refuse(`It didn't send. ${sent.error}`, 422);
  await letters().then((had) => saved.put({ part: "letters", data: { ...had, [once]: Date.now() }, at: new Date().toISOString() }, "part"))
    .catch((e) => console.error("[office email] mark:", e?.message));
  return { ok: true, logged: await addEntry(me, entry).catch(() => false) };
});
