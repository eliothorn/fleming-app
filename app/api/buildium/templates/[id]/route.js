import { NextResponse } from "next/server";
import { bodyOf } from "@/lib/body";
import { getServerUser } from "@/lib/auth/session";
import { updateTemplate, deleteTemplate } from "@/lib/templates";

async function requireEmployee(request) {
  const me = await getServerUser(request);
  if (!me) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (me.role !== "employee") return { error: NextResponse.json({ error: "Employees only." }, { status: 403 }) };
  return { me };
}

export async function PATCH(request, { params }) {
  const { error } = await requireEmployee(request);
  if (error) return error;
  const patch = await bodyOf(request);
  try {
    const template = await updateTemplate(params.id, patch);
    if (!template) return NextResponse.json({ error: "Template not found." }, { status: 404 });
    return NextResponse.json({ template });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}

export async function DELETE(request, { params }) {
  const { error } = await requireEmployee(request);
  if (error) return error;
  try {
    // Nothing there to delete means it is already gone, from a first press whose
    // answer was lost or by a coworker. That is what was asked for, so it is ok.
    await deleteTemplate(params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
