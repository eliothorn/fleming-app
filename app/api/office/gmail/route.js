// Where the script inside each Gmail account checks in (lib/office/mail). It has
// no signed-in person, so the key in its header is what says which account it is.
import { NextResponse } from "next/server";
import { boxForKey, fromGmail } from "@/lib/office/mail/box";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request) {
  const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const box = await boxForKey(request.headers.get("x-mailbox-key"));
    if (!box) return reply({ error: "This script's key doesn't work any more. Copy a new one from the dashboard." }, 401);
    const raw = await request.text();
    if (raw.length > 2_000_000) return reply({ error: "Too much at once." }, 413);
    let input; try { input = JSON.parse(raw); } catch { return reply({ error: "Unreadable." }, 400); }
    return reply(await fromGmail(box, input));
  } catch (e) {
    if (e?.status && e.status < 500) return reply({ error: e.message }, e.status);
    // Never the email itself, only what kind of problem it was.
    console.error("[office gmail]", e?.constructor?.name, /^(office_|Couldn't)/.test(e?.message) ? e.message.slice(0, 200) : "");
    return reply({ error: "Something went wrong. It will try again." }, 502);
  }
}
