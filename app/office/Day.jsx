"use client";
// The to-do list. What goes on it is decided in lib/office/day.js.
import { useEffect, useState } from "react";
import { addDays, eastern } from "@/lib/office/times";

const nextMonday = (today) => { let d = addDays(today, 1); while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1); return d; };

// "Do these first" mixes everything, so each line has its section's color on the edge.
const COLOR = { mail: "email", task: "tasks", chat: "messages", alert: "messages", renewal: "renewals", repair: "repairs" };
// The long lists start closed. Each bar still says how many are waiting.
const CLOSED = ["renewals", "repairs", "contractors", "loose"];
const SEE_ALL = { renewals: "See all renewals", repairs: "See all repairs", contractors: "See the whole list", loose: "See all loose ends" };
const REMEMBER = "fleming-office-open";

function Line({ mixed, item, go, onDone, onLater, onDismiss, onWrite }) {
  const [step, setStep] = useState("");
  const today = eastern().date;
  const run = async (fn) => { setStep("busy"); if (!(await fn())) setStep(""); };
  const canMark = !item.fixed;
  const tag = mixed && /priority/.test(item.tag) ? "" : item.tag;
  return (
    <li className={`of-line${mixed ? " mixed" : ""}`} data-s={mixed ? COLOR[String(item.key).split(":")[0]] || "first" : undefined}>
      {canMark ? <button className="of-check" aria-label={`Check off: ${item.title}`} title="Check off" disabled={step === "busy"} onClick={() => run(() => onDone(item))}><span aria-hidden="true" /></button> : <span />}
      <div className="what">
        {item.open ? <button className="of-title" onClick={() => go(...item.open)}>{item.title}</button> : <b className="of-title">{item.title}</b>}
        {tag && <span className={`of-tag ${/priority/.test(tag) ? "hot" : /decision/.test(tag) ? "amber" : ""}`}>{tag}</span>}
        {item.sub && <p>{item.sub}</p>}
      </div>
      <div className="do">
        {step === "later" ? <>
          <span className="soft">Bring it back</span>
          <button className="of-btn" onClick={() => run(() => onLater(item, addDays(today, 1)))}>Tomorrow</button>
          <button className="of-btn" onClick={() => run(() => onLater(item, nextMonday(today)))}>Monday</button>
          <button className="of-btn" onClick={() => run(() => onLater(item, addDays(today, 14)))}>In 2 weeks</button>
          <button className="of-later" onClick={() => setStep("")}>Cancel</button>
        </> : <>
          {canMark && <button className="of-later" disabled={step === "busy"} onClick={() => setStep("later")} aria-label={`Do later: ${item.title}`}>Later</button>}
          {item.openAgain && <button className="of-btn" onClick={item.openAgain}>Open it again</button>}
          {item.failed && <button className="of-btn" onClick={() => onDismiss(item)}>Got it</button>}
          {item.takeBack && <button className="of-btn" onClick={item.takeBack}>Take it back</button>}
          {item.act && <button className="of-btn" onClick={() => (item.write ? onWrite(item) : go(...item.open))}>{item.act}</button>}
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
      <label className="grow">What needs doing<input autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Due (optional)<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      <button className="of-btn main" disabled={busy || !title.trim()}>Add</button>
    </form>
  );
}

function Group({ g, open, onToggle, onMore, go, ...line }) {
  const n = g.items.length;
  const more = g.left.toLocaleString("en-US");
  const count = !CLOSED.includes(g.k) ? n : [n ? `${n} for today` : "Done for today", g.left > 0 && `${more} ${n ? "more" : "left"}`].filter(Boolean).join(", ");
  return (
    <section data-s={g.k} className={`of-group${g.k === "first" ? " first" : ""}`}>
      <h3 id={`g-${g.k}`} className={onToggle ? "" : "of-head"}>
        {onToggle ? (
          <button className="of-head" aria-expanded={open} onClick={onToggle}>
            <span className="name">{g.label}</span>
            {CLOSED.includes(g.k) ? <span className="count">{count}{g.k === "contractors" && g.note ? `. ${g.note}` : ""}</span> : <span className="of-num">{count}</span>}
            <span className="flip">{open ? "Hide" : "Show"}</span>
          </button>
        ) : <>{g.label}<span className="of-num">{n}</span></>}
      </h3>
      {open && (
        <ul className="of-panel" aria-labelledby={`g-${g.k}`}>
          {g.items.map((x) => <Line key={x.key || x.title} item={x} mixed={g.k === "first"} go={go} {...line} />)}
          {(g.left > 0 || SEE_ALL[g.k]) && (
            <li className="of-rest">
              {g.left > 0 && <span className="soft">{n ? `${more} more after ${n === 1 ? "this" : "these"}.` : `That's enough of these for today. ${more} left.`}{g.note && g.k !== "contractors" ? ` ${g.note}.` : ""}</span>}
              {g.left > 0 && <button className="of-link" onClick={() => onMore(g.k)}>{g.left > 5 ? "Show 5 more" : "Show the rest"}</button>}
              {SEE_ALL[g.k] && <button className="of-link" onClick={() => go(...g.to)}>{SEE_ALL[g.k]}</button>}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

export default function Day({ day, status, loading, onUndo, onAdd, onMore, ...line }) {
  const [flipped, setFlipped] = useState({});
  const [panel, setPanel] = useState("");
  useEffect(() => { try { setFlipped(JSON.parse(localStorage.getItem(REMEMBER)) || {}); } catch { /* starts as usual */ } }, []);
  const isOpen = (k) => k === "first" || (flipped[k] ?? !CLOSED.includes(k));
  const flip = (k) => {
    const next = { ...flipped, [k]: !isOpen(k) };
    setFlipped(next);
    try { localStorage.setItem(REMEMBER, JSON.stringify(next)); } catch { /* only for this visit */ }
  };
  const toggle = (k) => setPanel((p) => (p === k ? "" : k));
  const list = panel === "done" ? day.done : panel === "later" ? day.putOff : [];
  return (
    <div className="of-day">
      <div className="of-dayhead">
        <h2>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h2>
        <p>
          {day.done.length > 0 && <><button className="of-link" aria-expanded={panel === "done"} onClick={() => toggle("done")}>{day.done.length} done</button>, </>}
          {day.count} left today
          {day.putOff.length > 0 && <>, <button className="of-link" aria-expanded={panel === "later"} onClick={() => toggle("later")}>{day.putOff.length} put off</button></>}
        </p>
        <button className="of-btn" aria-expanded={panel === "add"} onClick={() => toggle("add")}>Add a task</button>
      </div>
      {panel === "add" && <AddTask onAdd={onAdd} />}
      {list.length > 0 && (
        <ul className="of-panel of-done" aria-label={panel === "done" ? "Done today" : "Put off for later"}>
          {list.map((x) => <li key={x.key}><span>{x.title}{x.by ? <span className="soft"> by {x.by}</span> : ""}{x.sub ? <span className="soft">, {x.sub}</span> : ""}</span>{x.undo && <button className="of-link" onClick={() => onUndo(x)}>Put it back</button>}</li>)}
        </ul>
      )}
      {loading && <p className="of-empty of-panel" role="status">{loading}</p>}
      {!loading && !day.count && <p className="of-empty of-panel">You&apos;re done for today.</p>}
      {day.groups.map((g) => <Group key={g.k} g={g} open={isOpen(g.k)} onToggle={g.k === "first" ? null : () => flip(g.k)} onMore={onMore} {...line} />)}
      <p className="of-status soft">{status}</p>
    </div>
  );
}
