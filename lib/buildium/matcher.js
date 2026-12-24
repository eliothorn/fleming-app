// Match a signup/login email to a real Buildium identity (tenant / owner /
// vendor / brokerage staff) so people are assigned the right role and see their
// own data.
//
// Buildium's list endpoints don't filter by email, so we build a small in-memory
// directory (email -> identity) once and cache it briefly. Matching happens only
// on signup and on login for still-unmatched users, so this stays cheap.

import { buildiumRequest } from "./real.js";
import { leasesOf } from "./renewals.js";
import { isBuildiumLive } from "../env.js";

const TTL_MS = 5 * 60 * 1000;
const PAGE = 100;
const MAX_PAGES = 25; // safety cap (~2500 records per resource)

function cache() {
  return (globalThis.__flBuildiumDir ||= { at: 0, byEmail: null });
}

async function pageThrough(path) {
  const all = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const batch = await buildiumRequest(path, { query: { limit: PAGE, offset: i * PAGE } });
    // Anything but a list is a bad answer, not the end of the list.
    if (!Array.isArray(batch)) throw new Error(`Buildium ${path} did not answer with a list.`);
    all.push(...batch);
    if (batch.length < PAGE) break;
  }
  return all;
}

function bestLease(tenant) {
  const leases = leasesOf(tenant);
  if (!leases.length) return null;
  const active = leases.filter((l) => l.LeaseStatus === "Active");
  const pool = active.length ? active : leases;
  return pool.slice().sort((a, b) => String(b.LeaseFromDate || "").localeCompare(String(a.LeaseFromDate || "")))[0];
}

const livesHere = (tenant) => bestLease(tenant)?.LeaseStatus === "Active";

// What the app keeps about each kind of person, from their Buildium record.
function residentOf(t, address) {
  const lease = bestLease(t);
  return {
    name: [t.FirstName, t.LastName].filter(Boolean).join(" ") || "Resident",
    // Buildium tenant id — used to scope this resident's own work orders by id
    // rather than by matching name strings.
    tenantId: t.Id,
    // Lease ("unit agreement") id — REQUIRED by Buildium to file a resident
    // request on their behalf, so it must ride along with the identity.
    leaseId: lease?.Id ?? null,
    unit: lease?.UnitNumber ? `Unit ${lease.UnitNumber}` : "Pending assignment",
    address: address || "—",
    // Real lease facts, so the app never invents them. Anything Buildium
    // doesn't give us stays null and the UI shows "—" rather than a guess.
    leaseEnd: lease?.LeaseToDate || null,
    leaseStatus: lease?.LeaseStatus || null,
    rent: Number(lease?.AccountDetails?.Rent) || null,
  };
}
// Owners were the only role matched without an id. Residents carried their
// tenant and lease, vendors their vendor id, and owners carried a name and
// the words "Portfolio Owner" — which meant nothing about them could be
// looked up afterwards, including what they are owed.
function ownerOf(o) {
  const propertyIds = (o.PropertyIds || []).filter((n) => n != null);
  return {
    name: o.CompanyName || [o.FirstName, o.LastName].filter(Boolean).join(" ") || "Owner",
    ownerId: o.Id,
    propertyIds,
    sub: propertyIds.length === 1 ? "1 property" : `${propertyIds.length} properties`,
  };
}
const vendorOf = (v) => ({
  name: v.CompanyName || [v.FirstName, v.LastName].filter(Boolean).join(" ") || "Vendor", vendorId: v.Id, sub: v.Category?.Name || "Vendor",
});
const nameOfProperty = (r) => r.Name || r.Address?.AddressLine1 || "Property";

const clean = (email) => String(email || "").trim().toLowerCase();
const hasEmail = (r, email) => Boolean(clean(email)) && [r.Email, r.AlternateEmail].some((e) => clean(e) === clean(email));
// /users also contains RentalOwner logins; only actual staff work here. A
// deactivated account is someone who has left. They must not keep access to the
// portfolio through this app after losing it in Buildium.
const isActiveStaff = (u) => Array.isArray(u?.UserTypes) && u.UserTypes.includes("Staff") && u.IsActive !== false;

async function buildDirectory() {
  const byEmail = new Map();
  const add = (email, identity) => {
    const e = clean(email);
    if (e && !byEmail.has(e)) byEmail.set(e, identity);
  };

  const [rentals, tenants, owners, vendors, users] = await Promise.all([
    pageThrough("/rentals"), pageThrough("/leases/tenants"), pageThrough("/rentals/owners"), pageThrough("/vendors"),
    // Brokerage staff. Without these, nobody who actually works at the office
    // could get the employee view — they signed in and landed as an unmatched
    // resident looking at a blank screen, which is what the broker himself
    // would have hit with his everyday address.
    pageThrough("/users"),
  ]);
  const propName = new Map(rentals.map((r) => [r.Id, nameOfProperty(r)]));

  // Two people can share an inbox, and add() keeps the first, so whoever still
  // lives there goes ahead of whoever has left.
  const people = tenants.sort((a, b) => livesHere(b) - livesHere(a))
    .map((t) => [t, { role: "resident", entity: residentOf(t, propName.get(bestLease(t)?.PropertyId)) }]);
  // Everybody's own address first: somebody who moved out can still be the second
  // address on the record of the one who stayed, and must not become them.
  for (const [t, identity] of people) add(t.Email, identity);
  for (const [t, identity] of people) add(t.AlternateEmail, identity);
  for (const o of owners) {
    const identity = { role: "owner", entity: ownerOf(o) };
    add(o.Email, identity);
    add(o.AlternateEmail, identity);
  }
  for (const v of vendors) add(v.PrimaryEmail, { role: "vendor", entity: vendorOf(v) });

  // Staff LAST on purpose. add() keeps the first identity it sees for an
  // address, so anyone who is also a tenant, owner or vendor keeps that
  // narrower role rather than being handed the employee view — which sees every
  // property, every resident and every balance — because they happen to share an
  // address with a staff record.
  for (const u of users) {
    if (!isActiveStaff(u)) continue;
    const name = [u.FirstName, u.LastName].filter(Boolean).join(" ") || u.Email || "Staff";
    const identity = {
      role: "employee",
      entity: { name, sub: u.CompanyName || "Property Management", staffId: u.Id },
    };
    add(u.Email, identity);
    add(u.AlternateEmail, identity);
  }

  return byEmail;
}

// Returns { role, entity } for a known email, or null. No-op unless Buildium live.
//
// By default a directory failure is swallowed and null is returned, because
// matching is best-effort on the login path. With { strict: true } that
// failure is thrown instead: signup uses this, because there "null" would
// mean "not a real person, safe to create", and on an outage that is exactly
// the wrong conclusion. A stale directory is still served rather than thrown,
// since it was correct within the last five minutes.
export async function matchByEmail(email, { strict = false } = {}) {
  if (!isBuildiumLive()) return null;
  const c = cache();
  const fresh = c.byEmail && Date.now() - c.at < TTL_MS;
  if (!fresh) {
    // People signing in at the same moment wait for one reading of Buildium.
    try { await (c.reading ||= buildDirectory().then((d) => { c.byEmail = d; c.at = Date.now(); }).finally(() => { c.reading = null; })); }
    catch (e) {
      if (strict && !c.byEmail) throw e;
      if (!c.byEmail) return null;
    }
  }
  return c.byEmail.get(clean(email)) || null;
}

// Gives up waiting after `ms`. That is an error and never an answer: read as
// "not found" it would take a role away from somebody who still has it.
export function within(promise, ms) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`Buildium did not answer within ${ms / 1000} seconds.`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Whether somebody who was staff still is. Their own Buildium record says so in
// one request. Only when it doesn't is the list of users read, a few requests,
// in case they have a new record. If Buildium can't say, this throws.
export async function stillStaff({ staffId, email }, ms) {
  let unread = null;
  if (staffId != null) {
    const u = await within(buildiumRequest(`/users/${staffId}`).catch((e) => { unread = e; return null; }), ms);
    if (isActiveStaff(u) && hasEmail(u, email)) return true;
    if (u?.Id == null) unread ||= new Error("Buildium sent an empty staff record.");
  }
  const staff = (await within(pageThrough("/users"), ms)).filter(isActiveStaff);
  if (!staff.length) throw new Error("Buildium listed no staff at all.");
  if (staff.some((u) => hasEmail(u, email))) return true;
  // A list can come back short, so on its own it isn't a no while their own
  // record couldn't be read. "404" is an answer: there is no such record.
  if (unread && !/ failed: 404 /.test(unread.message)) throw unread;
  return false;
}

// Somebody already linked, read again by their own Buildium id: a lease gets
// renewed, a rent changes, an owner buys or sells. That is one or two requests,
// where the directory above is about thirty. It answers only for the role they
// already have, and null means there is nothing better than what was saved.
export async function readAgain({ role, entity }) {
  if (!isBuildiumLive()) return null;
  if (role === "owner" && entity?.ownerId != null) {
    const o = await buildiumRequest(`/rentals/owners/${entity.ownerId}`);
    return o?.Id != null && Array.isArray(o.PropertyIds) ? ownerOf(o) : null;
  }
  if (role === "vendor" && entity?.vendorId != null) {
    const v = await buildiumRequest(`/vendors/${entity.vendorId}`);
    return v?.Id != null ? vendorOf(v) : null;
  }
  if (role !== "resident" || entity?.tenantId == null) return null;

  const t = await buildiumRequest(`/leases/tenants/${entity.tenantId}`);
  const lease = bestLease(t);
  // Having moved out of the only lease is news, and has to replace what was saved.
  const movedOut = !lease && t?.Leases?.length > 0;
  if (t?.Id == null || (lease?.Id == null && !movedOut)) return null;
  const same = lease?.Id === entity.leaseId && entity.address && entity.address !== "—";
  return residentOf(t, same ? entity.address : await addressOf(lease));
}
const addressOf = async (lease) =>
  lease?.PropertyId != null ? nameOfProperty(await buildiumRequest(`/rentals/${lease.PropertyId}`)) : null;

// A move is sometimes entered as a new tenant record under the same email, so a
// resident whose lease has ended may have another one there. Couples share an
// inbox, so it has to be the same name too, or the person still living on the
// lease this one moved out of. This reads every tenant, about fifteen requests,
// which is too slow for sign-in.
export async function movedTo({ entity, email }) {
  const tenants = await pageThrough("/leases/tenants");
  const here = tenants.filter((r) => hasEmail(r, email) && livesHere(r));
  const was = tenants.find((r) => r.Id === entity.tenantId);
  const still = leasesOf(was);
  const left = (was?.Leases || []).filter((l) => !still.includes(l)).map((l) => l.Id);
  const t = here.find((r) => residentOf(r).name === entity.name) || here.find((r) => clean(r.Email) === clean(email) && left.includes(bestLease(r).Id));
  return t ? residentOf(t, await addressOf(bestLease(t))) : null;
}
