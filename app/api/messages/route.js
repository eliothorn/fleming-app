// GET: my conversations (?count=1 for just the number on the Messages tab).
// POST: send a message. Who may send to whom is decided in lib/messages.
import { handle } from "@/lib/messages/http";
import { inbox, send } from "@/lib/messages";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = handle(async (me, q) => {
  const box = await inbox(me);
  return q.count ? { unread: box.unread } : box;
});
export const POST = handle(send);
