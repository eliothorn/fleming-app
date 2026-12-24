"use client";
// Pieces shared by the dashboard's sections.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { BLANK, money } from "@/lib/office/letters";
import { eastern } from "@/lib/office/times";
import Icon from "./icons";

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const written = (o) => (d) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" }) : "");
export const shortDate = written({ month: "short", day: "numeric", year: "numeric" });
export const shorter = written({ month: "short", day: "numeric" });
// The day a moment fell on here. The moment itself is saved in UTC.
const dayOf = (at) => shortDate(eastern(new Date(at)).date);
export const ago = (n) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${plural(n, "day")} ago`);
export const until = (n) => (n < 0 ? `${plural(-n, "day")} late` : n === 0 ? "today" : `in ${plural(n, "day")}`);
export const dollars = (n) => money(n).replace(/\.00$/, "");
// A moment, the way you'd say it: "9:42 AM" today, "Dec 20, 9:42 AM" before that.
export const clock = (at) => {
  if (!at) return "";
  const d = new Date(at); const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const day = eastern(d).date;
  return day === eastern().date ? time : `${shorter(day)}, ${time}`;
};
// The same at the edge of a row: the time today, only the day before that.
export const brief = (at) => (at ? clock(at).split(", ")[0] : "");

export async function call(url, body) {
  const res = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("The connection dropped. Check your internet and try again."); });
  const j = await res.json().catch(() => ({}));
  if (res.ok) return j;
  if (res.status === 401) window.dispatchEvent(new Event("office-signed-out"));
  throw Object.assign(new Error(j.error || "Something went wrong. Try again in a minute."), { signedOut: res.status === 401, status: res.status });
}

// What every section needs from Office.jsx: who's signed in, what's typed and not
// sent, what's being sent right now, and whether there's room for two panes.
export const Shared = createContext(null);
export const useOffice = () => useContext(Shared);

const ROOM = "(min-width: 1100px)";
const watch = (fn) => { const m = window.matchMedia(ROOM); m.addEventListener("change", fn); return () => m.removeEventListener("change", fn); };
export const useWide = () => useSyncExternalStore(watch, () => window.matchMedia(ROOM).matches, () => true);

export const Contact = ({ email, phone }) => (
  <>
    {email && <a className="of-reach" href={`mailto:${email}`}><Icon name="email" size={17} />{email}</a>}
    {phone && <a className="of-reach" href={`tel:${phone.replace(/[^\d+]/g, "")}`}><Icon name="phone" size={17} />{phone}</a>}
    {!email && !phone && "No email or phone in Buildium"}
  </>
);

// Red is late or missing and amber is soon. Anything else is plain text.
export const Pill = ({ tone = "", children }) => <span className={`of-pill ${tone}`}>{children}</span>;
export const Tone = ({ tone, children }) => (tone ? <Pill tone={tone}>{children}</Pill> : children);

// The round mark at the start of a row: initials for a person or a company, a
// picture for a thing. `plain` is a picture without the circle, for a list where
// every row would have the same one.
const initials = (name) => {
  const w = String(name || "").replace(/@.*/, "").split(/ and |[\s.]+/).filter((x) => /^[A-Za-z0-9]/.test(x));
  return ((w[0]?.[0] || "?") + (w[1]?.[0] || "")).toUpperCase();
};
export const Mark = ({ name, icon, s, big, plain }) => (
  <span className={`of-mark${big ? " big" : ""}${plain ? " plain" : ""}`} data-s={s} aria-hidden="true">{icon ? <Icon name={icon} size={big ? 22 : plain ? 20 : 19} /> : <i data-t={initials(name)} />}</span>
);

// A section's picture in a square of its color, before a heading.
export const Pic = ({ icon, day }) => <span className="of-pic" data-day={day} aria-hidden="true"><Icon name={icon} size={17} /></span>;
export const ListHead = ({ icon, title, note, children }) => (
  <div className="of-listhead"><Pic icon={icon} /><div><h2>{title}</h2>{note && <p>{note}</p>}</div>{children}</div>
);
// Rows that are still on their way.
export const Ghost = ({ rows = 7 }) => <div className="of-ghost" aria-hidden="true">{Array.from({ length: rows }, (_, i) => <div key={i}><i /><b /><s /></div>)}</div>;
const PaneGhost = () => <div className="of-ghost pane" aria-hidden="true"><div><i /><b /><s /></div>{[88, 94, 62, 0, 91, 47].map((w, i) => <u key={i} style={{ width: `${w}%` }} />)}</div>;

// One second from when `on` turns true. What opens by itself lands right under the
// mouse, so a second press meant for the last one mustn't work on this one.
export const useSettled = (on = true) => {
  const [ok, setOk] = useState(false);
  useEffect(() => { if (!on) return undefined; const t = setTimeout(() => setOk(true), 1000); return () => clearTimeout(t); }, [on]);
  return ok;
};
// A button that waits that second when its item opened by itself.
export function Held({ guard, disabled, className = "of-btn", ...rest }) {
  const ok = useSettled() || !guard;
  return <button className={`${className}${ok ? "" : " hold"}`} disabled={disabled || !ok} {...rest} />;
}

// The bar with Send shows whole or not at all. While only its top would peek over
// the bottom of the pane, it waits and the message runs on in its place.
export const whole = (el) => el && new IntersectionObserver(([e], eye) => {
  if (!el.isConnected) return eye.disconnect();
  el.toggleAttribute("data-cut", e.isIntersecting && e.intersectionRatio < 0.96);
}, { threshold: [0, 0.01, 0.96, 1] }).observe(el);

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

// ── The two panes ──
// The list at the left and what's picked in it at the right. Where there isn't
// room for both, the item opens over the list, which stays as it was underneath.
// `place` remembers how far down the list was and what was open.
// `busy` draws the shape of an item while the first one is on its way.
export function Panes({ place, list, children, open, back, onTouch, icon, busy, blank = "There's nothing to open here." }) {
  const { wide } = useOffice();
  const box = useRef(null);
  useLayoutEffect(() => { if (wide) box.current.scrollTop = place.top || 0; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Up and down move through the list while the keyboard is in it.
  const keys = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -1e9, End: 1e9 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const rows = [...box.current.querySelectorAll("[data-pick]")];
    const at = rows.findIndex((r) => r.closest("[data-row]") === e.target.closest("[data-row]"));
    if (at < 0) return;
    e.preventDefault();
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + step))];
    next.focus({ preventScroll: true });
    next.closest("[data-row]").scrollIntoView({ block: "nearest" });
    if (wide) next.click();
  };
  return (
    <div className="of-panes" onPointerDownCapture={onTouch} onKeyDownCapture={onTouch} onWheelCapture={onTouch}>
      <div className="of-list" hidden={!wide && Boolean(open)}>
        <div className="of-scroll" ref={box} onKeyDown={keys} onScroll={(e) => { place.top = e.currentTarget.scrollTop; }}>{list}</div>
      </div>
      {(wide || open) && (
        <section className="of-pane" aria-label="What's picked in the list">
          {!wide && back}
          {children || (busy ? <PaneGhost /> : <div className="of-blank">{blank && <><span><Icon name={icon} size={26} /></span><p>{blank}</p></>}</div>)}
        </section>
      )}
    </div>
  );
}
export const Back = ({ to, onClick, children }) => (
  <div className="of-step"><button className="of-btn quiet" onClick={onClick}><Icon name="back" size={18} />Back to {to}</button>{children}</div>
);

// Puts the keyboard back on the row a letter was opened from.
export const backToRow = (id, by, o) => {
  const row = document.querySelector(`[data-row="${CSS.escape(String(id))}"]`);
  (by === "act" ? row?.querySelector(".act .of-btn, .do .acts .of-btn") || row?.querySelector("[data-pick]") : row?.querySelector("[data-pick]"))?.focus(o);
};
// He took this one off the list himself, so nothing typed holds it open. If that
// didn't save, it's as if he never pressed it.
export const letGo = (gone, k, fn) => async (...a) => {
  gone.current = k; let ok = false;
  try { const r = await fn(...a); ok = r !== false && !(typeof r === "string" && r); return r; }
  finally { if (!ok && gone.current === k) gone.current = null; }
};
const lost = () => !document.activeElement || document.activeElement === document.body;
// Where an item opens over its list: the keyboard goes to its heading, and Back
// puts it on the row it came from. `place` outlives both.
export const useThere = (place, id, heading) => {
  const { wide } = useOffice();
  useEffect(() => {
    if (wide) return;
    if (id != null) { place.from = id; if (lost()) heading.current?.focus({ preventScroll: true }); }
    else if (place.from != null) { const from = place.from; delete place.from; if (lost()) backToRow(from, "row", { preventScroll: true }); }
  }, [id, wide]); // eslint-disable-line react-hooks/exhaustive-deps
};

// ── What opens at the right ──
// Whether words typed earlier belong to this letter. An offer that was started isn't
// the start of a follow-up. A W-9 letter is still the same letter when Buildium
// changes what's missing, and it says so when it's opened.
export const started = (words, m) => Boolean(words) && (!m || m.kind !== "renewal" || !words.label || words.label === m.label);
// The heading, what's known, what can be done, and the letter ready to go.
// `aim` goes up each time a button asks for the letter itself.
export function Record({ s, mark, tag, title, sub, note, facts = [], tools, buttons, letter, mailed, aim = 0, onLeave, focusRef, children }) {
  const { wide, keep, write, again, sheet } = useOffice();
  const key = letter && `${letter.kind}:${letter.refId}`;
  const slot = letter && slotOf(letter);
  const [open, setOpen] = useState(!mailed || started(keep[slot], letter));
  const was = useRef(Boolean(mailed));
  useEffect(() => { if (was.current !== Boolean(mailed)) { was.current = Boolean(mailed); setOpen(!mailed); } }, [mailed]);
  // Somebody who was emailed before is emailed again: sending closes the letter
  // the same way, and Undo opens it with his words back in it.
  const turn = again[key] || 0;
  const seen = useRef(turn);
  useEffect(() => { if (seen.current !== turn) { seen.current = turn; setOpen(!mailed || started(keep[slot], letter)); } }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps
  const [asked, setAsked] = useState(0);
  useEffect(() => { if (aim) setOpen(true); }, [aim]);
  const known = facts.filter((d) => d && d[1] != null && d[1] !== "" && d[1] !== false);
  const lead = known.filter((d) => d[2]); // what the letter is about, so it comes before it
  const rest = known.filter((d) => !d[2]);
  // Never two copies of a letter: the one filling the screen has the newer words.
  const writing = Boolean(letter) && wide && open && sheet !== slot;
  const wrote = useRef(writing);
  useEffect(() => { if (wrote.current && !writing && lost()) focusRef?.current?.focus({ preventScroll: true }); wrote.current = writing; }, [writing, focusRef]);
  // When a letter closes, the buttons under it slide to where Send was. They wait
  // a second, so a slow second press on Send does nothing.
  const up = Boolean(letter) && (writing || sheet === slot);
  const wasUp = useRef(up);
  const [calm, setCalm] = useState(false);
  useEffect(() => { if (wasUp.current && !up) setCalm(true); wasUp.current = up; }, [up]);
  useEffect(() => { if (!calm) return undefined; const t = setTimeout(() => setCalm(false), 1000); return () => clearTimeout(t); }, [calm]);
  return (
    <article className={`of-item${writing ? "" : " short"}`} data-s={s}>
      <Head {...{ mark, title, sub, tools, focusRef }} tag={tag} />
      <div className={`of-inside${writing ? " two" : ""}`}>
        {(lead.length > 0 || note) && <div className="of-lead">
          {note && <p className="of-note late">{note}</p>}
          {lead.length > 0 && <dl>{lead.map(([k, v]) => <Pair key={k} k={k} v={v} />)}</dl>}
        </div>}
        {letter && (writing
          ? <Compose key={`${key}${turn}`} mail={letter} aim={aim + asked} onLeave={onLeave} onSent={() => setOpen(false)} />
          : <div className="of-write"><button className="of-btn main" onClick={() => { if (wide) { setOpen(true); setAsked((n) => n + 1); } else write(letter); }}>{letter.label}</button></div>)}
        {(rest.length > 0 || mailed || buttons || children) && <div className="of-more">
          {(rest.length > 0 || mailed) && <dl>
            {mailed && <Pair k="Emailed" v={`${dayOf(mailed.at)}${mailed.by ? ` by ${mailed.by}` : ""}`} />}
            {rest.map(([k, v]) => <Pair key={k} k={k} v={v} />)}
          </dl>}
          {buttons && <div className="row" inert={calm ? "" : undefined}>{buttons}</div>}
          {children}
        </div>}
      </div>
    </article>
  );
}
export function Head({ mark, tag, title, sub, when, tools, focusRef }) {
  return (
    <header className="of-itemhead">
      <Mark {...mark} big />
      <div className="t">
        <h2 className="of-subject" ref={focusRef} tabIndex={-1}>{title}</h2>
        {(sub || tag || when) && <div className="by">{sub && <p>{sub}</p>}{tag && <span className="of-tags">{tag}</span>}{when && <span className="when">{when}</span>}</div>}
      </div>
      {tools && <div className="of-tools">{tools}</div>}
    </header>
  );
}
export const STRAY = "Buildium changed after you started this email, and it may not be needed any more. Check before you send it.";
const LONG = /^(What they wrote|Notes|Contact|Where it stands|Properties|Emails sent|Past terms|Check this)$/;
export const Pair = ({ k, v }) => <div className={LONG.test(k) || k.length > 18 || (typeof v === "string" && (v.length > 48 || /\n/.test(v))) ? `long${/wrote|Notes/.test(k) ? " said" : ""}` : undefined}><dt>{k}</dt><dd>{v}</dd></div>;

// One list: buttons to narrow it, rows, and the picked one at the right.
// A filter's `was` holds names it had in older addresses. `row` says what a row
// shows and `card` what opens. `lead` is a first row that isn't one of the rows.
export function List({ rows, label, heads, name, back, row, card, filters, first, focus, pick, letter, kind, refOf = (r) => r.id, doneLabel, extra, log, onDone, empty = "Nothing here right now.", all, head, tail, lead }) {
  const { wide, places, keep, write, go, move, sheet } = useOffice();
  const place = (places[name] ||= {});
  const isDone = (r) => Boolean(kind && log.done.has(`${kind}:${refOf(r)}`));
  const target = focus && rows.find((r) => String(r.id) === String(focus));
  const [open, setOpen] = useState(target ? target.id : lead?.start ? lead.id : place.pick ?? null);
  const [aim, setAim] = useState({ n: 0, by: "", id: null });
  const [limit, setLimit] = useState(Math.max(25, place.limit || 0));
  const [showDone, setShowDone] = useState(Boolean(target && isDone(target)));
  const at = useRef(0); // where the picked row stood, so the next one can take its place
  const gone = useRef(null); // taken off by him, so nothing typed holds it open
  const heading = useRef(null);

  const left = rows.filter((r) => !isDone(r));
  const finished = rows.filter(isDone);
  const named = filters?.find((f) => f.k === first || f.was?.includes(first)) || filters?.[0];
  // Sent here for one row, so use a button that has that row in it.
  const active = target && named && !named.test(target) ? filters.find((f) => f.test(target)) || named : named;
  const shown = showDone ? finished : active ? left.filter(active.test) : left;

  // The picked one. When it leaves the list the next one takes its place, unless
  // something typed for it would go out of sight without him doing anything.
  const onLead = lead && open === lead.id;
  let now = shown.findIndex((r) => r.id === open);
  const typed = (r) => Boolean(kind && r && keep[`${kind}:${refOf(r)}`]);
  const last = place.last; // the row and letter that were open, as they were then
  const held = now < 0 && !onLead && gone.current !== open && (rows.find((r) => r.id === open && typed(r)) || (last?.row.id === open && typed(last.row) && last.row));
  const moved = now < 0 && !held && !onLead;
  if (moved) now = open == null ? 0 : Math.min(at.current, shown.length - 1);
  const cur = onLead ? null : held || shown[now] || null;
  const item = wide ? cur : target;
  // A letter he's in the middle of stays when Buildium takes away the reason for
  // it. Owners' letters are taken away on purpose, while they're being sent.
  const current = item ? letter?.(item) : null;
  const stray = Boolean(wide && item && last?.row.id === item.id && typed(item) && ((!current && kind !== "owner") || !rows.some((r) => r.id === item.id)));
  const mail = current || (stray ? last.letter : null);
  useEffect(() => {
    if (now >= 0) at.current = now;
    if (cur && current && !stray) place.last = { row: cur, letter: current };
    if (!wide) return;
    if (cur && cur.id !== open) { const next = open != null; setOpen(cur.id); if (next && document.activeElement === document.body) heading.current?.focus({ preventScroll: true }); }
    if (cur || onLead) place.pick = onLead ? lead.id : cur.id;
  });
  useEffect(() => { place.limit = limit; }, [limit]); // eslint-disable-line react-hooks/exhaustive-deps
  const guard = useRef({}); // rows that opened by themselves, right where Send was
  const after = useRef(false); // the first row's button was just pressed
  if (moved && (open != null || after.current) && cur) guard.current[cur.id] = true;

  useEffect(() => {
    if (!target) return;
    setOpen(target.id); setShowDone(isDone(target)); setLimit((n) => Math.max(n, shown.indexOf(target) + 1));
    if (wide) requestAnimationFrame(() => document.getElementById(`row-${target.id}`)?.scrollIntoView({ block: "center" }));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  // The first row was dealt with, so the list itself is next.
  useEffect(() => { if (lead?.passed) { after.current = true; setOpen(null); } }, [lead?.passed]);
  // The last one taken off was put back, so there's nothing left to look at there.
  useEffect(() => { if (showDone && !finished.length) { after.current = true; setShowDone(false); setOpen(null); } }, [showDone, finished.length]);
  // The window got too narrow for two panes. The one he was on stays in view when
  // the address still has an older one, or when he'd started writing to it.
  // A letter that fills the screen stays, and so does the address under it.
  const roomy = useRef(wide);
  useEffect(() => {
    const narrowed = roomy.current && !wide; roomy.current = wide;
    if (!narrowed || sheet || String(open) === String(focus)) return;
    const row = rows.find((r) => r.id === open);
    if (focus || typed(row)) move(name.split("-")[0], first, row?.id);
  }, [wide]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (k) => { setShowDone(false); setLimit(25); setOpen(null); pick(k); };
  const show = (id, by) => {
    gone.current = null; after.current = false; delete guard.current[id];
    setOpen(id); setAim((a) => ({ n: by === "act" ? a.n + 1 : 0, by, id }));
  };
  const openRow = (r) => (wide ? show(r.id, "row") : go(name.split("-")[0], first, r.id));
  const taken = (fn) => letGo(gone, open, fn);

  const mine = (r) => (kind ? log.mailed.get(`${kind}:${refOf(r)}`) : null);
  useThere(place, target?.id, heading);
  return (
    <Panes place={place} icon={name.split("-")[0]} open={Boolean(target)} back={<Back to={back} onClick={() => go(name.split("-")[0], first, null, true)} />}
      list={<>
        {head}
        {lead && wide && lead.row(open === lead.id, (by) => show(lead.id, by))}
        {lead?.then}
        {filters && <Chips items={filters.map((f) => ({ ...f, n: left.filter(f.test).length }))} active={showDone ? null : active.k} pick={choose} />}
        {!showDone && active?.note && shown.length > 0 && <p className="of-intro">{active.note}</p>}
        <div className="of-panel">
          {shown.length === 0 ? (
            <div className="of-empty"><p>{active?.empty || empty}</p>{all && active !== filters[0] && left.some(filters[0].test) && <button className="of-btn" onClick={() => choose(filters[0].k)}>{all}</button>}</div>
          ) : (
            <table aria-label={label}>
              <thead><tr><th scope="col">{heads[0]}</th><th scope="col" className="edge">{heads[1]}</th>{letter && <th scope="col" className="act">Email</th>}</tr></thead>
              {shown.slice(0, limit).map((r) => {
                const x = row(r); const mailed = mine(r); const ask = letter?.(r); const on = wide && cur?.id === r.id;
                return (
                  <tbody key={r.id} id={`row-${r.id}`} data-row={r.id} className={on ? "on" : undefined}><tr>
                    <td className="who">
                      <Mark {...x.mark} />
                      <div>
                        <span className="nm"><button className="of-name" data-pick="" aria-current={on || undefined} onClick={() => openRow(r)}>{x.name}</button>{x.tag}</span>
                        {x.line && <small>{x.line}</small>}
                        {kind && started(keep[`${kind}:${refOf(r)}`], ask) ? <small className="mine">You started this email. It hasn&apos;t been sent.</small> : mailed && <small className="sent"><Icon name="check" size={16} />Emailed {dayOf(mailed.at)}</small>}
                      </div>
                    </td>
                    <td className="edge">{x.edge}{x.under && <small>{x.under}</small>}</td>
                    {letter && <td className="act">{ask && <button className="of-btn" onClick={() => (wide ? show(r.id, "act") : write(ask))}>{ask.label}</button>}</td>}
                  </tr></tbody>
                );
              })}
            </table>
          )}
          {(shown.length > limit || finished.length > 0) && (
            <div className="of-foot">
              {shown.length > limit && <button className="of-btn" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, shown.length - limit)} more</button>}
              {finished.length > 0 && <button className="of-link" onClick={() => { setShowDone(!showDone); setOpen(null); }}>{showDone ? "Back to the list" : `Show the ${finished.length} taken off`}</button>}
            </div>
          )}
        </div>
        {tail}
      </>}>
      {onLead && wide ? lead.pane : item && (
        <Record key={item.id} {...card(item)} {...(stray ? { note: STRAY } : {})} letter={mail} mailed={mine(item)} aim={aim.id === item.id ? aim.n : 0} focusRef={heading} onLeave={() => backToRow(item.id, aim.by)}
          buttons={(doneLabel || extra) && <>
            {extra?.(item, taken)}
            {doneLabel && <Held guard={guard.current[item.id]} onClick={() => taken(onDone)(kind, refOf(item), !isDone(item))}>{isDone(item) ? "Put it back on the list" : doneLabel}</Held>}
          </>} />
      )}
    </Panes>
  );
}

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
  if (!step) return <><button className="of-btn" onClick={() => setStep("ask")}><Icon name="check" size={18} />Mark finished</button>{error && <span className="late" role="alert">{error}</span>}</>;
  return (
    <div className="of-ask">
      <p>Mark this completed in Buildium? If the resident uses the app, they get a notification.</p>
      <button className="of-btn main" disabled={step === "busy"} onClick={go}>{step === "busy" ? "Saving" : "Yes, it's finished"}</button>
      <button className="of-btn" disabled={step === "busy"} onClick={() => setStep("")}>Cancel</button>
    </div>
  );
}

// The new rent, typed once, goes into the offer's own sentence. If that sentence
// has been rewritten the letter is left alone.
const inSentence = (rent) => {
  const n = Number(rent.replace(/[$,\s]/g, ""));
  return `$${n > 0 ? dollars(n).slice(1) : BLANK} a month`;
};
const OF = { renewal: "renewals", repair: "repairs", contractor: "contractors", owner: "owners" };

// The letter. It sits in the right-hand pane, or fills the screen (`modal`) where
// there's no room for one. `keep` holds what's been typed and not sent, so
// leaving it loses nothing. Send waits a second in every letter, because a second
// press on whatever opened it can land right there.
export const plain = (m) => ({ to: m.to || "", subject: m.subject, text: m.text, rent: "" });
// Where a letter's typed words are kept. One that failed and was opened again has
// its own place, because two of them can be about the same repair.
export const slotOf = (m) => (m.failed ? `failed:${m.failed}` : `${m.kind}:${m.refId}`);
// Whether Buildium says something else now than when the words were started.
const differs = (was, now) => Boolean(was) && ["to", "subject", "text"].some((k) => was[k] !== now[k]);
export function Compose({ mail: given, stray, modal, aim, onClose, onLeave, onSent }) {
  const { me, keep, flying, sendLetter, tell, redraw } = useOffice();
  const box = useRef(null);
  const [mail, setMail] = useState(given);
  const key = `${mail.kind}:${mail.refId}`;
  const slot = slotOf(mail);
  const [had, setHad] = useState(() => { const x = keep[slot]; return started(x, mail) ? x : undefined; });
  const [fresh, setFresh] = useState(() => plain(given));
  const [form, setForm] = useState(() => { const { was, label, ...words } = had || {}; return { ...fresh, ...words }; });
  const was = useRef(had ? had.was : fresh); // the letter as it stood when he started on it
  const [error, setError] = useState("");
  const [wait, setWait] = useState(1);
  const settled = !wait;
  const [changed, setChanged] = useState(() => differs(had?.was, fresh));
  const here = useRef(false);
  const busy = flying.includes(key); // also when he left this letter and came back
  const { to, subject, text, rent } = form;
  const blanks = `${subject}${text}`.includes(BLANK);
  const asksRent = mail.rent !== undefined;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => { if (!wait) return undefined; const t = setTimeout(() => setWait(0), 1000); return () => clearTimeout(t); }, [wait]);
  // It stays open while the lists are checked, so a new address or a different
  // letter for this person shows here too. What he typed is never replaced.
  const adopt = () => { const next = plain(given); setMail(given); setFresh(next); setForm(next); setHad(undefined); was.current = next; setChanged(false); setError(""); delete keep[slot]; setWait((n) => n + 1); redraw(); };
  const facts = JSON.stringify([given.label, given.to, given.subject, given.text, given.rent]);
  const showing = useRef(facts);
  useEffect(() => {
    if (showing.current === facts || busy) return;
    showing.current = facts;
    if (keep[slot]) setChanged(true); else adopt();
  }, [facts, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closed properly on the way out, so the keyboard goes back to where it was.
  useLayoutEffect(() => {
    if (!modal) return undefined;
    const d = box.current;
    d.showModal(); d.querySelector("input").focus();
    return () => d.close();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useRef(0);
  useEffect(() => { 
    if (aim > before.current) {
      box.current.querySelector("input").focus();
      // On a short screen the facts would leave no room for the letter.
      const pane = !modal && box.current.closest(".of-item");
      if (pane && pane.getBoundingClientRect().bottom - box.current.getBoundingClientRect().top < 430) box.current.scrollIntoView({ block: "start" });
    }
    before.current = aim; }, [aim]);

  const change = (part) => {
    const next = { ...form, ...part };
    setForm(next);
    if (Object.keys(fresh).every((k) => next[k] === fresh[k])) { delete keep[slot]; was.current = fresh; } else keep[slot] = { ...next, label: mail.label, was: was.current };
  };
  const setRent = (value) => change({ rent: value, text: text.replace(inSentence(rent), () => inSentence(value)) });
  const send = async (e) => {
    e.preventDefault();
    if (busy || blanks || !settled) return;
    setError("");
    // Kept until it's really gone, so one that fails stays as he sent it.
    keep[slot] = { ...form, label: mail.label, was: was.current };
    try { await sendLetter(mail, form); onSent?.(); }
    catch (x) { if (here.current) setError(x.message); else tell(`Your email to ${to} may not have gone out. ${x.message}`, null, true); }
  };
  // Enter in a one-line box would send a half-finished letter.
  const keys = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault();
    if (e.key === "Escape" && !modal) { e.preventDefault(); onLeave?.(); }
  };
  return (
    <dialog ref={box} open={modal ? undefined : true} className={`of-mail${modal ? " sheet" : ""}`} data-s={OF[mail.kind]} aria-labelledby="of-mail-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={send} onKeyDown={keys}>
        <h3 id="of-mail-title"><Icon name="email" size={19} />{mail.heading || "Email"} to {mail.title}</h3>
        {stray && <p className="of-note late" role="status">{STRAY}</p>}
        {changed && !stray && <p className="of-note late" role="status">Buildium changed after you started this{given.to && given.to !== to ? `, and their email there is now ${given.to}` : ""}. Check it before you send it. <button type="button" className="of-link" onClick={adopt}>Start over</button></p>}
        {had && !changed && !stray && <p className="of-note">This is the one you started earlier. <button type="button" className="of-link" onClick={adopt}>Start over</button></p>}
        {asksRent && (
          <label className="rent">New rent a month
            <span><input inputMode="decimal" autoComplete="off" value={rent} onChange={(e) => setRent(e.target.value)} placeholder="$" />{mail.rent > 0 && <span className="soft">Now {dollars(mail.rent)}</span>}</span>
            {rent && !text.includes(inSentence(rent)) && <span className="late">You changed that sentence in the letter, so put the rent there too.</span>}
          </label>
        )}
        <label className="line"><span>To</span><input type="email" required value={to} onChange={(e) => change({ to: e.target.value })} placeholder="No email in Buildium, type one here" /></label>
        <label className="line"><span>Subject</span><input required maxLength={200} value={subject} onChange={(e) => change({ subject: e.target.value })} /></label>
        <div className="write"><div className="over">
          <label className="text"><span>Message</span><textarea required value={text} onChange={(e) => change({ text: e.target.value })} /></label>
        </div>
        <div className="foot" ref={whole}>
          {error && <p className="late" role="alert">{error}</p>}
          <div className="row">
            <button className={`of-btn main${settled || blanks ? "" : " hold"}`} disabled={busy || blanks || !settled}>{busy ? "Sending" : "Send"}</button>
            {modal && <button type="button" className="of-btn" disabled={busy} onClick={onClose}>Close</button>}
            <p className={blanks ? "late" : "soft"}>{blanks ? (asksRent ? "Type the new rent first." : `Fill in each ${BLANK} before sending.`) : given.from ? `This goes out from ${given.from}.` : `Replies go to ${me.email}, and you'll get a copy.`}</p>
          </div>
        </div></div>
      </form>
    </dialog>
  );
}
