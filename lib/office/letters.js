// The emails and letters the dashboard starts for the office. Whoever sends one
// reads it first and can change any of it. BLANK marks what only the office
// knows, and nothing can be sent while one is left.
export const BLANK = "____";
export const PORTAL = "https://fleming-realty.managebuilding.com/Resident/portal/login";

export const longDate = (d) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const money = (n) => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const nextDay = (d) => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
const sign = (me) => `Thank you,\n${me.name ? `${me.name}\n` : ""}Stephen Fleming Realty`;
const hi = (first) => (first ? `Hi ${first},` : "Hello,");
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const letter = (subject, me, ...parts) => ({ subject, text: [...parts.filter(Boolean), sign(me)].join("\n\n") });

export const renewalOffer = (r, me) => letter(`Your lease at ${r.place}`, me, hi(r.first),
  `Your lease at ${r.place} ends on ${longDate(r.ends)}. If you'd like to stay, we can renew it for another year starting ${longDate(nextDay(r.ends))} at $${BLANK} a month.`,
  "Please let me know if you want to renew and I'll send you the paperwork. If you're planning to move out, let me know that too.");

export const renewalFollowUp = (r, me) => letter(`Your renewal at ${r.place}`, me, hi(r.first),
  `We sent you a renewal offer for ${r.place}${r.offerSent ? ` on ${longDate(r.offerSent)}` : ""} and I haven't heard back yet. Your lease ends on ${longDate(r.ends)}.`,
  "Would you like to stay? If you have any questions about the offer, just reply to this email.");

export const repairCheck = (r, me) => letter(`Your request: ${r.title}`, me, hi(r.fromOwner ? "" : r.who.split(" ")[0]),
  `On ${longDate(r.opened)} you reported "${r.title}" at ${r.place}. Has it been fixed?`,
  "If it has, reply and let me know so I can close it. If it hasn't, tell me what's still wrong and when someone could come by.");

export const contractorPaperwork = (v, me, year) => letter(v.needsW9 ? `W-9 for ${year}` : "Your insurance certificate", me, "Hello,",
  v.needsW9 && `We're getting our ${year} 1099s ready and we don't have a W-9 on file for ${v.name}. Could you fill one out and send it back? The blank form is at https://www.irs.gov/pub/irs-pdf/fw9.pdf. If you'd rather not email it, you can drop it off at the office.`,
  v.needsInsurance && `${v.needsW9 ? "We also need" : "We need"} a current certificate of insurance. ${v.insuredUntil ? `The one we have ended on ${longDate(v.insuredUntil)}.` : "We don't have one on file."} Your insurance agent can email it to me.`);

export const payOnline = (r, me) => letter("Paying your rent online", me, hi(r.first),
  `You can pay the rent for ${r.place} online if that's easier for you. You sign in to the resident portal here: ${PORTAL}`,
  "If you don't have a login or it doesn't work, reply to this email and I'll help you get set up.");

export const welcome = (r, me) => letter(`Welcome to ${r.place}`, me, hi(r.first),
  `Welcome to ${r.place}. Here are a few things to get you started.`,
  `You can pay rent in the resident portal: ${PORTAL}`,
  "If something needs to be fixed, you can report it at https://www.flemingrealty.org. Sign in with this email address.",
  "If your lease asks for renter's insurance, please send me a copy of your policy.",
  "Reply to this email if you have any questions.");

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export function ownerUpdate(o, me) {
  const where = o.properties.length > 4 ? "your properties" : list(o.properties);
  const jobs = [...new Set(o.finished.map((t) => t.trim()))];
  const named = jobs.slice(0, 5).join(", ") + (jobs.length > 5 ? " and a few others" : "");
  return letter(`Update on ${where}`, me, hi(o.first), `Here's a quick update on ${where}.`,
    [
      o.finished.length ? `We finished ${n(o.finished.length, "repair")} in the last 30 days: ${named}.` : "No repairs were finished in the last 30 days.",
      o.openRepairs ? `${n(o.openRepairs, "repair request")} ${o.openRepairs === 1 ? "is" : "are"} still open.` : "There are no open repair requests.",
    ].join(" "),
    [
      o.empty ? `${n(o.empty, "home")} out of ${o.homes} ${o.empty === 1 ? "is" : "are"} empty right now.` : o.homes === 1 ? "The home is rented." : `All ${o.homes} homes are rented.`,
      o.ending ? `${n(o.ending, "lease")} ${o.ending === 1 ? "ends" : "end"} in the next 90 days.` : "",
    ].filter(Boolean).join(" "),
    "Let me know if you have any questions.");
}

export const depositLetter = (m, me) => ({
  subject: `Your security deposit for ${m.place}`,
  text: [
    `Dear ${m.who},`,
    `This letter is about your security deposit for ${m.place}. You moved out on ${longDate(m.movedOut)}.`,
    `Deposit we held: ${money(m.deposit)}\nTaken out for damages or unpaid rent: $${BLANK}\nAmount going back to you: $${BLANK}`,
    `What the deductions were for:\n${BLANK}`,
    "If you have any questions, please call the office at 717-774-7791.",
    sign(me),
  ].join("\n\n"),
});
