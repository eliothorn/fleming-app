// Being findable, blocking someone, and reporting a message.
import { handle } from "@/lib/messages/http";
import { setFindable, setBlock, report } from "@/lib/messages";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = handle(async (me, input) => {
  if (typeof input.findable === "boolean") return setFindable(me, input.findable);
  if (input.personId) return setBlock(me, input);
  if (input.messageId) return report(me, input);
  throw Object.assign(new Error("Nothing to change."), { status: 400 });
});
