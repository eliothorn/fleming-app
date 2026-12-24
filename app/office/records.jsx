"use client";
// How each kind of record looks as a row in its list (row) and opened at the
// right (card). To-do opens the same cards, under the to-do's own title.
import { money } from "@/lib/office/letters";
import { Contact, Pill, Tone, ago, dollars, plural, shortDate, shorter, until } from "./parts";

// Where each renewal stands, by the group lib/buildium/renewals.js puts it in.
const STANDS = {
  needs: ["No offer yet", "Buildium says no offer has gone out."],
  waiting: ["Offer is out", "The tenant hasn't finished answering."],
  review: ["Waiting on the office", "Buildium is waiting for someone in the office to look at this one."],
  accepted: ["Said yes, old end date", "The tenant said yes, but the lease still has its old end date."],
  declined: ["Said no", "The offer was turned down."],
  check: ["Probably renewed already", "Buildium still shows an open offer, but the lease already runs well past the renewal window. The status was probably never updated."],
  renewed: ["Renewed", "Renewed in the last six months."],
  later: ["Not due yet", "Nothing to do yet."],
};
const SOON = ["needs", "waiting", "review", "accepted", "declined"]; // renewals where the end date still matters
const Hot = ({ children }) => <span className="of-tag hot">{children}</span>;

const endTone = (r) => (!SOON.includes(r.group) ? "" : r.daysLeft <= 30 ? "red" : r.daysLeft <= 90 ? "amber" : "");
const endsIn = (r) => r.ends && <Tone tone={endTone(r)}>{r.daysLeft < 0 ? `${plural(-r.daysLeft, "day")} ago` : until(r.daysLeft)}</Tone>;
export const renewal = {
  row: (r) => ({
    mark: { name: r.who }, name: r.who,
    line: r.group === "needs" ? r.place : `${r.group === "waiting" && r.offerSent ? `Offer sent ${shortDate(r.offerSent)}` : STANDS[r.group]?.[0]}. ${r.place}`,
    tag: r.group === "needs" && r.offerSent && <span className="of-tag">Offer email sent {shorter(r.offerSent)}</span>,
    edge: r.ends ? shortDate(r.ends) : "No end date", under: endsIn(r),
  }),
  card: (r) => ({
    s: "renewals", mark: { name: r.who }, title: r.who, sub: r.place, tag: <span className="of-tag own">{STANDS[r.group]?.[0]}</span>,
    facts: [
      [r.daysLeft < 0 ? "Lease ended" : "Lease ends", <>{r.ends ? shortDate(r.ends) : "No end date"} {endsIn(r)}</>, true],
      ["Rent", r.rent ? dollars(r.rent) : "Not set", true],
      ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
      r.daysLeft < 0 ? ["Now", r.rollsOver && "It went month to month"] : ["If nobody signs", r.ends && (r.rollsOver ? "It goes month to month" : "It ends on that date")],
      ["Where it stands", STANDS[r.group]?.[1]],
      r.group === "needs" && r.offerSent && ["Check this", "Buildium says no offer is out, but the office sent an email about it on the date shown."],
      ["Emails sent", r.emails.map((e) => `${shortDate(e.date)}, ${{ offer: "renewal offer", followup: "follow-up", increase: "rent increase notice" }[e.kind] || "email"}${e.by ? ` from ${e.by}` : ""}`).join("\n")],
      ["Past terms", r.history.map((h) => `${shortDate(h.from)} to ${h.to ? shortDate(h.to) : "no end date"}${h.rent ? ` at ${dollars(h.rent)}` : ""}`).join("\n")],
    ],
  }),
};

const idle = (r) => <Tone tone={r.idle > 45 ? "red" : r.idle > 14 ? "amber" : ""}>{ago(r.idle)}</Tone>;
export const repair = {
  row: (r) => ({
    mark: { icon: "repairs", s: r.urgent ? "first" : undefined, plain: !r.urgent }, name: r.place || "No address", line: r.title,
    edge: idle(r), under: r.urgent && <Hot>High priority</Hot>,
  }),
  card: (r) => ({
    s: "repairs", mark: { icon: "repairs" }, title: r.title, sub: r.place || "No address",
    tag: r.urgent && <Hot>High priority</Hot>,
    facts: [
      ["What they wrote", r.detail || "No description", true],
      !r.fromOwner && ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
      ["Reported", shortDate(r.opened)],
      ["Last update", idle(r)],
      ["Reported by", r.fromOwner ? `${r.who || "An owner"} (owner)` : r.who],
      ["Contractor", r.contractor || "None"],
      ["Status", r.status],
      ["Office", r.assigned ? "Someone is assigned" : "Nobody is assigned"],
    ],
  }),
};

const insurance = (v) => (!v.insuredUntil ? <Pill tone="amber">No date</Pill> : v.needsInsurance ? <Pill tone="red">Ended {shortDate(v.insuredUntil)}</Pill> : `Until ${shortDate(v.insuredUntil)}`);
export const contractor = (year) => ({
  row: (v) => ({
    mark: { name: v.name }, name: v.name, line: v.kind, edge: dollars(v.paid),
    under: v.needsW9 ? <Pill tone="red">No W-9</Pill> : !v.insuredUntil ? <Pill tone="amber">No insurance date</Pill> : v.needsInsurance && <Pill tone="red">Insurance ended {shorter(v.insuredUntil)}</Pill>,
  }),
  card: (v) => ({
    s: "contractors", mark: { name: v.name }, title: v.name, sub: v.kind,
    facts: [
      [`Paid in ${year}`, dollars(v.paid)],
      ["W-9", v.needsW9 ? <Pill tone="red">Missing</Pill> : "On file", true],
      ["Insurance", insurance(v), true],
      ["Contact", <Contact key="c" email={v.email} phone={v.phone} />],
    ],
  }),
});

export const todo = {
  row: (t) => ({ mark: { icon: t.contact ? "messages" : "loose" }, name: t.title, line: t.place, edge: ago(t.idle) }),
  card: (t) => ({
    s: "loose", mark: { icon: t.contact ? "messages" : "loose" }, title: t.title, sub: t.place,
    facts: [["Notes", t.detail || "No notes", true], ["Added", shortDate(t.opened)], ["Last update", ago(t.idle)], ["Type", t.contact ? "Message from someone" : "To-do"]],
  }),
};
export const bill = {
  row: (b) => ({ mark: { icon: "bill" }, name: b.vendor, line: b.memo, edge: money(b.amount), under: `Due ${ago(b.late)}` }),
  card: (b) => ({
    s: "loose", mark: { icon: "bill" }, title: b.vendor, sub: b.memo,
    facts: [["Amount", money(b.amount)], ["Due", `${shortDate(b.due)}, ${ago(b.late)}`], ["Bill number", b.number || "None"], ["For", b.memo || "No note"]],
  }),
};

export const owner = {
  row: (o) => ({
    mark: { name: o.name }, name: o.name, line: o.properties.length > 2 ? plural(o.properties.length, "property", "properties") : o.properties.join(", "),
    edge: `${plural(o.homes, "home")}${o.empty > 0 ? `, ${o.empty} empty` : ""}`, under: o.openRepairs > 0 && plural(o.openRepairs, "open repair"),
  }),
  card: (o) => ({
    s: "owners", mark: { name: o.name }, title: o.name, sub: o.properties.length > 2 ? plural(o.properties.length, "property", "properties") : o.properties.join(", "),
    facts: [
      ["Homes", `${o.homes}${o.empty > 0 ? `, ${o.empty} empty` : ""}`, true],
      ["Open repairs", String(o.openRepairs), true],
      ["Leases ending in 90 days", String(o.ending)],
      ["Contact", <Contact key="c" email={o.email} phone={o.phone} />],
      ["Properties", o.properties.join("\n")],
      ["Fixed in the last 3 months", o.finished.join("\n") || "No repairs"],
    ],
  }),
};
