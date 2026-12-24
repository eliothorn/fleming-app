// What the reply writer may look up in Buildium: who an address belongs to, and
// the few facts a reply can use about them. It only reads.
import { buildiumRequest } from "../../buildium/real.js";
import { officeDate } from "../../buildium/renewals.js";
import { isBuildiumLive } from "../../env.js";

const PAGE = 1000;
const get = async (path, query = {}) => ({ rows: (await buildiumRequest(path, { query })) || [] });

async function all(path, query = {}, maxPages = 6) {
  if (!isBuildiumLive()) return [];
  const rows = [];
  for (let i = 0; i < maxPages; i++) {
    const page = (await get(path, { ...query, limit: PAGE, offset: i * PAGE })).rows;
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
  throw new Error(`Buildium has more ${path} than this reads.`);
}

// Kept in memory for a short while so a run of several emails reads each list once.
const cache = new Map();
function cached(key, ms, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key)); // never remember a failure
  return value;
}

const MIN = 60 * 1000;
const lower = (s) => String(s || "").trim().toLowerCase();
const personName = (p) => p.CompanyName || [p.FirstName, p.LastName].filter(Boolean).join(" ").trim();

// Everyone Buildium knows by email address. One address can belong to several
// records (64 do in this account: an owner who is also a tenant, a couple who
// share an inbox), so each address maps to a list.
export const directory = () =>
  cached("directory", 15 * MIN, async () => {
    const [tenants, rentals, owners, vendors, associationOwners] = await Promise.all([
      all("/leases/tenants"),
      all("/rentals"),
      all("/rentals/owners"),
      all("/vendors"),
      // Not every account manages associations, so a refusal here is not a failure.
      all("/associations/owners").catch(() => []),
    ]);
    const byEmail = new Map();
    const add = (email, kind, record) => {
      const e = lower(email);
      if (!e.includes("@")) return;
      const list = byEmail.get(e) || [];
      if (!list.some((x) => x.kind === kind && x.record.Id === record.Id)) list.push({ kind, name: personName(record), record });
      byEmail.set(e, list);
    };
    for (const t of tenants) [t.Email, t.AlternateEmail].forEach((e) => add(e, "resident", t));
    for (const o of owners) [o.Email, o.AlternateEmail].forEach((e) => add(e, "owner", o));
    for (const v of vendors) [v.PrimaryEmail, v.AlternateEmail].forEach((e) => add(e, "vendor", v));
    for (const o of associationOwners) [o.Email, o.PrimaryEmail, o.AlternateEmail].forEach((e) => add(e, "association owner", o));
    return {
      byEmail,
      tenants,
      property: new Map(rentals.map((r) => [r.Id, { id: r.Id, name: r.Address?.AddressLine1 || r.Name || "Property", active: r.IsActive !== false, units: r.NumberUnits ?? null }])),
      vendor: new Map(vendors.map((v) => [v.Id, personName(v)])),
    };
  });

export async function findPeople(email) {
  return (await directory()).byEmail.get(lower(email)) || [];
}

// Buildium lists only leases that owe something, so a missing lease owes nothing.
const balances = () =>
  cached("balances", 5 * MIN, async () => new Map((await all("/leases/outstandingbalances")).map((r) => [r.LeaseId, Number(r.TotalBalance) || 0])));
export const balanceOf = async (leaseId) => (await balances()).get(leaseId) ?? 0;

export async function recentPayments(leaseId) {
  const { rows } = await get(`/leases/${Number(leaseId)}/transactions`, { limit: 30, orderby: "Date desc" });
  return rows
    .filter((t) => t.TransactionTypeEnum === "Payment" || t.TransactionType === "Payment")
    .slice(0, 3)
    .map((t) => ({ date: t.Date, amount: Math.abs(Number(t.TotalAmount) || 0) }));
}

// The newest 300 jobs given to contractors.
const workOrders = () =>
  cached("workorders", 5 * MIN, async () => {
    return (await get("/workorders", { limit: 300, orderby: "Id desc" })).rows;
  });

const OPEN = new Set(["New", "InProgress", "Deferred"]);
export const isOpen = (status) => OPEN.has(String(status));

async function propertyRequests(propertyId) {
  const { rows } = await get("/tasks", { entityid: Number(propertyId), entitytype: "Rental", limit: 200, orderby: "Id desc" });
  return rows.filter((t) => t.TaskType === "ResidentRequest" || t.TaskType === "RentalOwnerRequest");
}

async function withContractor(tasks) {
  const [jobs, dir] = await Promise.all([workOrders(), directory()]);
  return tasks.map((t) => {
    const job = jobs.find((w) => w.Task?.Id === t.Id && w.VendorId != null); // newest first
    return {
      title: String(t.Title || "Request").trim(),
      status: t.TaskStatus,
      opened: t.CreatedDateTime ? officeDate(t.CreatedDateTime) : "",
      due: job?.DueDate ? String(job.DueDate).slice(0, 10) : null,
      contractor: job ? dir.vendor.get(job.VendorId) || null : null,
    };
  });
}

// Only requests raised on this exact lease: never a previous tenant's, never a
// neighbour's.
export async function requestsForLease(propertyId, leaseId) {
  const tasks = (await propertyRequests(propertyId)).filter((t) => t.UnitAgreement?.Type === "Lease" && t.UnitAgreement.Id === leaseId);
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  return withContractor(tasks.filter((t) => isOpen(t.TaskStatus) || String(t.LastUpdatedDateTime) > monthAgo).slice(0, 8));
}

export async function openRequestsForProperty(propertyId) {
  return withContractor((await propertyRequests(propertyId)).filter((t) => isOpen(t.TaskStatus)).slice(0, 8));
}

export async function jobsForVendor(vendorId) {
  const jobs = (await workOrders()).filter((w) => w.VendorId === vendorId);
  const open = jobs.filter((w) => isOpen(w.Status)).slice(0, 8);
  const done = jobs.filter((w) => !isOpen(w.Status)).slice(0, 3);
  return [...open, ...done].map((w) => ({ id: w.Id, title: String(w.Title || "Job").trim(), status: w.Status, due: w.DueDate ? String(w.DueDate).slice(0, 10) : null }));
}

export async function occupiedUnits(propertyId) {
  const units = new Set();
  for (const t of (await directory()).tenants)
    for (const l of t.Leases || []) if (l.PropertyId === propertyId && l.LeaseStatus === "Active") units.add(l.UnitId ?? l.Id);
  return units.size;
}

// The homes advertised right now: the same public list flemingrealty.net shows.
const WORDS = { One: "1", Two: "2", Three: "3", Four: "4", Five: "5", Six: "6", Seven: "7", Eight: "8", Nine: "9" };
// "TwoPointFiveBath" becomes "2.5 bath".
function rooms(value, word) {
  if (/^studio$/i.test(String(value))) return "studio";
  const m = String(value || "").match(/^([A-Z][a-z]+?)(PointFive)?(Bath|Bed)(Plus|OrMore)?$/);
  return m && WORDS[m[1]] ? `${WORDS[m[1]]}${m[2] ? ".5" : ""}${m[4] ? "+" : ""} ${word}` : null;
}
export const listings = () =>
  cached("listings", 10 * MIN, async () =>
    (await all("/rentals/units/listings"))
      .filter((l) => l?.Unit)
      .map((l) => {
        const a = l.Property?.Address || l.Unit.Address || {};
        return {
          address: [a.AddressLine1 || l.Property?.Name, a.City].filter(Boolean).join(", ") + (l.Property?.NumberUnits > 1 && l.Unit.UnitNumber ? `, Unit ${l.Unit.UnitNumber}` : ""),
          rooms: [rooms(l.Unit.UnitBedrooms, "bed"), rooms(l.Unit.UnitBathrooms, "bath")].filter(Boolean).join(", "),
          rent: Number(l.Rent) || null,
          available: l.AvailableDate ? String(l.AvailableDate).slice(0, 10) : null,
        };
      })
  );
