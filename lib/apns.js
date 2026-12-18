// Notifications to the iPhone app, sent straight to Apple.
//
// Needs a key made at developer.apple.com > Certificates, Identifiers &
// Profiles > Keys, with "Apple Push Notifications service" ticked. That is NOT
// the App Store Connect key in AuthKey.p8; Apple refuses that one here.
//   APNS_KEY      the whole .p8 file, BEGIN to END (\n for line breaks is fine)
//   APNS_KEY_ID   the 10-character Key ID shown next to it
//   APNS_TEAM_ID  the 10-character Team ID from the Membership page
// Until all three are set nothing is sent and nothing claims to have been.
import http2 from "node:http2";
import { sign, createPrivateKey } from "node:crypto";

const HOST = "https://api.push.apple.com";
const TOPIC = "com.dangelore.flemingrealty"; // the app's bundle id

const env = (k) => String(process.env[k] || "").trim();
export const apnsConfigured = () => Boolean(env("APNS_KEY") && env("APNS_KEY_ID") && env("APNS_TEAM_ID"));

// Apple wants one token reused for 20 to 60 minutes, and rejects a sender that
// makes a new one for every message.
let token = null;
function bearer() {
  const at = Math.floor(Date.now() / 1000);
  if (token && at - token.at < 40 * 60) return token.jwt;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = `${b64({ alg: "ES256", kid: env("APNS_KEY_ID") })}.${b64({ iss: env("APNS_TEAM_ID"), iat: at })}`;
  const key = createPrivateKey(env("APNS_KEY").replace(/\\n/g, "\n"));
  const sig = sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  token = { at, jwt: `${head}.${sig}` };
  return token.jwt;
}

// items: [{ token, title, body, url, tag }]
// Returns one { ok, gone, reason } per item, in order. Never throws.
export async function sendApns(items) {
  if (!items.length) return [];
  const none = (reason) => items.map(() => ({ ok: false, gone: false, reason }));
  if (!apnsConfigured()) return none("not configured");

  let jwt;
  try { jwt = bearer(); } catch (e) { console.error("[apns] the key couldn't be read:", e?.message); return none("bad key"); }

  const session = http2.connect(HOST);
  let broken = null;
  session.on("error", (e) => { broken = e?.message || "connection failed"; });

  const one = (item) => new Promise((resolve) => {
    const done = (r) => { clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => done({ ok: false, gone: false, reason: broken || "timed out" }), 10000);
    try {
      const req = session.request({
        ":method": "POST",
        ":path": `/3/device/${encodeURIComponent(item.token)}`,
        authorization: `bearer ${jwt}`,
        "apns-topic": TOPIC,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 86400),
      });
      let status = 0, text = "";
      req.setEncoding("utf8");
      req.on("response", (h) => { status = h[":status"]; });
      req.on("data", (d) => { text += d; });
      req.on("error", (e) => done({ ok: false, gone: false, reason: e?.message || "failed" }));
      req.on("end", () => {
        let reason = "";
        try { reason = text ? JSON.parse(text).reason : ""; } catch { /* not JSON */ }
        // 410 is Apple saying the app was removed from that phone. Anything else
        // may be our own setup being wrong, which is no reason to forget a phone.
        done({ ok: status === 200, gone: status === 410, reason: reason || String(status) });
      });
      req.end(JSON.stringify({
        aps: { alert: { title: item.title, body: item.body }, sound: "default", "thread-id": item.tag || "fleming" },
        url: item.url || "/app",
      }));
    } catch (e) { done({ ok: false, gone: false, reason: e?.message || "failed" }); }
  });

  const results = await Promise.all(items.map(one));
  session.close();
  const bad = results.find((r) => !r.ok && !r.gone);
  if (bad) console.error("[apns] not delivered:", bad.reason);
  return results;
}
