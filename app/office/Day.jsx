"use client";
// The to-do list, with the picked line opened beside it. What goes on the list
// is decided in lib/office/day.js.
import { useEffect, useRef, useState } from "react";
import { addDays, eastern } from "@/lib/office/times";
import { Letter } from "./Email";
import Icon from "./icons";
import { Alert, Thread } from "./Messages";
import { Ghost, Head, Held, Mark, Panes, Pic, Record, STRAY, backToRow, brief, dollars, letGo, shorter, started, useOffice } from "./parts";
import { bill, contractor, renewal, repair, todo } from "./records";

const nextMonday = (today) => { let d = addDays(today, 1); while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1); return d; };

const keyOf = (x) => x.key || x.title;
const kindOf = (x) => String(x.key || "").split(":")[0];
// Where what's typed for a line is kept. A conversation's line gets a new name
// with each message in it, and what's typed there doesn't.
const wordsOf = (k) => String(k || "").replace(/^(chat:[^:]+):.*$/, "$1");
const idOf = (x) => String(x.key || "").slice(String(x.key || "").indexOf(":") + 1);
// Each line's section, which gives it its color and its picture.
const SECTION = { mail: "email", task: "tasks", chat: "messages", alert: "messages", renewal: "renewals", repair: "repairs", contractor: "contractors", todo: "loose", bill: "loose", owners: "owners" };
const sectionOf = (x) => SECTION[kindOf(x)] || "first";
const PICTURE = { first: "alert", bill: "bill" };
// The long lists start closed. Each bar still says how many are waiting.
const CLOSED = ["renewals", "repairs", "contractors", "loose"];
const SEE_ALL = { renewals: "See all renewals", repairs: "See all repairs", contractors: "See the whole list", loose: "See all loose ends" };
const REMEMBER = "fleming-office-open";

// When it's from or due, at the end of the row.
const days = (n) => (n <= 0 ? "Today" : n === 1 ? "1 day" : `${n} days`);
const edgeOf = (x) => {
  if (x.mail) return brief(x.mail.received_at);
  if (x.due) return `Due ${shorter(x.due)}`;
  if (kindOf(x) === "renewal" && x.r.ends) return `${x.r.daysLeft < 0 ? "Ended" : "Ends"} ${shorter(x.r.ends)}`;
  if (kindOf(x) === "repair") return days(x.r.age);
  if (kindOf(x) === "contractor") return dollars(x.r.paid);
  if (kindOf(x) === "todo") return days(x.r.idle);
  if (kindOf(x) === "bill") return dollars(x.r.amount);
  return "";
};
// Initials where the line is about a person or a company, and a picture otherwise.
const nameOf = (x) => ({ mail: () => x.mail.from_name || x.mail.from_email, chat: () => x.title.replace(/^Answer /, ""), renewal: () => x.r.who, contractor: () => x.r.name }[kindOf(x)]?.());

const LaterChoices = ({ busy, onPick, onCancel }) => {
  const today = eastern().date;
  // Near the bottom of the list they would open out of sight.
  const box = useRef(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest" }); }, []);
  return (
    <div className="of-when" ref={box}>
      <span>Bring it back</span>
      <button className="of-btn" disabled={busy} onClick={() => onPick(addDays(today, 1))}>Tomorrow</button>
      <button className="of-btn" disabled={busy} onClick={() => onPick(nextMonday(today))}>Monday</button>
      <button className="of-btn" disabled={busy} onClick={() => onPick(addDays(today, 14))}>In 2 weeks</button>
      <button className="of-later" onClick={onCancel}>Cancel</button>
    </div>
  );
};

function Line({ mixed, item, on, show, go, letters, onDone, onLater, onDismiss, onWrite }) {
  const { wide, keep } = useOffice();
  const [step, setStep] = useState("");
  const run = async (fn) => { setStep("busy"); if (!(await fn())) setStep(""); };
  const canMark = !item.fixed;
  const tag = mixed && /priority/.test(item.tag) ? "" : item.tag;
  const s = sectionOf(item);
  // Settings and the owner check-ins are whole pages, so those still go there.
  const act = () => (["setup", "owners"].includes(item.open?.[0]) ? go(...item.open) : wide ? show(item, "act") : item.write ? onWrite(item) : go(...item.open));
  const edge = edgeOf(item);
  const picture = PICTURE[kindOf(item)] || PICTURE[s] || s;
  const typed = keep[wordsOf(keyOf(item))];
  const mine = !on && (typed?.trim ? Boolean(typed.trim()) : started(typed, item.r && letters[kindOf(item)]?.(item.r)));
  const words = mine ? "You started this. It hasn't been sent." : wide ? item.brief ?? item.sub : item.sub;
  return (
    <li className={`of-line${on ? " on" : ""}${step === "later" ? " asking" : ""}`} data-s={s} data-row={keyOf(item)}>
      {canMark ? <button className="of-check" aria-label={`Check off: ${item.title}`} title="Check off" disabled={step === "busy"} onClick={() => run(() => onDone(item))}><span aria-hidden="true"><Icon name="check" size={17} /></span></button> : <span className="of-check" />}
      {nameOf(item) ? <Mark name={nameOf(item)} /> : <Mark icon={picture} />}
      <div className="what">
        {wide || item.open ? <button className="of-title" data-pick="" aria-current={on || undefined} onClick={() => (wide ? show(item, "row") : go(...item.open))}>{item.title}</button> : <b className="of-title">{item.title}</b>}
        {words && <p className={mine ? "mine" : undefined} title={wide ? item.sub : undefined}>{words}</p>}
      </div>
      <div className="edge">
        {edge && <span className={item.due && item.due < eastern().date ? "late" : undefined}>{edge}</span>}
        {tag && <span className={`of-tag ${/priority/.test(tag) ? "hot" : /decision/.test(tag) ? "amber" : ""}`}>{tag}</span>}
      </div>
      {step === "later" ? <LaterChoices onPick={(day) => run(() => onLater(item, day))} onCancel={() => setStep("")} /> : (
        <div className="do">
          {canMark && <button className="of-later" disabled={step === "busy"} onClick={() => setStep("later")} aria-label={`Do later: ${item.title}`}>Later</button>}
          <span className="acts">
          {item.openAgain && <button className="of-btn" onClick={() => (wide ? show(item, "act") : item.openAgain())}>Open it again</button>}
          {item.failed && <button className="of-btn" onClick={() => onDismiss(item)}>Got it</button>}
          {item.takeBack && <button className="of-btn" onClick={item.takeBack}>Take it back</button>}
          {item.act && <button className="of-btn" onClick={act}><span className="pic"><Icon name={picture} size={17} /></span>{item.act}</button>}
          {!item.act && item.task?.link && <a className="of-btn" href={item.task.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
          </span>
        </div>
      )}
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
      <label className="grow">What needs doing<input autoFocus readOnly={busy} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Due (optional)<input type="date" readOnly={busy} value={due} onChange={(e) => setDue(e.target.value)} /></label>
      <button className="of-btn main" disabled={busy || !title.trim()}>Add</button>
    </form>
  );
}

function Group({ g, open, onToggle, onMore, go, current, ...line }) {
  const n = g.items.length;
  const more = g.left.toLocaleString("en-US");
  const count = !CLOSED.includes(g.k) ? n : [n ? `${n} for today` : "Done for today", g.left > 0 && `${more} ${n ? "more" : "left"}`].filter(Boolean).join(", ");
  const picture = <Pic icon={PICTURE[g.k] || g.k} />;
  return (
    <section data-s={g.k} className={`of-group${g.k === "first" ? " first" : ""}`}>
      <h3 id={`g-${g.k}`} className={onToggle ? "" : "of-head"}>
        {onToggle ? (
          <button className="of-head" aria-expanded={open} onClick={onToggle}>
            {picture}<span className="name">{g.label}</span>
            {CLOSED.includes(g.k) ? <span className="count">{count}{g.k === "contractors" && g.note ? `. ${g.note}` : ""}</span> : <span className="of-num">{count}</span>}
            <span className="flip">{open ? "Hide" : "Show"}<Icon name="down" size={18} /></span>
          </button>
        ) : <>{picture}<span className="name">{g.label}</span><span className="of-num">{n}</span></>}
      </h3>
      {open && (
        <ul className="of-panel" aria-labelledby={`g-${g.k}`}>
          {g.items.map((x) => <Line key={keyOf(x)} item={x} on={current === keyOf(x)} mixed={g.k === "first"} go={go} {...line} />)}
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

// The picked line, opened. Every kind has what it takes to finish it here.
function Opened({ item, aim, by, peek, guard, focusRef, data, leases, repairs, feed, letters, mailed, finishing, onSend, onAct, onFeed, onDone, onLater, onDismiss, go }) {
  const { desk, again, from, keep } = useOffice();
  const [step, setStep] = useState("");
  const run = async (fn) => { setStep("busy"); if (!(await fn())) setStep(""); };
  const kind = kindOf(item);
  const isMail = kind === "mail";
  const tools = item.fixed ? null : step === "later" ? <LaterChoices onPick={(day) => run(() => onLater(item, day))} onCancel={() => setStep("")} /> : <>
    <Held guard={guard} disabled={step === "busy"} onClick={() => setStep("later")}><Icon name="later" size={18} />Later</Held>
    {!isMail && <Held guard={guard} disabled={step === "busy"} onClick={() => run(() => onDone(item))}><Icon name="check" size={18} />Check off</Held>}
  </>;
  const mail = (id) => desk?.mail.find((m) => m.id === id);
  const letterOf = (m, more) => <Letter key={`${m.id}${again[`mail:${m.id}`] || 0}`} m={m} onSend={onSend} onAct={onAct} {...more} />;
  const shared = { title: item.title, sub: item.sub, tools, aim, focusRef, onLeave: () => backToRow(keyOf(item), by) };

  // Asked for with the row's own button, and there's no letter to put the cursor in.
  const body = useRef(null); // the row and letter as they were when he started typing
  useEffect(() => { if (aim && kind !== "chat" && !document.querySelector(".of-pane .of-mail")) focusRef.current?.focus({ preventScroll: true }); }, [aim]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isMail && mail(idOf(item))) return letterOf(mail(idOf(item)), { tools, focusRef });
  if (kind === "chat") return <Thread id={item.open[2]} at={feed?.chats.find((c) => c.id === item.open[2])?.at} peek={peek} aim={aim} guard={guard} tools={tools} focusRef={focusRef} onChange={onFeed} />;
  const alert = kind === "alert" && feed?.alerts.find((a) => `alert:${a.id}` === item.key);
  if (alert) return <Alert a={alert} title={item.title} tools={tools} focusRef={focusRef} />;

  const byId = (rows) => (rows || []).find((r) => String(r.id) === String(item.open?.[2] ?? idOf(item)));
  const [look, found] = { renewal: [renewal, byId(leases)], repair: [repair, byId(repairs)], contractor: [contractor(data?.taxYear), byId(data?.contractors)], todo: [todo, byId(data?.todos)], bill: [bill, byId(data?.bills)] }[kind] || [];
  let r = found; let letter = r && letters[kind]?.(r); let stray = false;
  if (letter) body.current = { r, letter };
  else if (body.current && keep[item.key]) { ({ r, letter } = body.current); stray = true; }
  if (r) {
    const card = look.card(r);
    return <Record {...card} {...shared} sub={kind === "bill" ? item.sub : card.sub} note={stray ? STRAY : item.last} mark={nameOf(item) ? { name: nameOf(item) } : { icon: PICTURE[kind] || SECTION[kind] }} letter={letter && { ...letter, from }} mailed={letter && mailed.get(`${letter.kind}:${letter.refId}`)} buttons={kind === "repair" && finishing(r)} />;
  }
  const origin = kind === "task" && item.open && mail(item.open[2]);
  if (origin) return (
    <article className="of-item" data-s="tasks">
      <Head mark={{ icon: "tasks" }} title={item.title} sub={item.sub} tools={tools} focusRef={focusRef} />
      {letterOf(origin, { inside: "The email it came from" })}
    </article>
  );
  return (
    <Record s={sectionOf(item)} mark={{ icon: PICTURE[sectionOf(item)] || sectionOf(item) }} {...shared} letter={item.letter && { ...item.letter, from }}
      buttons={(item.failed || item.takeBack || (item.act && item.open) || item.task?.link) && <>
        {item.takeBack && <Held guard={guard} className="of-btn main" onClick={item.takeBack}>Take it back</Held>}
        {item.act && item.open && <button className={`of-btn${item.takeBack ? "" : " main"}`} onClick={() => go(...item.open)}>{item.act}</button>}
        {!item.act && item.task?.link && <a className="of-btn" href={item.task.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
        {item.failed && <Held guard={guard} onClick={() => onDismiss(item)}>Got it</Held>}
      </>} />
  );
}

export default function Day({ day, status, loading, notice, onUndo, onAdd, onMore, onDone, onLater, onDismiss, onWrite, opened }) {
  const { wide, places, keep, go } = useOffice();
  const place = (places.today ||= {});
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

  // ── The picked line ──
  // Until he touches something it's whatever is at the top, because the lists
  // come in one after another. From then on it stays his.
  const [picked, setPicked] = useState(place.pick || null);
  const [aim, setAim] = useState({ n: 0, by: "", k: "" });
  const at = useRef(0); // where it stood, so the next line can take its place
  const last = useRef(null);
  const gone = useRef(null); // taken off by him, so nothing typed holds it open
  const guard = useRef({}); // lines that opened by themselves, right where Send was
  const heading = useRef(null);
  const every = day.groups.flatMap((g) => g.items);
  const seen = day.groups.filter((g) => isOpen(g.k)).flatMap((g) => g.items);
  // A conversation's line gets a new name with each message in it, and a lease's
  // when the day it ends is corrected.
  const chat = /^chat:([^:]+)/.exec(picked || "")?.[1];
  let item = picked && every.find((x) => keyOf(x) === picked || (chat && kindOf(x) === "chat" && x.open[2] === chat) || (kindOf(x) === "renewal" && picked.startsWith(`renewal:${x.r.id}-`)));
  if (picked && !item) {
    // Something typed and not sent stays in view when a check takes the line away.
    const words = keep[wordsOf(picked)];
    const typed = last.current && (words?.trim ? words.trim() : words);
    if (typed && gone.current !== picked) item = last.current;
    else { item = seen[Math.min(at.current, seen.length - 1)] || every[0] || null; if (item) guard.current[keyOf(item)] = true; }
  }
  item ||= seen[0] || every[0] || null;
  const current = item && keyOf(item);
  // Before he's touched anything, one that takes another's place also opened by itself.
  const first = useRef(null);
  if (!picked && current) { if (first.current && first.current !== current) guard.current[current] = true; first.current = current; }
  useEffect(() => {
    if (!wide) return;
    if (item) last.current = item;
    const n = seen.findIndex((x) => keyOf(x) === current);
    if (n >= 0) at.current = n;
    if (picked && current !== picked) { setPicked(current); if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true }); }
    place.pick = picked ? current : place.pick;
  });
  // Once everything is in, what he's been looking at stays put.
  useEffect(() => {
    if (!wide || picked || loading || !current) return undefined;
    const t = setTimeout(() => setPicked(current), 1500);
    return () => clearTimeout(t);
  }, [wide, picked, loading, current]);
  const hold = () => { if (wide && !picked && current) setPicked(current); };
  const show = (x, by) => {
    const k = keyOf(x);
    gone.current = null; delete guard.current[k];
    setPicked(k); setAim((a) => ({ n: by === "act" ? a.n + 1 : 0, by, k: wordsOf(k) }));
  };
  const off = (fn) => (x, ...rest) => letGo(gone, keyOf(x), fn)(x, ...rest);
  const doing = { onDone: off(onDone), onLater: off(onLater), onDismiss: off(onDismiss) };
  const letgo = (fn) => letGo(gone, current, fn);
  const finishing = (r) => opened.finishing(r, letgo);
  const onAct = (what, m) => (what === "handled" ? letgo(opened.onAct) : opened.onAct)(what, m);

  return (
    <Panes place={place} icon="today" onTouch={hold} busy={/reading/i.test(loading || "")} blank={loading ? "" : "Nothing is waiting for you."} list={<>
      <div className="of-listhead">
        <Pic icon="today" day="" />
        <div>
          <h2>{new Date(`${eastern().date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</h2>
          <p>
            {day.done.length > 0 && <><button className="of-link" aria-expanded={panel === "done"} onClick={() => toggle("done")}>{day.done.length} done</button>, </>}
            {(!loading || day.count > 0) && `${day.count} left today`}
            {day.putOff.length > 0 && <>, <button className="of-link" aria-expanded={panel === "later"} onClick={() => toggle("later")}>{day.putOff.length} put off</button></>}
          </p>
        </div>
        <button className="of-btn" aria-expanded={panel === "add"} onClick={() => toggle("add")}><Icon name="plus" size={18} />Add a task</button>
      </div>
      {panel === "add" && <AddTask onAdd={onAdd} />}
      {list.length > 0 && (
        <ul className="of-done" aria-label={panel === "done" ? "Done today" : "Put off for later"}>
          {list.map((x) => <li key={x.key}><span>{x.title}{x.by ? <span className="soft"> by {x.by}</span> : ""}{x.sub ? <span className="soft">, {x.sub}</span> : ""}</span>{x.undo && <button className="of-link" onClick={() => onUndo(x)}>Put it back</button>}</li>)}
        </ul>
      )}
      {notice}
      {loading && <p className={`of-empty${/reading/i.test(loading) ? " busy" : ""}`} role="status">{loading}</p>}
      {!loading && !day.count && <p className="of-empty">You&apos;re done for today.</p>}
      {day.groups.map((g) => <Group key={g.k} g={g} open={isOpen(g.k)} current={wide ? current : null} onToggle={g.k === "first" ? null : () => flip(g.k)} onMore={onMore} go={go} show={show} letters={opened.letters} onWrite={onWrite} {...doing} />)}
      {/reading buildium/i.test(loading) && <Ghost rows={day.groups.length ? 4 : 7} />}
      <p className="of-status">{status}</p>
    </>}>
      {wide && item && <Opened key={wordsOf(current)} item={item} aim={aim.k === wordsOf(current) ? aim.n : 0} by={aim.by} peek={aim.k !== wordsOf(current)} guard={guard.current[current]} focusRef={heading} go={go} {...opened} {...doing} {...{ finishing, onAct }} />}
    </Panes>
  );
}
