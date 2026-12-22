// Tick something off the dashboard, or put it back. Nothing changes in Buildium.
import { NextResponse } from "next/server";
import { addEntry, removeDone } from "@/lib/office/log";
import { officeStaff, KINDS } from "@/lib/office/staff";

export async function POST(request) {
  const { me, refuse } = await officeStaff(request);
  if (refuse) return refuse;
  const { kind, ref, done } = await request.json().catch(() => ({}));
  if (!KINDS.includes(kind) || !String(ref ?? "") || String(ref).length > 60) {
    return NextResponse.json({ error: "That isn't on this page." }, { status: 400 });
  }
  const ok = await (done ? addEntry(me, { action: "done", kind, ref }) : removeDone(me, { kind, ref })).catch(() => false);
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 502 });
}
