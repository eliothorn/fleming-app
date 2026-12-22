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
const addDays = (date, n) => new Date(Date.parse(date.slice(0, 10)) + n * DAY).toISOString().slice(0, 10);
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

// Move-outs from the last five weeks and any already on the calendar.
function moveOuts({ leases, tenants, today, place }) {
  const contact = new Map(tenants.map((t) => [t.Id, t]));
  return leases.flatMap((l) => {
    const rows = (l.MoveOutData || []).filter((m) => m.MoveOutDate);
    if (!rows.length) return [];
    const date = rows.map((m) => m.MoveOutDate.slice(0, 10)).sort().at(-1);
    if (daysBetween(date, today) > 35) return [];
    const people = rows.filter((m) => m.MoveOutDate.slice(0, 10) === date).map((m) => contact.get(m.TenantId)).filter(Boolean);
    const a = people[0]?.Address;
    const due = addDays(date, 30);
    return [{
      id: l.Id, who: people.map(person).join(" and ") || "Tenant", place: place(l.PropertyId, l.UnitId, l.UnitNumber),
      movedOut: date, gone: date <= today, due, dueIn: daysBetween(today, due),
      // One housemate leaving doesn't end the lease, so no deposit is due yet.
      othersStay: l.LeaseStatus === "Active" && (l.Tenants || []).length > rows.length,
      deposit: l.AccountDetails?.SecurityDeposit || 0,
      years: l.LeaseFromDate ? daysBetween(l.LeaseFromDate, date) / 365 : 0,
      email: people[0]?.Email || null, phone: phoneOf(people[0]),
      address: a ? [a.AddressLine1, a.AddressLine2, [a.City, [a.State, a.PostalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean) : [],
    }];
  }).sort((a, b) => a.due.localeCompare(b.due));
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

function newTenants({ leases, tenants, today, place, inApp }) {
  const contact = new Map(tenants.map((t) => [t.Id, t]));
  return leases
    .filter((l) => ["Active", "Future"].includes(l.LeaseStatus) && l.LeaseFromDate && daysBetween(l.LeaseFromDate, today) <= 45)
    .map((l) => {
      const ids = (l.Tenants || []).map((t) => t.Id);
      const people = ids.map((id) => contact.get(id)).filter(Boolean);
      return {
        id: l.Id, who: people.map(person).join(" and ") || "Tenant", first: people.map((p) => p.FirstName).filter(Boolean).join(" and "),
        place: place(l.PropertyId, l.UnitId, l.UnitNumber),
        starts: l.LeaseFromDate.slice(0, 10), startsIn: daysBetween(today, l.LeaseFromDate),
        email: people.find((p) => p.Email)?.Email || null, phone: phoneOf(people.find((p) => phoneOf(p))),
        inApp: inApp ? ids.some((id) => inApp.has(id)) : null,
      };
    })
    .sort((a, b) => b.starts.localeCompare(a.starts));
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
        // Reported in the last 60 days too, so closing out an old request
        // doesn't get told to the owner as a repair done this month.
        finished: jobs.filter((t) => t.TaskStatus === "Completed" && t.LastUpdatedDateTime
          && daysBetween(officeDate(t.LastUpdatedDateTime), today) <= 30 && daysBetween(officeDate(t.CreatedDateTime), today) <= 60)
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
    moveOuts: moveOuts(current),
    ...looseEnds(r),
    newTenants: newTenants(current),
    owners: ownerNotes(current),
  };
}

// Households whose rent came in on paper in the last 90 days.
//
// `received` is every payment put against a tenant's balance. `paper` is only
// the ones that landed in a bank or undeposited-funds account, which is where
// a payment goes when somebody at the office types it in. Online payments don't
// pass through there.
export function buildPaperRent({ leases, tenants, received, paper, ...where }) {
  const place = places(where);
  const contact = new Map(tenants.map((t) => [t.Id, t]));
  const activeProperty = new Set(where.rentals.map((p) => p.Id));
  const payments = (list) => groupBy(list.filter((t) => t.TransactionType === "Payment" && t.UnitAgreement?.Id != null), (t) => t.UnitAgreement.Id);
  const all = payments(received);
  const byHand = payments(paper);
  const rows = leases
    .filter((l) => l.LeaseStatus === "Active" && activeProperty.has(l.PropertyId) && byHand.has(l.Id))
    .map((l) => {
      const typed = byHand.get(l.Id);
      const how = {};
      for (const t of typed) { const m = t.PaymentDetail?.PaymentMethod || "Other"; how[m] = (how[m] || 0) + 1; }
      const people = (l.Tenants || []).map((t) => contact.get(t.Id)).filter(Boolean);
      return {
        id: l.Id, who: people.map(person).join(" and ") || "Tenant", first: people.map((p) => p.FirstName).filter(Boolean).join(" and "),
        place: place(l.PropertyId, l.UnitId, l.UnitNumber), how, count: typed.length,
        last: typed.map((t) => t.Date.slice(0, 10)).sort().at(-1),
        neverOnline: (all.get(l.Id)?.length || 0) <= typed.length,
        email: people.find((p) => p.Email)?.Email || null, phone: phoneOf(people.find((p) => phoneOf(p))),
      };
    })
    .sort((a, b) => b.neverOnline - a.neverOnline || b.count - a.count);
  return { rent: rows, typed: rows.reduce((s, r) => s + r.count, 0) };
}
