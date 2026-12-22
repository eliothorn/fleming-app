"use client";
// Puts the dashboard on the computer as its own program, in Chrome and Edge.
// Shows nothing once it's running that way, or on a phone.
import { useEffect, useState } from "react";

export default function Install() {
  const [show, setShow] = useState(false);
  const [ask, setAsk] = useState(null);
  const [help, setHelp] = useState(false);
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
  if (!show) return null;
  const go = async () => {
    if (!ask) { setHelp((h) => !h); return; }
    ask.prompt();
    const { outcome } = await ask.userChoice.catch(() => ({}));
    setAsk(null); // the browser lets it be asked once
    if (outcome === "accepted") setShow(false);
  };
  return (
    <span className="of-install">
      <button type="button" className="of-link" aria-expanded={ask ? undefined : help} onClick={go}>Install on this computer</button>
      {help && !ask && <span className="tip" role="status">Open this page in Chrome or Edge and click the install icon at the right end of the address bar. If it isn&apos;t there, it may already be installed, so look for Fleming Office in the Start menu.</span>}
    </span>
  );
}
