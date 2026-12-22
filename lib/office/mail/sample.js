// Made-up email for sample sign-ins. Example names and addresses only.
import { openTimes } from "../times.js";

const at = (hours) => new Date(Date.now() - hours * 36e5).toISOString();

export async function sampleDesk(me, t) {
  const owner_email = String(me.email).toLowerCase();
  if ((await t.mailboxes.list({ owner_email })).length) return;
  const seen = { connected_at: at(200), seen_at: "2999-01-01T00:00:00Z", mail_at: "2999-01-01T00:00:00Z" };
  const office = "office@example.com"; const builder = "builder@example.com";
  await t.mailboxes.add({ address: office, owner_email, business: "Stephen Fleming Realty", sign_off: "Thank you,\nStephen Fleming Realty", calendar: true, busy: [], busy_at: at(0), ...seen });
  await t.mailboxes.add({ address: builder, owner_email, business: "Example Building Company", sign_off: "Thank you,\nExample Building Company", ...seen });
  const [a, , , b] = openTimes([]).first;
  const mails = [
    { from: "Priya Raman", email: "priya.raman@example.com", hours: 1, category: "emergency", urgency: "urgent", subject: "Water coming through my bathroom ceiling!!", who: "Priya Raman, resident in Buildium",
      body: "Hi, I just woke up and there is water dripping through the light in my bathroom ceiling. It's a steady drip and the floor is wet. What do I do?? I'm in 2A at Juniper Row.\n\nPriya",
      summary: "Water is dripping through the bathroom light in unit 2A.",
      reply: "Hi Priya,\n\nPlease stay out of the bathroom and don't touch the light or its switch. If you can get to the shutoff valve safely, turn the water off.\n\nCall the office right now at 717-774-7791 so we can get someone out to you.\n\nThank you,\nStephen Fleming Realty",
      notes: { check: [], more: ["The unit above is 3B. The leak may be coming from there."], facts: ["Unit: 9 Juniper Row, Unit 2A"], web: [] },
      tasks: [{ title: "Call Priya Raman about the leak in 2A", quote: "What do I do??" }] },
    { from: "Daniel Marsh", email: "dmarsh@marshlending.example", hours: 3, category: "meeting", urgency: "normal", subject: "Coffee next week?", who: "Loan officer at Marsh Lending in Camp Hill",
      body: "Hi Steve,\n\nI work with a lot of investors buying small multi-units around Harrisburg and would like to introduce myself. Do you have half an hour next week?\n\nDaniel Marsh\nMarsh Lending, Camp Hill",
      summary: "Daniel wants to meet for half an hour next week.",
      reply: `Hi Daniel,\n\nThanks for reaching out. I could do ${a} or ${b}. Does either of those work for you?\n\nThank you,\nStephen Fleming Realty`,
      notes: { check: [], more: [], facts: [`Open times: ${a}, ${b}`], web: [{ url: "https://marshlending.example/team", name: "marshlending.example" }] }, tasks: [] },
    { from: "Jerome Castillo", email: "jcastillo@example.net", hours: 5, category: "rent_and_payments", urgency: "today", subject: "December rent", who: "Jerome Castillo, resident in Buildium",
      body: "Hello,\n\nI had an unexpected car repair this month and I can't pay the full December rent right now. Could I pay $600 now and the other $600 on January 8th when I get paid?\n\nJerome Castillo\n22 Hollis St #2",
      summary: "Jerome is asking to split December rent into two payments.", decide: "Whether to let him pay $600 now and $600 on January 8.",
      reply: "Hi Jerome,\n\nThanks for letting me know. I see you'd like to pay $600 now and $600 on January 8. Let me look at this and I'll get back to you.\n\nThank you,\nStephen Fleming Realty",
      notes: { check: [], more: ["He owes $1,200 for December."], facts: ["Balance: $1,200"], web: [] },
      tasks: [] },
    { from: "Karen Lindt", email: "karen@lindtframing.example", box: builder, hours: 20, category: "vendor", urgency: "normal", subject: "Framing quote", who: "Not in Buildium", checkFirst: true, extra: { replyTo: "quotes@lindtframing.example" },
      body: "Steve, here's the framing number for the Orchard lot: $18,400. Good through January 15. I'll need the truss drawings by then. Let me know if you want us on the schedule.\n\nKaren",
      summary: "Karen sent a framing quote for the Orchard lot.", decide: "Whether to accept the $18,400 framing quote.",
      reply: "Hi Karen,\n\nThanks for sending this. I have it at $18,400, good through January 15. I'll look it over and get back to you.\n\nThank you,\nExample Building Company",
      notes: { check: [], more: [], facts: [], web: [] },
      tasks: [{ title: "Send Karen Lindt the truss drawings", quote: "I'll need the truss drawings by then", due: `${new Date().getUTCMonth() === 11 ? new Date().getUTCFullYear() + 1 : new Date().getUTCFullYear()}-01-15` }] },
    { from: "Dana Whitfield", email: "dana.whitfield@example.com", hours: 26, category: "no_reply_needed", urgency: "low", status: "done", subject: "Re: Rent", who: "Dana Whitfield, resident in Buildium", body: "Perfect, thank you so much! Could you mail me a copy of my lease when you get a chance?", summary: "Dana says thanks and wants a copy of her lease.", reply: null, notes: { check: [], more: [], facts: [], web: [] }, tasks: [{ title: "Mail Dana Whitfield a copy of her lease", quote: "Could you mail me a copy of my lease" }] },
  ];
  for (const m of mails) {
    const row = await t.mail.add({
      mailbox: m.box || office, message_id: `m-${m.hours}`, thread_id: `t-${m.hours}`, received_at: at(m.hours), from_name: m.from, from_email: m.email, subject: m.subject, body: m.body,
      status: m.status || "ready", category: m.category, urgency: m.urgency, summary: m.summary, reply: m.reply, who: m.who, decide: m.decide || null, check_first: Boolean(m.checkFirst), notes: m.notes, drafted_at: at(m.hours - 0.1), extra: m.extra || {},
    });
    for (const x of m.tasks) await t.tasks.add({ owner_email, due: null, ...x, mail_id: row.id, mail_from: m.from });
  }
}
