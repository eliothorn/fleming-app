"use client";
// The app's messages and alerts. Conversations are the same ones as in the app.
import { useCallback, useEffect, useRef, useState } from "react";
import { Back, Head, ListHead, Mark, Panes, Pill, brief, call, clock, useOffice, useSettled, useThere } from "./parts";

const ALERT = {
  failed: ["Problem", "red", "alert"], report: ["Reported", "red", "alert"], unmatched: ["Not linked", "amber", "owners"], request: ["Repair", "", "repairs"], assigned: ["Repair", "", "repairs"],
  status: ["Repair", "", "repairs"], inspection: ["Inspection", "", "tasks"], joined: ["Sign-up", "", "bell"],
};
const alertOf = (a) => ALERT[a.kind] || ["Alert", "", "bell"];

const tries = {}; // the same id if Send is pressed again after a dropped connection
// `at` is when the newest message came. `peek` is a conversation that opened by
// itself, which isn't marked read until he does something with it.
export function Thread({ id, at, peek, aim, guard, onChange, tools, focusRef }) {
  const { wide, keep, flying, fly, tell } = useOffice();
  const key = `chat:${id}`;
  const [looked, setLooked] = useState(!peek);
  const look = () => setLooked(true);
  useEffect(() => { if (!peek) setLooked(true); }, [peek]);
  const [t, setT] = useState(null);
  const [text, setText] = useState(keep[key] || "");
  const [error, setError] = useState("");
  const [missed, setMissed] = useState(""); // it didn't load, which the next load that works puts right
  const busy = flying.includes(key); // also when he left while it was going out and came back
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const end = useRef(null);
  const low = useRef(true); // at the newest message, and not reading further up
  const box = useRef(null);
  const load = useCallback(() => call(`/api/messages/thread?conversation=${id}${looked ? "" : "&peek=1"}`).then((d) => { setT(d); setMissed(""); }).catch((e) => setMissed(e.message)), [id, looked]);
  const retry = () => { setMissed(""); load(); };
  useEffect(() => { load(); }, [load, at]);
  const settled = useSettled(Boolean(t));
  useEffect(() => {
    if (!t) return;
    if (aim) box.current?.focus(); else if ((!wide || guard) && document.activeElement === document.body) focusRef?.current?.focus({ preventScroll: true });
  }, [Boolean(t), aim]); // eslint-disable-line react-hooks/exhaustive-deps
  const was = useRef(busy);
  useEffect(() => { 
    if (was.current && !busy) {
      if (!keep[key]) { setText(""); low.current = true; load(); }
      if (document.activeElement === document.body) focusRef?.current?.focus({ preventScroll: true });
    }
    was.current = busy;
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (low.current) end.current?.scrollTo(0, end.current.scrollHeight); }, [t]);
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() || busy || !settled) return;
    setError("");
    tries[id] ||= crypto.randomUUID();
    try { await fly(key, async () => { await call("/api/messages", { conversation: id, id: tries[id], body: text }); delete tries[id]; delete keep[key]; }); onChange(); }
    catch (x) { if (here.current) setError(x.message); else tell(`Your answer to ${t.conversation.title} may not have gone out. ${x.message}`, null, true); }
  };
  if (!t) return missed ? <div className="of-empty" role="status"><p>{missed}</p><button className="of-btn" onClick={retry}>Try again</button></div> : <p className="of-empty" role="status">Opening</p>;
  return (
    <article className="of-item talk" data-s="messages" onPointerDownCapture={look} onKeyDownCapture={look} onWheelCapture={look}>
      <Head mark={{ name: t.conversation.title }} title={t.conversation.title} sub={t.conversation.sub} tools={tools} focusRef={focusRef} />
      <div className="of-thread">
        <div className="msgs" ref={end} tabIndex={0} aria-label="Conversation" onScroll={(e) => { const x = e.currentTarget; low.current = x.scrollHeight - x.scrollTop - x.clientHeight < 40; }}>
          {t.messages.map((m) => (
            <div key={m.id} className={m.mine || m.fromOffice ? "ours" : ""}>
              <span className="soft">{m.author}, {clock(m.at)}</span>
              <p>{m.body}</p>
            </div>
          ))}
        </div>
        {missed && <p className="late" role="alert">New messages here didn&apos;t load. {missed} <button className="of-link" onClick={retry}>Try again</button></p>}
        {t.conversation.closed ? <p className="soft">{t.conversation.closed}</p> : (
          <form onSubmit={send}>
            <label className="of-reply">Answer {t.conversation.title}<textarea ref={box} rows={3} maxLength={2000} readOnly={busy} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value) keep[key] = e.target.value; else delete keep[key]; delete tries[id]; }} /></label>
            {error && <p className="late" role="alert">{error}</p>}
            <div className="row"><button className={`of-btn main${settled || !text.trim() ? "" : " hold"}`} disabled={busy || !text.trim() || !settled}>{busy ? "Sending" : "Send answer"}</button></div>
          </form>
        )}
      </div>
    </article>
  );
}

export const Alert = ({ a, title = a.title, tools, focusRef }) => (
  <article className="of-item short" data-s="messages">
    <Head mark={{ icon: alertOf(a)[2] }} title={title} when={clock(a.at)} tools={tools} focusRef={focusRef} tag={<Pill tone={alertOf(a)[1]}>{alertOf(a)[0]}</Pill>} />
    <div className="of-inside"><p className="of-lead of-body-text">{a.sub || a.title}</p></div>
  </article>
);

export default function Messages({ feed, focus, onChange }) {
  const { wide, keep, places, go, move, sheet } = useOffice();
  const place = (places.messages ||= {});
  const [open, setOpen] = useState(focus || place.pick || null);
  const [chosen, setChosen] = useState(focus || null); // opened by him, and not just first in the list
  const heading = useRef(null);
  const [all, setAll] = useState(false);
  useEffect(() => { if (focus) { setOpen(focus); setChosen(focus); if (wide) requestAnimationFrame(() => document.getElementById(`chat-${focus}`)?.scrollIntoView({ block: "nearest" })); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const chats = all ? feed.chats : feed.chats.filter((c, i) => c.waiting || c.unread || i < 8 || c.id === focus);
  const has = (id) => feed.chats.some((c) => c.id === id) || feed.alerts.some((a) => `alert:${a.id}` === id);
  const cur = has(open) ? open : (feed.chats[0]?.id ?? (feed.alerts[0] && `alert:${feed.alerts[0].id}`));
  useEffect(() => { if (wide && cur) { place.pick = cur; if (cur !== open) setOpen(cur); } }); // it stays put when something newer comes in
  // The window got too narrow for two panes. See List in parts.jsx.
  const roomy = useRef(wide);
  useEffect(() => {
    const narrowed = roomy.current && !wide; roomy.current = wide;
    if (narrowed && !sheet && cur && cur !== focus && (focus || keep[`chat:${cur}`])) move("messages", null, cur);
  }, [wide]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (id) => { if (wide) { setOpen(id); setChosen(id); } else go("messages", null, id); };
  const item = wide ? cur : focus && has(focus) ? focus : null;
  const alert = feed.alerts.find((a) => `alert:${a.id}` === item);
  useThere(place, item && !wide ? item : null, heading);
  return (
    <Panes place={place} icon="messages" open={!wide && item} back={<Back to="Messages" onClick={() => go("messages", null, null, true)} />} list={<>
      <ListHead icon="messages" title="Messages and alerts" />
      {feed.missing.length > 0 && <div className="of-say" role="alert"><span>These didn&apos;t load: {feed.missing.join(", ")}. Refresh to try again.</span></div>}
      <h3 className="of-head">Messages</h3>
      {!feed.chats.length ? <p className="of-empty">{feed.missing.includes("messages") ? "The messages didn't load. Press Refresh to try again." : "No one has written in the app yet."}</p> : (
        <ul className="of-panel of-mails">
          {chats.map((c) => (
            <li key={c.id} id={`chat-${c.id}`} data-row={c.id} className={wide && cur === c.id ? "on" : undefined}>
              <button className="of-mailrow" data-pick="" aria-current={(wide && cur === c.id) || undefined} onClick={() => show(c.id)}>
                <Mark name={c.title} />
                <span className="mid">
                  <b>{c.title}</b>
                  <span className="about">{c.mine ? "You: " : ""}{c.preview.length > 140 ? `${c.preview.slice(0, 137)}...` : c.preview}</span>
                  {c.sub && <span className="acct">{c.sub}</span>}
                  {keep[`chat:${c.id}`] && !(wide && cur === c.id) && <span className="mine">You started an answer. It hasn&apos;t been sent.</span>}
                </span>
                <span className="edge"><span>{brief(c.at)}</span>{c.waiting && <span className="of-tag amber">Not answered</span>}</span>
              </button>
            </li>
          ))}
          {feed.chats.length > chats.length && <li className="of-rest"><button className="of-link" onClick={() => setAll(true)}>Show all {feed.chats.length}</button></li>}
        </ul>
      )}
      <p className="of-status">New messages, and ones to everyone, are started in the Fleming app.</p>
      <h3 className="of-head">Alerts from the last two weeks</h3>
      {!feed.alerts.length ? <p className="of-empty">{feed.missing.some((x) => x !== "messages") ? "Some alerts didn't load. Press Refresh to try again." : "Nothing has happened in the app in the last two weeks."}</p> : (
        <ul className="of-panel of-mails of-alerts">
          {feed.alerts.map((a) => {
            const [word, tone, icon] = alertOf(a); const on = wide && cur === `alert:${a.id}`;
            return (
              <li key={a.id} data-row={`alert:${a.id}`} className={on ? "on" : undefined}>
                <button className="of-alertrow" data-pick="" aria-current={on || undefined} onClick={() => show(`alert:${a.id}`)}>
                  <Mark icon={icon} s={tone === "red" ? "first" : undefined} />
                  <span className="mid"><b>{a.title}</b>{a.sub && <span className="about">{a.sub}</span>}</span>
                  <span className="edge"><span>{brief(a.at)}</span><Pill tone={tone}>{word}</Pill></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>}>
      {item && (alert ? <Alert key={item} a={alert} focusRef={heading} /> : <Thread key={item} id={item} at={feed.chats.find((c) => c.id === item)?.at} peek={chosen !== item} focusRef={heading} onChange={onChange} />)}
    </Panes>
  );
}
