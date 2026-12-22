// Reads what the dashboard needs from Buildium. Read only.
//
// `page` is the throttled, paged reader in lib/buildium/real.js. Records are kept
// for a few minutes so moving around the dashboard doesn't ask Buildium again.
import { buildOffice, taxYear } from "./lists.js";

const TTL_MS = 5 * 60 * 1000;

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

export async function loadOffice(page, { fresh = false } = {}) {
  const read = reader(page, fresh);
  const year = taxYear();
  const records = await named({
    rentals: read("rentals", "/rentals", { status: "Active" }),
    units: read("units", "/rentals/units"),
    leases: read("leases", "/leases"),
    tenants: read("tenants", "/leases/tenants"),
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
  return buildOffice(records);
}
