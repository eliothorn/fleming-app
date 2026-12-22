// Sends one email that someone in the office has read and pressed Send on.
// Replies go to that person, and so does a copy.
import { NextResponse } from "next/server";
import { sendEmail, esc } from "@/lib/notify";
import { addEntry } from "@/lib/office/log";
import { officeStaff, KINDS } from "@/lib/office/staff";
import { BLANK } from "@/lib/office/letters";

export async function POST(request) {
  const { me, refuse } = await officeStaff(request);
  if (refuse) return refuse;
  const input = await request.json().catch(() => ({}));
  const [to, subject, text] = ["to", "subject", "text"].map((k) => String(input[k] ?? "").trim());
  const bad = (error) => NextResponse.json({ error }, { status: 400 });
  if (!KINDS.includes(input.kind) || !String(input.ref ?? "") || String(input.ref).length > 60) return bad("That isn't something this page can email about.");
  if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) return bad("Check the email address.");
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) return bad("Check the subject line.");
  if (!text || text.length > 10_000) return bad("Check the email text.");
  if (`${subject}${text}`.includes(BLANK)) return bad("Fill in the blanks first.");

  const entry = { action: "email", kind: input.kind, ref: input.ref, sentTo: to, subject };
  // A sample sign-in goes through the motions but nothing leaves the building.
  if (me.demo || /@fleming\.test$/.test(me.email)) {
    await addEntry({ ...me, demo: true }, entry);
    return NextResponse.json({ ok: true, sample: true });
  }
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#222;">${esc(text).replace(/\r?\n/g, "<br>")}</div>`;
  const sent = await sendEmail({ to, subject, html, text, replyTo: me.email, bcc: me.email });
  if (!sent.ok) return NextResponse.json({ error: `It didn't send. ${sent.error}` }, { status: 502 });
  const logged = await addEntry(me, entry).catch(() => false);
  return NextResponse.json({ ok: true, logged });
}
