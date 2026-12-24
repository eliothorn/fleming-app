// The saved copy of Buildium's lists. It is made at 6 in the morning and 6 in
// the evening, Pennsylvania time, and whenever somebody presses Refresh, so the
// dashboard opens at once. A check that fails leaves the last good copy alone
// and says so on the page.
import { unstable_cache } from "next/cache";
import { buildium } from "../buildium/index.js";
import { tables } from "./tables.js";
import { lastCheckTime } from "./times.js";

export const PARTS = ["main", "renewals"];

// Who an already sent email went to never changes, so each answer is kept
// across servers and restarts. Only tenant id numbers are stored.
export const remember = (id, load) =>
  unstable_cache(load, ["renewal-email-tenants", String(id)], { revalidate: false })();

const READ = {
  main: (me) => buildium(me).officeLists({ fresh: true }),
  renewals: async (me, budgetMs, fresh) => {
    const { rows, pending, total } = await buildium(me).listRenewals({ sent: true, remember, budgetMs, fresh });
    return { rows, pending, total };
  },
};

// `fresh` is for the first round of a refresh. Later rounds only finish the sent
// dates, so they can use what the first one read.
export async function checkPart(me, part, { budgetMs = 15_000, fresh = false } = {}) {
  const { saved } = tables(me);
  const at = new Date().toISOString();
  try {
    const data = await READ[part](me, budgetMs, fresh);
    await saved.put({ part, data, at, problem: null, problem_at: null }, "part");
    return { data, at, problem: null };
  } catch (e) {
    console.error(`[office ${part}]`, e?.message || e);
    const problem = "Buildium didn't answer the last time this was checked.";
    await saved.put({ part, problem, problem_at: at }, "part").catch(() => {});
    return { problem };
  }
}

export async function savedParts(me) {
  const rows = await tables(me).saved.list({ part: PARTS });
  return Object.fromEntries(PARTS.map((p) => {
    const row = rows.find((r) => r.part === p);
    return [p, { data: row?.data || null, at: row?.at || null, problem: row?.problem || null }];
  }));
}

// Older than the last 6 o'clock, so that check was missed or is still to come.
export const isDue = (part, now = new Date()) => !part?.at || new Date(part.at) < lastCheckTime(now);
