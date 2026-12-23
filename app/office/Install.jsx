"use client";
// Puts the dashboard on the computer as its own program, in Chrome and Edge.
// Shows nothing once it's running that way, or on a phone.
import { useEffect, useState } from "react";

// The browser offers this once, soon after the page opens, so whoever shows the
// button calls this from the start.
export function useInstall() {
  const [show, setShow] = useState(false);
  const [ask, setAsk] = useState(null);
  useEffect(() => {
    const own = window.matchMedia("(display-mode: standalone)");
    // Not a check for a mouse: a laptop with a touchscreen can say it has none.
    const ua = navigator.userAgent;
    const handheld = /Android|iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 0);
    const check = () => setShow(!own.matches && !handheld && window.matchMedia("(min-width: 901px)").matches);
    const ready = (e) => { e.preventDefault(); setAsk(e); };
    const done = () => setShow(false);
    check();
    own.addEventListener("change", check);
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", done);
    return () => { own.removeEventListener("change", check); window.removeEventListener("beforeinstallprompt", ready); window.removeEventListener("appinstalled", done); };
  }, []);
  const install = async () => {
    ask.prompt();
    const { outcome } = await ask.userChoice.catch(() => ({}));
    setAsk(null); // the browser lets it be asked once
    if (outcome === "accepted") setShow(false);
  };
  return { show, install: ask && install };
}

export default function Install({ show, install }) {
  const [help, setHelp] = useState(false);
  if (!show) return null;
  return (
    <span className="of-install">
      <button type="button" className="of-link" aria-expanded={install ? undefined : help} onClick={install || (() => setHelp((h) => !h))}>Install on this computer</button>
      {help && !install && <span className="tip" role="status">Open this page in Chrome or Edge and click the install icon at the right end of the address bar. If it isn&apos;t there, it may already be installed, so look for Fleming Office in the Start menu.</span>}
    </span>
  );
}
