// Reads what the dashboard needs from Buildium. Read only.
//
// `page` is the throttled, paged reader in lib/buildium/real.js. Records are kept
// for a few minutes so moving around the dashboard doesn't ask Buildium again.
import { officeDate } from "../buildium/renewals.js";
import { buildOffice, buildPaperRent, taxYear } from "./lists.js";

const TTL_MS = 5 * 60 * 1000;
const ago = (days) => officeDate(Date.now() - days * 864e5);

function reader(page, fresh) {
  const store = (globalThis.__flOffice ||= new Map());
  return (key, path, query = {}, cap = 6) => {
    const hit = store.get(key);
    if (hit && !fresh && Date.now() - hit.at < TTL_MS) return hit.rows;
    const rows = page(path, { limit: 1000, cap, query }).catch((e) => { store.delete(key); throw e; });
    store.set(key, { at: Date.now(), rows });
    return rows;
  };
}

async function named(jobs) {
  const keys = Object.keys(jobs);
  const values = await Promise.all(Object.values(jobs));
  return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
}

const homes = (read) => ({
  rentals: read("rentals", "/rentals", { status: "Active" }),
  units: read("units", "/rentals/units"),
  leases: read("leases", "/leases"),
  tenants: read("tenants", "/leases/tenants"),
});

export async function loadOffice(page, { inApp = null, fresh = false } = {}) {
  const read = reader(page, fresh);
  const year = taxYear();
  const records = await named({
    ...homes(read),
    associations: read("associations", "/associations"),
    associationUnits: read("associationUnits", "/associations/units"),
    tasks: read("tasks", "/tasks", { orderby: "Id desc" }),
    // Newest first; the thousand newest reach back more than two years.
    workOrders: read("workOrders", "/workorders", { orderby: "Id desc" }, 1),
    vendors: read("vendors", "/vendors"),
    owners: read("owners", "/rentals/owners", { status: "Active" }),
    paidBills: read(`paid${year}`, "/bills", { paidstatus: "Paid", frompaiddate: `${year}-01-01`, topaiddate: `${year}-12-31` }),
    unpaidBills: read("unpaid", "/bills", { paidstatus: "Unpaid" }),
  });
  return buildOffice({ ...records, inApp });
}

export async function loadPaperRent(page, { fresh = false } = {}) {
  const read = reader(page, fresh);
  const accounts = (await read("accounts", "/glaccounts")).flatMap((a) => [a, ...(a.SubAccounts || [])]);
  const ids = (test) => [...new Set(accounts.filter(test).map((a) => a.Id))].join(",");
  const owed = ids((a) => /accounts receivable/i.test(a.Name));
  const banks = ids((a) => /asset/i.test(a.Type) && /undeposited|bank|cash|check/i.test(`${a.Name} ${a.SubType}`));
  if (!owed || !banks) throw new Error("Couldn't find the rent accounts in Buildium.");
  const range = { startdate: ago(90), enddate: officeDate() };
  const records = await named({
    ...homes(read),
    received: read("received", "/generalledger/transactions", { ...range, glaccountids: owed }, 10),
    paper: read("paper", "/generalledger/transactions", { ...range, glaccountids: banks }, 10),
  });
  return buildPaperRent(records);
}
