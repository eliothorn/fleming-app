// A made-up office for demo sign-ins, in Buildium's own shape and dated from
// today. It goes through the same lists.js as the real records.
import { RENEWALS } from "../buildium/mockData.js";
import { officeDate } from "../buildium/renewals.js";
import { buildOffice } from "./lists.js";

const day = (n) => officeDate(Date.now() + n * 864e5);
const at = (n) => `${day(n)}T15:00:00Z`;

function records(db) {
  const rentals = db.properties.map((p) => ({ Id: p.id, Name: p.name }));
  const propId = (name) => rentals.find((r) => r.Name === name)?.Id ?? rentals[0].Id;
  const units = [];
  const tenants = [];
  const leases = [];
  const addLease = (name, property, unit, left) => {
    const id = 7000 + leases.length;
    const [FirstName, LastName] = name.split(" ");
    units.push({ Id: id, PropertyId: propId(property), UnitNumber: unit });
    tenants.push({
      Id: id, FirstName, LastName, Email: "resident@example.com", PhoneNumbers: [{ Number: "(717) 555-0142" }],
      Address: { AddressLine1: property, AddressLine2: `Unit ${unit}`, City: "Mechanicsburg", State: "PA", PostalCode: "17055" },
    });
    leases.push({
      Id: id, PropertyId: propId(property), UnitId: id, UnitNumber: unit, LeaseStatus: "Active", Tenants: [{ Id: id }],
      LeaseFromDate: day(-500), LeaseToDate: day(left), AccountDetails: { SecurityDeposit: 1150 },
    });
  };
  db.balances.forEach((b, i) => addLease(b.resident, b.property, b.unit.replace(/^Unit /, ""), RENEWALS.find(([who]) => who === i)[2]));
  units.push({ Id: 7900, PropertyId: rentals[0].Id, UnitNumber: "7B" });

  const vendor = (id, name, category, extra = {}) => ({
    Id: id, CompanyName: name, Category: { Name: category }, PrimaryEmail: "contractor@example.com", PhoneNumbers: [{ Number: "(717) 555-0188" }],
    TaxInformation: { IncludeIn1099: true, TaxPayerId: null }, ...extra,
  });
  const vendors = [
    vendor(1, "Keystone Plumbing", "Contractors - Plumbing"),
    vendor(2, "R. Alvarez Painting", "Contractors - Painting", { PrimaryEmail: null }),
    vendor(3, "Capital Roofing", "Contractors - Roofing", { TaxInformation: { IncludeIn1099: true, TaxPayerId: "on file" }, VendorInsurance: { ExpirationDate: day(-40) } }),
    vendor(4, "Ridge Landscaping", "Contractors - Landscaping", { TaxInformation: { IncludeIn1099: true, TaxPayerId: "on file" }, VendorInsurance: { ExpirationDate: day(200) } }),
  ];
  const bill = (VendorId, Amount, extra = {}) => ({ Id: 600 + Amount, VendorId, Lines: [{ Amount }], ...extra });

  const doneToo = { urgent: "New", pending: "New", scheduled: "InProgress", review: "InProgress", done: "Completed" };
  const ages = [2, 5, 9, 21, 34, 60, 95, 140];
  const tasks = db.orders.map((o, i) => {
    const t = tenants.find((x) => `${x.FirstName} ${x.LastName}` === o.residentName);
    const age = ages[i % ages.length];
    return {
      Id: o.id, TaskType: "ResidentRequest", Title: o.title, Description: o.notes, TaskStatus: doneToo[o.status] || "New",
      Priority: o.status === "urgent" ? "High" : "Normal", Property: { Id: propId(o.address) }, UnitId: t?.Id,
      RequestedByUserEntity: t ? { Type: "RentalTenant", Id: t.Id, FirstName: t.FirstName, LastName: t.LastName } : null,
      AssignedToUserId: i % 3 ? null : 1, CreatedDateTime: at(-age), LastUpdatedDateTime: at(-Math.round(age * 0.8)),
    };
  });
  const todo = (Id, Title, age, extra) => ({ Id, TaskType: "Todo", Title, Description: "", TaskStatus: "New", Property: { Id: rentals[0].Id }, CreatedDateTime: at(-age), LastUpdatedDateTime: at(-age), ...extra });
  tasks.push(todo(801, "Order new mailbox keys", 48), todo(802, "Replace furnace filters", 12), todo(803, "Question about parking", 3, { TaskType: "ContactRequest" }));

  return {
    rentals, units, leases, tenants, vendors, tasks, workOrders: db.orders.filter((o) => o.vendorId).map((o, i) => ({ Id: i, Task: { Id: o.id }, VendorId: Math.min(o.vendorId, 4) })),
    owners: [
      { Id: 1, FirstName: "Robert", LastName: "K.", Email: "owner@example.com", PropertyIds: rentals.slice(0, 2).map((r) => r.Id) },
      { Id: 2, FirstName: "Diane", LastName: "P.", Email: null, PhoneNumbers: [{ Number: "(717) 555-0119" }], PropertyIds: rentals.slice(2).map((r) => r.Id) },
    ],
    paidBills: [bill(1, 6400), bill(2, 3150), bill(3, 8800), bill(4, 5200)],
    unpaidBills: [bill(1, 240, { DueDate: day(-420), Memo: "Drain cleaning" }), bill(4, 385, { DueDate: day(-18), Memo: "Leaf cleanup" })],
  };
}

export const sampleOffice = (db) => buildOffice(records(db));
