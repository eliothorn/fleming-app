"use client";
// Email replies: what came in, the reply that's ready, and one button to send it.
import { useEffect, useMemo, useState } from "react";
import { BLANK } from "@/lib/office/letters";
import { Pill, call, clock, plural } from "./parts";

const KIND = {
  emergency: "Emergency", maintenance: "Repair", rent_and_payments: "Rent", lease_and_renewal: "Lease", move_out: "Moving out", owner: "Owner", vendor: "Contractor",
  rental_enquiry: "Asking about a rental", meeting: "Wants to meet", legal_or_complaint: "Legal or complaint", spam_or_phishing: "Spam", no_reply_needed: "No reply needed",
};
// Which section's colour each kind of email borrows.
const COLOR = { maintenance: "repairs", rent_and_payments: "contractors", lease_and_renewal: "renewals", move_out: "renewals", owner: "owners", vendor: "loose", rental_enquiry: "messages", meeting: "messages", legal_or_complaint: "first" };
const OPEN = ["waiting", "ready", "sending"];
const ENDED = { sent: "Sent", answered: "Answered in Gmail", done: "Handled" };

function Letter({ m, claude, onSend, onAct }) {
  const [text, setText] = useState(m.reply || "");
  const [all, setAll] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setText((t) => t || m.reply || ""); }, [m.reply]);
  const n = m.notes || {};
  const isOpen = m.status === "waiting" || m.status === "ready";
  const run = async (what, fn) => { setBusy(what); setError(""); try { await fn(); } catch (e) { setError(e.message); } setBusy(""); };
  const blanks = text.includes(BLANK);
  return (
    <div className="of-letter">
      <div>
        <dl className="of-facts">
          <dt>From</dt><dd>{m.from_name ? `${m.from_name}, ` : ""}<a href={`mailto:${m.from_email}`}>{m.from_email}</a></dd>
          {m.who && <><dt>Who they are</dt><dd>{m.who}{n.web?.length ? <span className="soft"> (from {n.web.map((w, i) => <span key={w.url}>{i ? ", " : ""}<a href={w.url} target="_blank" rel="noreferrer">{w.name}</a></span>)}, so make sure it's the same person)</span> : ""}</dd></>}
          {m.differs && <><dt>Replies go to</dt><dd className="late"><b>{m.to}</b></dd></>}
          <dt>To</dt><dd>{m.mailbox}{m.others.length ? ` and ${m.others.join(", ")}` : ""}</dd>
          {m.attachments.length > 0 && <><dt>Attached</dt><dd>{m.attachments.join(", ")}</dd></>}
        </dl>
        <div className="of-body-text">{m.partial ? "This email couldn't be copied here. Open it in Gmail to read and answer it." : m.body}</div>
        {m.earlier.length > 0 && <details className="of-earlier"><summary>{plural(m.earlier.length, "earlier email")}</summary>{m.earlier.map((e, i) => <div key={i}><b>{e.from}</b> <span className="soft">{e.date}</span><div className="of-body-text">{e.body}</div></div>)}</details>}
      </div>
      <div>
        {m.decide && <p className="of-note late"><b>Your decision:</b> {m.decide} The reply doesn't answer it for you.</p>}
        {(n.check || []).map((x) => <p key={x} className="of-note late">{x}</p>)}
        {(n.more || []).map((x) => <p key={x} className="of-note">{x}</p>)}
        {m.differs && <p className="of-note late">The reply won't go to the address it says it's from. It goes to {m.to}. Make sure that's really them.</p>}
        {m.problem && <p className="of-note late" role="alert">It didn't send. {m.problem}</p>}
        {isOpen && m.partial ? <div className="row">
          {m.link && <a className="of-btn main" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
          <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("handled", () => onAct("handled", m))}>Handled</button>
        </div> : isOpen ? <>
          {!m.reply && <p className="of-note">{m.started ? "There's already a draft for this one in Gmail, so nothing was written here." : m.stuck ? "This one couldn't be written for you, so you'll need to write it." : claude.ready ? "The reply is being written. You can also write your own." : "Replies start being written once the Claude key is added. You can write your own here."}</p>}
          <label className="of-reply">Your reply<textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(22, Math.max(8, 1 + text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 52)), 0)))} /></label>
          {m.others.length > 0 && <label className="of-tick"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Send to everyone on the email</label>}
          {m.check_first && <label className="of-tick"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I've checked the reply and who it's going to</label>}
          {error && <p className="late" role="alert">{error}</p>}
          <div className="row">
            <button className="of-btn main" disabled={Boolean(busy) || !text.trim() || blanks || (m.check_first && !checked)} onClick={() => run("send", () => onSend(m, { text, all, checked }))}>{busy === "send" ? "Sending" : "Send"}</button>
            <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("handled", () => onAct("handled", m))}>No reply needed</button>
            {m.link && <a className="of-link" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
          </div>
        </> : <>
          {m.reply && <><p className="soft">{m.status === "sent" ? "What you sent" : m.status === "sending" ? "On its way out" : "The reply that was written"}</p><div className="of-body-text">{m.reply}</div></>}
          <div className="row">
            {["done", "answered"].includes(m.status) && <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("reopen", () => onAct("reopen", m))}>Put it back to answer</button>}
            {m.link && <a className="of-link" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
          </div>
          {error && <p className="late" role="alert">{error}</p>}
        </>}
        {n.facts?.length > 0 && m.reply && <details className="of-earlier"><summary>Where the reply got its facts</summary><ul>{n.facts.map((f) => <li key={f}>{f}</li>)}</ul></details>}
      </div>
    </div>
  );
}

export function Email({ desk, focus, first, go, onSend, onAct }) {
  const [filter, setFilter] = useState("open");
  const [find, setFind] = useState("");
  const [open, setOpen] = useState(null);
  const target = focus && desk.mail.find((m) => m.id === focus);
  useEffect(() => {
    if (!target) return;
    setFilter(OPEN.includes(target.status) ? "open" : "ended"); setFind(""); setOpen(target.id);
    requestAnimationFrame(() => document.getElementById(`mail-${target.id}`)?.scrollIntoView({ block: "start" }));
  }, [focus, Boolean(target)]); // eslint-disable-line react-hooks/exhaustive-deps

  const rank = { urgent: 0, today: 1, normal: 2, low: 3 };
  const sorted = useMemo(() => [...desk.mail].sort((a, b) => (OPEN.includes(a.status) && OPEN.includes(b.status) ? (rank[a.urgency] ?? 2) - (rank[b.urgency] ?? 2) : 0) || b.received_at.localeCompare(a.received_at)), [desk.mail]); // eslint-disable-line react-hooks/exhaustive-deps
  const test = { open: (m) => OPEN.includes(m.status), ended: (m) => !OPEN.includes(m.status) };
  const words = find.trim().toLowerCase();
  const shown = sorted.filter((m) => (words ? [m.from_name, m.from_email, m.subject, m.summary, m.body].join(" ").toLowerCase().includes(words) : test[filter](m)));
  const accounts = new Set(desk.boxes.map((b) => b.address)).size;

  return (
    <>
      <div className="of-bar">
        <button className="of-chip" aria-pressed={!words && filter === "open"} onClick={() => { setFilter("open"); setFind(""); }}>To answer <span>{desk.mail.filter(test.open).length}</span></button>
        <button className="of-chip" aria-pressed={!words && filter === "ended"} onClick={() => { setFilter("ended"); setFind(""); }}>Handled</button>
        <input type="search" placeholder="Search" aria-label="Search email" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {!shown.length && <p className="of-empty of-panel">{words ? "Nothing matches that search." : filter === "open" ? "No email is waiting for an answer." : "Nothing yet."}</p>}
      {shown.length > 0 && <ul className="of-panel of-mails">
        {shown.map((m) => (
          <li key={m.id} id={`mail-${m.id}`}>
            <button className="of-mailrow" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
              <span className="from"><b>{m.from_name || m.from_email}</b><span className="soft">{clock(m.received_at)}</span></span>
              <span className="about">
                {m.summary || m.subject}
                <span className="of-tags">
                  {OPEN.includes(m.status) && (m.urgency === "urgent" || m.category === "emergency") && <span className="of-tag hot">Urgent</span>}
                  {OPEN.includes(m.status) && m.decide && <span className="of-tag amber">Your decision</span>}
                  {KIND[m.category] && m.category !== "emergency" && <span className="of-tag" data-s={COLOR[m.category]}>{KIND[m.category]}</span>}
                  {accounts > 1 && <span className="soft">{m.mailbox}</span>}
                </span>
              </span>
              <span className="state">{m.problem ? <Pill tone="red">Didn't send</Pill> : m.status === "ready" ? <Pill tone="green">Reply ready</Pill> : m.status === "waiting" ? <Pill tone="amber">No reply yet</Pill> : <Pill>{m.status === "sending" ? "Sending" : ENDED[m.status]}</Pill>}</span>
            </button>
            {open === m.id && <Letter key={m.id} m={m} claude={desk.claude} {...{ onSend, onAct }} />}
          </li>
        ))}
      </ul>}
      <p className="of-intro soft" style={{ marginTop: 14 }}>Handled email is removed from here after a month. It stays in Gmail. <button className="of-link" onClick={() => go("setup")}>Email setup</button></p>
    </>
  );
}

const STATE = {
  on: (b) => `Connected. Last checked ${clock(b.seen)}`,
  quiet: (b) => `Stopped. It hasn't checked in since ${clock(b.seen)}. Copy the script again to reconnect it`,
  off: () => "Not connected yet",
};
const BADGE = { on: ["green", "On"], quiet: ["red", "Stopped"], off: ["amber", "Not set up"] };

function Account({ box, onChange }) {
  const [script, setScript] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(box.state === "off" && !box.through);
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); } };
  const make = async () => {
    setBusy(true); setError("");
    try { const { script: s } = await call("/api/office/mail", { do: "connect", address: box.address }); setScript(s); await copy(s); onChange(); }
    catch (e) { setError(e.message); }
    setBusy(false);
  };
  return (
    <div className="of-off">
      <h3>{box.address} {!box.through && <Pill tone={BADGE[box.state][0]}>{BADGE[box.state][1]}</Pill>}</h3>
      <p className={box.state === "quiet" ? "late" : "soft"}>{box.business}{box.calendar ? ", with its calendar" : ""}. {box.through ? `Its mail already comes in through ${box.through}, so there's nothing to do here` : STATE[box.state](box)}.</p>
      {!open ? <button className="of-link" onClick={() => setOpen(true)}>{box.state === "on" ? "Set it up again" : box.through ? "Set it up separately" : "Show the steps"}</button> : (
        <ol className="of-steps">
          <li>
            <button className="of-btn main" disabled={busy} onClick={make}>{busy ? "Getting it" : script ? "Copy a new script" : "Copy the script"}</button>
            {copied && <span role="status"> Copied.</span>}
            {box.state !== "off" && !script && <span className="soft"> The one in there now stops working when you do this.</span>}
            {error && <span className="late" role="alert"> {error}</span>}
            {script && !copied && <label className="of-reply">Select all of this and copy it<textarea readOnly rows={5} value={script} onFocus={(e) => e.target.select()} /></label>}
          </li>
          <li><a href={`https://script.google.com/create?authuser=${encodeURIComponent(box.address)}`} target="_blank" rel="noreferrer">Open a new Google script</a>. The picture at the top right has to be {box.address}. If it isn&apos;t, click it and switch.</li>
          <li>Click in the code box, select everything, delete it and paste. Then click the disk icon to save.</li>
          <li>In the menu next to Debug, choose <b>setup</b> and click <b>Run</b>.</li>
          <li>Google asks for permission. Click Review permissions, pick {box.address} and click Allow. If it says the app isn&apos;t verified, click Advanced and then the &quot;Go to&quot; link. That warning is there because the script is your own and not from the app store.</li>
          <li>When the box at the bottom says &quot;Connected&quot;, you can close the page. It takes a minute or so, and this page will say it&apos;s connected too.</li>
        </ol>
      )}
    </div>
  );
}

function Question({ q, onSaved }) {
  const [text, setText] = useState(q.answer);
  const [state, setState] = useState("");
  const save = async () => {
    setState("Saving");
    try { await call("/api/office/mail", { do: "answer", topic: q.topic, text }); setState("Saved"); onSaved(); } catch (e) { setState(e.message); }
  };
  return (
    <div className="of-q">
      <label>{q.question}<textarea rows={2} maxLength={800} value={text} onChange={(e) => { setText(e.target.value); setState(""); }} /></label>
      <button className="of-btn" disabled={text.trim() === q.answer.trim() || state === "Saving"} onClick={save}>Save</button>
      <span className="soft" role="status">{state}</span>
    </div>
  );
}

export function EmailSetup({ desk, onChange }) {
  const [address, setAddress] = useState("");
  const [business, setBusiness] = useState("Stephen Fleming Realty");
  const [calendar, setCalendar] = useState(false);
  const [error, setError] = useState("");
  const left = desk.questions.filter((q) => !q.answer).length;
  const add = async (e) => {
    e.preventDefault(); setError("");
    try { await call("/api/office/mail", { do: "connect", address, business, calendar }); setAddress(""); onChange(); } catch (x) { setError(x.message); }
  };
  return (
    <>
      <h3 className="of-h3">Gmail accounts</h3>
      <p className="of-intro soft">Each account gets a small script that runs inside your own Google account. Every 5 minutes it sends new email to this dashboard, where Claude reads it and writes a reply, and it saves the reply as a draft in Gmail too. Nothing is sent to anyone until you press Send.</p>
      <div className="of-panel">
        {desk.boxes.map((b) => <Account key={b.address} box={b} onChange={onChange} />)}
        <details className="of-off">
          <summary>Add another account</summary>
          <form className="of-add" onSubmit={add}>
            <label className="grow">Email address<input type="email" required value={address} onChange={(e) => setAddress(e.target.value)} /></label>
            <label className="grow">Business name<input required value={business} onChange={(e) => setBusiness(e.target.value)} /></label>
            <label className="of-tick"><input type="checkbox" checked={calendar} onChange={(e) => setCalendar(e.target.checked)} /> Use this account&apos;s calendar for appointments</label>
            <button className="of-btn">Add</button>
          </form>
          {error && <p className="late" role="alert">{error}</p>}
        </details>
      </div>
      <h3 className="of-h3">Claude</h3>
      <p className="of-panel of-off">{desk.claude.problem ? <span className="late">{desk.claude.problem}</span> : desk.claude.ready ? `Working. It writes up to ${desk.limit} replies a day.` : "Not connected yet. It needs an API key from platform.claude.com, which is billed separately from the $20 Claude plan. Until then, new email still shows up here without a reply."}</p>
      <h3 className="of-h3">How the office does things</h3>
      <p className="of-intro soft">{left ? `${plural(left, "question")} left. Until one is answered, a reply that needs it says you'll check and get back to them.` : "Replies use these answers. Change one any time."}</p>
      <div className="of-panel of-off">{desk.questions.map((q) => <Question key={q.topic} q={q} onSaved={onChange} />)}</div>
    </>
  );
}
