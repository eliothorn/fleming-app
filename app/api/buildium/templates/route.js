// Inspection templates are the company's own checklists, not Buildium data, so
// they come from the durable store rather than through buildium(). They used to
// be held in server memory and were lost on every restart.
import { NextResponse } from "next/server";
import { bodyOf } from "@/lib/body";
import { getServerUser } from "@/lib/auth/session";
import { listTemplates, createTemplate } from "@/lib/templates";

async function requireEmployee(request) {
  const me = await getServerUser(request);
  if (!me) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (me.role !== "employee") return { error: NextResponse.json({ error: "Employees only." }, { status: 403 }) };
  return { me };
}

export async function GET(request) {
  const { error } = await requireEmployee(request);
  if (error) return error;
  try {
    return NextResponse.json({ templates: await listTemplates() });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}

export async function POST(request) {
  const { error } = await requireEmployee(request);
  if (error) return error;
  const input = await bodyOf(request);
  if (!String(input.name || "").trim()) {
    return NextResponse.json({ error: "A checklist needs a name." }, { status: 400 });
  }
  try {
    return NextResponse.json({ template: await createTemplate(input) });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
