"use client";
// Client-side auth API. All flows go through our server endpoints, which use
// Supabase when configured and the dev store otherwise — so the browser never
// handles tokens or Supabase directly.

export const liveMode = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

const OFFLINE = { error: "Couldn't connect. Check your internet connection and try again." };

async function post(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }).catch(() => null);
  if (!res) return OFFLINE;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error || "Something went wrong." };
  return data;
}

export const signUp = (payload) => post("/api/auth/signup", payload);
export const signIn = (payload) => post("/api/auth/login", payload);

export async function signOut() {
  // Stop notifications to this device first: that needs the session. Signing out
  // goes ahead whatever happens here, and never waits more than 3 seconds for it.
  try {
    await Promise.race([
      import("../pushClient").then((m) => m.forgetThisDevice()),
      new Promise((done) => setTimeout(done, 3000)),
    ]);
  } catch {}
  // Clear the Supabase browser session too, or the next visit silently
  // re-authenticates from localStorage after the server cookie is gone.
  if (liveMode) {
    try {
      const { getBrowserSupabase } = await import("./supabase");
      await getBrowserSupabase().auth.signOut();
    } catch {}
  }
  return post("/api/auth/logout", {});
}

// Delete the account for good. Clears the Supabase browser session the same way
// signOut does, or the next visit tries to re-authenticate as a user that no
// longer exists and lands on an error instead of the login screen.
export async function deleteAccount() {
  const res = await fetch("/api/auth/account", { method: "DELETE" }).catch(() => null);
  if (!res) return OFFLINE;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error || `Couldn't delete the account (${res.status})` };
  if (liveMode) {
    try {
      const { getBrowserSupabase } = await import("./supabase");
      await getBrowserSupabase().auth.signOut();
    } catch {}
  }
  return { ok: true };
}

const callbackUrl = () => `${window.location.origin}/auth/callback`;

// Passwordless: Supabase emails a one-tap link. Works for every provider, and
// receiving the mail proves the address — which is also what links the person to
// their Buildium record.
// The office dashboard passes newAccounts: false. An address it doesn't know gets
// the same answer as one it does, so nobody can test which addresses exist.
export async function sendMagicLink(email, { newAccounts = true } = {}) {
  if (!liveMode) return { error: "Email sign-in needs Supabase configured." };
  const { getBrowserSupabase } = await import("./supabase");
  const { error } = await getBrowserSupabase().auth.signInWithOtp({
    email: String(email || "").trim(),
    options: { emailRedirectTo: callbackUrl(), shouldCreateUser: newAccounts },
  });
  if (error && !newAccounts && (error.code === "otp_disabled" || /signups not allowed/i.test(error.message))) return { sent: true };
  return error ? { error: error.message } : { sent: true };
}

// The one-time code from the same email as the link. Inside the native app
// the link opens in the phone's browser, not the app, so the code is the only
// way to finish signing in without leaving it. Verified on the server, which
// then issues the ordinary session cookie.
export const verifyCode = (email, code) => post("/api/auth/verify-code", { email, code });

// Which social providers Supabase actually has switched on. signInWithOAuth
// navigates the browser to Supabase immediately, so if a provider is disabled
// the user lands on a raw JSON error page and our code never gets to run —
// hence checking first rather than handling the failure afterwards.
let providerCache = null;
export async function getEnabledProviders() {
  if (!liveMode) return {};
  if (providerCache) return providerCache;
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
    });
    const json = await res.json();
    providerCache = json?.external || {};
  } catch {
    providerCache = {};
  }
  return providerCache;
}

export async function signInWithGoogle() {
  if (!liveMode) return { error: "Google sign-in needs Supabase configured." };

  const providers = await getEnabledProviders();
  if (!providers.google) {
    return { error: "Google sign-in isn't switched on yet. Use the email link below — it works right now." };
  }

  const { getBrowserSupabase } = await import("./supabase");
  const { error } = await getBrowserSupabase().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl() },
  });
  return error ? { error: error.message } : { redirecting: true };
}

// Runs on /auth/callback: turn whatever Supabase handed the browser into our
// own server session cookie.
export async function completeBrowserSignIn() {
  const { getBrowserSupabase } = await import("./supabase");
  const supa = getBrowserSupabase();

  // PKCE flow returns ?code=; implicit flow puts tokens in the hash, which the
  // client picks up automatically via detectSessionInUrl. Support both.
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  // Implicit-flow returns (and errors) arrive in the hash, not the query string.
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const errDesc = url.searchParams.get("error_description") || hash.get("error_description");
  if (errDesc) return { error: errDesc };

  if (code) {
    const { error } = await supa.auth.exchangeCodeForSession(code);
    if (error) return { error: error.message };
  } else if (hash.get("access_token")) {
    // The browser client is configured flowType:"pkce", and in that mode
    // detectSessionInUrl only looks for ?code= — it ignores hash tokens
    // completely. Links minted server-side (admin generate_link, used to let the
    // office hand someone a way in) arrive exactly that way, so a perfectly
    // valid session would otherwise sit unread in the address bar and the user
    // would be told to request a new link.
    const { error } = await supa.auth.setSession({
      access_token: hash.get("access_token"),
      refresh_token: hash.get("refresh_token"),
    });
    if (error) return { error: error.message };
  }

  let { data } = await supa.auth.getSession();
  // detectSessionInUrl resolves asynchronously right after load; give it a beat.
  if (!data?.session) {
    await new Promise((r) => setTimeout(r, 350));
    ({ data } = await supa.auth.getSession());
  }
  const accessToken = data?.session?.access_token;
  if (!accessToken) return { error: "We couldn't complete that sign-in. Please request a new link." };

  return post("/api/auth/exchange", { accessToken });
}

export async function getSession() {
  const res = await fetch("/api/auth/session", { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  return data.user || null;
}

// Demo-only role switch (server returns 403 when Supabase is live).
export const viewAs = (role) => post("/api/auth/view-as", { role });
