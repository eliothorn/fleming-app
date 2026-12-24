import { NextResponse } from "next/server";
import { bodyOf } from "@/lib/body";
import { getServerUser } from "@/lib/auth/session";
import { createInspection } from "@/lib/inspections";

// Record a completed inspection (employee only). The owner sees it read-only.
// The app itself uses /api/inspections; this older address saves to the same
// place, where it used to keep the report in server memory and call it saved.
export async function POST(request) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (me.role !== "employee") return NextResponse.json({ error: "Employees only." }, { status: 403 });
  if (me.demo) return NextResponse.json({ error: "This isn't available for a sample account." }, { status: 403 });

  const input = await bodyOf(request);
  if (!input.property) return NextResponse.json({ error: "An inspection needs a property." }, { status: 400 });
  try {
    return NextResponse.json({ inspection: await createInspection(input, me) });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
