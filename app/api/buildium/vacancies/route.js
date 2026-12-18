// What the office is advertising to rent: the same listings as
// flemingrealty.net/rentals, which is public. Signed-in users only, because the
// app has no public pages of its own to show it on.
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/auth/session";
import { buildium } from "@/lib/buildium";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  try {
    return NextResponse.json({ vacancies: (await buildium(me).listVacancies()) || [] });
  } catch (e) {
    return NextResponse.json(
      { error: e?.message || "Could not load available units." },
      { status: 502 }
    );
  }
}
