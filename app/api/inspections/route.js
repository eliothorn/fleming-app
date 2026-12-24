// Inspection records. Employees create and read; owners read only — they see
// completed inspections for their own properties and nothing else.
import { NextResponse } from "next/server";
import { bodyOf } from "@/lib/body";
import { getServerUser } from "@/lib/auth/session";
import { buildium } from "@/lib/buildium";
import { listInspections, createInspection } from "@/lib/inspections";
import { ownerScope, nameInScope } from "@/lib/ownerScope";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!["employee", "owner"].includes(me.role)) {
    return NextResponse.json({ error: "Not permitted." }, { status: 403 });
  }
  if (me.demo) return NextResponse.json({ error: "This isn't available for a sample account." }, { status: 403 });
  let inspections;
  try { inspections = await listInspections(); }
  catch (e) { return NextResponse.json({ error: e.message }, { status: 502 }); }
  // Inspections are stored by property name, so an owner's list is narrowed
  // by the names of the properties they own. The property list is cached.
  const scope = await ownerScope(me, me.role === "owner" ? await buildium(me).listProperties() : []);
  if (scope) inspections = inspections.filter((i) => nameInScope(scope, i.property));
  return NextResponse.json({ inspections });
}

export async function POST(request) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (me.role !== "employee") {
    return NextResponse.json({ error: "Employees only." }, { status: 403 });
  }
  if (me.demo) return NextResponse.json({ error: "This isn't available for a sample account." }, { status: 403 });
  const input = await bodyOf(request);
  if (!input.property) {
    return NextResponse.json({ error: "An inspection needs a property." }, { status: 400 });
  }
  try { return NextResponse.json({ inspection: await createInspection(input, me) }); }
  catch (e) { return NextResponse.json({ error: e.message }, { status: 502 }); }
}
