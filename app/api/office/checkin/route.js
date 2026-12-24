// The part of the quarterly owner email that is the same for everyone.
import { edition, loadCheckIn, saveCheckIn, writeCheckIn } from "@/lib/office/checkin";
import { claudeReady } from "@/lib/office/mail/claude";
import { forStaff, refuse } from "@/lib/office/staff";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = forStaff((me) => loadCheckIn(me));
export const POST = forStaff(async (me, { write, body, approve, key }) => {
  // A page left open past the middle of February still shows January's text,
  // which must not be filed as April's.
  const now = edition();
  if (key && key !== now.key) throw refuse(`The dashboard has moved on to the ${now.name} email. Press Refresh to see it.`, 409);
  if (write) {
    if (!claudeReady() || me.demo) throw refuse("This needs the Claude key first.");
    await writeCheckIn(me).catch((e) => { throw Object.assign(e, { show: "It couldn't find enough facts it could back up. Try again in a few minutes." }); });
  } else {
    const text = String(body || "").trim();
    if (!text || text.length > 6000) throw refuse("Check the text.");
    await saveCheckIn(me, { quarter: now.key, body: text, approve: approve === true });
  }
  return loadCheckIn(me);
});
