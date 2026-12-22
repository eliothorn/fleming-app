"use client";
// Pieces shared by the dashboard's sections.
import { useEffect, useRef, useState } from "react";
import { BLANK, money } from "@/lib/office/letters";

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const shortDate = (d) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
export const ago = (n) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${plural(n, "day")} ago`);
export const until = (n) => (n < 0 ? `${plural(-n, "day")} late` : n === 0 ? "today" : `in ${plural(n, "day")}`);
export const dollars = (n) => money(n).replace(/\.00$/, "");
// A moment, the way you'd say it: "9:42 AM" today, "Dec 20, 9:42 AM" before that.
export const clock = (at) => {
  if (!at) return "";
  const d = new Date(at); const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
};

export async function call(url, body) {
  const res = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("The connection dropped. Check your internet and try again."); });
  const j = await res.json().catch(() => ({}));
  if (res.ok) return j;
  throw Object.assign(new Error(j.error || "Something went wrong. Try again in a minute."), { signedOut: res.status === 401 });
}

export const Contact = ({ email, phone }) => (
  <>
    {email && <a href={`mailto:${email}`}>{email}</a>}
    {email && phone && ", "}
    {phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}
    {!email && !phone && "No email or phone in Buildium"}
  </>
);

// A word in colour: red needs doing, amber is getting there, green is fine.
export const Pill = ({ tone = "", of, children }) => <span className={`of-pill ${tone}`} data-s={of}>{children}</span>;

// One list: buttons to narrow it, a search box, and rows that open.
export function List({ rows, label, cols, filters, first, focus, details, letter, letterLabel = "Write email", kind, refOf = (r) => r.id, doneLabel, extra, log, onWrite, onDone, empty = "Nothing here right now." }) {
  const [filter, setFilter] = useState(first || filters?.[0]?.k);
  const [find, setFind] = useState("");
  const [open, setOpen] = useState(null);
  const [limit, setLimit] = useState(25);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { if (first) setFilter(first); }, [first]);
  // Sent here from the to-do list: that row opens and comes into view.
  useEffect(() => {
    const row = focus && rows.find((r) => String(r.id) === String(focus));
    if (!row) return;
    const f = [filters?.find((x) => x.k === first), ...(filters || [])].find((x) => x?.test(row));
    if (f) setFilter(f.k);
    setFind(""); setShowDone(false); setOpen(row.id);
    setLimit(Math.max(25, (f ? rows.filter(f.test) : rows).indexOf(row) + 1));
    requestAnimationFrame(() => document.getElementById(`row-${row.id}`)?.scrollIntoView({ block: "center" }));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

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
            {f.label} <span>{left.filter(f.test).length}</span>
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
                <tbody key={r.id} id={`row-${r.id}`}>
                  <tr>
                    {cols.map((c, i) => (
                      <td key={c.h} className={c.nw ? "nw" : undefined} data-h={i ? c.h : ""}>
                        {i ? c.v(r) : (
                          <>
                            <button className="of-name" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{c.v(r)}</button>
                            {c.tag?.(r) && <span className="of-tag hot">{c.tag(r)}</span>}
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
export const Pair = ({ k, v }) => <><dt>{k}</dt><dd>{v}</dd></>;

// Marking a repair finished is the one button here that changes Buildium, so it
// asks first.
export function FinishRepair({ row, onFinish }) {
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

export function Compose({ mail, me, onClose, onSent }) {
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
    try { onSent(mail, to, await call("/api/office/email", { kind: mail.kind, ref: mail.refId, to, subject, text })); }
    catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <dialog ref={box} className="of-mail" data-s={{ renewal: "renewals", repair: "repairs", contractor: "contractors", owner: "owners" }[mail.kind]} aria-labelledby="of-mail-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={send}>
        <h2 id="of-mail-title">{mail.heading || "Email"} to {mail.title}</h2>
        <label>To<input type="email" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="No email in Buildium, type one here" /></label>
        <label>Subject<input required maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label>Message<textarea required value={text} onChange={(e) => setText(e.target.value)} /></label>
        <p className={blanks ? "late" : "soft"}>{blanks ? `Fill in each ${BLANK} before sending.` : mail.from ? `This goes out from ${mail.from}.` : `Replies go to ${me.email}, and you'll get a copy.`}</p>
        {error && <p className="late" role="alert">{error}</p>}
        <div className="row">
          <button className="of-btn main" disabled={busy || blanks}>{busy ? "Sending" : "Send"}</button>
          <button type="button" className="of-btn" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
