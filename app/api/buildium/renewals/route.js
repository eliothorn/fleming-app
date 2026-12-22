// Lease renewals for the office: what is ending, whether an offer went out and
// when, and how each one stands.
//
// Employees only, and read only: it carries tenant names, contact details and
// rent for the whole portfolio.
//
//   ?summary=1  just the counts, for the home screen
//   ?quick=1    the leases without the sent dates, so the list shows at once
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/auth/session";
import { buildium } from "@/lib/buildium";
import { renewalCounts } from "@/lib/buildium/renewals";
import { remember } from "@/lib/office/saved";

export const maxDuration = 60;

export async function GET(request) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (me.role !== "employee") {
    return NextResponse.json({ error: "Employees only." }, { status: 403 });
  }

  const params = new URL(request.url).searchParams;
  const summary = params.has("summary");
  const quick = params.has("quick");
  try {
    const { rows, pending, total } = await buildium(me).listRenewals({ sent: !summary && !quick, remember });
    const counts = renewalCounts(rows);
    return NextResponse.json(
      summary ? { counts } : { counts, renewals: rows, pending, total },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("[renewals]", e?.message || e);
    return NextResponse.json({ error: "Could not load the renewals from Buildium." }, { status: 502 });
  }
}
