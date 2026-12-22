// The lists on the office dashboard, worked out from Buildium's own records.
//
// Nothing here fetches anything. The live loader and the made-up demo both hand
// over records in Buildium's shape, so what is tested is what the office sees.
// A tax number is only ever turned into "has one" or "doesn't"; the number
// itself never leaves the server.
import { officeDate } from "../buildium/renewals.js";

const DAY = 864e5;
const OPEN = new Set(["New", "InProgress", "Deferred"]);
const STATUS = { New: "New", InProgress: "In progress", Deferred: "Deferred" };
const W9_MINIMUM = 2000; // paid in the year before a 1099 is needed, from 2026

export const daysBetween = (from, to) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY);
const person = (p) => p?.CompanyName || [p?.FirstName, p?.LastName].filter(Boolean).join(" ").trim();
const phoneOf = (p) => (p?.PhoneNumbers || []).find((x) => x?.Number)?.Number || null;
const groupBy = (list, key) => {
  const m = new Map();
  for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
};

// 1099s go out in January for the year before, so that is the year that still
// matters until the end of February.
export function taxYear(today = officeDate()) {
  const [y, m] = today.split("-").map(Number);
  return m <= 2 ? y - 1 : y;
}

// Property and unit, the way the office would say it.
function places({ rentals = [], associations = [], units = [], associationUnits = [] }) {
  const names = new Map([...associations, ...rentals].map((r) => [r.Id, r.Name || r.Address?.AddressLine1 || ""]));
  const unitNo = new Map([...associationUnits, ...units].map((u) => [u.Id, String(u.UnitNumber ?? "")]));
  return (propertyId, unitId, unitNumber) => {
    const name = names.get(propertyId) || "";
    const unit = String(unitNumber ?? unitNo.get(unitId) ?? "").trim();
    return [name, unit && !name.endsWith(unit) ? `Unit ${unit}` : ""].filter(Boolean).join(", ");
  };
}

function repairs({ tasks, workOrders, vendors, tenants, today, place }) {
  const vendorName = new Map(vendors.map((v) => [v.Id, person(v)]));
  const contact = new Map(tenants.map((t) => [t.Id, t]));
  const job = new Map();
  for (const w of workOrders) {
    const prev = job.get(w.Task?.Id);
    if (w.Task?.Id != null && w.VendorId != null && (!prev || w.Id > prev.Id)) job.set(w.Task.Id, w);
  }
  return tasks
    .filter((t) => OPEN.has(t.TaskStatus) && ["ResidentRequest", "RentalOwnerRequest"].includes(t.TaskType))
    .map((t) => {
      const by = t.RequestedByUserEntity;
      const opened = officeDate(t.CreatedDateTime);
      const updated = officeDate(t.LastUpdatedDateTime || t.CreatedDateTime);
      return {
        id: t.Id, title: t.Title || "Request", detail: String(t.Description || "").slice(0, 1500),
        place: place(t.Property?.Id, t.UnitId), who: person(by) || "",
        fromOwner: t.TaskType === "RentalOwnerRequest" || by?.Type === "AssociationOwner",
        email: by?.Type === "RentalTenant" ? contact.get(by.Id)?.Email || null : null,
        phone: by?.Type === "RentalTenant" ? phoneOf(contact.get(by.Id)) : null,
        opened, updated, age: daysBetween(opened, today), idle: daysBetween(updated, today),
        status: STATUS[t.TaskStatus], assigned: Boolean(t.AssignedToUserId),
        contractor: vendorName.get(job.get(t.Id)?.VendorId) || null, urgent: t.Priority === "High",
      };
    })
    .sort((a, b) => b.idle - a.idle);
}

function contractors({ vendors, paidBills, today }) {
  const paid = new Map();
  for (const b of paidBills) {
    const sum = (b.Lines || []).reduce((s, l) => s + (l.Amount || 0), 0);
    paid.set(b.VendorId, (paid.get(b.VendorId) || 0) + sum);
  }
  return vendors
    .filter((v) => (paid.get(v.Id) || 0) >= W9_MINIMUM && v.TaxInformation?.IncludeIn1099)
    .map((v) => {
      const until = v.VendorInsurance?.ExpirationDate?.slice(0, 10) || null;
      return {
        id: v.Id, name: person(v), kind: v.Category?.Name && v.Category.Name !== "Uncategorized" ? v.Category.Name.replace(/^Contractors - /, "") : "",
        paid: Math.round(paid.get(v.Id)), needsW9: !v.TaxInformation?.TaxPayerId,
        insuredUntil: until, needsInsurance: !until || until < today,
        email: v.PrimaryEmail || v.AlternateEmail || null, phone: phoneOf(v),
      };
    })
    .filter((v) => v.needsW9 || v.needsInsurance)
    .sort((a, b) => b.needsW9 - a.needsW9 || b.paid - a.paid);
}

function looseEnds({ tasks, unpaidBills, vendors, today, place }) {
  const vendorName = new Map(vendors.map((v) => [v.Id, person(v)]));
  const todos = tasks
    .filter((t) => OPEN.has(t.TaskStatus) && ["Todo", "ContactRequest"].includes(t.TaskType))
    .map((t) => {
      const updated = officeDate(t.LastUpdatedDateTime || t.CreatedDateTime);
      return {
        id: t.Id, title: t.Title || "To-do", detail: String(t.Description || "").slice(0, 1500),
        contact: t.TaskType === "ContactRequest", place: place(t.Property?.Id, t.UnitId),
        opened: officeDate(t.CreatedDateTime), updated, idle: daysBetween(updated, today),
      };
    })
    .sort((a, b) => b.idle - a.idle);
  const bills = unpaidBills
    .filter((b) => b.DueDate && b.DueDate.slice(0, 10) < today)
    .map((b) => ({
      id: b.Id, vendor: vendorName.get(b.VendorId) || "Unknown vendor", memo: b.Memo || "", number: b.ReferenceNumber || "",
      amount: (b.Lines || []).reduce((s, l) => s + (l.Amount || 0), 0),
      due: b.DueDate.slice(0, 10), late: daysBetween(b.DueDate, today),
    }))
    .sort((a, b) => b.late - a.late);
  return { todos, bills };
}

function ownerNotes({ owners, rentals, units, leases, tasks, today }) {
  const homes = groupBy(units, (u) => u.PropertyId);
  const active = groupBy(leases.filter((l) => l.LeaseStatus === "Active"), (l) => l.PropertyId);
  const work = groupBy(tasks.filter((t) => t.TaskType === "ResidentRequest"), (t) => t.Property?.Id);
  const names = new Map(rentals.map((r) => [r.Id, r.Name || r.Address?.AddressLine1 || ""]));
  return owners
    .map((o) => {
      const ids = (o.PropertyIds || []).filter((id) => names.has(id));
      const all = (m) => ids.flatMap((id) => m.get(id) || []);
      const lived = new Set(all(active).map((l) => l.UnitId));
      const jobs = all(work);
      return {
        id: o.Id, name: person(o), first: o.FirstName || "", email: o.Email || null, phone: phoneOf(o),
        properties: ids.map((id) => names.get(id)),
        homes: all(homes).length, empty: all(homes).filter((u) => !lived.has(u.Id)).length,
        openRepairs: jobs.filter((t) => OPEN.has(t.TaskStatus)).length,
        // The last three months, for the quarterly check-in. Reported in the last
        // four too, so closing out an old request isn't told to the owner as new work.
        finished: jobs.filter((t) => t.TaskStatus === "Completed" && t.LastUpdatedDateTime
          && daysBetween(officeDate(t.LastUpdatedDateTime), today) <= 92 && daysBetween(officeDate(t.CreatedDateTime), today) <= 122)
          .map((t) => t.Title).filter(Boolean),
        ending: all(active).filter((l) => l.LeaseToDate && daysBetween(today, l.LeaseToDate) >= 0 && daysBetween(today, l.LeaseToDate) <= 90).length,
      };
    })
    .filter((o) => o.properties.length)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function buildOffice(records) {
  const today = records.today || officeDate();
  const r = { ...records, today, place: places(records) };
  const activeProperty = new Set(records.rentals.map((p) => p.Id));
  const current = { ...r, leases: records.leases.filter((l) => activeProperty.has(l.PropertyId)) };
  // The same five statuses as Buildium's All tasks page, so the two can be compared.
  const statuses = { New: 0, InProgress: 0, Deferred: 0, Completed: 0, Closed: 0 };
  for (const t of records.tasks) if (t.TaskStatus in statuses) statuses[t.TaskStatus]++;
  return {
    today, taxYear: taxYear(today), statuses,
    repairs: repairs(r),
    contractors: contractors(r),
    ...looseEnds(r),
    owners: ownerNotes(current),
  };
}
