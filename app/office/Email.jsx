"use client";
// Email replies: what came in, the reply that's ready, and one button to send it.
import { useEffect, useMemo, useRef, useState } from "react";
import { BLANK } from "@/lib/office/letters";
import { Back, Chips, Head, ListHead, Mark, Panes, Pill, brief, call, clock, plural, useOffice, useSettled, useThere, whole } from "./parts";

const WAITING = ["waiting", "ready"];
const ENDED = { sending: "Sending", sent: "Sent", answered: "Answered in Gmail", done: "Handled" };
const WRITTEN_FOR = 4 * 864e5; // lib/office/mail/box.js leaves older ones alone
const BOUNCE = /^(mailer-daemon|postmaster)@/i; // lib/office/mail/box.js keeps these on the list
const RANK = { urgent: 0, today: 1, normal: 2, low: 3 };
const isWaiting = (m) => WAITING.includes(m.status);
const isUrgent = (m) => m.urgency === "urgent" || m.category === "emergency";

const Tags = ({ m }) => <>
  {isWaiting(m) && isUrgent(m) && <span className="of-tag hot">Urgent</span>}
  {isWaiting(m) && m.decide && <span className="of-tag amber">Your decision</span>}
  {isWaiting(m) && m.category === "meeting" && <span className="of-tag">Wants to meet</span>}
</>;

// "Priya Raman, resident in Buildium" is only "Resident in Buildium" under her name.
const whoOf = (m) => {
  const name = `${m.from_name || ""}, `;
  if (!m.from_name || !m.who.startsWith(name)) return m.who;
  const rest = m.who.slice(name.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

// The email and the reply that goes with it. `inside` is a heading to use in
// place of its own, for a task that came from an email.
export function Letter({ m, tools, onSend, onAct, focusRef, inside }) {
  const { desk, keep, flying, tell } = useOffice();
  const claude = desk.claude;
  const key = `mail:${m.id}`;
  const [text, setText] = useState(keep[key] ?? m.reply ?? "");
  const [all, setAll] = useState(false);
  const [checked, setChecked] = useState(false);
  const [doing, setBusy] = useState("");
  const [error, setError] = useState("");
  const here = useRef(false);
  // Also when he left this email while it was going out and came back to it.
  const busy = flying.includes(key) ? "send" : doing;
  // The next email opens by itself after one is sent, so a second press on the
  // same spot must not send that one too.
  const settled = useSettled();
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // The reply can change while the email is open. What he typed himself stays.
  const was = useRef(m.reply);
  useEffect(() => {
    if (was.current === m.reply) return;
    was.current = m.reply; setChecked(false);
    if (keep[key] === undefined) setText(m.reply || "");
  }, [m.reply, keep, key]);
  const n = m.notes || {};
  const isOpen = isWaiting(m);
  const type = (value) => { setText(value); if (value === (m.reply || "")) delete keep[key]; else keep[key] = value; };
  const run = async (what, fn) => {
    setBusy(what); setError("");
    try { await fn(); } catch (e) { if (here.current) setError(e.message); else tell(`Look at the email from ${m.from_name || m.from_email} again. ${e.message}`, null, true); }
    setBusy("");
  };
  const blanks = text.includes(BLANK);
  useEffect(() => { setError(""); }, [m.status]);
  // The answer got lost on the way back, but the server has it and it's going out.
  const went = ["sending", "sent"].includes(m.status) && keep[key]?.trim() === m.reply?.trim();
  const Shell = inside ? "div" : "article";
  const writing = isOpen && !m.partial;
  const bare = !writing && !m.reply && !keep[key]?.trim(); // nothing to put beside the email
  const facts = n.facts?.length > 0 && m.reply && <details className="of-earlier"><summary>Where the reply got its facts</summary><ul>{n.facts.map((f) => <li key={f}>{f}</li>)}</ul></details>;
  return (
    <Shell className={`${inside ? "of-inner" : "of-item"}${writing ? "" : " short"}`} data-s="email">
      {!inside && <Head mark={{ name: m.from_name || m.from_email }} title={m.summary || m.subject} tools={tools} focusRef={focusRef} when={clock(m.received_at)}
        sub={<>{m.from_name ? `${m.from_name}, ` : ""}<a href={`mailto:${m.from_email}`}>{m.from_email}</a></>} tag={isWaiting(m) ? <Tags m={m} /> : <span className="of-tag">{ENDED[m.status]}</span>} />}
      <div className={`of-letter${bare ? " bare" : ""}`}>
        <div className="came">
          {inside && <h3 className="of-h3">{inside}</h3>}
          <dl className="of-facts">
            {inside && <Fact k="From">{m.from_name ? `${m.from_name}, ` : ""}<a href={`mailto:${m.from_email}`}>{m.from_email}</a></Fact>}
            {m.summary && <Fact k="Subject"><b>{m.subject}</b></Fact>}
            {m.who && <Fact k="Who they are">{whoOf(m)}{n.web?.length ? <span className="soft"> (from {n.web.map((w, i) => <span key={w.url}>{i ? ", " : ""}<a href={w.url} target="_blank" rel="noreferrer">{w.name}</a></span>)}, so make sure it&apos;s the same person)</span> : ""}</Fact>}
            {m.differs && <Fact k="Replies go to"><b className="late">{m.to}</b></Fact>}
            <Fact k="To">{m.mailbox}{m.others.length ? ` and ${m.others.join(", ")}` : ""}</Fact>
            {inside && <Fact k="Received">{clock(m.received_at)}</Fact>}
            {m.attachments.length > 0 && <Fact k="Attached">{m.attachments.join(", ")}</Fact>}
          </dl>
          <div className="of-body-text">{m.partial ? "This email couldn't be copied here. Open it in Gmail to read and answer it." : m.body}</div>
          {m.earlier.length > 0 && <details className="of-earlier"><summary>{plural(m.earlier.length, "earlier email")}</summary>{m.earlier.map((e, i) => <div key={i}><b>{e.from}</b> <span className="soft">{e.date}</span><div className="of-body-text">{e.body}</div></div>)}</details>}
        </div>
        <div className="goes">
          {m.decide && <p className="of-note late"><b>Your decision:</b> {m.decide} The reply doesn&apos;t answer it for you.</p>}
          {(n.check || []).map((x) => <p key={x} className="of-note late">{x}</p>)}
          {(n.more || []).map((x) => <p key={x} className="of-note">{x}</p>)}
          {m.differs && <p className="of-note late">The reply won&apos;t go to the address it says it&apos;s from. It goes to {m.to}. Make sure that&apos;s really them.</p>}
          {m.problem && <p className="of-note late" role="alert">{/Sent mail/.test(m.problem) ? "" : "It didn't send. "}{m.problem}</p>}
          {isOpen && m.partial ? <div className="row">
            {m.link && <a className="of-btn main" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
            <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("handled", () => onAct("handled", m))}>Handled</button>
          </div> : isOpen ? <>
            {!m.reply && <p className="of-note">{m.started ? "There's already a draft for this one in Gmail, so nothing was written here." : m.stuck && BOUNCE.test(m.from_email) ? "This may mean an email of yours didn't arrive. Read it to see which one, then press No reply needed." : m.stuck ? "This one couldn't be written for you, so you'll need to write it." : claude.problem || Date.parse(m.received_at) < Date.now() - WRITTEN_FOR ? "No reply is being written for this one right now. You can write your own here." : claude.ready ? "The reply is being written. You can also write your own." : "Replies start being written once the Claude key is added. You can write your own here."}</p>}
            <div className="of-answer">
              <div className="over">
              <label className="of-reply"><span>Your reply</span><textarea value={text} onChange={(e) => type(e.target.value)} rows={Math.min(22, Math.max(8, 1 + text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 52)), 0)))} /></label>
              {n.movedText && text.trim() !== n.movedText.trim() && <><p className="of-label">What you wrote before they wrote again</p><div className="of-body-text sunk">{n.movedText}</div></>}
              {facts}
              </div>
              <div className="foot" ref={whole}>
              {m.others.length > 0 && <label className="of-tick"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Send to everyone on the email</label>}
              {m.check_first && <label className="of-tick"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I&apos;ve checked the reply and who it&apos;s going to</label>}
                {error && <p className="late" role="alert">{error}</p>}
                <div className="row">
                  <button className={`of-btn main${settled || !text.trim() || blanks || (m.check_first && !checked) ? "" : " hold"}`} disabled={Boolean(busy) || !settled || !text.trim() || blanks || (m.check_first && !checked)} onClick={() => run("send", () => onSend(m, { text, all, checked }))}>{busy === "send" ? "Sending" : "Send reply"}</button>
                  <button className={`of-btn${settled ? "" : " hold"}`} disabled={Boolean(busy) || !settled} onClick={() => run("handled", () => onAct("handled", m))}>No reply needed</button>
                  {blanks && <p className="late">Fill in each {BLANK} before sending.</p>}
                  {m.link && <a className="of-link" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
                </div>
              </div>
            </div>
          </> : <>
            {keep[key]?.trim() && !went && <><p className="of-note late">What you typed here wasn&apos;t sent. If a newer email came in from them, answer that one.</p><div className="of-body-text sunk">{keep[key]}</div></>}
            {m.reply && <><p className="of-label">{m.status === "sent" ? "What you sent" : m.status === "sending" ? "On its way out" : "The reply that was written"}</p><div className="of-body-text sunk">{m.reply}</div></>}
            <div className="row">
              {["done", "answered"].includes(m.status) && <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("reopen", () => onAct("reopen", m))}>Put it back to answer</button>}
              {m.link && <a className="of-link" href={m.link} target="_blank" rel="noreferrer">Open in Gmail</a>}
            </div>
            {error && <p className="late" role="alert">{error}</p>}
          </>}
          {!writing && facts}
        </div>
      </div>
    </Shell>
  );
}
const Fact = ({ k, children }) => <div><dt>{k}</dt><dd>{children}</dd></div>;

export function Email({ focus, first, pick, move, onSend, onAct }) {
  const { wide, places, desk, keep, again, go, sheet } = useOffice();
  const place = (places.email ||= {});
  const sorted = useMemo(() => [...desk.mail].sort((a, b) => (isWaiting(a) && isWaiting(b) ? (RANK[a.urgency] ?? 2) - (RANK[b.urgency] ?? 2) : 0) || b.received_at.localeCompare(a.received_at)), [desk.mail]);
  const queue = sorted.filter(isWaiting);
  const handled = sorted.filter((m) => !isWaiting(m));
  const filter = first === "handled" ? "handled" : "open";
  const shown = filter === "handled" ? handled : queue;
  const accounts = new Set(desk.boxes.map((b) => b.address)).size;
  const [held, setHeld] = useState(place.pick || null);
  const heading = useRef(null);
  const chosen = focus && desk.mail.find((x) => x.id === focus);
  // With nothing chosen the first one is open. It stays open when newer email
  // comes in above it, and while there's something typed in it.
  const kept = desk.mail.find((x) => x.id === held && (shown.includes(x) || (filter === "open" && keep[`mail:${x.id}`]?.trim())));
  // Sent here for one that's been cleaned up since. Another one in its place would
  // look like the one he asked for.
  const lost = focus && !chosen ? "That email isn't here any more." : "";
  const m = chosen || (wide && !lost ? kept || shown[0] : null);
  useEffect(() => { if (wide && m) { place.pick = m.id; if (held !== m.id) setHeld(m.id); } });
  // One that opened by itself, or in place of the list, puts the keyboard on its heading.
  const user = useRef(false);
  useEffect(() => {
    if (chosen && !user.current && (!wide || document.activeElement === document.body)) heading.current?.focus({ preventScroll: true });
    // Opened from Search or a link, so its row can be far down the list.
    if (wide && chosen && !user.current) requestAnimationFrame(() => document.getElementById(`mail-${chosen.id}`)?.scrollIntoView({ block: "nearest" }));
    user.current = false;
  }, [chosen?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useThere(place, wide ? null : chosen?.id, heading);
  // The window got too narrow for two panes. A reply he'd started stays in view.
  const roomy = useRef(wide);
  useEffect(() => {
    const narrowed = roomy.current && !wide; roomy.current = wide;
    if (narrowed && !sheet && !chosen && held && keep[`mail:${held}`]?.trim()) move("email", first, held);
  }, [wide]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once it's dealt with the next one opens.
  const then = async (fn) => {
    const place = queue.findIndex((x) => x.id === m.id);
    const left = queue.filter((x) => x.id !== m.id);
    const next = left[place] || left[0];
    const here = window.location.hash;
    await fn();
    if (place >= 0 && window.location.hash === here) { setHeld(null); move("email", null, next?.id); }
  };
  const show = (id) => { if (wide) { user.current = true; move("email", filter === "handled" ? "handled" : null, id); } else go("email", filter === "handled" ? "handled" : null, id); };
  const at = m ? shown.findIndex((x) => x.id === m.id) : -1;
  const step = (by) => move("email", first, shown[at + by].id);

  return (
    <Panes place={place} icon="email" open={Boolean(chosen)} blank={lost || undefined} back={<Back to="Email" onClick={() => go("email", first, null, true)}>
        {at >= 0 && shown.length > 1 && <span className="turn">
          <span>{at + 1} of {shown.length}</span>
          <button className="of-btn" disabled={at === 0} onClick={() => step(-1)}>Previous</button>
          <button className="of-btn" disabled={at === shown.length - 1} onClick={() => step(1)}>Next</button>
        </span>}
      </Back>}
      list={<>
        <ListHead icon="email" title="Email" />
        <Chips items={[{ k: "open", label: "To answer", n: queue.length }, { k: "handled", label: "Handled" }]} active={filter} pick={pick} />
        {lost && !wide && <p className="of-intro" role="status">{lost}</p>}
        {!shown.length && <div className="of-empty"><p>{filter === "open" ? "No email is waiting for an answer." : "Nothing yet."}</p>{filter === "open" && <button className="of-btn" onClick={() => go("today")}>Back to To-do</button>}</div>}
        {shown.length > 0 && <ul className="of-panel of-mails">
          {shown.map((x) => {
            const on = wide && m?.id === x.id;
            return (
              <li key={x.id} id={`mail-${x.id}`} data-row={x.id} className={on ? "on" : undefined}>
                <button className="of-mailrow" data-pick="" aria-current={on || undefined} onClick={() => show(x.id)}>
                  <Mark name={x.from_name || x.from_email} />
                  <span className="mid">
                    <span className="from"><b>{x.from_name || x.from_email}</b></span>
                    <span className="about">{x.summary || x.subject}</span>
                    {accounts > 1 && <span className="acct">{x.mailbox}</span>}
                    {isWaiting(x) && keep[`mail:${x.id}`] != null && <span className="mine">{x.reply ? "You changed this reply. It hasn't been sent." : "You started a reply. It hasn't been sent."}</span>}
                  </span>
                  <span className="edge">
                    <span>{brief(x.received_at)}</span>
                    <Tags m={x} />
                    {x.problem ? <Pill tone="red">Didn&apos;t send</Pill> : x.status === "waiting" ? <Pill tone="amber">No reply yet</Pill> : ENDED[x.status] && <span className="soft">{ENDED[x.status]}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>}
        <p className="of-status">New email is checked every 5 minutes. Handled email leaves this page after a month and stays in Gmail.</p>
      </>}>
      {m && <Letter key={`${m.id}${again[`mail:${m.id}`] || 0}`} m={m} focusRef={heading} onSend={(...a) => then(() => onSend(...a))} onAct={(what, x) => (what === "handled" ? then(() => onAct(what, x)) : onAct(what, x))} />}
    </Panes>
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
  const [calendar, setCalendar] = useState(Boolean(box.calendar));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(""); // Remove was pressed, and it asks first
  const { tell } = useOffice();
  const [open, setOpen] = useState(box.state === "off" && !box.through);
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); } };
  const make = async () => {
    setBusy(true); setError("");
    try { const { script: s } = await call("/api/office/mail", { do: "connect", address: box.address, calendar }); setScript(s); await copy(s); onChange(); }
    catch (e) { setError(e.message); }
    setBusy(false);
  };
  const remove = async () => {
    setLeaving("busy");
    try { await call("/api/office/mail", { do: "disconnect", address: box.address }); tell(`${box.address} was removed from the dashboard.`); onChange(); }
    catch (e) { tell(e.message, null, true); setLeaving("ask"); }
  };
  return (
    <div className="of-off">
      <h3>{box.address} {!box.through && <Pill tone={BADGE[box.state][0]}>{BADGE[box.state][1]}</Pill>}</h3>
      <p className={box.state === "quiet" ? "late" : "soft"}>{box.business}{box.calendar ? ", with its calendar" : ""}. {box.through ? `Its mail already comes in through ${box.through}, so there's nothing to do here` : STATE[box.state](box)}.</p>
      {!open ? <button className="of-link" onClick={() => setOpen(true)}>{box.state === "on" ? "Set it up again" : box.through ? "Set it up separately" : "Show the steps"}</button> : (
        <ol className="of-steps">
          <li>
            <label className="of-tick"><input type="checkbox" checked={calendar} onChange={(e) => { setCalendar(e.target.checked); setScript(""); setCopied(false); }} /> Use this account&apos;s calendar for appointments</label>
            <button className="of-btn" disabled={busy} onClick={make}>{busy ? "Getting it" : script ? "Copy a new script" : "Copy the script"}</button>
            {copied && <span role="status"> Copied.</span>}
            {box.state !== "off" && !script && <span className="soft"> The one in there now stops working when you do this.</span>}
            {error && <span className="late" role="alert"> {error}</span>}
            {script && !copied && <label className="of-reply">Select all of this and copy it<textarea readOnly rows={5} value={script} onFocus={(e) => e.target.select()} /></label>}
          </li>
          <li><a href={`https://script.google.com/create?authuser=${encodeURIComponent(box.address)}`} target="_blank" rel="noreferrer">Open a new Google script</a>. The picture at the top right has to be {box.address}. If it isn&apos;t, click it and switch.</li>
          <li>Click in the code box, select everything, delete it and paste. Then click the disk icon to save.</li>
          <li>In the menu next to Debug, choose <b>setup</b> and click <b>Run</b>.</li>
          <li>Google asks for permission. Click <b>Review permissions</b> and pick {box.address}. If it says the app isn&apos;t verified, click <b>Advanced</b> and then the &quot;Go to&quot; link. That warning is there because the script is your own and not from the app store.</li>
          <li>Google then lists what the script may do. Tick <b>Select all</b> and click <b>Continue</b>. If there&apos;s nothing to tick, just click <b>Continue</b> or <b>Allow</b>.</li>
          <li>When the box at the bottom says &quot;Connected&quot;, you can close the page. It takes a minute or so, and this page will say it&apos;s connected too. If &quot;Connected&quot; doesn&apos;t show up, click <b>Run</b> again.</li>
        </ol>
      )}
      {!leaving ? <div><button className="of-link" onClick={() => setLeaving("ask")}>Remove this account</button></div> : (
        <div className="of-ask">
          <p>Remove {box.address}? Its email and the replies written for it leave this dashboard. Nothing is deleted from Gmail.</p>
          <button className="of-btn main" disabled={leaving === "busy"} onClick={remove}>{leaving === "busy" ? "Removing" : "Yes, remove it"}</button>
          <button className="of-btn" disabled={leaving === "busy"} onClick={() => setLeaving("")}>Cancel</button>
        </div>
      )}
    </div>
  );
}

function Question({ q, keep, onSaved }) {
  const key = `answer:${q.topic}`;
  const [text, setText] = useState(keep[key] ?? q.answer);
  const [state, setState] = useState("");
  const save = async () => {
    setState("Saving");
    try { await call("/api/office/mail", { do: "answer", topic: q.topic, text }); setState("Saved"); delete keep[key]; onSaved(); } catch (e) { setState(e.message); }
  };
  return (
    <div className="of-q">
      <label>{q.question}<textarea rows={2} maxLength={800} readOnly={state === "Saving"} value={text} onChange={(e) => { setText(e.target.value); keep[key] = e.target.value; setState(""); }} /></label>
      <div className="row"><button className="of-btn" disabled={text.trim() === q.answer.trim() || state === "Saving"} onClick={save}>Save</button><span className="soft" role="status">{state}</span></div>
    </div>
  );
}

export function EmailSetup({ desk, keep, onChange, children }) {
  const [address, setAddress] = useState("");
  const [business, setBusiness] = useState("Stephen Fleming Realty");
  const [calendar, setCalendar] = useState(false);
  const [error, setError] = useState("");
  const left = desk.questions.filter((q) => !q.answer).length;
  const add = async (e) => {
    e.preventDefault(); setError("");
    // Adding it a second time would make the script that's running in it stop.
    const had = desk.boxes.find((b) => b.address === address.trim().toLowerCase());
    if (had) { setError(had.state === "off" ? "That account is already in the list above. Its steps are under its name." : "That account is already connected. To make a new script for it, use the link under its name above."); return; }
    try { await call("/api/office/mail", { do: "connect", address, business, calendar }); setAddress(""); onChange(); } catch (x) { setError(x.message); }
  };
  return (
    <div className="of-two">
      <div>
        <section className="of-card">
          <h3 className="of-h3">Gmail accounts</h3>
          <p className="of-intro">Each account gets a small script that runs inside your own Google account. Every 5 minutes it sends new email to this dashboard, where Claude reads it and writes a reply, and it saves the reply as a draft in Gmail too. Nothing is sent to anyone until you press Send.</p>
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
        </section>
        <section className="of-card">
          <h3 className="of-h3">Claude</h3>
          <p className="of-intro">{desk.claude.problem ? <span className="late">{desk.claude.problem}</span> : desk.claude.ready ? `Working. It writes up to ${desk.limit} replies a day.` : "Not connected yet. It needs an API key from platform.claude.com, which is billed separately from the $20 Claude plan. Until then, new email still shows up here without a reply."}</p>
        </section>
        {children}
      </div>
      <section className="of-card">
        <h3 className="of-h3">How the office does things</h3>
        <p className="of-intro">{left ? `${plural(left, "question")} left. Until one is answered, a reply that needs it says you'll check and get back to them.` : "Replies use these answers. Change one any time."}</p>
        <div>{desk.questions.map((q) => <Question key={q.topic} q={q} keep={keep} onSaved={onChange} />)}</div>
      </section>
    </div>
  );
}
