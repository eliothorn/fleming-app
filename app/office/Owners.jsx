"use client";
// The quarterly check-in to owners: the market part once, then one email each.
import { useEffect, useState } from "react";
import { ownerCheckIn } from "@/lib/office/letters";
import { Contact, List, call, plural } from "./parts";

function Market({ checkin, keep, onChange, onType }) {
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
      const next = await call("/api/office/checkin", body);
      delete keep[key];
      // Letters he already changed get the new market part too, unless he rewrote that part himself.
      for (const k of Object.keys(keep)) if (checkin.body && k.startsWith(`owner:${checkin.key}-`)) keep[k] = { ...keep[k], text: keep[k].text.replace(checkin.body, () => next.body) };
      onChange(next); setText(next.body); if (what === "ok") setAgain(false);
    } catch (e) { setError(e.message); }
    setBusy("");
  };
  const changed = text.trim() !== checkin.body.trim();
  if (checkin.approved && !changed && !again) return <div className="of-panel of-off of-read"><b>Market part approved</b><button className="of-btn" onClick={() => setAgain(true)}>Read it again</button></div>;
  return (
    <div className="of-panel of-off of-read">
      <label className="of-reply">The market part, the same in every email<textarea rows={Math.max(14, 1 + text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 34)), 0))} maxLength={6000} value={text} onChange={(e) => type(e.target.value)} placeholder="Not written yet" /></label>
      {error && <p className="late" role="alert">{error}</p>}
      <div className="row">
        <button className="of-btn main" disabled={Boolean(busy) || !text.trim() || (checkin.approved && !changed)} onClick={() => run("ok", { body: text, approve: true })}>{checkin.approved && !changed ? "Approved" : busy === "ok" ? "Saving" : "I've read it, use this"}</button>
        {changed && <button className="of-btn" disabled={Boolean(busy)} onClick={() => type(checkin.body)}>Undo my changes</button>}
        {checkin.approved && !changed && <button className="of-btn" onClick={() => setAgain(false)}>Close</button>}
        {checkin.canWrite && <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("write", { write: true })}>{busy === "write" ? "Looking things up, about a minute" : "Replace this with newer figures"}</button>}
      </div>
      {checkin.sources.length > 0 && <details className="of-earlier"><summary>Where each figure came from</summary><ul>{checkin.sources.map((s) => <li key={s.fact + s.url}>{s.fact}. <a href={s.url} target="_blank" rel="noreferrer">{new URL(s.url).hostname.replace(/^www\./, "")}</a></li>)}</ul></details>}
    </div>
  );
}

// Everybody at once, only from a connected Gmail: the app's own address may send
// 100 emails a day, and sign-in links come out of the same 100. The run itself is
// in Office.jsx, so it carries on while he's on another tab.
function SendAll({ letters, keep, run, onSend }) {
  const [ask, setAsk] = useState(false);
  if (run?.busy) return <p role="status">Sending, {run.sent} of {run.total} done</p>;
  if (letters.length < 2) {
    if (run?.error) return <p className="late" role="alert">{run.error}</p>;
    return run?.done ? <p role="status">All {run.sent} are on their way from your Gmail. They take a few minutes to go out.</p> : null;
  }
  const changed = letters.filter((m) => keep[`owner:${m.refId}`]).length;
  return (
    <div className="row">
      {!ask ? <button className="of-btn main" onClick={() => setAsk(true)}>Send to all {letters.length}</button> : <>
        <span>Send {plural(letters.length, "separate email")} from your Gmail, each with that owner&apos;s own homes in it?{changed > 0 && ` The ${changed === 1 ? "one you changed goes" : `${changed} you changed go`} out with your changes.`}</span>
        <button className="of-btn main" onClick={() => { setAsk(false); onSend(letters); }}>Yes, send them</button>
        <button className="of-btn" onClick={() => setAsk(false)}>Cancel</button>
      </>}
      {run?.error && <span className="late" role="alert">{run.error}</span>}
    </div>
  );
}

export default function Owners({ owners, checkin, me, gmail, sample, log, keep, first, focus, pick, run, onWrite, onSendAll, onChange }) {
  const [, redraw] = useState(0);
  // Nothing goes out while the market part has changes he hasn't approved.
  const typed = keep[`market:${checkin.key}`];
  const ready = checkin.approved && (typed === undefined || typed.trim() === checkin.body.trim());
  const ref = (o) => `${checkin.key}-${o.id}`;
  const build = (o) => ({ ...ownerCheckIn(o, me, { name: checkin.name, update: checkin.body }), kind: "owner", refId: ref(o), title: o.name, to: o.email, label: "Read and send" });
  const left = owners.filter((o) => o.email && !log.mailed.has(`owner:${ref(o)}`));
  return (
    <>
      <h3 className="of-h3">1. Read the market part</h3>
      <Market checkin={checkin} keep={keep} onChange={onChange} onType={() => redraw((x) => x + 1)} />
      <h3 className="of-h3">2. Send them</h3>
      <p className="of-intro soft">{ready ? "Each email starts with that owner's own homes: what's rented, what was fixed and what's still open." : checkin.approved ? "You changed the market part. Press \"I've read it, use this\" first, then these can go out." : "Approve the market part first, then these can go out."}</p>
      {((ready && gmail) || run?.busy) && <SendAll letters={left.map(build)} keep={keep} run={run} onSend={onSendAll} />}
      {ready && left.length > 1 && !gmail && !sample && <p className="of-intro soft">Once your Gmail is connected you can send all of them with one button. Until then, send them one at a time.</p>}
      <List label="owners" rows={owners} kind="owner" refOf={ref}
        filters={[{ k: "left", label: "Not sent yet", test: (o) => !log.mailed.has(`owner:${ref(o)}`) }, { k: "all", label: "Everyone", test: () => true }]}
        first={first} focus={focus} pick={pick} empty="Every owner has been sent this one." all="See every owner"
        cols={[
          { h: "Owner", v: (o) => o.name, sub: (o) => (o.properties.length > 2 ? plural(o.properties.length, "property", "properties") : o.properties.join(", ")) },
          { h: "Homes", v: (o) => `${o.homes}${o.empty > 0 ? `, ${o.empty} empty` : ""}` },
          { h: "Open repairs", v: (o) => o.openRepairs },
          { h: "Leases ending in 90 days", v: (o) => o.ending },
        ]}
        details={(o) => [
          ["Contact", <Contact key="c" email={o.email} phone={o.phone} />],
          ["Properties", o.properties.join("\n")],
          ["Fixed in the last 3 months", o.finished.join("\n") || "No repairs"],
        ]}
        letter={(o) => (ready && !run?.busy ? build(o) : null)}
        log={log} onWrite={onWrite} />
    </>
  );
}
