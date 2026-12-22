// The office dashboard's lists. Employees only, and it only reads.
//
//   ?part=rent  rent paid on paper, asked for on its own because it is slower
//   ?fresh=1    skip the few minutes of memory and ask Buildium again
import { NextResponse } from "next/server";
import { buildium } from "@/lib/buildium";
import { getAdminSupabase } from "@/lib/auth/supabase";
import { isSupabaseConfigured } from "@/lib/env";
import { listEntries } from "@/lib/office/log";
import { officeStaff } from "@/lib/office/staff";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Tenants with an app account, or null when that can't be read, so the page
// leaves the column blank instead of saying nobody has signed up.
async function tenantsInApp() {
  if (!isSupabaseConfigured()) return null;
  const { data, error } = await getAdminSupabase().from("profiles").select("entity").eq("role", "resident").limit(5000);
  return error ? null : new Set(data.map((p) => Number(p.entity?.tenantId)).filter(Boolean));
}

export async function GET(request) {
  const { me, refuse } = await officeStaff(request);
  if (refuse) return refuse;
  const params = new URL(request.url).searchParams;
  const fresh = params.has("fresh");
  const headers = { "Cache-Control": "no-store" };
  try {
    if (params.get("part") === "rent") {
      return NextResponse.json(await buildium(me).officePaperRent({ fresh }), { headers });
    }
    const [inApp, log] = await Promise.all([
      me.demo ? null : tenantsInApp(),
      listEntries(me).catch((e) => { console.error("[office log]", e.message); return null; }),
    ]);
    const lists = await buildium(me).officeLists({ inApp, fresh });
    return NextResponse.json({ ...lists, log: log || [], logFailed: !log }, { headers });
  } catch (e) {
    console.error("[office]", e?.message || e);
    return NextResponse.json({ error: "Couldn't load this from Buildium. Try again in a minute." }, { status: 502, headers });
  }
}
