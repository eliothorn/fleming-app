"use client";
// The office dashboard. It opens on the daily to-do list; every other section is
// a whole list behind one part of it. Nothing is sent and nothing changes in
// Buildium until somebody here presses the button for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut } from "@/lib/auth/client";
import { askFor, buildDay } from "@/lib/office/day";
import { contractorPaperwork, money, renewalFollowUp, renewalOffer, repairCheck } from "@/lib/office/letters";
import Day from "./Day";
import { Email, EmailSetup } from "./Email";
import Install, { useInstall } from "./Install";
import Messages from "./Messages";
import Owners from "./Owners";
import Search from "./Search";
import { Chips, Compose, Contact, FinishRepair, List, Pill, Tone, ago, call, clock, dollars, plural, shortDate, until } from "./parts";

// Where each renewal stands, by the group lib/buildium/renewals.js puts it in.
const STANDS = {
  needs: ["No offer yet", "Buildium says no offer has gone out."],
  waiting: ["Offer is out", "The tenant hasn't finished answering."],
  review: ["Waiting on the office", "Buildium is waiting for someone in the office to look at this one."],
  accepted: ["Said yes, old end date", "The tenant said yes, but the lease still has its old end date."],
  declined: ["Said no", "The offer was turned down."],
  check: ["Probably renewed already", "Buildium still shows an open offer, but the lease already runs well past the renewal window. The status was probably never updated."],
  renewed: ["Renewed", "Renewed in the last six months."],
  later: ["Not due yet", "Nothing to do yet."],
};
const RENEWALS = [
  { k: "needs", label: "Needs an offer", has: ["needs"], note: "These leases end within 120 days or have already ended, and Buildium says no offer has gone out.", empty: "Every lease ending soon has an offer out." },
  { k: "waiting", label: "Waiting on tenant", has: ["waiting"], note: "The offer is out and the tenant hasn't finished answering.", empty: "No offers are waiting for an answer." },
  { k: "look", label: "Needs a look", has: ["review", "accepted", "declined", "check"], note: "These have an answer or a status that somebody in the office needs to deal with.", empty: "Nothing needs a look right now." },
  { k: "quiet", label: "Nothing to do", has: ["renewed", "later"], note: "Renewed in the last six months, or not due yet. Leases with no end date are here too." },
].map((f) => ({ ...f, was: f.has, test: (r) => f.has.includes(r.group) }));
const SOON = ["needs", "waiting", "review", "accepted", "declined"]; // renewals where the end date still matters
const NAMES = { today: "To-do", email: "Email", messages: "Messages", renewals: "Renewals", repairs: "Repairs", contractors: "W-9s", loose: "Loose ends", owners: "Owners", setup: "Settings" };
const TWO_MINUTES = 2 * 60 * 1000;

// The section lives in the address, so Back works and a page can be bookmarked.
const fromHash = () => {
  const [section, first, focus] = decodeURIComponent(window.location.hash.slice(1)).split("/");
  return { section: NAMES[section] ? section : "today", first: first || null, focus: focus || null };
};

export default function Office({ me }) {
  const [view, setView] = useState({ section: "today", first: null, focus: null, turn: 0 });
  const [find, setFind] = useState("");
  const [main, setMain] = useState(null);
  const [renewals, setRenewals] = useState(null);
  const [log, setLog] = useState([]);
  const [logFailed, setLogFailed] = useState(false);
  const [marks, setMarks] = useState([]);
  const [desk, setDesk] = useState(null);
  const [feed, setFeed] = useState(null);
  const [checkin, setCheckin] = useState(null);
  const [problems, setProblems] = useState({});
  const [busy, setBusy] = useState(false);
  const [mail, setMail] = useState(null);
  const [say, setSay] = useState(null);
  const [leaving, setLeaving] = useState([]); // sent in the last minute, so still possible to stop
  const [more, setMore] = useState({});
  const [batch, setBatch] = useState(null); // Send to all owners
  const running = useRef(false);
  // What's been typed and not sent, by email, letter and chat. It outlives a
  // reload and signing in again, in this window only.
  const unsent = `office-unsent:${me.email}`;
  const [keep] = useState(() => { try { return JSON.parse(sessionStorage.getItem(unsent)) || {}; } catch { return {}; } });
  const turn = useRef(0);
  const stay = useRef(false);
  const pressed = useRef(false); // a tab or a button, and not the browser's Back
  const spots = useRef({}).current; // how far down each page was when he left it
  const tabs = useRef(null);
  const install = useInstall();

  const problem = (k, e) => setProblems((p) => ({ ...p, [k]: e }));
  const clear = (k) => setProblems(({ [k]: _, ...rest }) => rest);
  const loadDesk = useCallback(() => call("/api/office/mail").then((d) => { setDesk(d); clear("mail"); }).catch((e) => problem("mail", e)), []);
  const loadFeed = useCallback(() => call("/api/office/alerts").then((d) => { setFeed(d); clear("feed"); }).catch((e) => problem("feed", e)), []);

  // Buildium, asked now. Main first; the sent dates on renewals can take a few
  // rounds the first time, so it carries on until nothing more comes.
  const check = useCallback(async (parts) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    const save = { main: setMain, renewals: setRenewals };
    for (const part of parts) {
      let last = Infinity;
      for (;;) {
        const r = await call("/api/office/refresh", { part }).catch((e) => ({ problem: e.message, signedOut: e.signedOut }));
        if (r.signedOut) { problem("signedOut", r); break; }
        save[part]((had) => (r.data ? r : { ...had, problem: r.problem, due: false }));
        if (!r.data?.pending || r.data.pending >= last) break;
        last = r.data.pending;
      }
    }
    running.current = false; setBusy(false);
  }, []);

  const load = useCallback(async () => {
    try {
      const j = await call("/api/office");
      setMain(j.main); setRenewals(j.renewals); setLog(j.log); setLogFailed(j.logFailed); setMarks(j.marks); clear("main");
      const due = ["main", "renewals"].filter((p) => j[p].due || (p === "renewals" && j[p].data?.pending));
      if (due.length) check(due);
    } catch (e) { problem("main", e); }
  }, [check]);

  useEffect(() => {
    // Back closes an open letter. What was typed in it is kept.
    const read = () => { setView({ ...fromHash(), turn: turn.current }); setMail(null); setFind(""); 
      const down = pressed.current ? 0 : spots[window.location.hash] || 0;
      if (!stay.current) requestAnimationFrame(() => window.scrollTo(0, down));
      stay.current = pressed.current = false;
    };
    read(); window.addEventListener("hashchange", read);
    load(); loadDesk(); loadFeed();
    call("/api/office/checkin").then(setCheckin).catch((e) => problem("checkin", e));
    return () => window.removeEventListener("hashchange", read);
  }, [load, loadDesk, loadFeed]);
  useEffect(() => {
    const save = () => { try { sessionStorage.setItem(unsent, JSON.stringify(keep)); } catch { /* kept until the page closes */ } };
    const out = () => problem("signedOut", { signedOut: true });
    window.addEventListener("pagehide", save); document.addEventListener("visibilitychange", save); window.addEventListener("office-signed-out", out);
    return () => { save(); window.removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", save); window.removeEventListener("office-signed-out", out); };
  }, [keep, unsent]);
  // Left open all day it keeps up by itself: email and messages every couple of
  // minutes, and Buildium after each 6 o'clock check.
  useEffect(() => {
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < TWO_MINUTES - 5000) return;
      last = Date.now(); loadDesk(); loadFeed(); load();
    };
    const timer = setInterval(tick, TWO_MINUTES);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load, loadDesk, loadFeed]);

  const { section, first, focus } = view;
  const hashOf = (to, filter, id) => `#${[to, filter || "", id || ""].join("/").replace(/\/+$/, "")}`;
  // Pressing a tab starts that section fresh, even the one that's already open.
  const go = useCallback((to, filter, id) => {
    turn.current += 1;
    setFind(""); setSay((had) => (had?.undo ? had : null)); setBatch((b) => (b?.done ? null : b));
    const hash = hashOf(to, filter, id);
    if (window.location.hash !== hash) { spots[window.location.hash] = window.scrollY; pressed.current = true; window.location.hash = hash; }
    else { setView({ ...fromHash(), turn: turn.current }); setMail(null); window.scrollTo(0, 0); }
  }, []);
  // The next email, and a filter button, take the place of the current address,
  // so Back goes to where he came from and not through each one.
  const move = useCallback((to, filter, id) => { pressed.current = true; window.location.replace(hashOf(to, filter, id)); }, []);
  const pick = (k) => { if (window.location.hash !== hashOf(section, k)) { stay.current = true; move(section, k); } };
  const tell = (text, undo) => setSay({ text, undo });
  useEffect(() => { document.title = section === "today" ? "Office dashboard" : `${NAMES[section]}, Office dashboard`; }, [section]);
  // On a phone the open tab slides into the middle of the row.
  useEffect(() => {
    const row = tabs.current?.firstChild; const open = row?.querySelector("[aria-current]");
    if (open) row.scrollLeft += open.getBoundingClientRect().left + open.offsetWidth / 2 - row.clientWidth / 2;
  }, [section]);

  // ── What's loaded, put together ──
  const data = main?.data;
  const entries = useMemo(() => [...(desk?.queued || []), ...log], [desk?.queued, log]);
  const history = useMemo(() => {
    const mailed = new Map(); const done = new Set();
    for (const e of entries) { const key = `${e.kind}:${e.ref}`; if (e.action === "done") done.add(key); else if (!mailed.has(key)) mailed.set(key, e); }
    return { mailed, done };
  }, [entries]);
  const leases = useMemo(() => renewals?.data?.rows.map((r) => ({
    ...r, who: r.tenants.map((t) => t.name).join(" and ") || "Tenant",
    first: r.tenants.map((t) => t.name.split(" ")[0]).filter(Boolean).join(" and "),
    place: [r.property, r.unit && !r.property.endsWith(r.unit) ? `Unit ${r.unit}` : ""].filter(Boolean).join(", "),
    email: r.tenants.find((t) => t.email)?.email || "", phone: r.tenants.find((t) => t.phone)?.phone || "",
  })).sort((a, b) => (a.ends || "9999").localeCompare(b.ends || "9999")), [renewals]);
  // One finished here since Buildium was last checked is off the list already.
  const repairs = useMemo(() => {
    const closed = new Set(marks.filter((m) => m.key.startsWith("closed:") && m.at > (main?.at || "")).map((m) => m.key.slice(7)));
    // High priority, then new this week, then the longest without an update.
    const rank = (r) => (r.urgent ? 0 : r.age <= 7 ? 1 : 2);
    return (data?.repairs || []).filter((r) => !closed.has(String(r.id))).sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.age - b.age : b.idle - a.idle));
  }, [data, main?.at, marks]);
  const connected = (desk?.boxes || []).filter((b) => b.state !== "off");
  const gmail = connected.some((b) => b.state === "on" && b.business === "Stephen Fleming Realty");
  const sample = /@fleming\.test$/.test(me.email);
  const checkinNow = checkin && data ? { ...checkin, left: data.owners.filter((o) => o.email && !history.mailed.has(`owner:${checkin.key}-${o.id}`)).length } : null;

  const attempt = async (fn) => { try { await fn(); return true; } catch (e) { tell(e.message); return false; } };
  const desked = async (body) => { const r = await call("/api/office/mail", body); await loadDesk(); return r; };
  const undo = (outbox, restore) => () => attempt(async () => {
    const off = () => setLeaving((l) => l.filter((x) => x.id !== outbox));
    // The line stays until there's an answer, so a dropped connection can be tried again.
    const { letter } = await desked({ do: "undo", id: outbox }).catch((e) => { if (e.status === 409) off(); throw e; });
    off();
    if (restore) restore(); else if (letter) { const { key, ...form } = letter; keep[key] = form; }
    tell("It didn't go out. What you wrote is still here.");
  });
  // One line each, because two can go out within the same minute.
  const leave = (outbox, to, restore) => {
    setSay(null); setLeaving((l) => [...l, { id: outbox, to, undo: undo(outbox, restore) }]);
    setTimeout(() => setLeaving((l) => l.filter((x) => x.id !== outbox)), 60_000);
  };

  const notices = [
    ...(main?.problem ? [{ fixed: true, title: "Buildium didn't answer at the last check", sub: `Repairs, renewals and paperwork below are from ${main.at ? clock(main.at) : "an earlier check"}. Press Refresh to try again` }] : []),
    ...(desk?.boxes || []).filter((b) => b.state === "quiet").map((b) => ({ fixed: true, title: `${b.address} stopped checking in`, sub: `New email there isn't reaching this list. The last check was ${clock(b.seen)}`, open: ["setup"], act: "Fix it" })),
    ...(desk?.claude.problem ? [{ fixed: true, title: "Replies aren't being written", sub: desk.claude.problem, open: ["setup"], act: "Open Settings" }] : []),
    ...(desk?.failed || []).map((f) => ({ fixed: true, title: /Sent mail/.test(f.problem) ? `Check whether your email to ${f.to} was sent` : `An email to ${f.to} didn't send`, sub: `"${f.subject}". ${f.problem}`, failed: f.id, openAgain: () => write({ kind: f.kind, refId: f.ref, title: f.to, to: f.to, subject: f.subject, text: f.text, failed: f.id }) })),
    ...(desk?.late || []).map((o) => ({ fixed: true, title: `Your email to ${o.to} hasn't gone out yet`, sub: `"${o.subject}". ${o.from} hasn't picked it up. If this stays here, open Settings`, open: ["setup"], act: "Open Settings", ...(o.queued ? { takeBack: undo(o.id) } : {}) })),
    ...(problems.mail && !problems.mail.signedOut ? [{ fixed: true, title: "Your email didn't load", sub: "Press Refresh to try again" }] : []),
    ...(feed?.missing.length || (problems.feed && !problems.feed.signedOut) ? [{ fixed: true, title: "Some of the app's messages and alerts didn't load", sub: feed ? feed.missing.join(", ") : "Press Refresh to try again" }] : []),
  ];
  const day = buildDay({
    lists: data ? { ...data, repairs } : null, leases, mail: desk?.mail, tasks: desk?.tasks, chats: feed?.chats, alerts: feed?.alerts,
    checkin: checkinNow, notices, marks, log: entries, more,
  });

  // ── Doing things ──
  const mark = async (key, state, extra = {}) => {
    const { mark: row } = await call("/api/office/marks", { key, state, ...extra });
    setMarks((had) => [...(row ? [row] : []), ...had.filter((m) => m.key !== key)]);
  };
  const id = (key) => key.slice(key.indexOf(":") + 1);
  const checkOff = (item) => attempt(async () => {
    const back = () => putBack(item);
    if (item.key.startsWith("task:")) { await desked({ do: "task", id: id(item.key), done: true }); tell("Done.", back); }
    else if (item.key.startsWith("mail:")) { await act("handled", item.mail); }
    else {
      await mark(item.key, "done", { title: item.title });
      tell(/^(repair|renewal|contractor|todo|bill):/.test(item.key) ? "Off your list. It's still open in Buildium, so it comes back in a week." : item.key.startsWith("chat:") ? "Off your list. Nothing was sent." : "Off your list.", back);
    }
  });
  const later = (item, day) => attempt(async () => {
    await mark(item.key, "later", { until: day, title: item.title });
    tell(`Back on ${new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}.`, () => putBack({ ...item, later: true }));
  });
  const putBack = (x) => attempt(async () => {
    if (x.later) await mark(x.key, "clear");
    else if (x.key.startsWith("task:")) await desked({ do: "task", id: id(x.key), done: false });
    else if (x.key.startsWith("mail:")) await desked({ do: "reopen", id: id(x.key) });
    else await mark(x.key, "clear");
    tell("It's back on your list.");
  });
  const addTask = (title, due) => attempt(async () => { await desked({ do: "addTask", title, due }); tell(`Added "${title.trim()}" to your list.`); });
  const offList = (kind, ref, done) => attempt(async () => {
    await call("/api/office/log", { kind, ref, done });
    setLog((l) => (done ? [{ action: "done", kind, ref: String(ref), at: new Date().toISOString(), by: me.name || me.email }, ...l] : l.filter((e) => !(e.action === "done" && e.kind === kind && e.ref === String(ref)))));
  });
  const finish = async (row) => {
    const res = await fetch(`/api/buildium/orders/${/^\d+$/.test(row.id) ? `WO-${row.id}` : row.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }),
    }).catch(() => null);
    const j = await res?.json().catch(() => ({}));
    if (!res?.ok) return j?.error || "That didn't save. Check it in Buildium.";
    if (j.order?.dryRun) return "Changes to Buildium are switched off, so nothing was saved.";
    await attempt(() => mark(`closed:${row.id}`, "done", { title: `Finished: ${row.title}` }));
    tell(`"${row.title}" is marked completed.`);
    return "";
  };
  const noted = (m, r) => { if (!r.outbox) setLog((l) => [{ action: "email", kind: m.kind, ref: String(m.refId), at: new Date().toISOString(), by: me.name || me.email }, ...l]); };
  const SAMPLE = "This is a sample sign-in, so nothing was really sent.";
  const sent = async (m, form, r) => {
    const key = `${m.kind}:${m.refId}`;
    setMail(null); noted(m, r); delete keep[key];
    if (m.failed) await desked({ do: "dismiss", id: m.failed }).catch(() => {}); // sent again, so the old one is settled
    if (r.already) { tell(`That same email already went to ${form.to} today, so it wasn't sent again.`); await loadDesk(); }
    else if (r.outbox) { leave(r.outbox, form.to, () => { keep[key] = { ...form, label: m.label }; }); await loadDesk(); }
    else tell(r.sample ? SAMPLE : `Sent to ${form.to}.${r.logged === false ? " It couldn't be noted on the list, so the date won't show here later." : ""}`);
  };
  const sendAll = async (list) => {
    if (batch?.busy) return;
    // The letters as they are now, so nothing typed later goes out by itself.
    const out = list.map((m) => ({ ...m, ...keep[`owner:${m.refId}`] }));
    setBatch({ busy: true, sent: 0, total: out.length });
    for (const [i, m] of out.entries()) {
      try {
        const r = await call("/api/office/email", { kind: "owner", ref: m.refId, to: m.to, subject: m.subject, text: m.text, gmailOnly: true });
        delete keep[`owner:${m.refId}`]; noted(m, r);
        if (r.outbox) setDesk((d) => ({ ...d, queued: [{ action: "email", kind: "owner", ref: m.refId, at: new Date().toISOString() }, ...d.queued] }));
        setBatch({ busy: true, sent: i + 1, total: out.length });
      } catch (e) { setBatch({ sent: i, total: out.length, error: `It stopped at ${m.title}. ${e.message}` }); return; }
    }
    setBatch({ done: true, sent: out.length });
  };
  const reply = async (m, { text, all, checked }) => {
    const r = await call("/api/office/mail", { do: "send", id: m.id, text, all, checked });
    delete keep[`mail:${m.id}`];
    if (r.outbox) leave(r.outbox, m.from_name || m.from_email); else tell(SAMPLE);
    await loadDesk();
  };
  const act = async (what, m) => {
    await desked({ do: what, id: m.id });
    if (what === "handled") tell(m.partial ? "Marked as handled." : `Marked as no reply needed. Nothing was sent to ${m.from_name || m.from_email}.`, () => putBack({ key: `mail:${m.id}` }));
  };

  // The letters, the same ones from To-do as from each list.
  const letters = {
    renewal: (r) => {
      const about = { kind: "renewal", refId: `${r.id}-${r.ends || "open"}`, title: r.who, to: r.email };
      if (r.group === "needs" && r.ends) return { ...renewalOffer(r, me), ...about, rent: r.rent || 0, label: "Write offer", heading: "Renewal offer" };
      if (r.group === "waiting" && r.ends) return { ...renewalFollowUp(r, me), ...about, label: "Follow up", heading: "Follow-up" };
      return null;
    },
    repair: (r) => ({ ...repairCheck(r, me), kind: "repair", refId: r.id, title: r.who || r.title, to: r.email, label: "Ask if it's fixed" }),
    contractor: (v) => ({ ...contractorPaperwork(v, me, data.taxYear), kind: "contractor", refId: `${v.id}-${data.taxYear}`, title: v.name, to: v.email, label: askFor(v) }),
  };
  const nav = [
    { k: "today", n: day.count },
    { k: "email", n: desk?.mail.filter((m) => ["waiting", "ready"].includes(m.status)).length },
    { k: "messages", n: feed?.chats.filter((c) => c.waiting).length },
    { k: "renewals" }, { k: "repairs" }, { k: "contractors" }, { k: "loose" }, { k: "owners" },
  ];
  const from = connected.find((b) => b.state === "on" && b.address === me.email.toLowerCase())?.address || connected.find((b) => b.state === "on" && b.business === "Stephen Fleming Realty")?.address;
  const write = (m) => setMail({ ...m, from: sample ? null : from });
  const shared = { log: history, onWrite: write, onDone: offList, first, focus, pick };
  const searching = find.trim().length > 1;
  const bills = first === "bills";
  const signedOut = Object.values(problems).some((p) => p?.signedOut);
  const pending = renewals?.data?.pending;
  const waiting = (what, k = "main", part = main) => <p className="of-empty of-panel" role="status">{problems[k]?.message || part?.problem || `Reading ${what}. The first time can take up to a minute.`}</p>;
  const status = [
    main?.at && `Buildium was checked at ${clock(main.at)}.`,
    desk && (connected.length ? `Email was checked at ${sample ? clock(new Date().toISOString()) : clock(connected.map((b) => b.seen).sort().at(-1))}.` : "Email isn't connected yet."),
  ].filter(Boolean).join(" ");

  return (
    <div className="of">
      <header className="of-top"><div>
        <img src="/logo.png" alt="" />
        <h1>Office dashboard</h1>
        <input type="search" className="find" placeholder="Search a name, address or repair" aria-label="Search everything" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }} />
        <div className="tools">
          <button disabled={busy} onClick={() => { loadDesk(); loadFeed(); check(["main", "renewals"]); }}>{busy ? "Checking" : "Refresh"}</button>
          <button aria-current={section === "setup" && !searching ? "page" : undefined} onClick={() => go("setup")}>Settings</button>
        </div>
      </div></header>

      <nav className="of-tabs" aria-label="Sections" data-s={searching ? "setup" : section} ref={tabs}><ul>
        {nav.map((s) => (
          <li key={s.k}><a href={`#${s.k}`} data-s={s.k} aria-current={section === s.k && !searching ? "page" : undefined}
            onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(s.k); }}>
            {NAMES[s.k]}{s.n > 0 && <span className="n">{s.n}</span>}
          </a></li>
        ))}
      </ul></nav>

      <main className="of-body" data-s={searching ? "setup" : section}>
        {signedOut && <div className="of-say" role="alert"><span>You&apos;ve been signed out.</span><a className="of-link" href="/office/sign-in">Sign in again</a></div>}
        {logFailed && <div className="of-say" role="status"><span>The list of what&apos;s already been emailed didn&apos;t load, so check before sending something twice.</span></div>}

        {searching && <Search {...{ find, desk, feed, leases, data, repairs, go }} onClear={() => setFind("")} />}

        {/* Left in place behind a search, so nothing half-typed is lost. */}
        <div key={`${section}${view.turn}`} hidden={searching}>
          {section === "today" && <>
            <Day day={day} status={status} go={go} onDone={checkOff} onLater={later} onDismiss={(x) => attempt(() => desked({ do: "dismiss", id: x.failed }))} onUndo={putBack} onAdd={addTask} onMore={(k) => setMore((m) => ({ ...m, [k]: (m[k] || 0) + 5 }))}
              onWrite={(x) => { const m = letters[x.write](x.r); if (m) write(m); else go(...x.open); }}
              loading={problems.main && !main ? problems.main.message : !data ? (main?.problem || "Reading Buildium. The first time can take up to a minute.") : !leases ? "Still reading the lease renewals." : ""} />
            {desk && !connected.length && <div className="of-say"><span>Your Gmail accounts aren&apos;t connected yet, so new email doesn&apos;t show up here.</span><button className="of-link" onClick={() => go("setup")}>Connect them</button></div>}
          </>}

          {section === "email" && (!desk ? <><h2>Email</h2>{waiting("your email", "mail", null)}</>
            : !connected.length && !desk.mail.length ? <><h2>Email</h2><EmailSetup desk={desk} keep={keep} onChange={loadDesk} /></>
              : <Email {...{ desk, focus, first, go, move, pick, keep }} onSend={reply} onAct={act} />)}

          {section === "setup" && <div className="of-setup">
            <h2>Settings</h2>
            {!desk ? waiting("your settings", "mail", null) : <EmailSetup desk={desk} keep={keep} onChange={loadDesk} />}
            {install.show && <><h3 className="of-h3">This computer</h3><div className="of-panel of-off"><p>Installing it gives the dashboard its own window and a place in the Start menu.</p><Install {...install} /></div></>}
            <h3 className="of-h3">Your account</h3>
            <div className="of-panel of-off"><p>Signed in as {me.email}.</p><div className="row"><button className="of-btn" onClick={async () => { await signOut(); for (const k of Object.keys(keep)) delete keep[k]; window.location.href = "/office/sign-in"; }}>Sign out</button></div></div>
          </div>}

          {section === "messages" && <><h2>Messages and alerts</h2>{!feed ? waiting("the messages", "feed", null) : <Messages feed={feed} focus={focus} keep={keep} onChange={loadFeed} />}</>}

          {section === "renewals" && <>
            <h2>Lease renewals</h2>
            {!leases ? waiting("the leases", "main", renewals) : (
              <List label="lease renewals" rows={leases} kind="renewal" filters={RENEWALS} all="See the ones that need an offer"
                refOf={(r) => `${r.id}-${r.ends || "open"}`}
                cols={[
                  { h: "Tenant", v: (r) => r.who, sub: (r) => r.place },
                  { h: "Lease ends", nw: true, v: (r) => (r.ends ? shortDate(r.ends) : "No end date"),
                    sub: (r) => r.ends && <><Tone tone={!SOON.includes(r.group) ? "" : r.daysLeft <= 30 ? "red" : r.daysLeft <= 90 ? "amber" : ""}>{r.daysLeft < 0 ? `${plural(-r.daysLeft, "day")} ago` : until(r.daysLeft)}</Tone>{r.group === "needs" && r.offerSent && <span className="line">Offer email sent {shortDate(r.offerSent)}</span>}</> },
                  { h: "Rent", num: true, v: (r) => (r.rent ? dollars(r.rent) : "Not set") },
                  { h: "Where it stands", plain: true, hide: (k) => k === "needs", v: (r) => (r.group === "waiting" && r.offerSent ? `Offer sent ${shortDate(r.offerSent)}` : STANDS[r.group]?.[0]) },
                ]}
                details={(r) => [
                  ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
                  ["Where it stands", STANDS[r.group]?.[1]],
                  r.group === "needs" && r.offerSent && ["Check this", "Buildium says no offer is out, but the office sent an email about it on the date shown."],
                  ["If nobody signs", r.ends && (r.rollsOver ? "It goes month to month" : "It ends on that date")],
                  ["Emails sent", r.emails.map((e) => `${shortDate(e.date)}, ${{ offer: "renewal offer", followup: "follow-up", increase: "rent increase notice" }[e.kind] || "email"}${e.by ? ` from ${e.by}` : ""}`).join("\n")],
                  ["Past terms", r.history.map((h) => `${shortDate(h.from)} to ${h.to ? shortDate(h.to) : "no end date"}${h.rent ? ` at ${dollars(h.rent)}` : ""}`).join("\n")],
                ]}
                letter={letters.renewal} {...shared} />
            )}
            <p className="of-status soft">Offers go out from Buildium. The sent dates come from emails the office sent there.{pending ? ` Still looking up ${plural(pending, "email")}, so a few dates may be missing.` : ""}</p>
          </>}

          {section === "repairs" && <>
            <h2>Repairs</h2>
            {!data ? waiting("the repairs") : <>
              <List label="repairs" rows={repairs} kind="repair" all="See all open repairs"
                filters={[
                  { k: "all", label: "All open", test: () => true, empty: "No repairs are open." },
                  { k: "high", label: "High priority", test: (r) => r.urgent, empty: "No repairs are high priority right now." },
                  { k: "new", label: "New this week", test: (r) => r.age <= 7, empty: "Nothing new was reported this week." },
                  { k: "old", label: "No update in 2 weeks", test: (r) => r.idle > 14, empty: "Every open repair was updated in the last two weeks.", note: "A lot of these may already be fixed. You can email the resident to ask, then mark it finished." },
                  { k: "nobody", label: "Nobody assigned", test: (r) => !r.assigned, empty: "Somebody is assigned to every open repair.", note: "No one in the office is assigned to these in Buildium." },
                ]}
                cols={[
                  { h: "Home", v: (r) => r.place || "No address", sub: (r) => r.who },
                  { h: "Request", plain: true, v: (r) => r.title, tag: (r) => r.urgent && "High priority" },
                  { h: "Last update", nw: true, v: (r) => <Tone tone={r.idle > 45 ? "red" : r.idle > 14 ? "amber" : ""}>{ago(r.idle)}</Tone> },
                  { h: "Contractor", v: (r) => r.contractor || "None" },
                ]}
                details={(r) => [
                  ["Reported", shortDate(r.opened)],
                  ["What they wrote", r.detail || "No description"],
                  ["Reported by", r.fromOwner ? `${r.who || "An owner"} (owner)` : r.who],
                  !r.fromOwner && ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
                  ["Status", r.status],
                  ["Office", r.assigned ? "Someone is assigned" : "Nobody is assigned"],
                ]}
                letter={letters.repair} extra={(r) => <FinishRepair row={r} onFinish={finish} />} {...shared} />
              <details className="of-about"><summary>What Buildium&apos;s own page says</summary>
                <p>On Buildium&apos;s All tasks page, with to-dos counted too, there are {data.statuses.New.toLocaleString()} new, {data.statuses.InProgress.toLocaleString()} in progress, {data.statuses.Deferred.toLocaleString()} deferred, {data.statuses.Completed.toLocaleString()} completed and {data.statuses.Closed.toLocaleString()} closed. This list only has the open requests from residents and owners.</p>
              </details>
            </>}
          </>}

          {section === "contractors" && <>
            <h2>W-9s and insurance</h2>
            {data && <p className="of-intro soft">Contractors paid $2,000 or more in {data.taxYear} who are missing a W-9 or insurance.</p>}
            {!data ? waiting("the contractors") : <>
              <List label="contractors" rows={data.contractors} kind="contractor" refOf={(v) => `${v.id}-${data.taxYear}`} all="See the ones with no W-9"
                filters={[
                  { k: "w9", label: "No W-9", test: (v) => v.needsW9, empty: "Every contractor has a tax number in Buildium." },
                  { k: "insurance", label: "No current insurance", test: (v) => v.needsInsurance, empty: "Every contractor has current insurance in Buildium." },
                ]}
                cols={[
                  { h: "Contractor", v: (v) => v.name, sub: (v) => v.kind },
                  { h: `Paid in ${data.taxYear}`, num: true, v: (v) => dollars(v.paid) },
                  { h: "W-9", v: (v) => (v.needsW9 ? <Pill tone="red">Missing</Pill> : "On file") },
                  { h: "Insurance", nw: true, v: (v) => (!v.insuredUntil ? <Pill tone="amber">No date</Pill> : v.needsInsurance ? <Pill tone="red">Ended {shortDate(v.insuredUntil)}</Pill> : `Until ${shortDate(v.insuredUntil)}`) },
                ]}
                details={(v) => [["Contact", <Contact key="c" email={v.email} phone={v.phone} />]]}
                letter={letters.contractor} doneLabel={`Not needed for ${data.taxYear}`} {...shared} />
              <details className="of-about"><summary>About this list</summary>
                <p>These are the contractors marked for a 1099 in Buildium. Your accountant would know which of them really need one. They come off this list once the tax number and insurance date are in Buildium.</p>
              </details>
            </>}
          </>}

          {section === "loose" && <>
            <h2>Loose ends</h2>
            <p className="of-intro soft">Some of these are probably done and just need to be closed in Buildium.</p>
            {!data ? waiting("the to-dos") : <>
              <Chips items={[{ k: "todos", label: "To-dos", n: data.todos.length }, { k: "bills", label: "Unpaid bills", n: data.bills.length }]} active={bills ? "bills" : "todos"} pick={pick} />
              {!bills ? (
                <List key="todos" label="to-dos" rows={data.todos} empty="No to-dos are open in Buildium."
                  cols={[
                    { h: "To-do", v: (t) => t.title, sub: (t) => t.place },
                    { h: "Added", nw: true, v: (t) => shortDate(t.opened) },
                    { h: "Last update", nw: true, v: (t) => ago(t.idle) },
                  ]}
                  details={(t) => [["Notes", t.detail || "No notes"], ["Type", t.contact ? "Message from someone" : "To-do"]]} {...shared} />
              ) : (
                <List key="bills" label="unpaid bills" rows={data.bills} empty="No bills are past their due date."
                  cols={[
                    { h: "Vendor", v: (b) => b.vendor, sub: (b) => b.memo },
                    { h: "Amount", num: true, v: (b) => money(b.amount) },
                    { h: "Due", nw: true, v: (b) => shortDate(b.due), sub: (b) => ago(b.late) },
                  ]}
                  details={(b) => [["Bill number", b.number || "None"], ["For", b.memo || "No note"]]} {...shared} />
              )}
            </>}
          </>}

          {section === "owners" && <>
            <h2>Owner check-ins</h2>
            <p className="of-intro soft">One email to every owner each quarter, in January, April, July and October. {checkin ? `This is the one for ${checkin.name}.` : ""}</p>
            {!data || !checkin ? waiting("the owners", problems.checkin ? "checkin" : "main") : (
              <Owners owners={data.owners} {...{ checkin, me, gmail, sample, keep, first, focus, pick }} log={history} onWrite={write} onChange={setCheckin} run={batch} onSendAll={sendAll} />
            )}
          </>}
        </div>
      </main>

      {(say || leaving.length > 0) && <div className="of-toast" role="status">
        <div>
          {leaving.map((x) => <p key={x.id}>Going to {x.to} in about a minute. <button className="of-link" onClick={x.undo}>Undo</button></p>)}
          {say && <p>{say.text} {say.undo && <button className="of-link" onClick={() => { setSay(null); say.undo(); }}>Undo</button>}</p>}
        </div>
        <button className="of-link" onClick={() => { setSay(null); setLeaving([]); }}>Close</button>
      </div>}
      {mail && <Compose key={`${mail.kind}${mail.refId}`} mail={mail} me={me} keep={keep} onClose={() => setMail(null)} onSent={sent} />}
    </div>
  );
}
