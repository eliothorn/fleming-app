// Real Buildium Open API client.
//
// Buildium is SERVER-TO-SERVER ONLY: API-key auth (client id + secret) in headers,
// no CORS, no browser access. This module runs exclusively in API routes.
// Auth: https://developer.buildium.com  → x-buildium-client-id / x-buildium-client-secret
//
// Only the methods that are CONFIRMED-mapped live here. Everything else is left
// undefined so lib/buildium/index.js transparently falls back to the mock store —
// that keeps the app fully working while mappings are finished one endpoint at a
// time, and means writes never accidentally hit the broker's live account until
// intentionally implemented.

import { loadOffice } from "../office/live.js";
import { isBuildiumWriteEnabled, isBuildiumWorkOrderWriteEnabled } from "../env.js";
import { beginWrite, finishWrite, writesHalted, currentWriteActor } from "./writeLog.js";
import { buildRenewals, renewalEmailKind, officeDate, leasesOf } from "./renewals.js";

const BASE = () => process.env.BUILDIUM_BASE_URL || "https://api.buildium.com/v1";

// Buildium caps clients at 10 requests/second and returns 429 past that. Paging
// several resources concurrently blows straight through it, so every call is
// funnelled through one process-wide queue with a minimum gap between requests.
// Everything waits in one line, so a read that never comes back would hold up
// everybody. A write has no limit, because it may have gone through.
const READ_LIMIT_MS = 25000;
const MIN_GAP_MS = 130; // ~7.5 req/s, comfortably under the limit
let queue = Promise.resolve();
let lastSentAt = 0;

function schedule(fn) {
  const run = async () => {
    const wait = lastSentAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSentAt = Date.now();
    return fn();
  };
  queue = queue.then(run, run);
  return queue;
}

async function rawRequest(path, { method, query, body }) {
  const url = new URL(BASE() + path);
  if (query) Object.entries(query).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  return fetch(url, {
    method,
    headers: {
      "x-buildium-client-id": process.env.BUILDIUM_CLIENT_ID,
      "x-buildium-client-secret": process.env.BUILDIUM_CLIENT_SECRET,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    ...(method === "GET" ? { signal: AbortSignal.timeout(READ_LIMIT_MS) } : {}),
  });
}

// Count of Buildium HTTP calls this process has made. Wall-clock timing is a
// poor guide to whether a change reduced work, because Buildium's own latency
// swings from ~200ms to >15s for the same trivial request. Request count is
// stable and is what the throttle actually spends. Read it via
// /api/buildium/diag?requests=1.
export function buildiumRequestCount(reset = false) {
  const c = (globalThis.__flReqCount ||= { n: 0 });
  const n = c.n;
  if (reset) c.n = 0;
  return n;
}

export async function buildiumRequest(path, { method = "GET", query, body } = {}) {
  (globalThis.__flReqCount ||= { n: 0 }).n++;
  for (let attempt = 0; ; attempt++) {
    const res = await schedule(() => rawRequest(path, { method, query, body }));
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); // 0.5s, 1s, 2s
      continue;
    }
    if (res.status === 429) throw new Error("Buildium rate limit (10 req/s) exceeded after retries.");
    if (!res.ok) throw new Error(`Buildium ${method} ${path} failed: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  }
}

// Page through a list endpoint until exhausted or the cap is hit.
async function pageAll(path, { cap = 10, limit = 100, query = {} } = {}) {
  const out = [];
  for (let i = 0; i < cap; i++) {
    const page = await buildiumRequest(path, { query: { ...query, limit, offset: i * limit } });
    if (!Array.isArray(page) || page.length === 0) break;
    out.push(...page);
    if (page.length < limit) break;
  }
  return out;
}

// What counts as a "work order". Buildium tasks also hold general contact requests
// and internal to-dos, which aren't maintenance. Measured against live data:
// ResidentRequest/RentalOwnerRequest + anything categorized as maintenance.
// Adjust these two sets to change what the Orders screen shows.
const WORK_ORDER_TYPES = new Set(["residentrequest", "rentalownerrequest"]);
const MAINTENANCE_CATEGORIES = new Set(["maintenance request", "preventative maintenance"]);
function isWorkOrder(t) {
  const type = String(t.TaskType || "").toLowerCase();
  const cat = String(t.Category?.Name || "").toLowerCase();
  return WORK_ORDER_TYPES.has(type) || MAINTENANCE_CATEGORIES.has(cat);
}

const MAX_ORDERS = 75; // finished jobs only, to keep the mobile list responsive. Open ones are never cut
// Cold load pages ~30 throttled requests (~9s), so cache generously — leases and
// property rosters change slowly, and every warm load is then well under a second.
const STATS_TTL_MS = 10 * 60 * 1000;
const TASKS_TTL_MS = 5 * 60 * 1000;

// Tasks reference their property/unit by id only ({Id,Type,Href} / UnitId), so we
// need lookup tables to show a real address on a work-order card.
async function indexesCached() {
  const c = (globalThis.__flIndexes ||= { at: 0, data: null });
  if (c.data && Date.now() - c.at < STATS_TTL_MS) return c.data;
  const rentals = await pageAll("/rentals", { cap: 5 });
  const units = await pageAll("/rentals/units", { cap: 10 });
  c.data = {
    propName: new Map(rentals.map((r) => [r.Id, r.Name || r.Address?.AddressLine1 || ""])),
    unitNum: new Map(units.map((u) => [u.Id, u.UnitNumber ?? u.Number ?? ""])),
  };
  c.at = Date.now();
  return c.data;
}

// listOrders and listProperties both need the task list — fetch it once and share.
async function tasksCached() {
  const c = (globalThis.__flTasks ||= { at: 0, data: null });
  if (c.data && Date.now() - c.at < TASKS_TTL_MS) return c.data;
  // Deeper history than the display cap: a resident's own ticket may be well
  // outside the newest 75 company-wide, and we must still find it for them.
  // Newest first. Unordered, Buildium pages oldest-first (as it does for
  // /workorders), so past the cap it would drop the newest tickets. A thousand
  // at a time, as the office dashboard reads them: the whole list in a few
  // requests, so a job that has been open for years is still in it.
  c.data = await pageAll("/tasks", { limit: 1000, query: { orderby: "Id desc" } });
  c.at = Date.now();
  return c.data;
}

// Who is actually doing the work.
//
// Buildium models this in two layers: a TASK is the request ("no hot water"),
// and a WORK ORDER is the job raised against it and given to a vendor. The app
// only ever read the first layer, which is why every job showed "Unassigned" —
// the data was there all along, on a record we weren't looking at.
//
// Measured on this account: 2,388 work orders, every one carrying a VendorId
// that resolves to a real vendor.
//
// They come back OLDEST FIRST, and the app displays the newest tasks — so
// paging from offset 0 fetched a thousand work orders from 2020 and matched
// none of them. `orderby=Id desc` (verified working on this account; a leading
// "-" is rejected) puts the newest first. All of them, a thousand at a time: an
// old job can still be open, and its contractor finds it only through this.
const WORKORDERS_TTL_MS = 5 * 60 * 1000;

async function workOrdersByTask() {
  const c = (globalThis.__flWorkOrders ||= { at: 0, byTask: null });
  if (c.byTask && Date.now() - c.at < WORKORDERS_TTL_MS) return c.byTask;

  const orders = await pageAll("/workorders", { limit: 1000, query: { orderby: "Id desc" } });

  const byTask = new Map();
  for (const w of orders) {
    const taskId = w.Task?.Id;
    if (taskId == null || w.VendorId == null) continue;
    // A task can carry more than one work order over its life; the newest
    // (highest id) is the one currently in force.
    const prev = byTask.get(taskId);
    if (prev && prev.workOrderId > w.Id) continue;
    byTask.set(taskId, {
      vendorId: w.VendorId,
      workOrderId: w.Id,
      workOrderStatus: w.Status || null,
      // Whether anyone may let themselves in, and what they need to know before
      // they do. Measured across 400 recent work orders: EntryAllowed is always
      // present ("Yes" / "No" / "Unknown") and EntryNotes is filled on 81% —
      // real operational detail like "Pets on Property: Yes" or "Please call me
      // first, I only work 10 minutes away".
      entryAllowed: w.EntryAllowed || null,
      entryNotes: w.EntryNotes || null,
    });
  }
  c.byTask = byTask;
  c.at = Date.now();
  return byTask;
}

// What a resident actually owes.
//
// /leases/outstandingbalances returns a row per lease that has money
// outstanding, with 0-30 / 31-60 / 61-90 / 90+ day ageing. Measured on this
// account: only 65 leases carry a balance at all, so the whole set fits in one
// request. A lease that is absent owes nothing — the endpoint lists outstanding
// balances, so absence is a real answer, not missing data.
//
// There is no per-lease filter (leaseids= is ignored and returns nothing), which
// is why this fetches the lot and indexes it rather than querying one lease.
const BALANCES_TTL_MS = 5 * 60 * 1000;
async function balancesByLease() {
  const c = (globalThis.__flBalances ||= { at: 0, byLease: null });
  if (c.byLease && Date.now() - c.at < BALANCES_TTL_MS) return c.byLease;

  const rows = await pageAll("/leases/outstandingbalances", { cap: 10 });
  const byLease = new Map();
  for (const r of rows) {
    if (r.LeaseId == null) continue;
    byLease.set(r.LeaseId, {
      total: Number(r.TotalBalance) || 0,
      current: Number(r.Balance0To30Days) || 0,
      over30: Number(r.Balance31To60Days) || 0,
      over60: Number(r.Balance61To90Days) || 0,
      over90: Number(r.BalanceOver90Days) || 0,
    });
  }
  c.byLease = byLease;
  c.at = Date.now();
  return byLease;
}

// What the office is advertising to rent, exactly as on flemingrealty.net/rentals.
//
// Their website is fed by Buildium's own listings, so this reads the same list
// and the two cannot disagree. It used to guess from units with a rent and no
// active lease, which named flats nobody was letting and missed ones they were.
// Kept ten minutes, so a new listing shows here about as fast as on their site.
const LISTINGS_TTL_MS = 10 * 60 * 1000;
const COUNT_WORDS = { One: "1", Two: "2", Three: "3", Four: "4", Five: "5", Six: "6", Seven: "7", Eight: "8", Nine: "9" };
// "TwoPointFiveBath" -> "2.5 bath", "ThreeBed" -> "3 bed", "Studio" -> "Studio".
function roomCount(v, word) {
  const s = String(v || "");
  if (/^studio$/i.test(s)) return "Studio";
  const m = s.match(/^([A-Z][a-z]+?)(PointFive)?(Bath|Bed)(Plus|OrMore)?$/);
  if (!m || !COUNT_WORDS[m[1]]) return null;
  return `${COUNT_WORDS[m[1]]}${m[2] ? ".5" : ""}${m[4] ? "+" : ""} ${word}`;
}
// "WalkinClosets" -> "Walk-in closets", "OvenOrRange" -> "Oven or range".
function featureName(v) {
  const s = String(v || "").replace(/Walkin/, "Walk-in").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
async function listingsCached() {
  const c = (globalThis.__flListings ||= { at: 0, data: null });
  if (c.data && Date.now() - c.at < LISTINGS_TTL_MS) return c.data;

  const rows = await pageAll("/rentals/units/listings", { cap: 5 });
  c.data = rows
    .filter((l) => l?.Unit?.Id != null)
    .map((l) => {
      const u = l.Unit, p = l.Property || {}, a = p.Address || u.Address || {};
      const photos = [...(u.Files || []), ...(p.Files || [])]
        .filter((f) => f?.Type === "Image" && /^https:\/\//.test(f.Url || ""))
        .map((f) => f.Url);
      return {
        id: u.Id,
        // Their website titles a listing with the street address, not the
        // Buildium property name, and the two sometimes differ.
        title: a.AddressLine1 || p.Name || "Rental",
        // A single house is "unit 1" in Buildium, which means nothing to a renter.
        unit: p.NumberUnits > 1 && u.UnitNumber ? String(u.UnitNumber) : "",
        location: [a.City, a.State].filter(Boolean).join(", "),
        rent: Number(l.Rent) || null,
        deposit: Number(l.Deposit) || null,
        beds: roomCount(u.UnitBedrooms, "bed"),
        baths: roomCount(u.UnitBathrooms, "bath"),
        size: Number(u.UnitSize) > 0 ? Number(u.UnitSize) : null,
        availableDate: l.AvailableDate || null,
        description: String(u.Description || "").trim() || null,
        features: [...new Set([...(u.Features || []), ...(p.Features || [])])].map(featureName),
        photos,
        applyUrl: /^https:\/\//.test(l.RentalApplicationUrl || "") ? l.RentalApplicationUrl : null,
      };
    });
  c.at = Date.now();
  return c.data;
}

// The rental properties themselves, by id. indexesCached() keeps only the names,
// and the owner balance needs each property's Reserve — the float that must stay
// in the account and therefore is not the owner's to draw.
const RENTALS_TTL_MS = 10 * 60 * 1000;
async function rentalsCached() {
  const c = (globalThis.__flRentals ||= { at: 0, byId: null });
  if (c.byId && Date.now() - c.at < RENTALS_TTL_MS) return c.byId;
  const rentals = await pageAll("/rentals", { cap: 5 });
  c.byId = new Map(rentals.map((r) => [r.Id, r]));
  c.at = Date.now();
  return c.byId;
}

// Owners reachable by email, indexed by the properties they own. Used to send
// an inspection report or an owner update to the right person.
const OWNERS_TTL_MS = 10 * 60 * 1000;
async function ownersByProperty() {
  const c = (globalThis.__flOwners ||= { at: 0, byProperty: null });
  if (c.byProperty && Date.now() - c.at < OWNERS_TTL_MS) return c.byProperty;

  const owners = await pageAll("/rentals/owners", { cap: 5 });
  const byProperty = new Map();
  for (const o of owners) {
    const email = String(o.Email || "").trim();
    if (!email) continue;
    const name = o.CompanyName || [o.FirstName, o.LastName].filter(Boolean).join(" ").trim() || email;
    for (const pid of o.PropertyIds || []) {
      const list = byProperty.get(pid) || [];
      list.push({ id: o.Id, name, email });
      byProperty.set(pid, list);
    }
  }
  c.byProperty = byProperty;
  c.at = Date.now();
  return byProperty;
}

// Tenancy directory: property id -> the active leases in it, each with the unit
// and the tenant who can be named as the requester. Pages the whole tenant
// roster, so it is cached like the other rosters.
// Buildium's signed image links live exactly 302 seconds — measured, not
// assumed. Caching one for longer than that hands the browser a dead URL, which
// is precisely what a 30-minute cache did: the image silently failed and the
// card fell back to its tile. 60s absorbs a burst of cards without ever
// outliving the signature.
const PHOTO_TTL_MS = 60 * 1000;

const OCCUPANCY_TTL_MS = 5 * 60 * 1000;
async function occupancyCached() {
  const c = (globalThis.__flOccupancy ||= { at: 0, byProperty: null, byTenant: null });
  if (c.byProperty && Date.now() - c.at < OCCUPANCY_TTL_MS) return c;

  const tenants = await pageAll("/leases/tenants", { cap: 25 });
  const byProperty = new Map();
  // Same sweep also yields a contact book, so notifying a resident costs no
  // extra requests.
  const byTenant = new Map();
  for (const t of tenants) {
    const name = [t.FirstName, t.LastName].filter(Boolean).join(" ").trim();
    byTenant.set(t.Id, { id: t.Id, name: name || `Tenant ${t.Id}`, email: String(t.Email || "").trim() || null });
    for (const l of leasesOf(t)) {
      // Only a current tenancy can raise a request against its unit.
      if (l.LeaseStatus !== "Active" || l.PropertyId == null || l.Id == null) continue;
      const list = byProperty.get(l.PropertyId) || [];
      list.push({
        leaseId: l.Id,
        unitId: l.UnitId ?? null,
        unitNumber: l.UnitNumber != null ? String(l.UnitNumber) : "",
        tenantId: t.Id,
        tenantName: name || `Tenant ${t.Id}`,
      });
      byProperty.set(l.PropertyId, list);
    }
  }
  c.byProperty = byProperty;
  c.byTenant = byTenant;
  c.at = Date.now();
  return c;
}

// Buildium calls work orders "Tasks". Endpoints (v1): GET /tasks, GET /rentals,
// GET /vendors, GET /rentals/units, GET /leases, GET /leases/tenants, GET /rentals/owners.
// Everything the renewals screen needs except who each email went to, which
// costs one request per email and is filled in by listRenewals below.
const RENEWALS_TTL_MS = 5 * 60 * 1000;
const RENEWAL_MAIL_DAYS = 360;
async function renewalRecords(fresh) {
  const c = (globalThis.__flRenewals ||= { at: 0, data: null });
  if (!fresh && c.data && Date.now() - c.at < RENEWALS_TTL_MS) return c.data;

  const rentals = await pageAll("/rentals", { limit: 1000, query: { status: "Active" } });
  const propName = new Map(rentals.map((r) => [r.Id, r.Name || r.Address?.AddressLine1 || ""]));
  const leases = (await pageAll("/leases", { limit: 1000, query: { leasestatuses: "Active" } }))
    .filter((l) => propName.has(l.PropertyId));
  const terms = await pageAll("/leases/renewalhistory", { limit: 1000 });
  c.data = { propName, leases, terms };
  c.at = Date.now();
  return c.data;
}

// Renewal emails the office sent in the last year, newest first. Buildium
// refuses a date range longer than 90 days, so this asks in blocks.
async function renewalMail(fresh) {
  const c = (globalThis.__flRenewalMail ||= { at: 0, data: null });
  if (!fresh && c.data && Date.now() - c.at < RENEWALS_TTL_MS) return c.data;
  const out = [];
  // Starts from tomorrow because Buildium's clock is hours ahead of the office's.
  for (let back = -1; back < RENEWAL_MAIL_DAYS; back += 90) {
    const query = {
      sentdatetimefrom: `${officeDate(Date.now() - (back + 89) * 864e5)}T00:00:00Z`,
      sentdatetimeto: `${officeDate(Date.now() - back * 864e5)}T23:59:59Z`,
    };
    for (const subject of ["renewal", "rent increase"]) {
      out.push(...await pageAll("/communications/emails", { limit: 1000, query: { ...query, subject } }));
    }
  }
  const seen = new Set();
  c.data = out
    .map((e) => ({
      id: e.Id, at: e.SentDateTime, kind: renewalEmailKind(e.Subject),
      by: [e.Sender?.FirstName, e.Sender?.LastName].filter(Boolean).join(" ") || null,
    }))
    .filter((e) => e.kind && e.at && !seen.has(e.id) && seen.add(e.id))
    .sort((x, y) => y.at.localeCompare(x.at));
  c.at = Date.now();
  return c.data;
}

export const realBuildium = {
  // scope: { residentId, vendorId, propertyIds } — narrow BEFORE truncating.
  // Without this the newest-75 cap is applied portfolio-wide first, so somebody
  // whose job isn't among the 75 most recent tickets in the whole company sees
  // an empty app. The cap only ever cuts finished jobs.
  // scope.withVendors — page the work orders so each job can name the vendor on
  // it. Costs a few requests, so callers opt in per role rather than every load
  // paying for it.
  async listOrders(scope = {}) {
    const tasks = await tasksCached();
    const idx = await indexesCached();
    const { residentId, vendorId, propertyIds, withVendors } = scope || {};
    const byTask = withVendors || vendorId != null ? await workOrdersByTask() : null;
    let rows = tasks.filter(isWorkOrder);

    if (residentId != null) rows = rows.filter((t) => t.RequestedByUserEntity?.Id === residentId);
    if (vendorId != null) rows = rows.filter((t) => byTask.get(t.Id)?.vendorId === vendorId);
    if (propertyIds) {
      const theirs = new Set(propertyIds.map(Number));
      rows = rows.filter((t) => theirs.has(Number(t.Property?.Id ?? t.PropertyId)));
    }
    rows.sort((a, b) => String(b.CreatedDateTime || "").localeCompare(String(a.CreatedDateTime || "")));
    // A single resident has few tickets — never truncate theirs.
    let done = 0;
    const limited = residentId != null ? rows : rows.filter((t) => taskState(t) !== "done" || ++done <= MAX_ORDERS);
    return limited.map((t) => mapTaskToOrder(t, idx, byTask));
  },
  async listVendors() {
    // Was a single page of 100. This account has 429 vendors, so three quarters
    // of the roster were missing and any job assigned to one of them resolved
    // to no name at all.
    const vendors = await pageAll("/vendors", { cap: 10 });
    return vendors.map(mapVendor);
  },
  async listProperties() {
    const cache = (globalThis.__flPropStats ||= { at: 0, data: null });
    if (cache.data && Date.now() - cache.at < STATS_TTL_MS) return cache.data;

    // Sequential on purpose: the shared queue throttles anyway, and this keeps
    // the request pattern predictable.
    const rentals = await pageAll("/rentals", { cap: 5 });
    const leases = await pageAll("/leases", { cap: 20 });
    const tasks = await tasksCached();

    // Occupancy + monthly revenue come from ACTIVE leases, grouped by property.
    const stats = new Map();
    const bump = (id, patch) => {
      const s = stats.get(id) || { occupied: new Set(), rent: 0, open: 0, urgent: 0 };
      patch(s);
      stats.set(id, s);
    };
    for (const l of leases) {
      if (l.LeaseStatus !== "Active" || l.PropertyId == null) continue;
      bump(l.PropertyId, (s) => {
        if (l.UnitId != null) s.occupied.add(l.UnitId);
        s.rent += Number(l.AccountDetails?.Rent) || 0;
      });
    }
    // Open / urgent work-order counts per property, by the same rule as the
    // Orders list, so a card and the list behind it always agree.
    for (const t of tasks) {
      if (!isWorkOrder(t)) continue;
      const pid = t.Property?.Id ?? t.PropertyId;
      const state = taskState(t);
      if (pid == null || state === "done") continue;
      bump(pid, (s) => {
        s.open += 1;
        if (state === "urgent") s.urgent += 1;
      });
    }

    const data = rentals.map((r) => {
      const s = stats.get(r.Id);
      return { ...mapRental(r), occupied: s ? s.occupied.size : 0, openOrders: s?.open || 0, urgentOrders: s?.urgent || 0, monthlyRev: s?.rent ? usd(s.rent) : "$0" };
    });
    cache.data = data; cache.at = Date.now();
    return data;
  },
  // Active tenancies for one property, so office staff can file a request
  // against a real unit. Buildium will not accept a maintenance request without
  // a lease (UnitAgreementId) and a requesting tenant (RequestedByUserEntityId),
  // and the staff form had no way to supply either.
  //
  // Verified against live data: /leases carries the lease and unit but only
  // tenant IDs, with no names; /leases/tenants carries names AND each tenant's
  // leases with property, unit and status. One sweep of the latter therefore
  // gives everything the picker needs. (A `statuses=Active` filter on /leases is
  // silently ignored by this account, so status is filtered here.)
  // What one lease owes. Returns a zero balance rather than null when the lease
  // simply isn't in the outstanding list — that is "paid up", which is a real
  // answer and should read as one.
  // What an owner can actually draw today.
  //
  // Buildium has no rental-owner balance endpoint: /rentals/owners/outstandingbalances
  // and /rentals/outstandingbalances are both 404, and the outstandingbalances
  // family only covers leases and association ownership accounts. So the figure
  // is assembled from the general ledger, filtered to this owner:
  //
  //   held      the balances on the accounts Buildium itself flags IsBankAccount
  //             and does not exclude from cash, on a CASH basis as of today.
  //             That is money actually in hand, not rent that has been invoiced.
  //   reserve   the float each property must keep. 122 of the 306 properties
  //             carry one, usually $300 — quietly dropping it would tell an
  //             owner they can draw money the office is required to hold back.
  //   available held − reserve, and it can legitimately be negative when a
  //             property has dipped below its float.
  //
  // Only the accounts are returned alongside, not the whole trial balance: the
  // twelve-row income/expense breakdown is an accounting document, and this is a
  // phone screen answering "what am I owed".
  async ownerBalance(ownerId, propertyIds = []) {
    const oid = toId(ownerId);
    if (oid == null) return null;

    // The broker's own date, not UTC. toISOString() rolls over at 7pm Eastern,
    // so an owner checking their balance in the evening was told it was "as of"
    // tomorrow — which reads like a mistake on a money figure.
    const asOf = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    let rows;
    try {
      rows = await buildiumRequest("/glaccounts/balances", {
        query: { entitytype: "RentalOwner", entityid: oid, accountingbasis: "Cash", asofdate: asOf },
      });
    } catch {
      // A balance we cannot stand behind is not shown at all.
      return null;
    }
    if (!Array.isArray(rows)) return null;

    const cashRows = rows.filter(
      (r) => r.GLAccount?.IsBankAccount && !r.GLAccount?.ExcludeFromCashBalances
    );
    const held = cashRows.reduce((sum, r) => sum + (Number(r.TotalBalance) || 0), 0);

    // Reserves come from the properties themselves. Falls back to the owner's
    // own list when the rentals index hasn't been built on this instance.
    let reserve = 0;
    let counted = 0;
    try {
      const rentals = await rentalsCached();
      for (const pid of propertyIds) {
        const p = rentals.get(pid);
        if (!p) continue;
        const r = Number(p.Reserve) || 0;
        if (r <= 0) continue;
        // Only properties that actually carry one are counted. One owner here
        // holds 21 properties and a single $300 reserve; saying "less reserve ·
        // 21 properties" next to $300 invites the wrong arithmetic.
        counted++;
        reserve += r;
      }
    } catch { /* a missing reserve must not take the balance down with it */ }

    return {
      held,
      reserve,
      available: held - reserve,
      asOf,
      properties: propertyIds.length,
      // Named so the owner can see where it comes from rather than being handed
      // a bare number.
      // Only the accounts actually holding something. This owner's money sits in
      // two of six trust accounts; listing the four empty ones buries the two
      // that answer the question.
      accounts: cashRows
        .map((r) => ({ name: r.GLAccount?.Name || "Account", balance: Number(r.TotalBalance) || 0 }))
        .filter((a) => a.balance !== 0)
        .sort((a, b) => b.balance - a.balance),
      reserveCountedOn: counted,
    };
  },

  async leaseBalance(leaseId) {
    const id = Number(leaseId);
    if (!Number.isFinite(id)) return null;
    const byLease = await balancesByLease();
    return byLease.get(id) || { total: 0, current: 0, over30: 0, over60: 0, over90: 0 };
  },

  // The office dashboard (lib/office). Read only.
  async officeLists(opts) { return loadOffice(pageAll, opts); },

  // Every active lease with where its renewal stands. With `sent`, also when the
  // offer and any follow-ups were emailed.
  //
  // Who an email went to is one request per email, about 300 for a year, so it
  // stops after `budgetMs` and says how many are left; the screen asks again.
  // The answer never changes, so the route keeps each one for good (`remember`)
  // and only new emails cost anything after the first time. `fresh` asks Buildium
  // again even when there is a copy from a few minutes ago.
  async listRenewals({ sent = false, budgetMs = 6_000, fresh = false, remember = (_id, load) => load() } = {}) {
    const records = await renewalRecords(fresh);
    if (!sent) return { rows: buildRenewals(records), pending: 0, total: 0 };

    const known = (globalThis.__flMailTenants ||= new Map());
    const mail = await renewalMail(fresh);
    const stopAt = Date.now() + budgetMs;
    for (const e of mail) {
      if (known.has(e.id)) continue;
      if (Date.now() > stopAt) break;
      known.set(e.id, await remember(e.id, async () => {
        const people = await buildiumRequest(`/communications/emails/${e.id}/recipients`, { query: { limit: 1000 } });
        return (people || []).filter((p) => p.RecipientType === "Tenant").map((p) => p.Id);
      }));
    }
    const read = mail.filter((e) => known.has(e.id));
    return {
      rows: buildRenewals({ ...records, emails: read.map((e) => ({ ...e, tenantIds: known.get(e.id) })) }),
      pending: mail.length - read.length,
      total: mail.length,
    };
  },

  // Units a resident could actually move into.
  async listVacancies() {
    return await listingsCached();
  },

  // A resident's contact details, for telling them something happened. Comes
  // out of the tenancy sweep that is already cached, so it costs nothing extra.
  async tenantContact(tenantId) {
    const id = Number(tenantId);
    if (!Number.isFinite(id)) return null;
    const { byTenant } = await occupancyCached();
    return byTenant.get(id) || null;
  },

  // Who to send a report about this property to.
  async ownersFor(propertyId) {
    const pid = Number(propertyId);
    if (!Number.isFinite(pid)) return [];
    return (await ownersByProperty()).get(pid) || [];
  },

  // The conversation on one work order.
  //
  // Buildium keeps the back-and-forth in the task's history, one entry per
  // update, each carrying the note that was written and who wrote it. That is
  // the real message trail — every resident request sampled had one. Fetched per
  // thread rather than for every order at once, because it costs a request each.
  //
  // Note the field is CreatedDateTIme — Buildium's own spelling, not a typo here.
  async orderMessages(orderId) {
    const taskId = String(orderId).replace(/^WO-/, "");
    if (!/^\d+$/.test(taskId)) return [];
    const entries = await buildiumRequest(`/tasks/${taskId}/history`, { query: { limit: 50 } });
    return (Array.isArray(entries) ? entries : [])
      .filter((e) => String(e.Message || "").trim())
      .map((e) => {
        const u = e.CreatedByUser || {};
        const name = [u.FirstName, u.LastName].filter(Boolean).join(" ").trim();
        // UserType tells us whether this came from the office or the resident,
        // which is what decides the side of the thread it sits on.
        const type = String(u.UserType || "").toLowerCase();
        // Buildium's automated dispatch entries come through authored by
        // "System". They are not the resident talking, and putting them on the
        // resident's side of the thread misrepresents who said what.
        const isSystem = /^system$/i.test(name);
        return {
          id: e.Id,
          body: String(e.Message).trim(),
          author: isSystem ? "Automated update" : (name || "Stephen Fleming Realty"),
          system: isSystem,
          fromOffice: isSystem || type.includes("staff") || type.includes("propertymanager") || !name,
          at: e.CreatedDateTIme || e.CreatedDateTime || null,
          status: e.TaskStatus || null,
        };
      })
      .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  },

  async listOccupancy(propertyId) {
    const pid = Number(propertyId);
    if (!Number.isFinite(pid)) return [];
    const { byProperty } = await occupancyCached();
    return (byProperty.get(pid) || []).slice().sort((a, b) =>
      String(a.unitNumber).localeCompare(String(b.unitNumber), undefined, { numeric: true }) ||
      a.tenantName.localeCompare(b.tenantName)
    );
  },

  // The broker's own photo of a property, when they have uploaded one (about
  // 60% have). Buildium stores only a file name, so a signed CloudFront link is
  // minted on demand and expires; it is cached well inside that lifetime.
  //
  // The mint is a POST, but it creates a download link and changes nothing in
  // the account — this is not a write in the BUILDIUM_WRITES sense.
  //
  // Two requests per property, so this is fetched lazily per visible card and is
  // deliberately NOT part of the bootstrap sweep: eagerly photographing 306
  // properties would be 600+ requests against a 10/s limit.
  async propertyImageUrl(propertyId) {
    const pid = Number(propertyId);
    if (!Number.isFinite(pid)) return null;
    const cache = (globalThis.__flPropPhotos ||= new Map());
    const hit = cache.get(pid);
    if (hit && Date.now() - hit.at < PHOTO_TTL_MS) return hit.url;

    let url = null;
    try {
      const images = await buildiumRequest(`/rentals/${pid}/images`, { query: { limit: 1 } });
      const img = Array.isArray(images) ? images[0] : null;
      if (img?.Id != null) {
        const dl = await buildiumRequest(`/rentals/${pid}/images/${img.Id}/downloadrequests`, { method: "POST", body: {} });
        url = dl?.DownloadUrl || null;
      }
    } catch {
      url = null; // a missing photo must never break a property card
    }
    // Misses are cached too: ~40% of properties have no photo, and re-asking on
    // every scroll would burn the request budget for nothing.
    cache.set(pid, { url, at: Date.now() });
    return url;
  },

  // ── WRITES ──────────────────────────────────────────────────────────────────
  //
  // Buildium's update endpoints REPLACE the record. In their own words, on every
  // task and work-order update operation:
  //
  //   "Any field not included in the update request will be set to either an
  //    empty string or null in the database depending on the field definition.
  //    The recommended workflow to ensure no data is inadvertently overwritten is
  //    to execute a GET request for the resource you're about to update and then
  //    use this response to fill any of the fields that are not being updated."
  //
  // So every update here reads the current record first and echoes back every
  // updatable field. This is not defensive politeness. Measured on the 1,151
  // tasks this app actually displays: 829 carry a staff assignment and 539 carry
  // a subcategory, and a partial payload would have erased both the first time
  // anyone changed a status.
  //
  // Gated by BUILDIUM_WRITES. With it unset (the default) these build and return
  // the exact payload WITHOUT sending it, so the whole path — including the
  // read-and-merge — can be exercised without touching the broker's account.

  // opts.preview forces the payload to be returned instead of sent, whatever the
  // environment says. It is a SECOND argument, deliberately: the API routes pass
  // a body parsed from JSON as `input`, so a field inside it could be set by the
  // browser — and a caller who could set "preview" could make a write silently
  // not happen while the app reported success.
  async createOrder(input, opts = {}) {
    // Buildium files a maintenance request against a LEASE (unit agreement) and a
    // requesting tenant — not a free-text address. Without both, it must not guess.
    const leaseId = toId(input.leaseId);
    const tenantId = toId(input.residentId);
    if (leaseId == null || tenantId == null) {
      const err = new Error(
        "Can't file this in Buildium: it needs the resident's lease and tenant id. " +
        "This account isn't linked to a unit yet — the office can link it, or log the request directly in Buildium."
      );
      err.code = "BUILDIUM_IDENTITY_REQUIRED";
      throw err;
    }

    const { categoryId, subCategoryId } = buildiumCategory(input.category);
    // The description is copied into the work order the vendor receives, so it
    // carries everything the office would otherwise have to chase: the
    // resident's own words, and a note that photos exist, because those are
    // stored in the app rather than in Buildium.
    const photoCount = Number.isInteger(input.photoCount) && input.photoCount > 0 ? input.photoCount : 0;
    const description = [
      String(input.notes || input.title || "").trim(),
      photoCount ? `(${photoCount} photo${photoCount === 1 ? "" : "s"} of the problem attached in the Fleming Realty app.)` : "",
    ].filter(Boolean).join("\n\n");
    const payload = {
      Title: String(input.title || "Maintenance request").slice(0, 127),
      Description: description.slice(0, 65500),
      UnitAgreementId: leaseId,
      // Buildium spells this RequestedByEntityId on the way IN and
      // RequestedByUserEntity on the way OUT. Sending the response spelling —
      // which this did — is a 422 with no hint as to why.
      RequestedByEntityId: tenantId,
      // Always New. Urgency rides on Priority; TaskStatus is about whether anyone
      // has picked the job up, and nobody has picked up a request filed one second
      // ago. This is also the clamp that stops a crafted body creating an
      // already-Completed ticket — a request nobody will ever look at.
      TaskStatus: "New",
      Priority: toBuildiumPriority(input.status),
      CategoryId: categoryId,
      SubCategoryId: subCategoryId,
    };

    if (opts.preview || !writesEnabled()) return dryRun("POST", "/tasks/residentrequests", payload);

    const created = await sendWrite({ method: "POST", path: "/tasks/residentrequests", payload });
    invalidateTaskCaches();
    const idx = await indexesCached();
    return mapTaskToOrder(created, idx);
  },

  async updateOrder(id, patch, opts = {}) {
    const taskId = String(id).replace(/^WO-/, "");
    if (!/^\d+$/.test(taskId)) {
      const err = new Error(`"${id}" is not a Buildium task id.`);
      err.code = "BUILDIUM_BAD_ID";
      throw err;
    }

    // Assigning a contractor is a different record entirely — see assignVendor.
    // Done first so that if it is refused, no half-change has been made.
    let assignment = null;
    if (patch.vendorId != null) assignment = await realBuildium.assignVendor(taskId, patch.vendorId, patch, opts);

    const touchesTask = patch.status != null || patch.completionNote != null;
    if (!touchesTask) {
      if (assignment) return assignment;
      // Nothing here is ours to write — vendorCompleted and photo paths live in
      // the app's own storage. Report that plainly rather than PUTting the task
      // back over itself for no reason.
      return { dryRun: !writesEnabled(), method: "NONE", path: `/tasks/${taskId}`, payload: null, note: "no Buildium-backed field changed" };
    }

    // The generic task read is what tells us the type, and therefore which typed
    // endpoint to write back to.
    const generic = await buildiumRequest(`/tasks/${taskId}`);
    const type = TASK_TYPES[String(generic?.TaskType)];
    if (!type) {
      const err = new Error(`Buildium has no update endpoint for task type "${generic?.TaskType}".`);
      err.code = "BUILDIUM_UNSUPPORTED_TASK_TYPE";
      throw err;
    }

    // Then the TYPED read, because only it carries the type-specific fields that
    // the PUT would otherwise null — ContactDetail on a contact request, and the
    // property/unit link on an owner request.
    const current = await buildiumRequest(`${type.path}/${taskId}`);

    // The office's own note of who is handling this. The API reports "nobody" as
    // 0 while the save schema wants null, so 0 is normalised — echoing 0 back
    // would be a staff id that does not exist.
    const assignedTo = current.AssignedToUserId || null;

    const payload = {
      Title: String(current.Title || "Work order").slice(0, 127),
      TaskStatus: patch.status ? toBuildiumStatus(patch.status) : (current.TaskStatus || "New"),
      Priority: patch.status ? toBuildiumPriority(patch.status, current.Priority) : (current.Priority || "Normal"),
      // Everything below is echoed back unchanged. Omitting any of it is what
      // erases it.
      CategoryId: current.Category?.Id ?? null,
      SubCategoryId: current.Category?.SubCategory?.Id ?? null,
      AssignedToUserId: assignedTo,
      DueDate: current.DueDate ? String(current.DueDate).slice(0, 10) : null,
    };
    // An owner request is linked to its property and unit by these two fields
    // rather than by a lease; drop them and the request is orphaned.
    if (type.carriesPropertyLink) {
      payload.PropertyId = current.Property?.Id ?? null;
      payload.UnitId = current.UnitId ?? null;
    }
    // A contact request holds the enquirer's name, email and phone here. It is
    // the only record of how to reach someone who is not yet a tenant.
    if (type.carriesContactDetail) payload.ContactDetail = current.ContactDetail ?? null;

    // Buildium requires a real staff user on a to-do, so one with nobody assigned
    // cannot be updated through the API at all. Say so rather than returning an
    // opaque 422.
    if (type.requiresAssignee && !assignedTo) {
      const err = new Error(
        "Buildium won't let this one be changed from the app: it's an internal to-do with nobody assigned to it. Change it in Buildium instead."
      );
      err.code = "BUILDIUM_ASSIGNEE_REQUIRED";
      throw err;
    }

    // Message is the note attached to THIS update, not a stored field, so it is
    // sent only when there is genuinely something to record.
    if (patch.completionNote) payload.Message = String(patch.completionNote).slice(0, 65500);

    if (opts.preview || !writesEnabled()) {
      const preview = dryRun("PUT", `${type.path}/${taskId}`, payload);
      return assignment ? { ...preview, assignment } : preview;
    }

    const updated = await sendWrite({
      method: "PUT", path: `${type.path}/${taskId}`, payload, taskId: Number(taskId),
      // Stored so a wrong update can be reversed, not just described.
      before: current,
    });
    invalidateTaskCaches();
    const idx = await indexesCached();
    return mapTaskToOrder(updated, idx);
  },

  // Give a job to a contractor.
  //
  // In Buildium a TASK is the request and a WORK ORDER is the job raised against
  // it and handed to a vendor — AssignedToUserId on the task is a member of
  // staff, not a contractor. So "assign Acme Plumbing" is a work-order write, and
  // it is the only write in this app that can reach someone outside the office.
  // That is why it has its own switch: BUILDIUM_WRITE_WORKORDERS.
  async assignVendor(taskId, vendorId, patch = {}, opts = {}) {
    const vid = toId(vendorId);
    const tid = toId(String(taskId).replace(/^WO-/, ""));
    if (vid == null || tid == null) {
      const err = new Error("Assigning a contractor needs both the job and the contractor.");
      err.code = "BUILDIUM_BAD_ID";
      throw err;
    }

    const existingId = await findWorkOrderForTask(tid);

    if (existingId != null) {
      // Same replace-the-record rule as tasks, and this one is worse: the docs
      // note that omitted line items are "removed and replaced", so an invoice
      // already recorded against the job would vanish.
      const wo = await buildiumRequest(`/workorders/${existingId}`);
      const payload = {
        Title: wo.Title ?? null,
        WorkDetails: wo.WorkDetails ?? null,
        InvoiceNumber: wo.InvoiceNumber ?? null,
        ChargeableTo: wo.ChargeableTo ?? null,
        EntryAllowed: wo.EntryAllowed || "Unknown",
        EntryNotes: wo.EntryNotes ?? null,
        VendorNotes: wo.VendorNotes ?? null,
        EntryContactIds: (wo.EntryContacts || []).map((c) => c.Id).filter((n) => n != null),
        LineItems: wo.LineItems || [],
        VendorId: vid, // the one thing actually changing
      };
      if (opts.preview || !workOrderWritesEnabled()) return dryRun("PUT", `/workorders/${existingId}`, payload);
      const updated = await sendWrite({
        method: "PUT", path: `/workorders/${existingId}`, payload, taskId: tid, before: wo,
      });
      invalidateTaskCaches();
      return { workOrderId: updated?.Id ?? existingId, vendorId: vid };
    }

    // No work order yet: raise one against the task.
    const task = await buildiumRequest(`/tasks/${tid}`);
    const payload = {
      TaskId: tid,
      VendorId: vid,
      Title: String(task?.Title || "Work order").slice(0, 127),
      WorkDetails: String(task?.Description || "").slice(0, 65535) || null,
      // Buildium requires this and offers no "not asked" value other than
      // Unknown. The app does not collect entry permission at assignment time, so
      // Unknown is the honest answer — claiming Yes would tell a contractor they
      // may let themselves into someone's home.
      EntryAllowed: "Unknown",
      EntryNotes: patch.entryNotes ? String(patch.entryNotes).slice(0, 65535) : null,
    };
    if (opts.preview || !workOrderWritesEnabled()) return dryRun("POST", "/workorders", payload);
    const created = await sendWrite({ method: "POST", path: "/workorders", payload, taskId: tid });
    invalidateTaskCaches();
    return { workOrderId: created?.Id ?? null, vendorId: vid };
  },

  // Fill in work orders that were raised with no work details.
  //
  // Measured 2026-12-08 on the newest 60: 10 of the 52 work orders raised from
  // resident requests had blank details although the request itself carried a
  // description, and it happened whichever way the request came in (this app,
  // Buildium's resident portal, a connected tool). Buildium normally copies the
  // request into the work order as "Tenant notes:  ...", so that is what this
  // writes, in the same format, and nothing else.
  //
  // Deliberately narrow, because this edits records a contractor works from:
  //  - only work orders whose details are empty right now (re-read just before
  //    writing, so anything the office typed in the meantime is left alone);
  //  - only ones raised from a resident request that has a real description;
  //  - never one with line items or a bill against it, since the PUT replaces
  //    line items and an invoice must not be put at risk for a convenience;
  //  - never a finished one;
  //  - at most `max` per run.
  // Every other field is echoed back exactly as read (PUT replaces the record).
  async fillBlankWorkDetails({ preview = false, scan = 100, max = 10 } = {}) {
    const page = await buildiumRequest("/workorders", { query: { limit: scan, offset: 0, orderby: "Id desc" } });
    const result = { scanned: 0, blank: 0, filled: [], skipped: [] };
    const skip = (wo, why) => result.skipped.push({ workOrderId: wo.Id, taskId: wo.Task?.Id ?? null, title: wo.Title || "", why });

    for (const listed of Array.isArray(page) ? page : []) {
      result.scanned++;
      if (String(listed.WorkDetails || "").trim()) continue;
      result.blank++;
      if (result.filled.length >= max) { skip(listed, "run limit reached; next run"); continue; }
      if (FINISHED_WORK_ORDER.has(String(listed.Status || ""))) { skip(listed, `already ${listed.Status}`); continue; }

      const taskId = toId(listed.Task?.Id);
      if (taskId == null) { skip(listed, "not linked to a request"); continue; }
      const task = await buildiumRequest(`/tasks/${taskId}`);
      if (String(task?.TaskType) !== "ResidentRequest") { skip(listed, `raised from a ${task?.TaskType || "unknown"} task, not a resident request`); continue; }
      const description = String(task?.Description || "").trim();
      if (!description || description === "New work order submitted via app.") { skip(listed, "the request has no description to copy"); continue; }

      // Fresh read: the list may be minutes old, and the office may have just
      // typed the details in by hand.
      const wo = await buildiumRequest(`/workorders/${listed.Id}`);
      if (String(wo?.WorkDetails || "").trim()) { skip(listed, "details were added while this ran"); continue; }
      if ((wo.LineItems || []).length || (wo.BillTransactionIds || []).length || wo.BillTransactionId) {
        skip(listed, "has line items or a bill; left alone so nothing financial is touched");
        continue;
      }

      const workDetails = `Tenant notes:  ${description}`.slice(0, 65535);
      const payload = {
        Title: wo.Title ?? null,
        WorkDetails: workDetails, // the one thing actually changing
        InvoiceNumber: wo.InvoiceNumber ?? null,
        ChargeableTo: wo.ChargeableTo ?? null,
        EntryAllowed: wo.EntryAllowed || "Unknown",
        EntryNotes: wo.EntryNotes ?? null,
        VendorNotes: wo.VendorNotes ?? null,
        EntryContactIds: (wo.EntryContacts || []).map((c) => c.Id).filter((n) => n != null),
        LineItems: wo.LineItems || [],
        VendorId: wo.VendorId ?? null,
      };
      const entry = { workOrderId: wo.Id, taskId, title: wo.Title || "", status: wo.Status || "", workDetails };

      if (preview || !workOrderWritesEnabled()) {
        dryRun("PUT", `/workorders/${wo.Id}`, payload);
        result.filled.push({ ...entry, dryRun: true, payload });
        continue;
      }
      try {
        await sendWrite({ method: "PUT", path: `/workorders/${wo.Id}`, payload, taskId, before: wo });
        result.filled.push(entry);
      } catch (e) {
        skip(listed, `Buildium refused: ${e?.message || "unknown error"}`);
        if (e?.code === "BUILDIUM_WRITES_HALTED") break;
      }
    }
    if (result.filled.some((f) => !f.dryRun)) invalidateTaskCaches();
    return result;
  },
};

// Work orders nobody is still working from. Filling these would only add noise
// to a closed job's history.
const FINISHED_WORK_ORDER = new Set(["Completed", "Closed", "Cancelled", "Canceled"]);

// ── Write plumbing ────────────────────────────────────────────────────────────
// Delegated to lib/env rather than reading the variable directly, so a write
// cannot happen while the app is in mock mode. These used to read
// process.env.BUILDIUM_WRITES on their own, which meant callers that import this
// module directly — the diagnostic route does — had neither the isBuildiumLive
// check nor the Proxy gate in lib/buildium/index.js standing between them and
// the broker's account.
export function writesEnabled() {
  return isBuildiumWriteEnabled();
}

// Raising a work order is the only write that can email someone outside the
// office — Buildium can notify the contractor. It therefore gets its own switch
// on top of BUILDIUM_WRITES, the same way live reads got one on top of the keys.
export function workOrderWritesEnabled() {
  return isBuildiumWorkOrderWriteEnabled();
}

// Each task type has its own update path AND its own extra fields — verified
// against the live API, where a PUT missing them returns 422 rather than
// half-applying. A resident request cannot be PUT to the to-do path.
const TASK_TYPES = {
  ResidentRequest: { path: "/tasks/residentrequests" },
  // Owner requests are tied to a property and unit directly, not through a lease.
  RentalOwnerRequest: { path: "/tasks/rentalownerrequests", carriesPropertyLink: true },
  // Buildium rejects a to-do update without a real staff user on it.
  Todo: { path: "/tasks/todorequests", carriesPropertyLink: true, requiresAssignee: true },
  // Holds the enquirer's contact details, and rejects an update without them.
  ContactRequest: { path: "/tasks/contactrequests", carriesContactDetail: true },
};

// The app's own category chips, mapped onto the categories this account actually
// uses. Ids read from /tasks/categories on the live account: 1684 "Maintenance
// Request" with subcategories 1 General, 3 Electrical, 4 HVAC, 5 Key and lock,
// 7 Outside, 8 Plumbing.
//
// Everything the app files is a maintenance request, so the parent is always
// 1684. "Inspection" and "Move-out" have no exact counterpart here and fall to
// General rather than being forced into a category that would mislead a report.
const CATEGORY_MAP = {
  HVAC: 4, Plumbing: 8, Electrical: 3, Security: 5, Landscaping: 7,
  General: 1, Inspection: 1, "Move-out": 1,
};
const MAINTENANCE_CATEGORY_ID = 1684;
function buildiumCategory(name) {
  const sub = CATEGORY_MAP[String(name || "").trim()] ?? CATEGORY_MAP.General;
  return { categoryId: MAINTENANCE_CATEGORY_ID, subCategoryId: sub };
}

// Buildium rejects string ids, and a malformed one should read as "not linked"
// rather than surface as an opaque validation error.
function toId(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

// Does this task already have a work order?
//
// /workorders cannot be filtered by task. taskid, taskIds and TaskId are all
// accepted and silently ignored — each returns the same unfiltered page — so the
// only way to know is to look.
//
// The display index covers the newest 600, which today holds a work order for
// every one of the newest 100 tasks. "Today" is not a guarantee: the account has
// 2,395 work orders and grows, and being wrong here means raising a SECOND work
// order against a job that already has one, in the broker's live account, and
// possibly emailing a contractor about it.
//
// So a miss falls back to a full scan before concluding there is none. That is
// ~24 requests, it is cached, and it only runs on the path that is about to
// create something.
const WORKORDER_SCAN_TTL_MS = 5 * 60 * 1000;
async function findWorkOrderForTask(taskId) {
  const hit = (await workOrdersByTask()).get(taskId);
  if (hit) return hit.workOrderId;

  const c = (globalThis.__flWorkOrderScan ||= { at: 0, byTask: null });
  if (!c.byTask || Date.now() - c.at >= WORKORDER_SCAN_TTL_MS) {
    const byTask = new Map();
    for (let i = 0; i < 40; i++) {
      const page = await buildiumRequest("/workorders", {
        query: { limit: 100, offset: i * 100, orderby: "Id desc" },
      });
      if (!Array.isArray(page) || page.length === 0) break;
      for (const w of page) {
        const t = w.Task?.Id;
        // Newest first, so the first seen for a task is the one in force. Unlike
        // the display index this keeps work orders with no vendor on them: the
        // question here is "does one exist", not "who is on it".
        if (t != null && !byTask.has(t)) byTask.set(t, w.Id);
      }
      if (page.length < 100) break;
    }
    c.byTask = byTask;
    c.at = Date.now();
  }
  return c.byTask.get(taskId) ?? null;
}

// Which contractor a job currently belongs to — the check that stops one vendor
// altering another's work. Cheap: the work-order index is already cached.
export async function vendorForTask(taskId) {
  const tid = toId(String(taskId).replace(/^WO-/, ""));
  if (tid == null) return null;
  return (await workOrdersByTask()).get(tid)?.vendorId ?? null;
}

// Is this lease/tenant pair a real, current tenancy?
//
// Staff file requests on a resident's behalf, so the pair arrives from the
// browser rather than from a session. Buildium accepts any two ids that exist
// independently, which means a stale picker or a mistyped value files a real
// resident's complaint against a different resident's lease — and the app is
// then the reason the office's records are wrong. Checked against the same
// occupancy index the unit picker was populated from.
export async function isCurrentTenancy(leaseId, tenantId) {
  const lid = toId(leaseId);
  const tid = toId(tenantId);
  if (lid == null || tid == null) return false;
  const { byProperty } = await occupancyCached();
  for (const list of byProperty.values()) {
    if (list.some((t) => t.leaseId === lid && t.tenantId === tid)) return true;
  }
  return false;
}

// The single door every live write goes through.
//
// Nothing in this module calls buildiumRequest with a mutating verb directly.
// Routing them all through here means the audit row and the kill-switch check
// cannot be forgotten when a future write is added — they are not something a
// caller opts into.
async function sendWrite({ method, path, payload, taskId, before }) {
  // Checked at the moment of sending, not at module load, so halting takes
  // effect on the very next request rather than the next deploy.
  if (await writesHalted()) {
    const err = new Error("Writing to Buildium is switched off right now. Nothing was changed.");
    err.code = "BUILDIUM_WRITES_HALTED";
    throw err;
  }

  const logId = await beginWrite({ method, path, taskId, payload, before, actor: currentWriteActor() });
  try {
    const result = await buildiumRequest(path, { method, body: payload });
    await finishWrite(logId, { ok: true, status: 200, body: result });
    return result;
  } catch (e) {
    await finishWrite(logId, { ok: false, error: e?.message });
    throw e;
  }
}

function dryRun(method, path, payload) {
  const preview = { dryRun: true, method, path, payload };
  console.log("[buildium:dry-run]", method, path, JSON.stringify(payload));
  return preview;
}

// Every cache that a write can invalidate. __flWorkOrders was missing, so after
// assigning a contractor the app kept showing the old one for up to five minutes
// — and an employee seeing a stale assignment is one who assigns again.
function invalidateTaskCaches() {
  if (globalThis.__flTasks) globalThis.__flTasks = { at: 0, data: null };
  if (globalThis.__flPropStats) globalThis.__flPropStats = { at: 0, data: null };
  if (globalThis.__flWorkOrders) globalThis.__flWorkOrders = { at: 0, byTask: null };
  if (globalThis.__flWorkOrderScan) globalThis.__flWorkOrderScan = { at: 0, byTask: null };
}

// App status → Buildium. Buildium separates status from priority, while the app
// folds "urgent" into status, so urgency maps onto Priority.
// Values verified against this account's live data: TaskStatus New/InProgress/
// Completed, Priority High/Normal/Low.
function toBuildiumStatus(s) {
  switch (String(s)) {
    case "done": return "Completed";
    case "scheduled":
    case "review": return "InProgress";
    case "urgent":
    case "pending":
    default: return "New";
  }
}
function toBuildiumPriority(s, fallback = "Normal") {
  if (String(s) === "urgent") return "High";
  return fallback || "Normal";
}

const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;

// ── Field mappers ─────────────────────────────────────────────────────────────
// Defensive by design: anything unknown degrades to a safe default rather than
// crashing the UI (statuses the app doesn't recognize would otherwise break badges).
const STATUS_MAP = {
  new: "pending", open: "pending", inprogress: "scheduled", "in progress": "scheduled",
  pending: "pending", scheduled: "scheduled", completed: "done", closed: "done",
  deferred: "review", onhold: "review", "awaiting review": "review", cancelled: "done",
};
function mapStatus(s, priority) {
  const key = String(s || "").toLowerCase().replace(/_/g, "");
  if (STATUS_MAP[key]) {
    // Escalate high-priority open tasks to "urgent" so they surface like the demo.
    if (["pending", "scheduled"].includes(STATUS_MAP[key]) && /high|urgent/i.test(priority || "")) return "urgent";
    return STATUS_MAP[key];
  }
  return "pending";
}
const taskState = (t) => mapStatus(t.TaskStatus || t.Status, t.Priority);

function mapTaskToOrder(t, idx, byTask) {
  const propId = t.Property?.Id ?? t.PropertyId;
  const unitNo = t.UnitNumber || t.Unit?.Number || (t.UnitId != null ? idx?.unitNum.get(t.UnitId) : "");
  return {
    id: t.Id != null ? `WO-${t.Id}` : `WO-${Math.random().toString(36).slice(2, 6)}`,
    title: t.Title || t.Subject || "Work order",
    notes: t.Description || t.Message || "",
    status: taskState(t),
    category: t.Category?.Name || t.CategoryName || "General",
    address: t.Property?.Name || t.PropertyName || (propId != null ? idx?.propName.get(propId) : "") || "",
    // Carried so a work order can show the building it's about.
    propertyId: propId ?? null,
    unit: unitNo ? (/^\d+$/.test(String(unitNo)) ? `Unit ${unitNo}` : String(unitNo)) : "",
    reported: t.CreatedDateTime ? officeDate(t.CreatedDateTime) : "Recently",
    // AssignedToUserId is a STAFF id, not a vendor id, so it is not this. The
    // vendor lives on the work order raised against this task; null here means
    // either no work order exists or the caller didn't ask for them.
    vendorId: byTask?.get(t.Id)?.vendorId ?? null,
    // Access instructions for whoever attends. Deliberately no invoice or
    // amount alongside them: measured over 400 recent work orders, this account
    // never fills InvoiceNumber, ChargeableTo or LineItems, and Amount is 0.00
    // on every single one. A billing panel would be permanently empty, and
    // "$0.00" reads as "this job cost nothing" rather than "not recorded".
    entryAllowed: byTask?.get(t.Id)?.entryAllowed ?? null,
    entryNotes: byTask?.get(t.Id)?.entryNotes ?? null,
    residentName: t.RequestedByUserEntity
      ? [t.RequestedByUserEntity.FirstName, t.RequestedByUserEntity.LastName].filter(Boolean).join(" ") || null
      : null,
    // Stable Buildium id of whoever raised it. Scoping a resident's own orders by
    // this is far more reliable than comparing name strings (measured on live data:
    // 91% of resident requests carry an id that maps to a known tenant, vs name
    // matching which breaks on middle initials like "Irene M Renzo").
    residentId: t.RequestedByUserEntity?.Id ?? null,
  };
}
function mapVendor(v) {
  const name = v.CompanyName || [v.FirstName, v.LastName].filter(Boolean).join(" ") || "Vendor";
  return {
    id: v.Id,
    name,
    specialty: v.Category?.Name || v.VendorCategory?.Name || "",
    phone: v.PhoneNumbers?.[0]?.Number || v.PrimaryPhone || "",
    location: v.Address?.City || "",
    logo: null,
    initials: name.slice(0, 2).toUpperCase(),
    color: "#1B3A6B",
  };
}
function mapRental(r) {
  return {
    id: r.Id,
    name: r.Name || r.Address?.AddressLine1 || "Property",
    // The postal address, kept separate from the display name. Names are often
    // shorthand the office uses ("North U.S. 15", "Billing Purposes Only") and
    // will not geocode; every property has a complete address, and every one of
    // the 306 carries street, city, state and ZIP.
    address: [r.Address?.AddressLine1, r.Address?.City, r.Address?.State, r.Address?.PostalCode]
      .filter(Boolean).join(", ") || null,
    units: r.NumberUnits ?? r.Units?.length ?? 0,
    // These require additional endpoints (leases, ledger, inspections) — computed
    // in a later step; shown as placeholders for now.
    occupied: 0,
    openOrders: 0,
    urgentOrders: 0,
    nextInspection: "—",
    monthlyRev: "—",
  };
}
