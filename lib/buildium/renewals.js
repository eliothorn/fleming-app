// Lease renewals for the office: which leases are ending, whether an offer went
// out, when it was sent, and what has happened since.
//
// Kept free of any fetching so the live client and the demo store build exactly
// the same rows, and so it can be checked with plain data.
//
// Buildium's lease record says where a renewal stands (RenewalOfferStatus) but
// not when the offer was sent, and it does not share the rent that was offered.
// The sent date comes from the office's sent email instead: the "Lease Renewal
// Offer" emails Buildium sends, matched to a lease by the tenant's id.

export const RENEWAL_WINDOW_DAYS = 120;   // an offer is expected inside this
const RENEWED_WITHIN_DAYS = 180;          // how far back "Renewed" looks
// An offer sent longer than this before the end date was for the term before.
const THIS_ROUND_DAYS = 200;
const DAY = 864e5;

// The office's own calendar date, whatever timezone the server runs in.
export const officeDate = (value = Date.now()) =>
  new Date(value).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// Somebody's leases without any they have moved out of. When one of two people
// leaves, the lease itself stays Active for the other, and only the list of
// people on it says who left. With no such list, or without them in it, the
// lease counts as theirs.
export const leasesOf = (tenant) => (tenant?.Leases || []).filter((l) => {
  const me = l.LeaseStatus === "Active" ? (l.Tenants || []).filter((t) => t.Id === tenant.Id) : [];
  return !me.length || me.some((t) => t.Status !== "MovedOut");
});

const daysBetween = (from, to) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY);

// What a sent email was, from its subject. Buildium starts a reply in the same
// conversation with "RE:".
export function renewalEmailKind(subject = "") {
  if (/rent increase/i.test(subject)) return "increase";
  if (!/renewal/i.test(subject)) return null;
  return /^\s*re:|reminder/i.test(subject) ? "followup" : "offer";
}

// Buildium's own status decides the group, so these counts match its screens.
function groupOf(status, due, renewedOn) {
  if (status === "Declined") return "declined";
  if (status === "WaitingResponse") return due ? "waiting" : "check";
  if (status === "ReviewNeeded") return due ? "review" : "check";
  if (status === "Accepted") return due ? "accepted" : "renewed";
  if (due) return "needs";
  return renewedOn ? "renewed" : "later";
}

// leases: Buildium's active leases. terms: /leases/renewalhistory.
// emails: [{at, kind, by, tenantIds}]. propName: Map of property id to name.
export function buildRenewals({ leases, terms = [], emails = [], propName, today = officeDate() }) {
  const termsByLease = new Map();
  for (const t of terms) {
    if (!termsByLease.has(t.LeaseId)) termsByLease.set(t.LeaseId, []);
    termsByLease.get(t.LeaseId).push(t);
  }
  const mailByTenant = new Map();
  for (const e of emails) for (const id of e.tenantIds) {
    if (!mailByTenant.has(id)) mailByTenant.set(id, []);
    mailByTenant.get(id).push(e);
  }

  return leases.map((l) => {
    const ends = l.LeaseToDate?.slice(0, 10) || null;
    const daysLeft = ends ? daysBetween(today, ends) : null;

    const history = (termsByLease.get(l.Id) || [])
      .map((t) => ({
        from: t.LeaseFromDate?.slice(0, 10) || null,
        to: t.LeaseToDate?.slice(0, 10) || null,
        rent: t.Rent || null,
        signedOn: t.CreatedDateTime ? officeDate(t.CreatedDateTime) : null,
      }))
      .sort((a, b) => String(b.from).localeCompare(String(a.from)));

    // A later term than the one the lease began with, added recently.
    const latest = history[0];
    const renewedOn = latest?.signedOn && latest.from > (l.LeaseFromDate || "").slice(0, 10)
      && daysBetween(latest.signedOn, today) <= RENEWED_WITHIN_DAYS ? latest.signedOn : null;

    // One email to two housemates is one email. Anything from before this lease
    // existed belongs to a home they rented earlier.
    const since = l.CreatedDateTime ? officeDate(l.CreatedDateTime) : "";
    const mail = [...new Set((l.Tenants || []).flatMap((t) => mailByTenant.get(t.Id) || []))]
      .map((e) => ({ date: officeDate(e.at), at: e.at, kind: e.kind, by: e.by || null }))
      .filter((e) => e.date >= since)
      .sort((a, b) => b.at.localeCompare(a.at))
      .map(({ at, ...e }) => e);
    const due = daysLeft != null && daysLeft <= RENEWAL_WINDOW_DAYS;
    const offerSent = mail.find((e) => e.kind === "offer"
      && (!due || daysBetween(e.date, ends) <= THIS_ROUND_DAYS)) || null;

    return {
      id: l.Id,
      group: groupOf(l.RenewalOfferStatus, due, renewedOn),
      status: l.RenewalOfferStatus || "NotSet",
      property: propName.get(l.PropertyId) || "",
      unit: l.UnitNumber || "",
      tenants: (l.CurrentTenants || []).map((t) => ({
        name: [t.FirstName, t.LastName].filter(Boolean).join(" "),
        email: t.Email || null,
        phone: t.PhoneNumbers?.find((p) => p?.Number)?.Number || null,
      })),
      starts: l.LeaseFromDate?.slice(0, 10) || null,
      ends,
      daysLeft,
      rollsOver: l.LeaseType === "FixedWithRollover",
      rent: l.AccountDetails?.Rent || null,
      offerSent: offerSent?.date || null,
      emails: mail,
      renewedOn,
      history,
    };
  }).sort((a, b) => (a.daysLeft ?? 1e6) - (b.daysLeft ?? 1e6));
}

// The few numbers the office home screen shows.
export function renewalCounts(rows) {
  const n = (g) => rows.filter((r) => r.group === g).length;
  return {
    needs: n("needs"), waiting: n("waiting"), review: n("review"), check: n("check"),
    needsSoon: rows.filter((r) => r.group === "needs" && r.daysLeft <= 60).length,
  };
}
