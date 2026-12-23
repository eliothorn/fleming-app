// The emails and letters the dashboard starts for the office. Whoever sends one
// reads it first and can change any of it. BLANK marks what only the office
// knows, and nothing can be sent while one is left.
export const BLANK = "____";

export const longDate = (d) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const money = (n) => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const nextDay = (d) => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
const sign = (me) => `Thank you,\n${me.name ? `${me.name}\n` : ""}Stephen Fleming Realty`;
const hi = (first) => (first ? `Hi ${first},` : "Hello,");
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const letter = (subject, me, ...parts) => ({ subject, text: [...parts.filter(Boolean), sign(me)].join("\n\n") });

// Buildium keeps a lease that has run past its end date.
const ends = (r) => `${r.daysLeft < 0 ? "ended" : "ends"} on ${longDate(r.ends)}`;

export const renewalOffer = (r, me) => letter(`Your lease at ${r.place}`, me, hi(r.first),
  `Your lease at ${r.place} ${ends(r)}. If you'd like to stay, we can renew it for another year${r.daysLeft < 0 ? "" : ` starting ${longDate(nextDay(r.ends))}`} at $${BLANK} a month.`,
  "Please let me know if you want to renew and I'll send you the paperwork. If you're planning to move out, let me know that too.");

export const renewalFollowUp = (r, me) => letter(`Your renewal at ${r.place}`, me, hi(r.first),
  `We sent you a renewal offer for ${r.place}${r.offerSent ? ` on ${longDate(r.offerSent)}` : ""} and I haven't heard back yet. Your lease ${ends(r)}.`,
  "Would you like to stay? If you have any questions about the offer, just reply to this email.");

export const repairCheck = (r, me) => letter(`Your request: ${r.title}`, me, hi(r.fromOwner ? "" : r.who.split(" ")[0]),
  `On ${longDate(r.opened)} you reported "${r.title}"${r.place ? ` at ${r.place}` : ""}. Has it been fixed?`,
  "If it has, reply and let me know so I can close it. If it hasn't, tell me what's still wrong and when someone could come by.");

export const contractorPaperwork = (v, me, year) => letter(v.needsW9 ? `W-9 for ${year}` : "Your insurance certificate", me, "Hello,",
  v.needsW9 && `We're getting our ${year} 1099s ready and we don't have a W-9 on file for ${v.name}. Could you fill one out and send it back? The blank form is at https://www.irs.gov/pub/irs-pdf/fw9.pdf. If you'd rather not email it, you can drop it off at the office.`,
  v.needsInsurance && `${v.needsW9 ? "We also need" : "We need"} a current certificate of insurance. ${v.insuredUntil ? `The one we have ended on ${longDate(v.insuredUntil)}.` : "We don't have one on file."} Your insurance agent can email it to me.`);

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// The quarterly note to an owner: their own homes first, from Buildium, then the
// part about the market that is the same for everyone (lib/office/checkin.js).
export function ownerCheckIn(o, me, { name, update }) {
  const where = o.properties.length > 4 ? "your properties" : list(o.properties);
  const jobs = [...new Set(o.finished.map((t) => t.trim()))];
  const named = jobs.slice(0, 5).join(", ") + (jobs.length > 5 ? " and a few others" : "");
  return letter(`${name} update on ${where}`, me, hi(o.first), `I wanted to check in and let you know how things are going at ${where}.`,
    [
      o.empty ? `${n(o.empty, "home")} out of ${o.homes} ${o.empty === 1 ? "is" : "are"} empty right now.` : o.homes === 1 ? "The home is rented." : o.homes === 2 ? "Both homes are rented." : `All ${o.homes} homes are rented.`,
      o.ending ? `${n(o.ending, "lease")} ${o.ending === 1 ? "ends" : "end"} in the next 90 days.` : "",
    ].filter(Boolean).join(" "),
    [
      o.finished.length ? `We finished ${n(o.finished.length, "repair")} in the last three months: ${named}.` : "",
      o.openRepairs ? `${n(o.openRepairs, "repair request")} ${o.openRepairs === 1 ? "is" : "are"} still open.` : "There are no open repair requests.",
    ].filter(Boolean).join(" "),
    update,
    "Is there anything you'd like to change or go over? Just reply to this email.");
}
