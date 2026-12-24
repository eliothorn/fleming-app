// Is this email really from the address it claims?
//
// Anyone can type a resident's address into the From line. Google checks each
// incoming email and writes what it found in the Authentication-Results header.
// Account details are only used when that check passed AND the reply would go
// back to the same address. Otherwise a stranger could write "as" a resident
// and have the office mail them that resident's balance.

export function parseAddress(value) {
  const s = String(value || "").trim();
  const m = s.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>\s*$/);
  const email = (m ? m[2] : s).trim().toLowerCase();
  const name = m ? m[1].trim().replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"').trim() : "";
  return { email: /^[^\s@<>,]+@[^\s@<>,]+$/.test(email) ? email : "", name };
}

// An apostrophe can be part of an address (pat.o'brien@...), or a quote around it.
export const addressesIn = (value) => (String(value || "").toLowerCase().match(/[^\s<>,;:"()]+@[^\s<>,;:"'()]+/g) || []).map((a) => a.replace(/^'+/, ""));

const domainOf = (email) => email.split("@")[1] || "";
// "mail.example.com" and "example.com" count as the same sender.
const sameDomain = (a, b) => !!a && !!b && (a === b || a.endsWith("." + b) || b.endsWith("." + a));

export function checkSender({ from, replyTo, authResults }) {
  const sender = parseAddress(from);
  if (!sender.email) return { ok: false, reason: "The sender's address could not be read." };

  // Every address in either header must be the sender's. Someone could list a
  // resident's address next to their own and get a copy of the reply.
  const others = [...addressesIn(from), ...addressesIn(replyTo)].filter((a) => a !== sender.email);
  if (others.length) return { ok: false, reason: `Replies to this email may go to a different address (${[...new Set(others)].join(", ")}).` };

  const found = results(authResults);
  // Only Google's own result counts; a sender can add a fake one of their own.
  if (!found) return { ok: false, reason: "Google's sender check is missing on this email." };
  const domain = domainOf(sender.email);

  const dmarc = found.filter((r) => r.method === "dmarc");
  if (dmarc.length && dmarc.every((r) => r.result === "pass" && (!r.at("header.from") || sameDomain(r.at("header.from"), domain)))) return { ok: true, reason: "" };
  if (dmarc.some((r) => r.result !== "none")) return { ok: false, reason: "Google's sender check failed. Someone may be pretending to be this person." };
  // Small domains often publish no DMARC rule. A signature or an approved
  // server for the same domain is just as good.
  const passed = (method, ...props) => found.some((r) => r.method === method && r.result === "pass" && props.some((p) => sameDomain(r.at(p), domain)));
  if (passed("dkim", "header.i", "header.d") || passed("spf", "smtp.mailfrom")) return { ok: true, reason: "" };
  return { ok: false, reason: "Google could not confirm this email came from the address it shows." };
}

// Reads the header one result at a time. Parts of it, such as the address the
// email claims to come from, are chosen by the sender, so anything in quotes or
// brackets is dropped first and only the start of each part counts as a result.
function results(value) {
  let header = String(value || "").replace(/\s+/g, " ").trim().toLowerCase().replace(/"(?:\\.|[^"\\])*"/g, "");
  for (let was = ""; was !== header;) { was = header; header = header.replace(/\([^()]*\)/g, " "); }
  if (/["()]/.test(header)) return null;
  const [server, ...parts] = header.split(";").map((x) => x.trim());
  if (server !== "mx.google.com") return null;
  return parts.map((part) => {
    const [, method = "", result = ""] = part.match(/^([a-z0-9-]+)=([a-z]+)(?=\s|$)/) || [];
    const at = (prop) => part.match(new RegExp(`(?:^|\\s)${prop.replace(".", "\\.")}=(?:[^\\s@]*@)?([a-z0-9.-]+)(?=\\s|$)`))?.[1] || "";
    return { method, result, at };
  });
}

// Mail services anyone can sign up for: being on one doesn't make a coworker.
const PUBLIC = /^(gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|mail|comcast|verizon|ptd|frontier|earthlink|att|sbcglobal|bellsouth|cox|charter|fastmail|hey|yandex)\.(com|net|me|org|co\.uk|ca)$/;
/** What counts as the office's own mail: a whole company domain, or just the one address on a public service. */
export const insideOf = (addresses) => [...new Set(addresses.map((a) => (PUBLIC.test(domainOf(a)) ? a : domainOf(a))))];
export const isInside = (email, inside) => inside.includes(email) || inside.includes(domainOf(email));
/** Where an answer goes, and whether that's somewhere other than the address shown. */
export function answersTo(from, replyTo) {
  const shown = parseAddress(from).email || String(from || "");
  const to = [...new Set(addressesIn(replyTo))];
  return to.length && (to.length > 1 || to[0] !== shown) ? { to: to.join(", "), differs: true } : { to: shown, differs: false };
}
