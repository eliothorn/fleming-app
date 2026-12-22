// Sends one email that someone in the office has read and pressed Send on. It
// goes from their own Gmail when that is connected, and otherwise from the app's
// address, with replies and a copy going to them.
import { sendEmail, esc } from "@/lib/notify";
import { BLANK } from "@/lib/office/letters";
import { addEntry } from "@/lib/office/log";
import { sendFromGmail } from "@/lib/office/mail/desk";
import { forStaff, KINDS, refuse } from "@/lib/office/staff";
import { isSample } from "@/lib/office/tables";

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
    .catch((e) => { console.error("[office email] gmail:", e?.message); throw refuse("That didn't go through. Press Send again in a minute. It won't go out twice.", 409); });
  if (queued) return { ok: true, ...queued };
  if (input.gmailOnly) throw refuse("Your Gmail isn't connected right now, so this one didn't go out.", 409);
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#222;">${esc(text).replace(/\r?\n/g, "<br>")}</div>`;
  const sent = await sendEmail({ to, subject, html, text, replyTo: me.email, bcc: me.email });
  if (!sent.ok) throw refuse(`It didn't send. ${sent.error}`, 422);
  return { ok: true, logged: await addEntry(me, entry).catch(() => false) };
});
