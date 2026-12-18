// The same wrapper for every chat route: signed in or 401, and an error that
// was written for a person reaches them; anything else is logged, not shown.
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/auth/session";

export const handle = (fn) => async (request) => {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  try {
    const input = request.method === "GET"
      ? Object.fromEntries(new URL(request.url).searchParams)
      : await request.json().catch(() => ({}));
    return NextResponse.json(await fn(me, input && typeof input === "object" ? input : {}));
  } catch (e) {
    if (!e?.status) console.error("[messages]", e);
    return NextResponse.json({ error: e?.status ? e.message : "Something went wrong. Please try again." }, { status: e?.status || 500 });
  }
};
