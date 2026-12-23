"use client";
import { useEffect, useState } from "react";
import { getEnabledProviders, liveMode, sendMagicLink, signIn, signInWithGoogle, verifyCode } from "@/lib/auth/client";
import { headForOffice } from "@/lib/auth/next";
import Install, { useInstall } from "../Install";

export default function SignIn({ error: first }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [google, setGoogle] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(first);
  const install = useInstall();

  useEffect(() => {
    // The link in the email, and Google, come back on a fresh page.
    headForOffice();
    getEnabledProviders().then((p) => setGoogle(Boolean(p?.google)));
    if (window.location.search) window.history.replaceState({}, "", window.location.pathname);
  }, []);

  const run = async (what, missing, fn) => {
    if (busy) return;
    setError(missing);
    if (missing) return;
    setBusy(what);
    const res = await fn().catch(() => ({ error: "That didn't go through. Check the internet connection and try again." }));
    if (res?.error) { setError(res.error); setBusy(""); return; }
    if (res?.sent) { setSent(true); setBusy(""); return; }
    if (!res?.redirecting) window.location.href = "/office";
  };
  const address = email.trim();
  const withPassword = (e) => { e.preventDefault(); run("password", !address || !password ? "Enter your email and password." : "", () => signIn({ email: address, password })); };
  const sendCode = () => run("send", !address ? "Enter your email first." : "", () => sendMagicLink(address, { newAccounts: false }));
  const withCode = (e) => { e.preventDefault(); const digits = code.replace(/\D/g, ""); run("code", digits.length < 6 ? "Enter the code from the email." : "", () => verifyCode(address, digits)); };

  return (
    <div className="of of-gate">
      <main>
        <div className="brand"><span className="of-logo" aria-hidden="true" /><div><h1>Office dashboard</h1><p>Stephen Fleming Realty</p></div></div>
        {error && <p className="late" role="alert">{error}</p>}
        {sent ? (
          <form onSubmit={withCode}>
            <p>If {address} has an office account, a code is on its way. It can take a minute.</p>
            <label>Code from the email<input inputMode="numeric" autoComplete="one-time-code" maxLength={12} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ""))} /></label>
            <button className="of-btn main" disabled={Boolean(busy)}>{busy ? "Signing in" : "Sign in"}</button>
            <button type="button" className="of-link" onClick={() => { setSent(false); setCode(""); setError(""); }}>Go back</button>
          </form>
        ) : (
          <form onSubmit={withPassword}>
            <label>Email<input type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <button className="of-btn main" disabled={Boolean(busy)}>{busy === "password" ? "Signing in" : "Sign in"}</button>
            {liveMode && <button type="button" className="of-btn" disabled={Boolean(busy)} onClick={sendCode}>{busy === "send" ? "Sending the code" : "Email me a code instead"}</button>}
            {google && <button type="button" className="of-btn" disabled={Boolean(busy)} onClick={() => run("google", "", signInWithGoogle)}>Sign in with Google</button>}
          </form>
        )}
        <Install {...install} />
      </main>
    </div>
  );
}
