"use client";
// The office dashboard. It opens on the daily to-do list; every other section is
// a whole list behind one part of it. Nothing is sent and nothing changes in
// Buildium until somebody here presses the button for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut } from "@/lib/auth/client";
import { buildDay } from "@/lib/office/day";
import { contractorPaperwork, money, renewalFollowUp, renewalOffer, repairCheck } from "@/lib/office/letters";
import Day from "./Day";
import { Email, EmailSetup } from "./Email";
import Install from "./Install";
import Messages from "./Messages";
import Owners from "./Owners";
import { Compose, Contact, FinishRepair, List, Pill, ago, call, clock, dollars, plural, shortDate, until } from "./parts";

const RENEWALS = [
  { k: "needs", label: "Needs an offer", note: "These leases end within 120 days and Buildium says no offer has gone out." },
  { k: "waiting", label: "Waiting", note: "The offer is out and the tenant hasn't finished answering." },
  { k: "review", label: "Needs review", note: "Buildium is waiting for someone in the office to look at these." },
  { k: "accepted", label: "Accepted", note: "The tenant said yes, but the lease still has its old end date." },
  { k: "declined", label: "Declined", note: "The offer was turned down." },
  { k: "check", label: "Check status", note: "Buildium still shows an open offer, but the lease already runs well past the renewal window. Most were probably renewed and the status was never updated." },
  { k: "renewed", label: "Renewed", note: "Renewed in the last six months." },
  { k: "later", label: "Not due yet", note: "Nothing to do on these yet. Leases with no end date are here too." },
];
const SECTIONS = ["today", "email", "messages", "renewals", "repairs", "contractors", "loose", "owners", "setup"];
const SOON = ["needs", "waiting", "review", "accepted", "declined"]; // renewals where the end date still matters
const TWO_MINUTES = 2 * 60 * 1000;

// The section lives in the address, so Back works and a page can be bookmarked.
const fromHash = () => {
  const [section, first, focus] = decodeURIComponent(window.location.hash.slice(1)).split("/");
  return { section: SECTIONS.includes(section) ? section : "today", first: first || null, focus: focus || null };
};

export default function Office({ me }) {
  const [view, setView] = useState({ section: "today", first: null, focus: null });
  const [main, setMain] = useState(null);
  const [renewals, setRenewals] = useState(null);
  const [log, setLog] = useState([]);
  const [logFailed, setLogFailed] = useState(false);
  const [marks, setMarks] = useState([]);
  const [desk, setDesk] = useState(null);
  const [feed, setFeed] = useState(null);
  const [checkin, setCheckin] = useState(null);
  const [problems, setProblems] = useState({});
  const [busy, setBusy] = useState("");
  const [mail, setMail] = useState(null);
  const [say, setSay] = useState(null);
  const [more, setMore] = useState({});
  const running = useRef(false);

  const problem = (k, e) => setProblems((p) => ({ ...p, [k]: e }));
  const clear = (k) => setProblems(({ [k]: _, ...rest }) => rest);
  const loadDesk = useCallback(() => call("/api/office/mail").then((d) => { setDesk(d); clear("mail"); }).catch((e) => problem("mail", e)), []);
  const loadFeed = useCallback(() => call("/api/office/alerts").then((d) => { setFeed(d); clear("feed"); }).catch((e) => problem("feed", e)), []);

  // Buildium, asked now. Main first; the sent dates on renewals can take a few
  // rounds the first time, so it carries on until nothing more comes.
  const check = useCallback(async (parts) => {
    if (running.current) return;
    running.current = true; setBusy("Checking Buildium");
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
    running.current = false; setBusy("");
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
    const read = () => { setView(fromHash()); window.scrollTo(0, 0); };
    read(); window.addEventListener("hashchange", read);
    load(); loadDesk(); loadFeed();
    call("/api/office/checkin").then(setCheckin).catch((e) => problem("checkin", e));
    return () => window.removeEventListener("hashchange", read);
  }, [load, loadDesk, loadFeed]);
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
  const go = useCallback((to, filter, id) => {
    const hash = [to, filter || "", id || ""].join("/").replace(/\/+$/, "");
    if (window.location.hash === `#${hash}`) setView({ section: to, first: filter || null, focus: null });
    else window.location.hash = hash;
    setSay(null);
  }, []);
  const tell = (text, undo) => setSay({ text, undo });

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
  })), [renewals]);
  // One finished here since Buildium was last checked is off the list already.
  const repairs = useMemo(() => {
    const closed = new Set(marks.filter((m) => m.key.startsWith("closed:") && m.at > (main?.at || "")).map((m) => m.key.slice(7)));
    return (data?.repairs || []).filter((r) => !closed.has(String(r.id)));
  }, [data, main?.at, marks]);
  const connected = (desk?.boxes || []).filter((b) => b.state !== "off");
  const gmail = connected.some((b) => b.state === "on" && b.business === "Stephen Fleming Realty");
  const sample = /@fleming\.test$/.test(me.email);
  const checkinNow = checkin && data ? { ...checkin, left: data.owners.filter((o) => o.email && !history.mailed.has(`owner:${checkin.key}-${o.id}`)).length } : null;

  const attempt = async (fn) => { try { await fn(); return true; } catch (e) { tell(e.message); return false; } };
  const desked = async (body) => { const r = await call("/api/office/mail", body); await loadDesk(); return r; };
  const undo = (outbox) => () => attempt(async () => { await desked({ do: "undo", id: outbox }); tell("It didn't go out."); });

  const notices = [
    ...(main?.problem ? [{ fixed: true, title: "Buildium didn't answer at the last check", sub: `Repairs, renewals and paperwork below are from ${main.at ? clock(main.at) : "an earlier check"}. Press Refresh to try again` }] : []),
    ...(desk?.boxes || []).filter((b) => b.state === "quiet").map((b) => ({ fixed: true, title: `${b.address} stopped checking in`, sub: `New email there isn't reaching this list. The last check was ${clock(b.seen)}`, open: ["setup"], act: "Fix it" })),
    ...(desk?.claude.problem ? [{ fixed: true, title: "Replies aren't being written", sub: desk.claude.problem, open: ["setup"] }] : []),
    ...(desk?.failed || []).map((f) => ({ fixed: true, title: `An email to ${f.to} didn't send`, sub: `"${f.subject}". ${f.problem}`, failed: f.id })),
    ...(desk?.late || []).map((o) => ({ fixed: true, title: `Your email to ${o.to} hasn't gone out yet`, sub: `"${o.subject}". ${o.from} hasn't picked it up. If this stays here, open Email setup`, open: ["setup"], act: "Email setup", ...(o.queued ? { takeBack: undo(o.id) } : {}) })),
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
    if (item.key.startsWith("task:")) await desked({ do: "task", id: id(item.key), done: true });
    else if (item.key.startsWith("mail:")) await desked({ do: "handled", id: id(item.key) });
    else await mark(item.key, "done", { title: item.title });
  });
  const later = (item, day) => attempt(() => mark(item.key, "later", { until: day, title: item.title }));
  const putBack = (x) => attempt(async () => {
    if (x.later) await mark(x.key, "clear");
    else if (x.key.startsWith("task:")) await desked({ do: "task", id: id(x.key), done: false });
    else if (x.key.startsWith("mail:")) await desked({ do: "reopen", id: id(x.key) });
    else await mark(x.key, "clear");
  });
  const addTask = (title, due) => attempt(() => desked({ do: "addTask", title, due }));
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
  const sent = async (m, to, r) => {
    setMail(null); noted(m, r);
    if (r.already) { tell(`That same email already went to ${to} today, so it wasn't sent again.`); await loadDesk(); }
    else if (r.outbox) { tell(`Going to ${to} from ${r.from} in about a minute.`, undo(r.outbox)); await loadDesk(); }
    else tell(r.sample ? "This is a sample sign-in, so nothing was really sent." : `Sent to ${to}.${r.logged === false ? " It couldn't be noted on the list, so the date won't show here later." : ""}`);
  };
  const reply = async (m, { text, all, checked }) => {
    const r = await call("/api/office/mail", { do: "send", id: m.id, text, all, checked });
    tell(r.sample ? "This is a sample sign-in, so nothing was really sent." : `Going to ${m.from_name || m.from_email} in about a minute.`, r.outbox && undo(r.outbox));
    await loadDesk();
  };
  const act = async (what, m) => { await desked({ do: what, id: m.id }); if (what === "handled") tell("Marked as not needing a reply.", () => putBack({ key: `mail:${m.id}` })); };

  const paperwork = (data?.contractors || []).filter((v) => !history.done.has(`contractor:${v.id}-${data.taxYear}`));
  const nav = [
    { k: "today", label: "To-do", n: day.count },
    { k: "email", label: "Email", n: desk && desk.mail.filter((m) => ["waiting", "ready"].includes(m.status)).length },
    { k: "messages", label: "Messages and alerts", n: feed && feed.chats.filter((c) => c.waiting).length },
    { k: "renewals", label: "Lease renewals", n: leases && leases.filter((r) => r.group === "needs").length },
    { k: "repairs", label: "Repairs", n: data && repairs.length },
    { k: "contractors", label: "W-9s and insurance", n: data && paperwork.length },
    { k: "loose", label: "Loose ends", n: data && data.todos.length + data.bills.length },
    { k: "owners", label: "Owner check-ins", n: checkinNow?.due ? checkinNow.left : null },
    { k: "setup", label: "Email setup" },
  ];
  const from = connected.find((b) => b.state === "on" && b.address === me.email.toLowerCase())?.address || connected.find((b) => b.state === "on" && b.business === "Stephen Fleming Realty")?.address;
  const shared = { log: history, onWrite: (m) => setMail({ ...m, from: sample ? null : from }), onDone: offList, first, focus };
  const signedOut = Object.values(problems).some((p) => p?.signedOut);
  const pending = renewals?.data?.pending;
  const waiting = (what, k = "main", part = main) => <p className="of-empty of-panel" role="status">{problems[k]?.message || part?.problem || `Reading ${what}. The first time can take up to a minute.`}</p>;
  const status = [
    main?.at && `Buildium was checked at ${clock(main.at)}.`,
    desk && (connected.length ? `Email was checked at ${sample ? clock(new Date().toISOString()) : clock(connected.map((b) => b.seen).sort().at(-1))}.` : "Email isn't connected yet."),
  ].filter(Boolean).join(" ");

  return (
    <div className="of">
      <header className="of-top">
        <img src="/logo.png" alt="" />
        <div className="who"><h1>Office dashboard</h1><span>Stephen Fleming Realty</span></div>
        <div className="tools">
          <span className="soft when" aria-live="polite">{busy}</span>
          <button className="of-link" disabled={Boolean(busy)} onClick={() => { loadDesk(); loadFeed(); check(["main", "renewals"]); }}>Refresh</button>
          <Install />
          <button className="of-link" onClick={async () => { await signOut(); window.location.href = "/office/sign-in"; }}>Sign out</button>
        </div>
      </header>

      <div className="of-body">
        <nav className="of-nav" aria-label="Sections">
          {nav.map((s) => (
            <button key={s.k} data-s={s.k} aria-current={section === s.k ? "page" : undefined} onClick={() => go(s.k)}>
              <span>{s.label}</span>{s.n > 0 && <span className="n">{s.n}</span>}
            </button>
          ))}
        </nav>
        <label className="of-pick" data-s={section}>Show
          <select value={section} onChange={(e) => go(e.target.value)}>
            {nav.map((s) => <option key={s.k} value={s.k}>{s.label}{s.n > 0 ? ` (${s.n})` : ""}</option>)}
          </select>
        </label>

        <main data-s={section}>
          {signedOut && <div className="of-say" role="alert"><span>You&apos;ve been signed out.</span><a className="of-link" href="/office/sign-in">Sign in again</a></div>}
          {say && <div className="of-say float" role="status"><span>{say.text}</span><span>{say.undo && <button className="of-link" onClick={say.undo}>Undo</button>}<button className="of-link" onClick={() => setSay(null)}>OK</button></span></div>}
          {logFailed && <div className="of-say" role="status"><span>The list of what&apos;s already been emailed didn&apos;t load, so check before sending something twice.</span></div>}

          {section === "today" && <>
            <Day day={day} status={status} go={go} onDone={checkOff} onLater={later} onDismiss={(x) => attempt(() => desked({ do: "dismiss", id: x.failed }))} onUndo={putBack} onAdd={addTask} onMore={(k) => setMore((m) => ({ ...m, [k]: (m[k] || 0) + 5 }))}
              loading={problems.main && !main ? problems.main.message : !data ? (main?.problem || "Reading Buildium. The first time can take up to a minute.") : !leases ? "Still reading the lease renewals." : ""} />
            {desk && !connected.length && <div className="of-say"><span>Your Gmail accounts aren&apos;t connected yet, so new email doesn&apos;t show up here.</span><button className="of-link" onClick={() => go("setup")}>Connect them</button></div>}
          </>}

          {section === "email" && <>
            <h2>Email</h2>
            <p className="of-intro soft">New email is checked every 5 minutes. Read the reply, change what you want and press Send. It goes out from the account the email came to.</p>
            {!desk ? waiting("your email", "mail", null) : !connected.length && !desk.mail.length ? <EmailSetup desk={desk} onChange={loadDesk} /> : <Email desk={desk} focus={focus} go={go} onSend={reply} onAct={act} />}
          </>}
          {section === "setup" && <><h2>Email setup</h2>{!desk ? waiting("your settings", "mail", null) : <EmailSetup desk={desk} onChange={loadDesk} />}</>}

          {section === "messages" && <><h2>Messages and alerts</h2><p className="of-intro soft">What residents, owners and contractors sent in the app, and what&apos;s happened in it.</p>{!feed ? waiting("the messages", "feed", null) : <Messages feed={feed} focus={focus} onChange={loadFeed} />}</>}

          {section === "renewals" && <>
            <h2>Lease renewals</h2>
            <p className="of-intro soft">Offers go out from Buildium. The sent dates come from emails the office sent there.{pending ? ` Still looking up ${plural(pending, "email")}, so a few dates may be missing.` : ""}</p>
            {!leases ? waiting("the leases", "main", renewals) : (
              <List key="renewals" label="lease renewals" rows={leases} kind="renewal"
                refOf={(r) => `${r.id}-${r.ends || "open"}`}
                filters={RENEWALS.map((g) => ({ ...g, test: (r) => r.group === g.k })).filter((g) => leases.some(g.test) || g.k === "needs")}
                cols={[
                  { h: "Tenant", v: (r) => r.who },
                  { h: "Home", v: (r) => r.place },
                  { h: "Lease ends", nw: true, v: (r) => (r.ends ? <>{shortDate(r.ends)}<small><Pill tone={!SOON.includes(r.group) ? "" : r.daysLeft <= 30 ? "red" : r.daysLeft <= 90 ? "amber" : ""}>{r.daysLeft < 0 ? `${plural(-r.daysLeft, "day")} ago` : until(r.daysLeft)}</Pill></small></> : "No end date") },
                  { h: "Rent", v: (r) => (r.rent ? dollars(r.rent) : "Not set") },
                  { h: "Offer sent", v: (r) => (r.offerSent ? <Pill tone="green">{shortDate(r.offerSent)}</Pill> : <Pill>{pending ? "Checking" : "None found"}</Pill>) },
                ]}
                details={(r) => [
                  ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
                  ["Status", RENEWALS.find((g) => g.k === r.group)?.label],
                  r.group === "needs" && r.offerSent && ["Check this", "Buildium says no offer is out, but the office sent an email about it on the date shown."],
                  ["If nobody signs", r.ends && (r.rollsOver ? "It goes month to month" : "It ends on that date")],
                  ["Emails sent", r.emails.map((e) => `${shortDate(e.date)}, ${{ offer: "renewal offer", followup: "follow-up", increase: "rent increase notice" }[e.kind] || "email"}${e.by ? ` from ${e.by}` : ""}`).join("\n")],
                  ["Past terms", r.history.map((h) => `${shortDate(h.from)} to ${h.to ? shortDate(h.to) : "no end date"}${h.rent ? ` at ${dollars(h.rent)}` : ""}`).join("\n")],
                ]}
                letter={(r) => {
                  if (r.group === "needs" && r.ends) return { ...renewalOffer(r, me), to: r.email, label: "Write offer", heading: "Renewal offer" };
                  if (r.group === "waiting" && r.ends) return { ...renewalFollowUp(r, me), to: r.email, label: "Follow up", heading: "Follow-up" };
                  return null;
                }}
                {...shared} />
            )}
          </>}

          {section === "repairs" && <>
            <h2>Repairs</h2>
            {data && <p className="of-intro soft">
              Every open request from residents and owners. On Buildium&apos;s All tasks page, with to-dos counted too, there are {data.statuses.New.toLocaleString()} new, {data.statuses.InProgress.toLocaleString()} in progress, {data.statuses.Deferred.toLocaleString()} deferred, {data.statuses.Completed.toLocaleString()} completed and {data.statuses.Closed.toLocaleString()} closed.
            </p>}
            {!data ? waiting("the repairs") : (
              <List key="repairs" label="repairs" rows={repairs} kind="repair"
                filters={[
                  { k: "old", label: "No update in 2 weeks", test: (r) => r.idle > 14, note: "A lot of these may already be fixed. You can email the resident to ask, then mark it finished." },
                  { k: "new", label: "New this week", test: (r) => r.age <= 7 },
                  { k: "high", label: "High priority", test: (r) => r.urgent },
                  { k: "nobody", label: "Nobody assigned", test: (r) => !r.assigned, note: "No one in the office is assigned to these in Buildium." },
                  { k: "all", label: "All open", test: () => true },
                ]}
                cols={[
                  { h: "Request", v: (r) => r.title, tag: (r) => r.urgent && "High priority" },
                  { h: "Home", v: (r) => <>{r.place}{r.who && <small>{r.who}</small>}</> },
                  { h: "Reported", nw: true, v: (r) => <>{shortDate(r.opened)}</> },
                  { h: "Last update", v: (r) => <Pill tone={r.idle > 45 ? "red" : r.idle > 14 ? "amber" : "green"}>{ago(r.idle)}</Pill> },
                  { h: "Contractor", v: (r) => r.contractor || <Pill>None</Pill> },
                ]}
                details={(r) => [
                  ["What they wrote", r.detail || "No description"],
                  ["Reported by", r.fromOwner ? `${r.who || "An owner"} (owner)` : r.who],
                  !r.fromOwner && ["Contact", <Contact key="c" email={r.email} phone={r.phone} />],
                  ["Status", r.status],
                  ["Office", r.assigned ? "Someone is assigned" : "Nobody is assigned"],
                ]}
                letter={(r) => ({ ...repairCheck(r, me), to: r.email, label: "Ask if it's fixed" })}
                extra={(r) => <FinishRepair row={r} onFinish={finish} />}
                {...shared} />
            )}
          </>}

          {section === "contractors" && <>
            <h2>W-9s and insurance</h2>
            {data && <p className="of-intro soft">Contractors you paid $2,000 or more in {data.taxYear} who are marked for a 1099 in Buildium. Your accountant would know which of them really need one. They come off this list once the tax number and insurance date are in Buildium.</p>}
            {!data ? waiting("the contractors") : (
              <List key="contractors" label="contractors" rows={data.contractors} kind="contractor" refOf={(v) => `${v.id}-${data.taxYear}`}
                filters={[
                  { k: "w9", label: "No tax number", test: (v) => v.needsW9 },
                  { k: "insurance", label: "No current insurance", test: (v) => v.needsInsurance },
                ]}
                cols={[
                  { h: "Contractor", v: (v) => v.name },
                  { h: "Type", v: (v) => v.kind || "Not set" },
                  { h: `Paid in ${data.taxYear}`, v: (v) => dollars(v.paid) },
                  { h: "Tax number", v: (v) => (v.needsW9 ? <Pill tone="red">Missing</Pill> : <Pill tone="green">On file</Pill>) },
                  { h: "Insurance", v: (v) => (!v.insuredUntil ? <Pill tone="amber">No date</Pill> : v.needsInsurance ? <Pill tone="red">Ended {shortDate(v.insuredUntil)}</Pill> : <Pill tone="green">Until {shortDate(v.insuredUntil)}</Pill>) },
                ]}
                details={(v) => [["Contact", <Contact key="c" email={v.email} phone={v.phone} />]]}
                letter={(v) => ({ ...contractorPaperwork(v, me, data.taxYear), to: v.email, label: v.needsW9 ? "Ask for W-9" : "Ask for insurance" })}
                doneLabel={`Not needed for ${data.taxYear}`}
                {...shared} />
            )}
          </>}

          {section === "loose" && <>
            <h2>Loose ends</h2>
            <p className="of-intro soft">Open to-dos and old unpaid bills in Buildium. Some of these are probably done and just need to be closed there.</p>
            {!data ? waiting("the to-dos") : <>
              <h3 className="of-h3">To-dos</h3>
              <List key="todos" label="to-dos" rows={data.todos}
                filters={[
                  { k: "old", label: "No update in 30 days", test: (t) => t.idle > 30 },
                  { k: "all", label: "All open to-dos", test: () => true },
                ]}
                cols={[
                  { h: "To-do", v: (t) => t.title },
                  { h: "Home", v: (t) => t.place || "None" },
                  { h: "Added", nw: true, v: (t) => shortDate(t.opened) },
                  { h: "Last update", v: (t) => <Pill tone={t.idle > 90 ? "red" : t.idle > 30 ? "amber" : "green"}>{ago(t.idle)}</Pill> },
                ]}
                details={(t) => [["Notes", t.detail || "No notes"], ["Type", t.contact ? "Message from someone" : "To-do"]]}
                {...shared} />
              <h3 className="of-h3">Unpaid bills past their due date</h3>
              <List key="bills" label="unpaid bills" rows={data.bills}
                filters={[
                  { k: "year", label: "Over a year", test: (b) => b.late > 365 },
                  { k: "all", label: "All past due", test: () => true },
                ]}
                cols={[
                  { h: "Vendor", v: (b) => b.vendor },
                  { h: "For", v: (b) => b.memo || "No note" },
                  { h: "Amount", v: (b) => money(b.amount) },
                  { h: "Due", nw: true, v: (b) => <>{shortDate(b.due)}<small><Pill tone={b.late > 365 ? "red" : "amber"}>{ago(b.late)}</Pill></small></> },
                ]}
                details={(b) => [["Bill number", b.number || "None"], ["For", b.memo || "No note"]]}
                {...shared} />
            </>}
          </>}

          {section === "owners" && <>
            <h2>Owner check-ins</h2>
            <p className="of-intro soft">One email to every owner each quarter, in January, April, July and October. {checkin ? `This is the one for ${checkin.name}.` : ""}</p>
            {!data || !checkin ? waiting("the owners", problems.checkin ? "checkin" : "main") : (
              <Owners owners={data.owners} checkin={checkin} me={me} gmail={gmail} sample={sample} log={history} onWrite={shared.onWrite} onChange={setCheckin}
                onSent={(m, r) => { noted(m, r); if (r.outbox) setDesk((d) => ({ ...d, queued: [{ action: "email", kind: "owner", ref: m.refId, at: new Date().toISOString() }, ...d.queued] })); }} />
            )}
          </>}
        </main>
      </div>
      {mail && <Compose key={`${mail.kind}${mail.refId}`} mail={mail} me={me} onClose={() => setMail(null)} onSent={sent} />}
    </div>
  );
}
