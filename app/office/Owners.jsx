"use client";
// The quarterly check-in to owners: the market part once, then one email each.
import { useEffect, useState } from "react";
import Icon from "./icons";
import { Head, List, Mark, call, plural, useOffice, whole } from "./parts";
import { owner } from "./records";

// `alone` is the market part opened in the right-hand pane, where it always shows.
function Market({ checkin, keep, onChange, onType, alone, onApproved }) {
  const key = `market:${checkin.key}`;
  const [text, setText] = useState(keep[key] ?? checkin.body);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setText(keep[key] ?? checkin.body); }, [checkin.body]); // eslint-disable-line react-hooks/exhaustive-deps
  const type = (value) => { setText(value); if (value === checkin.body) delete keep[key]; else keep[key] = value; onType(); };
  const run = async (what, body) => {
    setBusy(what); setError("");
    try {
      // The key says which quarter he was reading. A page can be open when the next one starts.
      const next = await call("/api/office/checkin", { ...body, key: checkin.key });
      delete keep[key];
      // Letters he already changed get the new market part too, unless he rewrote that part himself.
      for (const k of Object.keys(keep)) if (checkin.body && k.startsWith(`owner:${checkin.key}-`)) {
        const swap = (x) => x && { ...x, text: x.text.replace(checkin.body, () => next.body) };
        keep[k] = { ...swap(keep[k]), was: swap(keep[k].was) };
      }
      onChange(next); setText(next.body); if (what === "ok") { setAgain(false); onApproved?.(); }
    } catch (e) { setError(e.message); }
    setBusy("");
  };
  const changed = text.trim() !== checkin.body.trim();
  if (checkin.approved && !changed && !again && !alone) return <div className="of-read shut"><b><Icon name="check" size={19} />Market part approved</b><button className="of-btn" onClick={() => setAgain(true)}>Read it again</button></div>;
  const form = (
    <div className={`of-read${alone ? " of-answer" : ""}`}>
      <div className="over">
      <label className="of-reply"><span>The market part, the same in every email</span><textarea rows={Math.max(14, 1 + text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 34)), 0))} maxLength={6000} readOnly={Boolean(busy)} value={text} onChange={(e) => type(e.target.value)} placeholder="Not written yet" /></label>
      {checkin.sources.length > 0 && <details className="of-earlier"><summary>Where each figure came from</summary><ul>{checkin.sources.map((s) => <li key={s.fact + s.url}>{s.fact}. <a href={s.url} target="_blank" rel="noreferrer">{new URL(s.url).hostname.replace(/^www\./, "")}</a></li>)}</ul></details>}
      </div>
      <div className="foot" ref={whole}>
        {error && <p className="late" role="alert">{error}</p>}
        <div className="row">
          <button className="of-btn main" disabled={Boolean(busy) || !text.trim() || (checkin.approved && !changed)} onClick={() => run("ok", { body: text, approve: true })}>{checkin.approved && !changed ? "Approved" : busy === "ok" ? "Saving" : "I've read it, use this"}</button>
          {changed && <button className="of-btn" disabled={Boolean(busy)} onClick={() => type(checkin.body)}>Undo my changes</button>}
          {checkin.approved && !changed && !alone && <button className="of-btn" onClick={() => setAgain(false)}>Close</button>}
          {checkin.canWrite && <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("write", { write: true })}>{busy === "write" ? "Looking things up, about a minute" : "Replace this with newer figures"}</button>}
        </div>
      </div>
    </div>
  );
  if (!alone) return form;
  return <article className="of-item" data-s="owners"><Head mark={{ icon: "chart" }} title="Read the market part" sub={`Owner check-ins for ${checkin.name}`} /><div className="of-letter bare">{form}</div></article>;
}

// Everybody at once, only from a connected Gmail: the app's own address may send
// 100 emails a day, and sign-in links come out of the same 100. The run itself is
// in Office.jsx, so it carries on while he's on another tab.
function SendAll({ letters, keep, run, counting, stale, onSend }) {
  const [ask, setAsk] = useState(false);
  if (run?.busy) return <p className="of-run" role="status">Sending, {run.sent} of {run.total} done</p>;
  if (letters.length < 2) {
    if (run?.error) return <p className="of-run late" role="alert">{run.error}</p>;
    return run?.done ? <p className="of-run" role="status">All {run.sent} are on their way from your Gmail. They take a few minutes to go out.</p> : null;
  }
  if (counting) return <p className="of-run" role="status">Checking Buildium for the repairs you just finished. Then these can go out.</p>;
  if (stale) return run?.error ? <p className="of-run late" role="alert">{run.error}</p> : null;
  const changed = letters.filter((m) => keep[`owner:${m.refId}`]).length;
  return (
    <div className="of-run row">
      {!ask ? <button className="of-btn main" onClick={() => setAsk(true)}>Send to all {letters.length}</button> : <>
        <span>Send {plural(letters.length, "separate email")} from your Gmail, each with that owner&apos;s own homes in it?{changed > 0 && ` The ${changed === 1 ? "one you changed goes" : `${changed} you changed go`} out with your changes.`}</span>
        <button className="of-btn main" onClick={() => { setAsk(false); onSend(letters); }}>Yes, send them</button>
        <button className="of-btn" onClick={() => setAsk(false)}>Cancel</button>
      </>}
      {run?.error && <span className="late" role="alert">{run.error}</span>}
    </div>
  );
}

export default function Owners({ owners, write, checkin, counting, stale, onCheck, gmail, sample, log, first, focus, pick, run, head, onSendAll, onChange }) {
  const { wide, keep, from } = useOffice();
  const [passed, setPassed] = useState(0);
  const [, redraw] = useState(0);
  // Nothing goes out while the market part has changes he hasn't approved.
  const typed = keep[`market:${checkin.key}`];
  const ready = checkin.approved && (typed === undefined || typed.trim() === checkin.body.trim());
  // The next quarter's market part is written about a week before it starts.
  const early = !checkin.body && !checkin.due;
  const ref = (o) => `${checkin.key}-${o.id}`;
  const build = (o) => ({ ...write(o), from });
  const left = owners.filter((o) => o.email && !log.mailed.has(`owner:${ref(o)}`));
  const market = { checkin, keep, onChange, onType: () => redraw((x) => x + 1) };
  return (
    <List rows={owners} label="owners" heads={["Owner", "Homes"]} name="owners" back="Owners" kind="owner" refOf={ref} row={owner.row} card={owner.card}
      filters={[{ k: "left", label: "Not sent yet", test: (o) => !log.mailed.has(`owner:${ref(o)}`) }, { k: "all", label: "Everyone", test: () => true }]}
      first={first} focus={focus} pick={pick} empty="Every owner has been sent this one." all="See every owner"
      letter={(o) => (ready && !run?.busy ? build(o) : null)} log={log}
      head={<>
        {head}
        <h3 className="of-head">1. Read the market part</h3>
        {!wide && <Market key={checkin.key} {...market} />}
      </>}
      lead={{
        id: "market", start: !ready, passed,
        pane: <Market key={checkin.key} {...market} alone onApproved={() => setPassed((n) => n + 1)} />,
        row: (on, show) => (
          <div className={`of-one${on ? " on" : ""}`} data-row="market">
            <Mark icon="chart" />
            <div className="mid"><button className="of-title" data-pick="" aria-current={on || undefined} onClick={() => show("row")}>{ready ? "Market part approved" : "The market part"}</button><p>The same in every email</p></div>
            {ready ? <div className="act"><button className="of-btn" onClick={() => show("act")}>Read it again</button></div> : !early && <span className="of-tag amber">Read this first</span>}
          </div>
        ),
        then: <>
          <h3 className="of-head">2. Send them</h3>
          <p className="of-intro">{ready ? "Each email starts with that owner's own homes: what's rented, what was fixed and what's still open." : checkin.approved ? "You changed the market part. Press \"I've read it, use this\" first, then these can go out." : early ? `The ${checkin.name} emails aren't due yet. The market part gets written about a week before.` : "Approve the market part first, then these can go out."}</p>
          {ready && stale && !run?.busy && left.length > 0 && <div className="of-run row"><span className="late" role="alert">Buildium didn&apos;t answer, so the repairs you just finished still count as open in these.</span><button className="of-btn" onClick={onCheck}>Try again</button></div>}
          {((ready && gmail) || run?.busy) && <SendAll letters={left.map(build)} keep={keep} run={run} counting={counting} stale={stale} onSend={onSendAll} />}
          {ready && left.length > 1 && !gmail && !sample && <p className="of-intro">Once your Gmail is connected you can send all of them with one button. Until then, send them one at a time.</p>}
        </>,
      }} />
  );
}
