// What a reply may say about how the office works. The answers here come from
// the public website. The open questions are answered on the dashboard and kept
// in the database (office_rules); until one is, no reply states a policy on it.
export const OFFICE = {
  name: "Stephen Fleming Realty",
  phone: "717-774-7791",
  address: "19 N Railroad Avenue, Suite 204, Mechanicsburg, PA 17055",
  rentalsUrl: "https://flemingrealty.net/rentals/",
};

const PUBLIC = [
  ["Security deposit", "The unit should be returned in the condition it was rented in, less normal wear and tear. Patching holes in drywall, repairing broken items, cleaning and carpet cleaning may be charged after the move-out inspection."],
  ["Lease length", "Most properties have an annual lease. Shorter terms may be available, with additional fees, after the first one-year lease."],
  ["Painting and changes to the home", "No changes may be made without written authorization from Stephen Fleming Realty beforehand."],
  ["Grass and snow", "It is set out in the lease. Residents of most single-family homes do it themselves; multi-unit properties are usually covered by a vendor."],
  ["Owner statements", "Monthly statements are available anytime in the owner portal."],
  ["Vendors", "The office works with vetted vendors, including proof of insurance, and coordinates every repair visit."],
  ["Reporting a repair", "Residents can report a repair in the Fleming app or by replying to the office. Photos help."],
  ["Paying rent", "Residents can pay through the resident portal or the Pay button in the Fleming app."],
];

export const QUESTIONS = [
  ["Office hours", "What days and hours is the office open?"],
  ["After-hours emergencies", "What number should a resident call at night or on a weekend, and who answers it?"],
  ["When rent is due and late fees", "What day is rent due, when does the late fee start, and how much is it?"],
  ["Notice to move out", "How much notice does a resident give, and does an email count?"],
  ["When deposits are returned", "How soon after move-out do you send the deposit and the list of deductions?"],
  ["Pets", "Are pets allowed, and what are the fees or limits?"],
  ["Applying for a rental", "How does someone book a showing and apply, and what does it cost?"],
  ["When vendors are paid", "How long after an invoice is approved is a contractor paid?"],
  ["When owners are paid", "What day of the month do owners get paid?"],
].map(([topic, question]) => ({ topic, question }));

export function policies(saved = []) {
  const answers = new Map(saved.map((r) => [r.topic, r.answer]));
  return {
    known: [...PUBLIC.map(([topic, answer]) => ({ topic, answer })), ...QUESTIONS.filter((q) => answers.get(q.topic)).map((q) => ({ topic: q.topic, answer: answers.get(q.topic) }))],
    unknown: QUESTIONS.filter((q) => !answers.get(q.topic)).map((q) => q.topic),
  };
}

// Somebody has to call now. Safety steps a reply may give.
export const EMERGENCIES = [
  "Active water leak or flooding: turn off the water at the shutoff valve if it is safe to reach, and stay away from water near lights or outlets",
  "No heat in freezing weather",
  "Sewage backup",
  "Smell of gas: leave the building first, then call 911 and the gas company from outside",
  "Fire, smoke or carbon monoxide alarm: leave and call 911",
  "Anyone in danger: call 911",
];

// A reply only acknowledges these. Steve decides.
export const DECIDES = [
  "Payment plans, partial payments and late fee waivers",
  "Rent changes, and lease renewal terms or prices",
  "Security deposit deductions or disputes",
  "Breaking a lease or moving out early",
  "Anything legal: lawyers, evictions, withholding rent, code or habitability complaints, mold, discrimination, injuries, insurance claims",
  "Spending an owner's money on a large repair or a replacement",
  "Agreeing to a price, a contract, a purchase or a sale",
  "Fair housing questions, such as housing vouchers or assistance animals",
  "Any request to change where money is sent: bank details, payment address, or who gets paid",
];
