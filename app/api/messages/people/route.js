// The people this person may start a chat with. With ?order=1, staff ask which
// of the two people on a work order are on the app.
import { handle } from "@/lib/messages/http";
import { directory, orderPeople } from "@/lib/messages";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = handle((me, q) => (q.order ? orderPeople(me, q) : directory(me)));
