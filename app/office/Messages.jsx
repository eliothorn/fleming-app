"use client";
// The app's messages and alerts. Conversations are the same ones as in the app.
import { useCallback, useEffect, useRef, useState } from "react";
import { Back, Head, ListHead, Mark, Panes, Pill, brief, call, clock, useOffice } from "./parts";

const ALERT = {
  failed: ["Problem", "red", "alert"], report: ["Reported", "red", "alert"], unmatched: ["Not linked", "amber", "owners"], request: ["Repair", "", "repairs"], assigned: ["Repair", "", "repairs"],
  status: ["Repair", "", "repairs"], inspection: ["Inspection", "", "tasks"], joined: ["Sign-up", "", "bell"],
};
const alertOf = (a) => ALERT[a.kind] || ["Alert", "", "bell"];

export function Thread({ id, onChange, tools, focusRef }) {
  const { keep } = useOffice();
  const key = `chat:${id}`;
  const [t, setT] = useState(null);
  const [text, setText] = useState(keep[key] || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const sending = useRef(null); // the same id if Send is pressed again after a dropped connection
  const load = useCallback(() => call(`/api/messages/thread?conversation=${id}`).then(setT).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { end.current?.scrollTo(0, end.current.scrollHeight); }, [t]);
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError("");
    sending.current ||= crypto.randomUUID();
    try { await call("/api/messages", { conversation: id, id: sending.current, body: text }); sending.current = null; setText(""); delete keep[key]; await load(); onChange(); }
    catch (x) { setError(x.message); }
    setBusy(false);
  };
  if (!t) return <p className="of-empty" role="status">{error || "Opening"}</p>;
  return (
    <article className="of-item talk" data-s="messages">
      <Head mark={{ name: t.conversation.title }} title={t.conversation.title} sub={t.conversation.sub} tools={tools} focusRef={focusRef} />
      <div className="of-thread">
        <div className="msgs" ref={end} tabIndex={0} aria-label="Conversation">
          {t.messages.map((m) => (
            <div key={m.id} className={m.mine || m.fromOffice ? "ours" : ""}>
              <span className="soft">{m.author}, {clock(m.at)}</span>
              <p>{m.body}</p>
            </div>
          ))}
        </div>
        {t.conversation.closed ? <p className="soft">{t.conversation.closed}</p> : (
          <form onSubmit={send}>
            <label className="of-reply">Answer {t.conversation.title}<textarea rows={3} maxLength={2000} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value) keep[key] = e.target.value; else delete keep[key]; sending.current = null; }} /></label>
            {error && <p className="late" role="alert">{error}</p>}
            <div className="row"><button className="of-btn main" disabled={busy || !text.trim()}>{busy ? "Sending" : "Send answer"}</button></div>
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
  const { wide, keep, places, go } = useOffice();
  const place = (places.messages ||= {});
  const [open, setOpen] = useState(focus || place.pick || null);
  const [all, setAll] = useState(false);
  useEffect(() => { if (focus) { setOpen(focus); if (wide) requestAnimationFrame(() => document.getElementById(`chat-${focus}`)?.scrollIntoView({ block: "nearest" })); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const chats = all ? feed.chats : feed.chats.filter((c, i) => c.waiting || c.unread || i < 8 || c.id === focus);
  const has = (id) => feed.chats.some((c) => c.id === id) || feed.alerts.some((a) => `alert:${a.id}` === id);
  const cur = has(open) ? open : (feed.chats[0]?.id ?? (feed.alerts[0] && `alert:${feed.alerts[0].id}`));
  useEffect(() => { if (wide && cur) { place.pick = cur; if (cur !== open) setOpen(cur); } }); // it stays put when something newer comes in
  const show = (id) => (wide ? setOpen(id) : go("messages", null, id));
  const item = wide ? cur : focus && has(focus) ? focus : null;
  const alert = feed.alerts.find((a) => `alert:${a.id}` === item);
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
      {item && (alert ? <Alert key={item} a={alert} /> : <Thread key={item} id={item} onChange={onChange} />)}
    </Panes>
  );
}
