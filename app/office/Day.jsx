"use client";
// The to-do list. What goes on it is decided in lib/office/day.js.
import { useState } from "react";
import { addDays, eastern } from "@/lib/office/times";
import { plural } from "./parts";

const nextMonday = (today) => { let d = addDays(today, 1); while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1); return d; };

// In "Do these first" everything is mixed together, so each line says what it is.
const KIND = { mail: ["email", "Email"], task: ["tasks", "Task"], chat: ["messages", "Message"], alert: ["messages", "Message"], renewal: ["renewals", "Renewal"], repair: ["repairs", "Repair"] };

function Line({ kinds, item, go, onDone, onLater, onDismiss }) {
  const [step, setStep] = useState("");
  const today = eastern().date;
  const run = async (fn) => { setStep("busy"); if (!(await fn())) setStep(""); };
  const canMark = !item.fixed;
  const kind = kinds && (KIND[String(item.key).split(":")[0]] || KIND.mail);
  return (
    <li className={`of-line${kinds ? " kinds" : ""}`} data-s={kind?.[0]}>
      {canMark ? <button className="of-check" aria-label={`Check off: ${item.title}`} title="Check off" disabled={step === "busy"} onClick={() => run(() => onDone(item))}><span aria-hidden="true" /></button> : <span />}
      {kind && <span className="of-pill">{kind[1]}</span>}
      <div className="what">
        {item.open ? <button className="of-name" onClick={() => go(...item.open)}>{item.title}</button> : <b>{item.title}</b>}
        {item.tag && <span className={`of-tag ${/High/.test(item.tag) ? "hot" : /decision/.test(item.tag) ? "amber" : ""}`} data-s={/meet/.test(item.tag) ? "messages" : undefined}>{item.tag}</span>}
        {item.sub && <p className="soft">{item.sub}</p>}
      </div>
      <div className="do">
        {step === "later" ? <>
          <span className="soft">Bring it back</span>
          <button className="of-btn" onClick={() => run(() => onLater(item, addDays(today, 1)))}>Tomorrow</button>
          <button className="of-btn" onClick={() => run(() => onLater(item, nextMonday(today)))}>Monday</button>
          <button className="of-btn" onClick={() => run(() => onLater(item, addDays(today, 14)))}>In 2 weeks</button>
          <button className="of-link" onClick={() => setStep("")}>Cancel</button>
        </> : <>
          {canMark && <button className="of-link" disabled={step === "busy"} onClick={() => setStep("later")} aria-label={`Do later: ${item.title}`}>Later</button>}
          {item.failed && <button className="of-btn" onClick={() => onDismiss(item)}>Got it</button>}
          {item.takeBack && <button className="of-btn" onClick={item.takeBack}>Take it back</button>}
          {item.open && <button className="of-btn" onClick={() => go(...item.open)}>{item.act || "Open"}</button>}
        </>}
      </div>
    </li>
  );
}

function AddTask({ onAdd }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    if (await onAdd(title, due)) { setTitle(""); setDue(""); }
    setBusy(false);
  };
  return (
    <form className="of-add" onSubmit={save}>
      <label className="grow">Add something to the list<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Due (optional)<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      <button className="of-btn" disabled={busy || !title.trim()}>Add</button>
    </form>
  );
}

export default function Day({ day, status, loading, go, onDone, onLater, onDismiss, onUndo, onAdd, onMore }) {
  return (
    <>
      <h2>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h2>
      <p className="of-intro soft">{status}</p>
      {loading && <p className="of-empty of-panel" role="status">{loading}</p>}
      {day.groups.map((g) => (
        <section key={g.k} data-s={g.k} className={`of-group${g.k === "first" ? " first" : ""}`} aria-labelledby={`g-${g.k}`}>
          <header>
            <h3 id={`g-${g.k}`}>{g.label}</h3>
            {g.items.length > 0 && <span className="of-num">{g.items.length}</span>}
            {g.note && <span className="soft">{g.note}</span>}
            {g.to && <button className="of-link" onClick={() => go(...g.to)}>{g.k === "email" ? "Open email" : g.k === "messages" ? "Open messages" : "See the whole list"}</button>}
          </header>
          <ul className="of-panel">
            {g.items.map((x) => <Line key={x.key || x.title} item={x} kinds={g.k === "first"} {...{ go, onDone, onLater, onDismiss }} />)}
            {g.left > 0 && (
              <li className="of-rest">
                <span className="soft">{g.items.length ? `${g.left.toLocaleString()} more after ${g.items.length === 1 ? "this" : "these"}.` : `That's enough of these for today. ${g.left.toLocaleString()} left.`}</span>
                <button className="of-link" onClick={() => onMore(g.k)}>{g.left > 5 ? "Show 5 more" : "Show the rest"}</button>
              </li>
            )}
          </ul>
        </section>
      ))}
      {!loading && !day.count && <p className="of-empty of-panel">Everything for today is checked off.</p>}
      <AddTask onAdd={onAdd} />
      {day.done.length > 0 && (
        <details className="of-done">
          <summary>{plural(day.done.length, "thing")} done today</summary>
          <ul>{day.done.map((x) => <li key={x.key}><span>{x.title}{x.by ? <span className="soft"> by {x.by}</span> : ""}</span>{x.undo && <button className="of-link" onClick={() => onUndo(x)}>Put it back</button>}</li>)}</ul>
        </details>
      )}
      {day.putOff.length > 0 && (
        <details className="of-done">
          <summary>{plural(day.putOff.length, "thing")} put off for later</summary>
          <ul>{day.putOff.map((x) => <li key={x.key}><span>{x.title} <span className="soft">{x.sub}</span></span><button className="of-link" onClick={() => onUndo(x)}>Put it back</button></li>)}</ul>
        </details>
      )}
    </>
  );
}
