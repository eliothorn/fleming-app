// One conversation, by id, or by who it is with (?to=office or a person's id).
import { handle } from "@/lib/messages/http";
import { thread } from "@/lib/messages";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = handle(thread);
