// Checks Buildium now and saves the result. The page asks for this when somebody
// presses Refresh, and when a 6 o'clock check was missed. It only reads Buildium.
import { checkPart, PARTS } from "@/lib/office/saved";
import { forStaff, refuse } from "@/lib/office/staff";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = forStaff(async (me, { part, fresh }) => {
  if (!PARTS.includes(part)) throw refuse("That isn't on this page.");
  return { ...(await checkPart(me, part, { fresh: fresh === true })), due: false };
});
