// Supabase-backed auth (used when Supabase is configured). Passwords + users live
// in Supabase (secure); we verify credentials there, then issue the SAME kind of
// server session cookie the dev path uses. That keeps the app's server components
// and API routes working unchanged (cookie-based), with no browser token handling.
//
// Sessions live in the `app_sessions` table (see supabase/sessions.sql). They
// were previously an in-process Map, which silently breaks on serverless hosting:
// every request can hit a different cold instance that has never seen the
// session, logging people out at random.

import { randomBytes } from "crypto";
import { getAdminSupabase, getAnonSupabase } from "./supabase.js";
import { matchByEmail, movedTo, readAgain, stillStaff, within } from "../buildium/matcher.js";
import { isBuildiumLive, isSupabaseConfigured } from "../env.js";

const SESSION_DAYS = 7;

// How long a sign-in waits for Buildium before going on without it. Finding out
// who somebody is reads the whole directory, about thirty requests; the other two
// are one to five.
const MATCH_MS = 15000;
const LINK_MS = 40000; // a first sign-in by emailed link or code, where giving up leaves them with no home on screen
const STAFF_MS = 5000;
const SWEEP_MS = 20000; // everybody on staff at once, and Buildium is asked one question at a time
const REFRESH_MS = 4000;
const MOVE_MS = 12000; // reading every tenant, never during a sign-in

// If the email is a known Buildium person, upgrade the profile with their real
// role + unit/identity. Best-effort — never throws into the auth flow. With
// `keepRole`, for an account that already has one, it can't hand out another.
// True when linked, false when Buildium has nobody by that address, null when it didn't work.
// `provedAt` is when they proved the address is theirs. Anybody can have made
// this account with a password before the office added the address to Buildium,
// so that password and whatever it had open stop working before the role is given.
async function applyMatch(userId, email, keepRole = null, ms = MATCH_MS, provedAt = null) {
  try {
    const m = await within(matchByEmail(email, { strict: true }), ms);
    if (!m || (keepRole && m.role !== keepRole)) return false;
    const admin = getAdminSupabase();
    if (provedAt) {
      const { error: kept } = await admin.auth.admin.updateUserById(userId, { password: `aA1!${randomBytes(32).toString("base64url")}` });
      if (kept) throw new Error(kept.message);
      const { error: open } = await admin.from("app_sessions").delete().eq("user_id", userId).lt("created_at", provedAt);
      if (open && !isMissingTable(open)) throw new Error(open.message);
    }
    const { error } = await admin.from("profiles").update({ role: m.role, entity: m.entity, matched: true }).eq("id", userId);
    if (error) throw new Error(error.message);
    return true;
  } catch (e) { console.error("[auth] account not linked:", e?.message || e); return null; }
}

// A profile that matched before its role learned to carry the id it needs.
//
// The stored entity is a snapshot taken at signup, so widening what a role
// records does nothing for anyone already matched — they stay on the old shape
// forever, and the feature that needed the new field silently has nothing to
// work with. Owners were matched with a name and no owner id, so their balance
// could not be looked up at all. Re-matching on the next sign-in fixes them
// without a migration, and costs one cached directory lookup.
function entityNeedsRefresh(role, entity) {
  if (role === "owner") return entity?.ownerId == null;
  if (role === "vendor") return entity?.vendorId == null;
  return false;
}

// Lease end, rent, unit and owned properties are a copy from the day somebody was
// linked, so each sign-in reads their record again, and so does the first load of
// the app each day (`daily`). It never touches the role, and if Buildium is down,
// slow or has nothing, what was saved stays. `checkedAt` is when that day's look
// was finished. A sign-in that finds an ended lease leaves it unset, because
// looking for the new one is left to the daily look.
async function refreshDetails(userId, { role, entity, email }, daily = false) {
  const now = { ...entity };
  let finished = daily;
  try {
    Object.assign(now, await within(readAgain({ role, entity }), REFRESH_MS));
    const ended = role === "resident" && now.leaseStatus !== "Active";
    if (!ended) finished = true;
    else if (daily) Object.assign(now, await within(movedTo({ entity: now, email }), MOVE_MS));
  } catch (e) {
    console.error("[auth] details not refreshed:", e?.message || e);
    if (!daily) return entity;
  }
  if (finished) now.checkedAt = new Date().toISOString();
  const { error } = await getAdminSupabase().from("profiles").update({ entity: now }).eq("id", userId).eq("role", role);
  if (error) console.error("[auth] details not saved:", error.message);
  return now;
}

// For people who stay signed in for days. Answers with the same person, with
// their details read again if that hasn't been done in the last day.
const OWN_ID = { resident: "tenantId", owner: "ownerId", vendor: "vendorId" };
async function linkLater(userId, provedAt) {
  const admin = getAdminSupabase();
  const { data } = await admin.from("profiles").select("entity, matched, demo").eq("id", userId).maybeSingle();
  if (!data || data.matched || data.demo) return;
  const { linkLater: _, ...entity } = data.entity || {};
  await admin.from("profiles").update({ entity: provedAt ? { ...entity, linkLater: provedAt } : entity }).eq("id", userId).eq("matched", false);
}

export async function refreshOnceADay(me) {
  if (me && !me.matched && !me.demo && me.entity?.linkLater && isBuildiumLive() && isSupabaseConfigured()) {
    const linked = await applyMatch(me.id, me.email, null, 25000, me.entity.linkLater);
    if (linked === null) return me;
    if (!linked) await linkLater(me.id, null).catch(() => {});
    return publicUser(me.id, me.email);
  }
  if (!me?.matched || me.demo || me.entity?.[OWN_ID[me.role]] == null) return me;
  if (!isBuildiumLive() || !isSupabaseConfigured()) return me;
  if (Date.now() - Date.parse(me.entity.checkedAt) < 864e5) return me;
  try {
    const entity = await refreshDetails(me.id, me, true);
    return { ...me, name: entity.name || me.name, entity };
  } catch (e) { console.error("[auth] daily refresh:", e?.message || e); return me; }
}

// Until supabase/sessions.sql has been run the table doesn't exist. Rather than
// breaking every login, fall back to the old in-memory map — correct on a single
// long-lived server, NOT safe on serverless. sessionStorageMode() reports which
// is in force so deployment checks can refuse to ship on the fallback.
const memSessions = () => (globalThis.__flSupaSessions ||= new Map());
let tableMissing = false;
export const sessionStorageMode = () => (tableMissing ? "memory-fallback" : "database");

// PGRST002 also mentions the schema cache, but it means the database is out of
// reach for a moment, not that the table is missing.
function isMissingTable(error) {
  return error && error.code !== "PGRST002" && (error.code === "PGRST205" || /schema cache|does not exist/i.test(error.message || ""));
}

// One hiccup must not sign somebody out, so a read that fails is asked once more.
// (Supabase's own client already repeats a lost connection or a 503, but not a
// plain 500 or a timeout.) The signal caps the second try, and keeps Next from
// handing a page the first answer again: it reuses identical requests made while
// rendering.
async function askTwice(query) {
  const first = await query();
  if (!first.error || isMissingTable(first.error)) return first;
  await new Promise((r) => setTimeout(r, 300));
  return query().retry(false).abortSignal(AbortSignal.timeout(5000));
}

// Cryptographically random — a session token is a bearer credential, so
// Math.random() (predictable, and seeded per process) was not adequate.
async function issue(userId) {
  const token = `sess_${randomBytes(32).toString("base64url")}`;
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  const admin = getAdminSupabase();
  const { error } = await admin.from("app_sessions").insert({ token, user_id: userId, expires_at: expires });

  if (error) {
    if (!isMissingTable(error)) throw new Error(`Could not start a session: ${error.message}`);
    if (!tableMissing) {
      tableMissing = true;
      console.warn("[auth] app_sessions table missing — using in-memory sessions. Run supabase/sessions.sql before deploying.");
    }
    memSessions().set(token, { userId, expiresAt: Date.parse(expires) });
    return token;
  }
  // Opportunistic cleanup; failure here must never block a login.
  admin.rpc("purge_expired_sessions").then(() => {}, () => {});
  return token;
}

async function publicUser(userId, emailFallback) {
  const admin = getAdminSupabase();
  const { data: prof, error } = await askTwice(() => admin
    .from("profiles")
    .select("email, role, entity, matched, demo")
    .eq("id", userId)
    .maybeSingle());
  // Not the same as having no profile. Without this a failed read turned an
  // employee into an unlinked resident for that request.
  if (error && emailFallback == null) throw new Error(error.message);
  if (!prof) {
    return { id: userId, email: emailFallback || "", name: emailFallback || "", role: "resident", entity: { name: emailFallback || "", unit: "Pending assignment", address: "—" }, matched: false };
  }
  return { id: userId, email: prof.email, name: prof.entity?.name || prof.email, role: prof.role, entity: prof.entity, matched: prof.matched, demo: prof.demo === true };
}

export async function supaSignup({ email, password, name }) {
  email = String(email || "").trim().toLowerCase();
  if (!email || !password) return { error: "Email and password are required." };
  // Login refuses the demo domain, but signup did not, and the database
  // trigger (supabase/schema.sql, match_identity) still hands the seeded demo
  // addresses their roles. Signing up as an unclaimed one such as
  // denise@fleming.test therefore returned a live EMPLOYEE session without
  // ever passing the lockout. Refuse it here as well.
  if (email.endsWith(DEMO_DOMAIN) && !demoAccountsAllowed()) {
    return { error: "Demo accounts are disabled. Sign up with your own email address." };
  }

  // Signing up with a password does not prove you own the mailbox.
  //
  // createUser({email_confirm:true}) marks the address confirmed without sending
  // anything to it, and applyMatch then reads the address off the Buildium
  // directory and hands over that person's role — employee, owner or vendor.
  // Staff addresses appear on listings and in this app's own email footers, so
  // anyone who had seen one could sign up as them. That was already an
  // unauthenticated route to a real resident's balance and address; with writes
  // switched on it becomes an unauthenticated route to changing the broker's
  // records.
  //
  // So an email belonging to a real person in Buildium can only be claimed with
  // the sign-in link, which requires actually receiving it. That path already
  // exists and is the one the login screen offers first.
  // Fail closed. If the directory cannot be consulted (Buildium down, rate
  // limited, key rotated) we cannot tell a stranger from a staff address, so
  // the account is not created rather than created unmatched and quietly
  // upgraded later.
  let known = null;
  try { known = await within(matchByEmail(email, { strict: true }), MATCH_MS); }
  catch { return { error: "We couldn't check that address just now. Please try again in a few minutes." }; }
  if (known) {
    return {
      error: "That email is already on file with Stephen Fleming Realty. Go back and choose “Use a sign-in link instead” — we'll email you a link that signs you straight in, no password needed.",
      useSigninLink: true,
    };
  }

  const admin = getAdminSupabase();
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { name: name || "" },
  });
  if (error) {
    if (/already/i.test(error.message)) return { error: "An account with that email already exists. Try logging in." };
    return { error: error.message };
  }
  // Nothing to match — this address is not in Buildium — so the account stays a
  // pending-assignment resident until the office links it.
  return { token: await issue(data.user.id), user: await publicUser(data.user.id, email) };
}

// The seeded demo accounts (@fleming.test) share one well-known password and
// carry employee/owner roles, which on a public URL would expose real tenant
// data to anyone who has seen the README or the old login screen. They stay in
// the database — nothing is deleted — but cannot sign in unless explicitly
// re-enabled for a local demo via ALLOW_DEMO_ACCOUNTS=true.
const DEMO_DOMAIN = "@fleming.test";
export function demoAccountsAllowed() {
  return process.env.ALLOW_DEMO_ACCOUNTS === "true";
}

export async function supaLogin({ email, password }) {
  email = String(email || "").trim().toLowerCase();
  if (email.endsWith(DEMO_DOMAIN) && !demoAccountsAllowed()) {
    return { error: "Demo accounts are disabled. Sign in with your own email address." };
  }
  const anon = getAnonSupabase();
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error || !data?.user) return { error: "Invalid email or password." };
  // A password never proved the mailbox, so this path must not be the one
  // that first hands an account a real person's role. An account created by
  // password while Buildium was unreachable (the known-email guard in
  // supaSignup could not run) would otherwise be upgraded to that person's
  // employee or owner view the next time its holder typed the password. Only
  // the sign-in link, which requires receiving the email, links an account
  // (see supaSessionFromAccessToken). An account that is already matched has
  // its details refreshed here; that cannot escalate, it only updates the
  // details for a role already granted.
  const current = await publicUser(data.user.id, email);
  // A demo profile is pinned by hand and must never be re-matched: matching
  // would bind the App Store review account to a real tenant's lease.
  if (!current.demo && current.role === "employee") {
    // Someone who has left the office must not get back in with a password either.
    await revalidateEmployee(data.user.id, email, current.entity);
  } else if (!current.demo && current.matched) {
    if (entityNeedsRefresh(current.role, current.entity)) await applyMatch(data.user.id, email, current.role);
    else await refreshDetails(data.user.id, { ...current, email });
  }
  return { token: await issue(data.user.id), user: await publicUser(data.user.id, email) };
}

// Magic-link and Google sign-in complete in the BROWSER, so the app ends up
// holding a Supabase access token rather than a password we verified ourselves.
// This exchanges that token for the same server-side session cookie every other
// path uses, so the rest of the app stays backend-agnostic.
//
// The token is verified against Supabase before it is trusted — a caller cannot
// mint a session by inventing one.
// How they signed in, from the token itself. Only for a token Supabase has just checked.
function withPassword(accessToken) {
  try {
    const { amr } = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
    return Array.isArray(amr) && amr.some((x) => (x?.method || x) === "password");
  } catch { return false; }
}

export async function supaSessionFromAccessToken(accessToken) {
  if (!accessToken) return { error: "Missing sign-in token." };
  const admin = getAdminSupabase();
  const { data, error } = await admin.auth.getUser(accessToken);
  if (error || !data?.user) return { error: "That sign-in link is invalid or has expired." };

  const user = data.user;
  // Same lockout as the password path, so a demo account can't slip in via a
  // magic link or OAuth token either.
  if (String(user.email || "").toLowerCase().endsWith(DEMO_DOMAIN) && !demoAccountsAllowed()) {
    return { error: "Demo accounts are disabled. Sign in with your own email address." };
  }
  // The DB trigger creates a profile row on signup, but a first-time OAuth user
  // can arrive before that lands — insert defensively so login never dead-ends.
  // role and entity are needed below: without them entityNeedsRefresh() always
  // saw undefined and the owner/vendor identity refresh never ran on this path.
  const { data: existing, error: unread } = await askTwice(() => admin.from("profiles").select("id, matched, role, entity, demo").eq("id", user.id).maybeSingle());
  if (!existing && !unread) {
    await admin.from("profiles").insert({
      id: user.id,
      email: user.email,
      role: "resident",
      entity: {
        name: user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split("@")[0] || "Resident",
        unit: "Pending assignment",
        address: "-",
      },
      matched: false,
    });
  }
  // Link them to their real Buildium tenant/owner/vendor record if we can. A
  // demo profile is pinned by hand, and one that couldn't be read might be one.
  if (unread || existing?.demo) { /* left as it is */ }
  else if (!existing?.matched) {
    // They have just proved the address is theirs, so if Buildium didn't answer
    // the app tries again when it loads. A password proves nothing of the kind,
    // and its token can be sent here too.
    const provedAt = new Date().toISOString();
    if (!withPassword(accessToken) && (await applyMatch(user.id, user.email, null, LINK_MS, provedAt)) === null) await linkLater(user.id, provedAt);
  }
  else if (entityNeedsRefresh(existing.role, existing.entity)) await applyMatch(user.id, user.email, existing.role);
  else if (existing.role === "employee") await revalidateEmployee(user.id, user.email, existing.entity);
  else await refreshDetails(user.id, { ...existing, email: user.email });

  return { token: await issue(user.id), user: await publicUser(user.id, user.email) };
}

// An employee's access has to follow Buildium. The match that granted the role
// ran once, at first sign-in, and nothing looked again, so someone the office
// deactivated in Buildium kept the full portfolio view and write access for as
// long as they cared to keep signing in. On every sign-in, an employee is
// checked against Buildium's users: no longer an active staff record means
// demotion to a pending resident and every existing session ended. If they are
// also a tenant, owner or vendor, their next sign-in link gives them that role. If
// Buildium is down or slow the role is left alone rather than locking the whole
// office out during an outage.
async function revalidateEmployee(userId, email, entity, ms = STAFF_MS) {
  // Without live Buildium there is nothing to check against, and treating that
  // as "not staff" demoted a real employee on a preview deployment that had
  // no BUILDIUM_LIVE set.
  if (!isBuildiumLive()) return;
  try { if (await stillStaff({ staffId: entity?.staffId, email }, ms)) return; }
  catch (e) { console.error("[auth] staff not checked:", e?.message || e); return; }
  const admin = getAdminSupabase();
  const demoted = { role: "resident", entity: { name: email.split("@")[0], unit: "Pending assignment", address: "-" }, matched: false };
  await admin.from("profiles").update(demoted).eq("id", userId);
  await admin.from("app_sessions").delete().eq("user_id", userId);
}

// The same check for everybody who is staff here, twice a day. Residents'
// messages are emailed to every employee account, so one that belongs to
// somebody who never signs in again has to be caught too.
export async function recheckStaff() {
  const { data, error } = await getAdminSupabase().from("profiles").select("id, email, entity").eq("role", "employee").eq("demo", false);
  if (error) throw new Error(error.message);
  await Promise.all(data.map((p) => revalidateEmployee(p.id, p.email, p.entity, SWEEP_MS)));
}

export async function supaSessionUser(token) {
  if (!token) return null;
  try {
    const admin = getAdminSupabase();
    const { data, error } = await askTwice(() => admin
      .from("app_sessions")
      .select("user_id, expires_at")
      .eq("token", token)
      .maybeSingle());

    if (error && isMissingTable(error)) {
      tableMissing = true;
      const hit = memSessions().get(token);
      if (!hit || hit.expiresAt < Date.now()) return null;
      return await publicUser(hit.userId);
    }
    if (error || !data) return null;
    // Expired rows may linger until the next purge — reject them on read.
    if (new Date(data.expires_at).getTime() < Date.now()) return null;
    return await publicUser(data.user_id);
  } catch {
    return null;
  }
}

export async function supaLogout(token) {
  if (!token) return;
  memSessions().delete(token);
  try { await getAdminSupabase().from("app_sessions").delete().eq("token", token); } catch {}
}
