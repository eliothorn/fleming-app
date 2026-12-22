"use client";
// The office dashboard: what needs doing, straight from Buildium, with an email
// ready to go beside each line. Nothing is sent and nothing changes in Buildium
// until somebody here presses the button for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut } from "@/lib/auth/client";
import {
  BLANK, contractorPaperwork, depositLetter, longDate, money, ownerUpdate, payOnline,
  renewalFollowUp, renewalOffer, repairCheck, welcome,
} from "@/lib/office/letters";

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const shortDate = (d) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const ago = (n) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${plural(n, "day")} ago`);
const until = (n) => (n < 0 ? `${plural(-n, "day")} late` : n === 0 ? "today" : `in ${plural(n, "day")}`);
const dollars = (n) => money(n).replace(/\.00$/, "");
const PAID_BY = { Check: "check", MoneyOrder: "money order", CashierCheck: "cashier's check", Cash: "cash payment", DirectDeposit: "bank deposit" };
const paidBy = (how) => Object.entries(how).map(([k, n]) => plural(n, PAID_BY[k] || "other payment")).join(", ");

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

const Contact = ({ email, phone }) => (
  <>
    {email && <a href={`mailto:${email}`}>{email}</a>}
    {email && phone && ", "}
    {phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}
    {!email && !phone && "No email or phone in Buildium"}
  </>
);

// One list: buttons to narrow it, a search box, and rows that open.
function List({ rows, label, cols, filters, first, details, letter, letterLabel = "Write email", kind, refOf = (r) => r.id, doneLabel, extra, log, onWrite, onDone, empty = "Nothing here right now." }) {
  const [filter, setFilter] = useState(first || filters?.[0]?.k);
  const [find, setFind] = useState("");
  const [open, setOpen] = useState(null);
  const [limit, setLimit] = useState(25);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { if (first) setFilter(first); }, [first]);

  const isDone = (r) => Boolean(kind && log.done.has(`${kind}:${refOf(r)}`));
  const left = rows.filter((r) => !isDone(r));
  const finished = rows.filter(isDone);
  const active = filters?.find((f) => f.k === filter) || filters?.[0];
  const words = find.trim().toLowerCase();
  const pool = showDone ? finished : left;
  const shown = words
    ? pool.filter((r) => [r.who, r.name, r.title, r.place, r.vendor, r.memo, ...(r.properties || [])].join(" ").toLowerCase().includes(words))
    : showDone || !active ? pool : pool.filter(active.test);

  return (
    <>
      <div className="of-bar">
        {filters?.map((f) => (
          <button key={f.k} className="of-chip" aria-pressed={!showDone && !words && active.k === f.k}
            onClick={() => { setFilter(f.k); setFind(""); setShowDone(false); setLimit(25); setOpen(null); }}>
            {f.label} {left.filter(f.test).length}
          </button>
        ))}
        <input type="search" placeholder="Search" aria-label={`Search ${label}`} value={find} onChange={(e) => { setFind(e.target.value); setLimit(25); }} />
      </div>
      {!words && !showDone && active?.note && <p className="of-intro soft">{active.note}</p>}
      <div className="of-panel">
        {shown.length === 0 ? <p className="of-empty">{words ? "Nothing matches that search." : empty}</p> : (
          <table aria-label={label}>
            <thead><tr>{cols.map((c) => <th key={c.h} scope="col">{c.h}</th>)}{letter && <th scope="col" className="act">Email</th>}</tr></thead>
            {shown.slice(0, limit).map((r) => {
              const mailed = kind && log.mailed.get(`${kind}:${refOf(r)}`);
              const mail = letter?.(r);
              return (
                <tbody key={r.id}>
                  <tr>
                    {cols.map((c, i) => (
                      <td key={c.h} data-h={i ? c.h : ""}>
                        {i ? c.v(r) : (
                          <>
                            <button className="of-name" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{c.v(r)}</button>
                            {c.tag?.(r) && <span className="of-tag">{c.tag(r)}</span>}
                          </>
                        )}
                      </td>
                    ))}
                    {letter && (
                      <td className="act" data-h="">
                        {mail && <button className="of-btn" onClick={() => onWrite({ ...mail, kind, refId: refOf(r), title: r.who || r.name || r.title })}>{mail.label || letterLabel}</button>}
                        {mailed && <small>Emailed {shortDate(mailed.at)}</small>}
                      </td>
                    )}
                  </tr>
                  {open === r.id && (
                    <tr className="of-more"><td colSpan={cols.length + (letter ? 1 : 0)}>
                      <dl>
                        {details(r).filter((d) => d && d[1] != null && d[1] !== "" && d[1] !== false).map(([k, v]) => (
                          <Pair key={k} k={k} v={v} />
                        ))}
                        {mailed && <Pair k="Emailed" v={`${shortDate(mailed.at)}${mailed.by ? ` by ${mailed.by}` : ""}`} />}
                      </dl>
                      {(doneLabel || extra) && (
                        <div className="row">
                          {extra?.(r)}
                          {doneLabel && <button className="of-btn" onClick={() => onDone(kind, refOf(r), !isDone(r))}>{isDone(r) ? "Put it back on the list" : doneLabel}</button>}
                        </div>
                      )}
                    </td></tr>
                  )}
                </tbody>
              );
            })}
          </table>
        )}
        {(shown.length > limit || finished.length > 0) && (
          <div className="of-foot">
            {shown.length > limit && <button className="of-link" onClick={() => setLimit(limit + 50)}>Show more ({shown.length - limit} left)</button>}
            {finished.length > 0 && <button className="of-link" onClick={() => { setShowDone(!showDone); setFind(""); }}>{showDone ? "Back to the list" : `Show the ${finished.length} taken off`}</button>}
          </div>
        )}
      </div>
    </>
  );
}
const Pair = ({ k, v }) => <><dt>{k}</dt><dd>{v}</dd></>;

// Marking a repair finished is the one button here that changes Buildium, so it
// asks first.
function FinishRepair({ row, onFinish }) {
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const go = async () => {
    setStep("busy"); setError("");
    const problem = await onFinish(row);
    if (problem) { setError(problem); setStep(""); }
  };
  if (!step) return <><button className="of-btn" onClick={() => setStep("ask")}>Mark finished</button>{error && <span className="late" role="alert">{error}</span>}</>;
  return (
    <>
      <span>Mark this completed in Buildium? If the resident uses the app, they get a notification.</span>
      <button className="of-btn main" disabled={step === "busy"} onClick={go}>{step === "busy" ? "Saving" : "Yes, it's finished"}</button>
      <button className="of-btn" disabled={step === "busy"} onClick={() => setStep("")}>Cancel</button>
    </>
  );
}

function Compose({ mail, me, onClose, onSent }) {
  const box = useRef(null);
  const [to, setTo] = useState(mail.to || "");
  const [subject, setSubject] = useState(mail.subject);
  const [text, setText] = useState(mail.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blanks = `${subject}${text}`.includes(BLANK);
  useEffect(() => { box.current?.showModal(); }, []);

  const send = async (e) => {
    e.preventDefault();
    if (busy || blanks) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/office/email", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: mail.kind, ref: mail.refId, to, subject, text }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error || "It didn't send. Try again."); setBusy(false); return; }
      onSent(mail, to, j);
    } catch {
      setError("The connection dropped, so check your inbox for a copy before sending it again."); setBusy(false);
    }
  };
  return (
    <>
      <dialog ref={box} className="of-mail" aria-labelledby="of-mail-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
        <form onSubmit={send}>
          <h2 id="of-mail-title">{mail.heading || "Email"} to {mail.title}</h2>
          <label>To<input type="email" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="No email in Buildium, type one here" /></label>
          <label>Subject<input required maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label>Message<textarea required value={text} onChange={(e) => setText(e.target.value)} /></label>
          <p className={blanks ? "late" : "soft"}>{blanks ? `Fill in each ${BLANK} before sending.` : `Replies go to ${me.email}, and you'll get a copy.`}</p>
          {error && <p className="late" role="alert">{error}</p>}
          <div className="row">
            <button className="of-btn main" disabled={busy || blanks}>{busy ? "Sending" : "Send"}</button>
            {mail.print && <button type="button" className="of-btn" disabled={blanks} onClick={() => window.print()}>Print</button>}
            <button type="button" className="of-btn" disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </form>
      </dialog>
      {mail.print && <div className="of-print"><b>Stephen Fleming Realty</b>{`${longDate(new Date().toISOString())}\n\n${mail.address?.length ? `${mail.title}\n${mail.address.join("\n")}\n\n` : ""}${text}`}</div>}
    </>
  );
}

const read = async (url) => {
  const res = await fetch(url, { cache: "no-store" });
  const j = await res.json().catch(() => ({}));
  if (res.ok) return j;
  const e = new Error(j.error || "Couldn't load this. Try again in a minute.");
  e.signedOut = res.status === 401;
  throw e;
};
const TEN_MINUTES = 10 * 60 * 1000;

export default function Office({ me }) {
  const [section, setSection] = useState("today");
  const [first, setFirst] = useState(null);
  const [data, setData] = useState(null);
  const [rent, setRent] = useState(null);
  const [renewals, setRenewals] = useState(null);
  const [dates, setDates] = useState({ pending: 0, total: 0, loading: true });
  const [problems, setProblems] = useState({});
  const [busy, setBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [closed, setClosed] = useState(() => new Set());
  const [mail, setMail] = useState(null);
  const [say, setSay] = useState("");
  const run = useRef(0);

  const load = useCallback(async (fresh) => {
    const mine = ++run.current;
    const still = () => run.current === mine;
    const q = fresh ? "&fresh=1" : "";
    setBusy(true); setProblems({});
    const fail = (k) => (e) => still() && setProblems((p) => ({ ...p, [k]: e }));

    const lists = read(`/api/office?part=main${q}`).then((j) => { if (still()) { setData(j); setLoadedAt(Date.now()); } }).catch(fail("main"));
    // Leases show at once. When each offer went out takes longer the first
    // time, so it is asked for until there is nothing left or it gets stuck.
    const leases = read("/api/buildium/renewals?quick=1").then(async (j) => {
      if (!still()) return;
      setRenewals((had) => (had?.dated ? had : { rows: j.renewals }));
      let last = Infinity;
      for (;;) {
        const next = await read("/api/buildium/renewals");
        if (!still()) return;
        setRenewals({ rows: next.renewals, dated: true });
        const moving = next.pending > 0 && next.pending < last;
        setDates({ pending: next.pending, total: next.total, loading: moving });
        if (!moving) return;
        last = next.pending;
      }
    }).catch((e) => { fail("renewals")(e); if (still()) setDates((d) => ({ ...d, loading: false })); });

    await Promise.allSettled([lists, leases]);
    if (!still()) return;
    await read(`/api/office?part=rent${q}`).then((j) => still() && setRent(j)).catch(fail("rent"));
    if (still()) setBusy(false);
  }, []);

  useEffect(() => { load(false); }, [load]);
  // Left open all day, it catches up when somebody comes back to it.
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible" && !busy && loadedAt && Date.now() - loadedAt > TEN_MINUTES) load(true); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [busy, loadedAt, load]);

  const log = useMemo(() => {
    const mailed = new Map(); const done = new Set();
    for (const e of data?.log || []) {
      const key = `${e.kind}:${e.ref}`;
      if (e.action === "done") done.add(key); else if (!mailed.has(key)) mailed.set(key, e);
    }
    return { mailed, done };
  }, [data?.log]);
  const addToLog = (entry) => setData((d) => ({ ...d, log: [{ at: new Date().toISOString(), by: me.name || me.email, ...entry }, ...d.log] }));

  const leases = useMemo(() => (renewals?.rows || []).map((r) => ({
    ...r, who: r.tenants.map((t) => t.name).join(" and ") || "Tenant",
    first: r.tenants.map((t) => t.name.split(" ")[0]).filter(Boolean).join(" and "),
    place: [r.property, r.unit && !r.property.endsWith(r.unit) ? `Unit ${r.unit}` : ""].filter(Boolean).join(", "),
    email: r.tenants.find((t) => t.email)?.email || "", phone: r.tenants.find((t) => t.phone)?.phone || "",
  })), [renewals]);
  const repairs = useMemo(() => (data?.repairs || []).filter((r) => !closed.has(r.id)), [data, closed]);

  const go = (to, filter = null) => { setSection(to); setFirst(filter); setSay(""); window.scrollTo(0, 0); };
  const markDone = async (kind, ref, done) => {
    const res = await fetch("/api/office/log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ref, done }) }).catch(() => null);
    if (!res?.ok) { setSay("That didn't save. Try again."); return; }
    setSay("");
    if (done) addToLog({ action: "done", kind, ref: String(ref) });
    else setData((d) => ({ ...d, log: d.log.filter((e) => !(e.action === "done" && e.kind === kind && e.ref === String(ref))) }));
  };
  const finish = async (row) => {
    const res = await fetch(`/api/buildium/orders/${/^\d+$/.test(row.id) ? `WO-${row.id}` : row.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }),
    }).catch(() => null);
    const j = await res?.json().catch(() => ({}));
    if (!res?.ok) return j?.error || "That didn't save. Check it in Buildium.";
    if (j.order?.dryRun) return "Changes to Buildium are switched off, so nothing was saved.";
    setClosed((s) => new Set(s).add(row.id));
    setSay(`"${row.title}" is marked completed.`);
    return "";
  };
  const sent = (m, to, result) => {
    addToLog({ action: "email", kind: m.kind, ref: String(m.refId) });
    setMail(null);
    setSay(result.sample ? "This is a sample sign-in, so nothing was really sent."
      : `Sent to ${to}.${result.logged === false ? " It couldn't be noted on the list, so the date won't show here later." : ""}`);
  };

  const lettersDue = (data?.moveOuts || []).filter((m) => m.gone && !m.othersStay && !log.done.has(`moveout:${m.id}`) && !log.mailed.has(`moveout:${m.id}`));
  const paperwork = (data?.contractors || []).filter((v) => !log.done.has(`contractor:${v.id}-${data.taxYear}`));
  const count = (rows, test) => rows.filter(test).length;
  const group = (k) => leases.filter((r) => r.group === k);

  const sections = [
    { k: "today", label: "Today" },
    { k: "renewals", label: "Lease renewals", n: renewals && group("needs").length },
    { k: "repairs", label: "Repairs", n: data && repairs.length },
    { k: "moveouts", label: "Move-outs", n: data && lettersDue.length },
    { k: "contractors", label: "W-9s and insurance", n: data && count(paperwork, (v) => v.needsW9) },
    { k: "rent", label: "Rent paid on paper", n: rent && count(rent.rent, (r) => r.neverOnline) },
    { k: "todos", label: "To-dos and old bills", n: data && data.todos.length + data.bills.length },
    { k: "newtenants", label: "New tenants", n: data && data.newTenants.length },
    { k: "owners", label: "Owner updates", n: data && data.owners.length },
    { k: "off", label: "Not turned on yet" },
  ];
  const shared = { log, onWrite: setMail, onDone: markDone };
  const problem = problems[section === "renewals" ? "renewals" : section === "rent" ? "rent" : "main"];
  const signedOut = Object.values(problems).some((p) => p?.signedOut);
  const waiting = (what) => <p className="of-empty of-panel">{problem ? problem.message : `Reading ${what} from Buildium. The first time each day can take about 15 seconds.`}</p>;

  return (
    <div className="of">
      <header className="of-top">
        <img src="/logo.png" alt="" />
        <div className="who"><h1>Office dashboard</h1><span>Stephen Fleming Realty</span></div>
        <div className="tools">
          <span className="soft when" aria-live="polite">{busy ? "Updating" : loadedAt ? `Updated ${new Date(loadedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}</span>
          <button className="of-link" disabled={busy} onClick={() => load(true)}>Refresh</button>
          <a className="of-link" href="/app">Open the app</a>
          <button className="of-link" onClick={async () => { await signOut(); window.location.href = "/login?next=office"; }}>Sign out</button>
        </div>
      </header>

      <div className="of-body">
        <nav className="of-nav" aria-label="Sections">
          {sections.map((s) => (
            <button key={s.k} aria-current={section === s.k ? "page" : undefined} onClick={() => go(s.k)}>
              <span>{s.label}</span>{s.n != null && <span className="n">{s.n}</span>}
            </button>
          ))}
        </nav>
        <label className="of-pick">Show
          <select value={section} onChange={(e) => go(e.target.value)}>
            {sections.map((s) => <option key={s.k} value={s.k}>{s.label}{s.n != null ? ` (${s.n})` : ""}</option>)}
          </select>
        </label>

        <main>
          {signedOut && <div className="of-say" role="alert"><span>You've been signed out.</span><a className="of-link" href="/login?next=office">Sign in again</a></div>}
          {say && <div className="of-say" role="status"><span>{say}</span><button className="of-link" onClick={() => setSay("")}>OK</button></div>}
          {data?.logFailed && <div className="of-say" role="status"><span>The list of what's already been emailed didn't load, so check before sending something twice.</span></div>}

          {section === "today" && <>
            <h2>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h2>
            <p className="of-intro soft">This comes from Buildium. Emails only go out when you press Send.</p>
            {!data && waiting("everything")}
            {data && problems.main && <div className="of-say" role="alert"><span>{problems.main.message} This is from the last time it loaded.</span></div>}
            {data && <Today {...{ data, repairs, lettersDue, paperwork, group, renewals, rent, problems, go, count }} />}
          </>}

          {section === "renewals" && <>
            <h2>Lease renewals</h2>
            <p className="of-intro soft">
              Offers go out from Buildium. The sent dates come from emails the office sent there.{" "}
              {dates.loading ? (dates.total ? `Still checking old emails for sent dates, ${dates.total - dates.pending} of ${dates.total} done.` : "Checking the sent dates now.")
                : dates.pending ? `${plural(dates.pending, "email")} couldn't be checked, so a few dates may be missing.` : ""}
              {problems.renewals && renewals ? " The sent dates didn't load this time." : ""}
            </p>
            {!renewals ? waiting("the leases") : (
              <List key="renewals" label="lease renewals" rows={leases} kind="renewal" first={first}
                refOf={(r) => `${r.id}-${r.ends || "open"}`}
                filters={RENEWALS.map((g) => ({ ...g, test: (r) => r.group === g.k })).filter((g) => leases.some(g.test) || g.k === "needs")}
                cols={[
                  { h: "Tenant", v: (r) => r.who },
                  { h: "Home", v: (r) => r.place },
                  { h: "Lease ends", v: (r) => (r.ends ? <span className={r.group === "needs" && r.daysLeft <= 60 ? "late" : ""}>{shortDate(r.ends)}<small>{r.daysLeft < 0 ? `${plural(-r.daysLeft, "day")} ago` : until(r.daysLeft)}</small></span> : "No end date") },
                  { h: "Rent", v: (r) => (r.rent ? dollars(r.rent) : "Not set") },
                  { h: "Offer sent", v: (r) => (r.offerSent ? shortDate(r.offerSent) : renewals.dated ? "None found" : "Checking") },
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
              <List key="repairs" label="repairs" rows={repairs} kind="repair" first={first}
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
                  { h: "Reported", v: (r) => <>{shortDate(r.opened)}</> },
                  { h: "Last update", v: (r) => <span className={r.idle > 14 ? "late" : ""}>{ago(r.idle)}</span> },
                  { h: "Contractor", v: (r) => r.contractor || "None" },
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

          {section === "moveouts" && <>
            <h2>Move-outs</h2>
            <p className="of-intro soft">In Pennsylvania you have 30 days after a move-out to send back the deposit or a written list of damages. Letters mailed outside this page don&apos;t show up here, so open the row and mark those as sent.</p>
            {!data ? waiting("the move-outs") : (
              <List key="moveouts" label="move-outs" rows={data.moveOuts} kind="moveout" first={first}
                filters={[
                  { k: "gone", label: "Moved out", test: (m) => m.gone },
                  { k: "soon", label: "Moving out soon", test: (m) => !m.gone },
                ]}
                empty="No move-outs here right now."
                cols={[
                  { h: "Tenant", v: (m) => m.who },
                  { h: "Home", v: (m) => m.place },
                  { h: "Move-out date", v: (m) => shortDate(m.movedOut) },
                  { h: "Letter due", v: (m) => (m.othersStay ? "Not yet, others are staying" : <span className={m.dueIn <= 10 ? "late" : ""}>{shortDate(m.due)}<small>{until(m.dueIn)}</small></span>) },
                  { h: "Deposit", v: (m) => (m.deposit ? dollars(m.deposit) : "None on file") },
                ]}
                details={(m) => [
                  ["Address on file", m.address.length ? `${m.address.join("\n")}\nMake sure this is where they moved to.` : "None. Ask for a forwarding address."],
                  ["Contact", <Contact key="c" email={m.email} phone={m.phone} />],
                  m.years > 2 && ["Interest", `They were there about ${Math.round(m.years)} years. After two years, Pennsylvania usually makes you pay interest on the deposit.`],
                ]}
                letter={(m) => (m.gone && !m.othersStay ? { ...depositLetter(m, me), to: m.email, label: "Write letter", heading: "Deposit letter", print: true, address: m.address } : null)}
                doneLabel="Mark letter as sent"
                {...shared} />
            )}
          </>}

          {section === "contractors" && <>
            <h2>W-9s and insurance</h2>
            {data && <p className="of-intro soft">Contractors you paid $2,000 or more in {data.taxYear} who are marked for a 1099 in Buildium. Your accountant would know which of them really need one. They come off this list once the tax number and insurance date are in Buildium.</p>}
            {!data ? waiting("the contractors") : (
              <List key="contractors" label="contractors" rows={data.contractors} kind="contractor" first={first} refOf={(v) => `${v.id}-${data.taxYear}`}
                filters={[
                  { k: "w9", label: "No tax number", test: (v) => v.needsW9 },
                  { k: "insurance", label: "No current insurance", test: (v) => v.needsInsurance },
                ]}
                cols={[
                  { h: "Contractor", v: (v) => v.name },
                  { h: "Type", v: (v) => v.kind || "Not set" },
                  { h: `Paid in ${data.taxYear}`, v: (v) => dollars(v.paid) },
                  { h: "Tax number", v: (v) => (v.needsW9 ? <span className="late">Missing</span> : "On file") },
                  { h: "Insurance", v: (v) => (!v.insuredUntil ? "No date" : v.needsInsurance ? <span className="late">Ended {shortDate(v.insuredUntil)}</span> : `Until ${shortDate(v.insuredUntil)}`) },
                ]}
                details={(v) => [["Contact", <Contact key="c" email={v.email} phone={v.phone} />]]}
                letter={(v) => ({ ...contractorPaperwork(v, me, data.taxYear), to: v.email, label: v.needsW9 ? "Ask for W-9" : "Ask for insurance" })}
                doneLabel={`Not needed for ${data.taxYear}`}
                {...shared} />
            )}
          </>}

          {section === "rent" && <>
            <h2>Rent paid on paper</h2>
            {rent && <p className="of-intro soft">Somebody typed in {plural(rent.typed, "payment")} from {plural(rent.rent.length, "household")} in the last 90 days.</p>}
            {!rent ? waiting("the rent payments") : (
              <List key="rent" label="households paying on paper" rows={rent.rent} kind="rent" first={first}
                filters={[
                  { k: "never", label: "Never pays online", test: (r) => r.neverOnline },
                  { k: "some", label: "Sometimes pays online", test: (r) => !r.neverOnline },
                ]}
                cols={[
                  { h: "Tenant", v: (r) => r.who },
                  { h: "Home", v: (r) => r.place },
                  { h: "Last 90 days", v: (r) => paidBy(r.how) },
                  { h: "Last payment", v: (r) => shortDate(r.last) },
                ]}
                details={(r) => [["Contact", <Contact key="c" email={r.email} phone={r.phone} />]]}
                letter={(r) => (r.neverOnline ? { ...payOnline(r, me), to: r.email, label: "Suggest online" } : null)}
                {...shared} />
            )}
          </>}

          {section === "todos" && <>
            <h2>To-dos and old bills</h2>
            <p className="of-intro soft">Some of these are probably done and just need to be closed in Buildium.</p>
            {!data ? waiting("the to-dos") : <>
              <List key="todos" label="to-dos" rows={data.todos} first={first}
                filters={[
                  { k: "old", label: "No update in 30 days", test: (t) => t.idle > 30 },
                  { k: "all", label: "All open to-dos", test: () => true },
                ]}
                cols={[
                  { h: "To-do", v: (t) => t.title },
                  { h: "Home", v: (t) => t.place || "None" },
                  { h: "Added", v: (t) => shortDate(t.opened) },
                  { h: "Last update", v: (t) => ago(t.idle) },
                ]}
                details={(t) => [["Notes", t.detail || "No notes"], ["Type", t.contact ? "Message from someone" : "To-do"]]}
                {...shared} />
              <h2 style={{ fontSize: 21, margin: "34px 0 14px" }}>Unpaid bills past their due date</h2>
              <List key="bills" label="unpaid bills" rows={data.bills}
                filters={[
                  { k: "year", label: "Over a year", test: (b) => b.late > 365 },
                  { k: "all", label: "All past due", test: () => true },
                ]}
                cols={[
                  { h: "Vendor", v: (b) => b.vendor },
                  { h: "For", v: (b) => b.memo || "No note" },
                  { h: "Amount", v: (b) => money(b.amount) },
                  { h: "Due", v: (b) => <>{shortDate(b.due)}<small>{ago(b.late)}</small></> },
                ]}
                details={(b) => [["Bill number", b.number || "None"], ["For", b.memo || "No note"]]}
                {...shared} />
            </>}
          </>}

          {section === "newtenants" && <>
            <h2>New tenants</h2>
            <p className="of-intro soft">Leases that started in the last 45 days or start soon.</p>
            {!data ? waiting("the new leases") : (
              <List key="newtenants" label="new tenants" rows={data.newTenants} kind="newtenant" empty="No new leases right now."
                cols={[
                  { h: "Tenant", v: (t) => t.who },
                  { h: "Home", v: (t) => t.place },
                  { h: "Lease starts", v: (t) => <>{shortDate(t.starts)}<small>{t.startsIn > 0 ? until(t.startsIn) : ago(-t.startsIn)}</small></> },
                  { h: "In your app", v: (t) => (t.inApp == null ? "Unknown" : t.inApp ? "Yes" : "Not yet") },
                ]}
                details={(t) => [["Contact", <Contact key="c" email={t.email} phone={t.phone} />]]}
                letter={(t) => ({ ...welcome(t, me), to: t.email, label: "Write welcome" })}
                {...shared} />
            )}
          </>}

          {section === "owners" && <>
            <h2>Owner updates</h2>
            <p className="of-intro soft">Each email starts with what Buildium shows for that owner&apos;s properties. Read it over and add anything they&apos;d want to know.</p>
            {!data ? waiting("the owners") : (
              <List key="owners" label="owners" rows={data.owners} kind="owner"
                cols={[
                  { h: "Owner", v: (o) => o.name },
                  { h: "Properties", v: (o) => (o.properties.length > 2 ? plural(o.properties.length, "property", "properties") : o.properties.join(", ")) },
                  { h: "Homes", v: (o) => (o.empty ? `${o.homes}, ${o.empty} empty` : o.homes) },
                  { h: "Open repairs", v: (o) => o.openRepairs },
                  { h: "Leases ending in 90 days", v: (o) => o.ending },
                ]}
                details={(o) => [
                  ["Contact", <Contact key="c" email={o.email} phone={o.phone} />],
                  ["Properties", o.properties.join("\n")],
                  ["Finished this month", o.finished.join("\n") || "No repairs"],
                ]}
                letter={(o) => ({ ...ownerUpdate(o, me), to: o.email, label: "Write update" })}
                {...shared} />
            )}
          </>}

          {section === "off" && <>
            <h2>Not turned on yet</h2>
            <p className="of-intro soft">These two need something from you first.</p>
            <div className="of-panel">
              <div className="of-off">
                <h3>Replies to office email</h3>
                <p>It reads new email in the office Gmail and writes a reply for you to check and send. It&apos;s built and tested on practice emails.</p>
                <p>To turn it on I need your OK in writing, since an AI service would be reading the office&apos;s email. I also need a read-only Buildium key, answers to nine questions about how the office handles things, and a list of who can send.</p>
              </div>
              <div className="of-off">
                <h3>Photos of rent checks</h3>
                <p>Someone takes a picture of the check, it finds the tenant and the amount, and you approve it before it&apos;s recorded. This one isn&apos;t built. It would need permission to add payments in Buildium, so I&apos;d go over that with you first.</p>
              </div>
            </div>
          </>}
        </main>
      </div>
      {mail && <Compose key={`${mail.kind}${mail.refId}`} mail={mail} me={me} onClose={() => setMail(null)} onSent={sent} />}
    </div>
  );
}

// The morning list. Things with a deadline come first.
function Today({ data, repairs, lettersDue, paperwork, group, renewals, rent, problems, go, count }) {
  const soon = group("needs").filter((r) => r.daysLeft <= 60).length;
  const later = group("needs").length - soon;
  const old = count(repairs, (r) => r.idle > 14);
  const fresh = count(repairs, (r) => r.age <= 7 && !r.assigned);
  const high = repairs.filter((r) => r.urgent);
  const highOld = count(high, (r) => r.idle > 14);
  const w9 = count(paperwork, (v) => v.needsW9);
  const month = Number(data.today.slice(5, 7));
  const oldTodos = count(data.todos, (t) => t.idle > 30);
  const oldBills = count(data.bills, (b) => b.late > 365);
  const notInApp = count(data.newTenants, (t) => t.inApp === false);
  const never = rent ? count(rent.rent, (r) => r.neverOnline) : 0;
  const lateLetters = count(lettersDue, (m) => m.dueIn < 0);

  const items = [
    lettersDue.length && ["moveouts", "gone", `${plural(lettersDue.length, "deposit letter")} to send`,
      lateLetters ? `${lateLetters} past the 30 days` : `The first one is due ${longDate(lettersDue[0].due)}, ${until(lettersDue[0].dueIn)}`, lateLetters || lettersDue[0].dueIn <= 10],
    soon && ["renewals", "needs", `${plural(soon, "lease")} ${soon === 1 ? "ends" : "end"} within 60 days and no offer is out`, later ? `${later} more ${later === 1 ? "ends" : "end"} within 120 days` : ""],
    !soon && later && ["renewals", "needs", `${plural(later, "lease")} ending within 120 days ${later === 1 ? "needs" : "need"} an offer`, ""],
    group("review").length && ["renewals", "review", `${plural(group("review").length, "renewal")} waiting for the office to review`, ""],
    high.length && ["repairs", "high", `${plural(high.length, "high priority repair")} still open`, highOld ? `${highOld} with no update in 2 weeks` : ""],
    fresh && ["repairs", "new", `${plural(fresh, "repair request")} from this week with nobody assigned`, ""],
    w9 && ["contractors", "w9", `${plural(w9, "contractor")} with no tax number`, month >= 10 || month === 1 ? "1099s are due at the end of January" : ""],
    group("waiting").length && ["renewals", "waiting", `${plural(group("waiting").length, "tenant")} ${group("waiting").length === 1 ? "hasn't" : "haven't"} answered a renewal offer`, ""],
    old && ["repairs", "old", `${plural(old, "repair request")} with no update in 2 weeks`, "Many may already be fixed"],
    oldTodos + oldBills > 0 && ["todos", "old", `${plural(oldTodos, "old to-do")} and ${plural(oldBills, "bill")} over a year past due`, ""],
    notInApp && ["newtenants", null, `${plural(notInApp, "new household")} not in your app yet`, ""],
    never && ["rent", "never", `${plural(never, "household")} never ${never === 1 ? "pays" : "pay"} rent online`, `The office typed in ${plural(rent.typed, "paper payment")} in the last 90 days`],
  ].filter(Boolean);

  return (
    <div className="of-panel">
      {items.map(([to, filter, title, sub, late]) => (
        <button key={title} className="of-todo" onClick={() => go(to, filter)}>
          <span><b>{title}</b>{sub && <span className={late ? "late" : "soft"}>{sub}</span>}</span>
          <span className="go">Open</span>
        </button>
      ))}
      {!items.length && <p className="of-empty">Nothing needs doing right now.</p>}
      {(!renewals || !rent) && <p className="of-empty">{problems.renewals && !renewals ? "The renewals didn't load. " : ""}{problems.rent ? "The rent payments didn't load." : problems.renewals && !renewals ? "" : "Still reading renewals and rent payments."}</p>}
    </div>
  );
}
