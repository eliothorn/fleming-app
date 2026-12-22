// The email tab. Each person only ever sees the accounts they connected.
import { atDesk, loadDesk } from "@/lib/office/mail/desk";
import { forStaff } from "@/lib/office/staff";

export const dynamic = "force-dynamic";
export const GET = forStaff((me) => loadDesk(me));
export const POST = forStaff((me, input) => atDesk(me, input));
