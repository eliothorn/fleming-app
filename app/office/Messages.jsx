"use client";
// The app's messages and alerts. Conversations are the same ones as in the app.
import { useCallback, useEffect, useRef, useState } from "react";
import { Pill, call, clock } from "./parts";

const ALERT = {
  failed: ["Problem", "red"], report: ["Reported", "red"], unmatched: ["Not linked", "amber"], request: ["Repair"], assigned: ["Repair"],
  status: ["Repair"], inspection: ["Inspection"], joined: ["Sign-up"],
};

function Thread({ id, keep, onChange }) {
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
  if (!t) return <p className="of-empty">{error || "Opening"}</p>;
  return (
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
          <button className="of-btn main" disabled={busy || !text.trim()}>{busy ? "Sending" : "Send answer"}</button>
        </form>
      )}
    </div>
  );
}

export default function Messages({ feed, focus, keep, onChange }) {
  const [open, setOpen] = useState(focus || null);
  const [all, setAll] = useState(false);
  useEffect(() => { if (focus) { setOpen(focus); requestAnimationFrame(() => document.getElementById(`chat-${focus}`)?.scrollIntoView({ block: "start" })); } }, [focus]);
  const chats = all ? feed.chats : feed.chats.filter((c, i) => c.waiting || c.unread || i < 8 || c.id === focus);
  return (
    <>
      {feed.missing.length > 0 && <div className="of-say" role="alert"><span>These didn&apos;t load: {feed.missing.join(", ")}. Refresh to try again.</span></div>}
      <h3 className="of-h3">Messages</h3>
      {!feed.chats.length ? <p className="of-empty of-panel">{feed.missing.includes("messages") ? "The messages didn't load. Press Refresh to try again." : "No one has written in the app yet."}</p> : (
        <ul className="of-panel of-mails">
          {chats.map((c) => (
            <li key={c.id} id={`chat-${c.id}`}>
              <button className="of-mailrow" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
                <span className="from"><b>{c.title}</b><span className="soft">{clock(c.at)}</span></span>
                <span className="about">{c.mine ? "You: " : ""}{c.preview.length > 140 ? `${c.preview.slice(0, 137)}...` : c.preview}{c.waiting && <span className="of-tag amber">Not answered</span>}{keep[`chat:${c.id}`] && open !== c.id && <span className="mine">You started an answer. It hasn&apos;t been sent.</span>}<span className="soft of-acct">{c.sub}</span></span>
                <span className="state" />
              </button>
              {open === c.id && <Thread id={c.id} keep={keep} onChange={onChange} />}
            </li>
          ))}
          {feed.chats.length > chats.length && <li className="of-rest"><button className="of-link" onClick={() => setAll(true)}>Show all {feed.chats.length}</button></li>}
        </ul>
      )}
      <p className="of-status soft">New messages, and ones to everyone, are started in the Fleming app.</p>
      <h3 className="of-h3">Alerts from the last two weeks</h3>
      {!feed.alerts.length ? <p className="of-empty of-panel">{feed.missing.some((x) => x !== "messages") ? "Some alerts didn't load. Press Refresh to try again." : "Nothing has happened in the app in the last two weeks."}</p> : (
        <ul className="of-panel of-alerts">
          {feed.alerts.map((a) => <li key={a.id}><span className="soft">{clock(a.at)}</span><Pill tone={ALERT[a.kind]?.[1]}>{ALERT[a.kind]?.[0] || "Alert"}</Pill><span><b>{a.title}</b>{a.sub && <span className="soft">{a.sub}</span>}</span></li>)}
        </ul>
      )}
    </>
  );
}
