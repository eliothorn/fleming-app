// Scheduled: fill in Buildium work orders that were raised with blank details,
// using the resident's own description from the request. See
// realBuildium.fillBlankWorkDetails for exactly what it will and won't touch.
//
// Who can run it:
//  - Vercel's scheduler, which sends "Authorization: Bearer <CRON_SECRET>".
//    That is the only caller that can make it write, and only while
//    WORKORDER_AUTOFILL=true (on top of the Buildium work-order write switch).
//  - A signed-in employee, preview only: /api/cron/fill-work-details shows what
//    the next run would fill without changing anything.
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/auth/session";
import { isBuildiumLive, isWorkDetailsAutofillEnabled } from "@/lib/env";
import { realBuildium } from "@/lib/buildium/real";
import { setWriteActor } from "@/lib/buildium/writeLog";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const fromScheduler = Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`;

  if (!fromScheduler) {
    const me = await getServerUser(request);
    if (!me || me.role !== "employee") {
      return NextResponse.json({ error: "Employees only." }, { status: 403 });
    }
    if (me.demo) return NextResponse.json({ error: "This isn't available for a sample account." }, { status: 403 });
  }

  if (!isBuildiumLive()) {
    return NextResponse.json({ ok: true, note: "Buildium isn't live in this deployment; nothing to fill." });
  }

  const enabled = isWorkDetailsAutofillEnabled();
  // A person can only ever look. The scheduler writes only when switched on.
  const preview = !fromScheduler || !enabled;

  try {
    setWriteActor({ email: "auto-fill (scheduled)", role: "system" });
    const result = await realBuildium.fillBlankWorkDetails({ preview });
    return NextResponse.json({ ok: true, enabled, preview, ...result });
  } catch (e) {
    return NextResponse.json({ ok: false, enabled, preview, error: e?.message || "Run failed." }, { status: 502 });
  } finally {
    setWriteActor(null);
  }
}
