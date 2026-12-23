"use client";
// Pieces shared by the dashboard's sections.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BLANK, money } from "@/lib/office/letters";
import { eastern } from "@/lib/office/times";

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const shortDate = (d) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
// The day a moment fell on here. The moment itself is saved in UTC.
const dayOf = (at) => shortDate(eastern(new Date(at)).date);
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
  if (res.status === 401) window.dispatchEvent(new Event("office-signed-out"));
  throw Object.assign(new Error(j.error || "Something went wrong. Try again in a minute."), { signedOut: res.status === 401, status: res.status });
}

export const Contact = ({ email, phone }) => (
  <>
    {email && <a href={`mailto:${email}`}>{email}</a>}
    {email && phone && ", "}
    {phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}
    {!email && !phone && "No email or phone in Buildium"}
  </>
);

// Red is late or missing and amber is soon. Anything else is plain text.
export const Pill = ({ tone = "", children }) => <span className={`of-pill ${tone}`}>{children}</span>;
export const Tone = ({ tone, children }) => (tone ? <Pill tone={tone}>{children}</Pill> : children);

// The buttons that narrow a list. The chosen one is part of the address.
export function Chips({ items, active, pick }) {
  const row = useRef(null);
  // On a phone the chosen one slides into the middle of the row.
  useEffect(() => {
    const on = row.current.querySelector('[aria-pressed="true"]');
    if (on) row.current.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - row.current.clientWidth / 2;
  }, [active]);
  return (
    <div className="of-bar" ref={row}>
      {items.map((f) => (
        <button key={f.k} className="of-chip" aria-pressed={active === f.k} onClick={() => pick(f.k)}>{f.label}{f.n != null && <span>{f.n.toLocaleString("en-US")}</span>}</button>
      ))}
    </div>
  );
}

// One list: buttons to narrow it, and rows that open.
// A filter's `was` holds names it had in older addresses.
export function List({ rows, label, cols, filters, first, focus, pick, details, letter, kind, refOf = (r) => r.id, doneLabel, extra, log, onWrite, onDone, empty = "Nothing here right now.", all }) {
  const isDone = (r) => Boolean(kind && log.done.has(`${kind}:${refOf(r)}`));
  const target = focus && rows.find((r) => String(r.id) === String(focus));
  const [open, setOpen] = useState(target ? target.id : null);
  const [limit, setLimit] = useState(25);
  const [showDone, setShowDone] = useState(Boolean(target && isDone(target)));

  const left = rows.filter((r) => !isDone(r));
  const finished = rows.filter(isDone);
  const named = filters?.find((f) => f.k === first || f.was?.includes(first)) || filters?.[0];
  // Sent here for one row, so use a button that has that row in it.
  const active = target && named && !named.test(target) ? filters.find((f) => f.test(target)) || named : named;
  const shown = showDone ? finished : active ? left.filter(active.test) : left;
  const columns = cols.filter((c) => !c.hide?.(showDone ? "" : active?.k));

  useEffect(() => {
    if (!target) return;
    setOpen(target.id); setLimit((n) => Math.max(n, shown.indexOf(target) + 1));
    requestAnimationFrame(() => document.getElementById(`row-${target.id}`)?.scrollIntoView({ block: "center" }));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (k) => { setShowDone(false); setLimit(25); setOpen(null); pick(k); };

  return (
    <>
      {filters && <Chips items={filters.map((f) => ({ ...f, n: left.filter(f.test).length }))} active={showDone ? null : active.k} pick={choose} />}
      {!showDone && active?.note && shown.length > 0 && <p className="of-intro soft">{active.note}</p>}
      <div className="of-panel">
        {shown.length === 0 ? (
          <div className="of-empty"><p>{active?.empty || empty}</p>{all && active !== filters[0] && left.some(filters[0].test) && <button className="of-btn" onClick={() => choose(filters[0].k)}>{all}</button>}</div>
        ) : (
          <table aria-label={label}>
            <thead><tr>{columns.map((c) => <th key={c.h} scope="col" className={c.num ? "num" : undefined}>{c.h}</th>)}{letter && <th scope="col" className="act">Email</th>}</tr></thead>
            {shown.slice(0, limit).map((r) => {
              const mailed = kind && log.mailed.get(`${kind}:${refOf(r)}`);
              const mail = letter?.(r);
              return (
                <tbody key={r.id} id={`row-${r.id}`}>
                  <tr>
                    {columns.map((c, i) => (
                      <td key={c.h} className={[c.nw && "nw", c.num && "num"].filter(Boolean).join(" ") || undefined} data-h={i && !c.plain ? c.h : ""}>
                        {i ? c.v(r) : <button className="of-name" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{c.v(r)}</button>}
                        {c.tag?.(r) && <span className="of-tag hot">{c.tag(r)}</span>}
                        {c.sub?.(r) && <small>{c.sub(r)}</small>}
                      </td>
                    ))}
                    {letter && (
                      <td className="act" data-h="">
                        {mail && <button className="of-btn" onClick={() => onWrite(mail)}>{mail.label}</button>}
                        {mailed && <small>Emailed {dayOf(mailed.at)}</small>}
                      </td>
                    )}
                  </tr>
                  {open === r.id && (
                    <tr className="of-more"><td colSpan={columns.length + (letter ? 1 : 0)}>
                      <dl>
                        {details(r).filter((d) => d && d[1] != null && d[1] !== "" && d[1] !== false).map(([k, v]) => (
                          <Pair key={k} k={k} v={v} />
                        ))}
                        {mailed && <Pair k="Emailed" v={`${dayOf(mailed.at)}${mailed.by ? ` by ${mailed.by}` : ""}`} />}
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
            {shown.length > limit && <button className="of-btn" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, shown.length - limit)} more</button>}
            {finished.length > 0 && <button className="of-link" onClick={() => setShowDone(!showDone)}>{showDone ? "Back to the list" : `Show the ${finished.length} taken off`}</button>}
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

// The new rent, typed once, goes into the offer's own sentence. If that sentence
// has been rewritten the letter is left alone.
const inSentence = (rent) => {
  const n = Number(rent.replace(/[$,\s]/g, ""));
  return `$${n > 0 ? dollars(n).slice(1) : BLANK} a month`;
};

// `keep` holds what's been typed and not sent, so closing this loses nothing.
export function Compose({ mail, me, keep, onClose, onSent }) {
  const box = useRef(null);
  const key = `${mail.kind}:${mail.refId}`;
  // An offer that was started isn't the start of a follow-up.
  const [had] = useState(() => { const x = keep[key]; return x && (!x.label || x.label === mail.label) ? x : undefined; });
  const fresh = { to: mail.to || "", subject: mail.subject, text: mail.text, rent: "" };
  const [form, setForm] = useState(() => ({ ...fresh, ...had }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { to, subject, text, rent } = form;
  const blanks = `${subject}${text}`.includes(BLANK);
  const asksRent = mail.rent !== undefined;
  // Closed properly on the way out, so the keyboard goes back to where it was.
  useLayoutEffect(() => {
    const d = box.current;
    d.showModal(); d.querySelector("input").focus();
    return () => d.close();
  }, []);

  const change = (part) => {
    const next = { ...form, ...part };
    setForm(next);
    if (Object.keys(fresh).every((k) => next[k] === fresh[k])) delete keep[key]; else keep[key] = { ...next, label: mail.label };
  };
  const setRent = (value) => change({ rent: value, text: text.replace(inSentence(rent), () => inSentence(value)) });
  const send = async (e) => {
    e.preventDefault();
    if (busy || blanks) return;
    setBusy(true); setError("");
    try { onSent(mail, form, await call("/api/office/email", { kind: mail.kind, ref: mail.refId, to, subject, text })); }
    catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <dialog ref={box} className="of-mail" data-s={{ renewal: "renewals", repair: "repairs", contractor: "contractors", owner: "owners" }[mail.kind]} aria-labelledby="of-mail-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      {/* Enter in a one-line box would send a half-finished letter. */}
      <form onSubmit={send} onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault(); }}>
        <h2 id="of-mail-title">{mail.heading || "Email"} to {mail.title}</h2>
        {had && <p className="of-note">This is the one you started earlier. <button type="button" className="of-link" onClick={() => change(fresh)}>Start over</button></p>}
        {asksRent && (
          <label className="rent">New rent a month
            <span><input inputMode="decimal" autoComplete="off" value={rent} onChange={(e) => setRent(e.target.value)} placeholder="$" />{mail.rent > 0 && <span className="soft">Now {dollars(mail.rent)}</span>}</span>
            {rent && !text.includes(inSentence(rent)) && <span className="late">You changed that sentence in the letter, so put the rent there too.</span>}
          </label>
        )}
        <label>To<input type="email" required value={to} onChange={(e) => change({ to: e.target.value })} placeholder="No email in Buildium, type one here" /></label>
        <label>Subject<input required maxLength={200} value={subject} onChange={(e) => change({ subject: e.target.value })} /></label>
        <label>Message<textarea required value={text} onChange={(e) => change({ text: e.target.value })} /></label>
        <div className="foot">
        <p className={blanks ? "late" : "soft"}>{blanks ? (asksRent ? "Type the new rent first." : `Fill in each ${BLANK} before sending.`) : mail.from ? `This goes out from ${mail.from}.` : `Replies go to ${me.email}, and you'll get a copy.`}</p>
        {error && <p className="late" role="alert">{error}</p>}
        <div className="row">
          <button className="of-btn main" disabled={busy || blanks}>{busy ? "Sending" : "Send"}</button>
          <button type="button" className="of-btn" disabled={busy} onClick={onClose}>Close</button>
        </div>
        </div>
      </form>
    </dialog>
  );
}
