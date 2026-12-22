// What the office dashboard opens with: the saved copy of Buildium's lists, what
// has been emailed, and what has been checked off. Employees only.
import { listEntries } from "@/lib/office/log";
import { isDue, PARTS, savedParts } from "@/lib/office/saved";
import { forStaff } from "@/lib/office/staff";
import { tables } from "@/lib/office/tables";

export const dynamic = "force-dynamic";

export const GET = forStaff(async (me) => {
  const [parts, marks, log] = await Promise.all([
    savedParts(me),
    // Two months is well past the week a checked-off line stays away.
    tables(me).marks.list({}, { newest: "at" }),
    listEntries(me).catch((e) => { console.error("[office log]", e.message); return null; }),
  ]);
  return {
    ...Object.fromEntries(PARTS.map((p) => [p, { ...parts[p], due: isDue(parts[p]) }])),
    // Somebody else's email and tasks aren't anyone's to see, not even the title.
    marks: marks.filter((m) => !m.owner_email || m.owner_email === me.email.toLowerCase()).map(({ owner_email, ...m }) => m), log: log || [], logFailed: !log,
  };
});
