// Scheduled: checks Buildium for the office dashboard at 6 in the morning and 6
// in the evening, Pennsylvania time.
//
// The scheduler runs on London time and can start a job up to an hour late, so
// this is asked to run several times around each 6 o'clock. Each run does only
// what hasn't been done since the last 6 o'clock, so an early one does nothing
// and a later one makes up for a check that failed.
import { NextResponse } from "next/server";
import { recheckStaff } from "@/lib/auth/supabaseBackend";
import { isBuildiumLive } from "@/lib/env";
import { edition, loadCheckIn, writeCheckIn } from "@/lib/office/checkin";
import { clearOld } from "@/lib/office/mail/box";
import { claudeReady } from "@/lib/office/mail/claude";
import { checkPart, isDue, PARTS, savedParts } from "@/lib/office/saved";
import { addDays, eastern } from "@/lib/office/times";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  if (!isBuildiumLive()) return NextResponse.json({ ok: true, note: "Buildium isn't live here." });
  await recheckStaff().catch((e) => console.error("[office refresh] staff:", e?.message || e));
  try {
    const saved = await savedParts(null);
    const due = PARTS.filter((p) => isDue(saved[p]) || saved[p].data?.pending);
    const done = {};
    for (const part of due) {
      const r = await checkPart(null, part, { budgetMs: 20_000 });
      done[part] = r.problem ? "failed" : r.data.pending ? `${r.data.pending} sent dates left` : "ok";
    }
    // With nothing due there is time for the small jobs.
    if (!due.length) {
      await clearOld();
      const today = eastern().date; const e = edition(today);
      if (claudeReady() && today >= addDays(e.from, -7) && !(await loadCheckIn(null, today)).body) { await writeCheckIn(null, today); done.checkin = "written"; }
    }
    return NextResponse.json({ ok: !Object.values(done).includes("failed"), done });
  } catch (e) {
    console.error("[office refresh]", e?.message || e);
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
