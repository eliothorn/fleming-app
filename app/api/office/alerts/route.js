// The app's messages and what has happened in it lately. Opening and answering a
// conversation uses the app's own /api/messages routes.
import { inbox } from "@/lib/messages";
import { loadAlerts } from "@/lib/office/alerts";
import { forStaff } from "@/lib/office/staff";

export const dynamic = "force-dynamic";

export const GET = forStaff(async (me) => {
  const [chats, { alerts, missing }] = await Promise.all([
    inbox(me).then((x) => x.conversations).catch((e) => { console.error("[office chats]", e?.message); return null; }),
    loadAlerts(me),
  ]);
  return { chats: chats || [], alerts, missing: chats ? missing : ["messages", ...missing] };
});
