// Works out who wrote, and gathers the records a reply may use.
//
// Plain code decides what the AI is allowed to see:
//   facts      - go to the AI and may be used in the reply
//   notes - only for the person checking the draft, never sent to the AI

import * as buildium from "./buildium.js";
import { checkSender, isInside, parseAddress } from "./sender.js";

const money = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
const day = (iso) => {
  const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z");
  return isNaN(d) ? "unknown" : d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const STATUS = { New: "not started", InProgress: "in progress", Deferred: "on hold", Completed: "finished", Closed: "closed" };
const request = (r) =>
  [`"${r.title}", opened ${day(r.opened)}, ${STATUS[r.status] || r.status}`, r.contractor ? `contractor: ${r.contractor}` : buildium.isOpen(r.status) ? "no contractor assigned yet" : "", r.due ? `due ${day(r.due)}` : ""]
    .filter(Boolean)
    .join(", ") + ".";
const unitLabel = (u) => (u ? `, Unit ${u}` : "");

async function residentFacts(tenant, dir, out) {
  const leases = tenant.Leases || [];
  const current = leases.filter((l) => l.LeaseStatus === "Active");
  if (!current.length) {
    const last = [...leases].sort((a, b) => String(b.LeaseFromDate).localeCompare(String(a.LeaseFromDate)))[0];
    const where = last ? dir.property.get(last.PropertyId)?.name : null;
    out.facts.push({ label: "Account", value: last?.LeaseStatus === "Future" ? `Upcoming resident${where ? ` at ${where}${unitLabel(last.UnitNumber)}` : ""}, lease starts ${day(last.LeaseFromDate)}` : `Past resident${where ? ` at ${where}${unitLabel(last.UnitNumber)}` : ""}. No current lease.` });
    return;
  }
  for (const l of current.slice(0, 3)) {
    const p = dir.property.get(l.PropertyId);
    const place = `${p?.name || "a property"}${unitLabel(p?.units > 1 ? l.UnitNumber : "")}`;
    if (l.IsEvictionPending) {
      out.decide = "Buildium shows an eviction pending on this lease.";
      out.notes.push(`Eviction pending at ${place}. The AI was not told.`);
    }
    // 168 properties are switched off in Buildium but still carry old "active"
    // leases, so their balances and dates can't be trusted.
    if (p && !p.active) {
      out.facts.push({ label: "Account", value: `Resident at ${place}. The office needs to confirm this account before giving any details.` });
      out.notes.push(`${place} is marked inactive in Buildium, so its lease and balance may be out of date. They were left out of the draft.`);
      continue;
    }
    const [balance, payments, requests] = await Promise.all([buildium.balanceOf(l.Id), buildium.recentPayments(l.Id), buildium.requestsForLease(l.PropertyId, l.Id)]);
    const monthly = l.LeaseType === "AtWill" || !l.LeaseToDate;
    out.facts.push({ label: "Account", value: `Current resident at ${place}` });
    out.facts.push({ label: "Lease", value: monthly ? `Month to month, since ${day(l.LeaseFromDate)}` : `${day(l.LeaseFromDate)} to ${day(l.LeaseToDate)}` });
    if (Number(l.AccountDetails?.Rent) > 0) out.facts.push({ label: "Monthly rent", value: money(l.AccountDetails.Rent) });
    out.facts.push({ label: "Balance today", value: balance > 0 ? `${money(balance)} owed` : "Nothing owed" });
    out.facts.push({ label: "Latest payments", value: payments.length ? payments.map((x) => `${money(x.amount)} on ${day(x.date)}`).join("; ") : "None found" });
    out.facts.push({ label: "Repair requests", value: requests.length ? requests.map(request).join(" ") : "None open, and none finished in the last 30 days" });
  }
}

async function ownerFacts(owner, dir, out) {
  const properties = (owner.PropertyIds || []).map((id) => dir.property.get(id)).filter((p) => p?.active);
  if (!properties.length) {
    out.facts.push({ label: "Account", value: "Owner on file. The office must check any account details." });
    out.notes.push("Buildium shows no active property for this owner.");
    return;
  }
  out.facts.push({ label: "Account", value: `Owner of ${properties.length} ${properties.length === 1 ? "property" : "properties"} the office manages` });
  for (const p of properties.slice(0, 6)) {
    const [occupied, open] = await Promise.all([buildium.occupiedUnits(p.id), buildium.openRequestsForProperty(p.id)]);
    out.facts.push({ label: p.name, value: `${p.units ? `${Math.min(occupied, p.units)} of ${p.units} units rented. ` : ""}${open.length ? `Open repairs: ${open.map(request).join(" ")}` : "No open repairs."}` });
  }
  if (properties.length > 6) out.notes.push(`This owner has ${properties.length} properties. Only the first 6 were looked up.`);
  out.facts.push({ label: "Statements and payouts", value: "Not looked up. Statements are in the owner portal; the office must check any payout amount or date." });
}

async function vendorFacts(vendor, out) {
  const jobs = await buildium.jobsForVendor(vendor.Id);
  out.facts.push({ label: "Account", value: "Contractor the office works with" });
  out.facts.push({ label: "Recent jobs", value: jobs.length ? jobs.map((j) => `Work order ${j.id}: "${j.title}", ${STATUS[j.status] || j.status}${j.due ? `, due ${day(j.due)}` : ""}.`).join(" ") : "None found" });
  out.facts.push({ label: "Invoices and payments", value: "Not looked up. The office must check the status of any invoice." });
}

export const ABOUT_RENTALS = /\b(bed(room)?s?|apartments?|houses?|townho(use|me)s?|available|availability|listings?|for rent|rentals?|showings?|tour|vouchers?|section 8|apply|application)\b/i;

async function rentalFacts(email, out) {
  if (!ABOUT_RENTALS.test(`${email.subject} ${email.body}`)) return;
  const homes = await buildium.listings();
  if (!homes.length) out.facts.push({ label: "Homes for rent", value: "None advertised right now" });
  for (const h of homes.slice(0, 15))
    out.facts.push({ label: `For rent: ${h.address}`, value: [h.rooms, h.rent ? `${money(h.rent)} a month` : "", h.available ? `available ${day(h.available)}` : ""].filter(Boolean).join(", ") });
}

// `inside` is the office's own domains: a note from a coworker isn't a stranger.
export async function lookUp(email, { inside = [] } = {}) {
  const sender = parseAddress(email.from);
  const out = { status: "not on file", kinds: [], name: sender.name, facts: [], notes: [], decide: "" };

  const people = sender.email ? await buildium.findPeople(sender.email) : [];
  const check = checkSender(email);
  if (check.ok && isInside(sender.email, inside)) {
    return { ...out, status: "office", kinds: ["coworker"], facts: [{ label: "Account", value: "Works in the same office" }] };
  }
  if (!people.length) {
    if (!check.ok) out.notes.push(check.reason);
    await rentalFacts(email, out);
    return out;
  }
  if (!check.ok) {
    out.status = "not confirmed";
    out.notes.push(`${check.reason} The address belongs to ${people.map((p) => `${p.name} (${p.kind})`).join(" and ")}, but no account details were used.`);
    return out;
  }

  out.status = "matched";
  out.kinds = [...new Set(people.map((p) => p.kind))];
  out.name = [...new Set(people.map((p) => p.name).filter(Boolean))].join(" and ") || sender.name;
  if (people.length > 1) out.notes.push(`This address is on ${people.length} Buildium records: ${people.map((p) => `${p.name} (${p.kind})`).join(", ")}.`);

  const dir = await buildium.directory();
  const seenLeases = new Set();
  for (const p of people.slice(0, 4)) {
    if (p.kind === "resident") {
      // A couple sharing an inbox is on the same lease twice.
      // Buildium also lists the leases of somebody who moved out while the others
      // stayed. That lease is over for them, but not for someone they share an inbox with.
      const own = (p.record.Leases || []).map((l) => (l.LeaseStatus === "Active" && (l.Tenants || []).find((t) => t.Id === p.record.Id)?.Status === "MovedOut" ? { ...l, LeaseStatus: "Past" } : l));
      const fresh = own.filter((l) => !seenLeases.has(`${l.Id}${l.LeaseStatus}`));
      fresh.forEach((l) => seenLeases.add(`${l.Id}${l.LeaseStatus}`));
      if (fresh.length || !(p.record.Leases || []).length) await residentFacts({ ...p.record, Leases: fresh }, dir, out);
    } else if (p.kind === "owner") await ownerFacts(p.record, dir, out);
    else if (p.kind === "vendor") await vendorFacts(p.record, out);
    else out.facts.push({ label: "Account", value: "Owner in an association the office manages. The office must check any account details." });
  }
  // Someone with a current lease isn't usefully described by an old one as well.
  if (out.facts.some((f) => f.value.startsWith("Current resident"))) out.facts = out.facts.filter((f) => !f.value.startsWith("Past resident"));
  return out;
}
