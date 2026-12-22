"use client";
// The quarterly check-in to owners: the market part once, then one email each.
import { useEffect, useState } from "react";
import { ownerCheckIn } from "@/lib/office/letters";
import { Contact, List, Pill, call, plural } from "./parts";

function Market({ checkin, onChange }) {
  const [text, setText] = useState(checkin.body);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setText(checkin.body); }, [checkin.body]);
  const run = async (what, body) => {
    setBusy(what); setError("");
    try { onChange(await call("/api/office/checkin", body)); } catch (e) { setError(e.message); }
    setBusy("");
  };
  const changed = text.trim() !== checkin.body.trim();
  return (
    <div className="of-panel of-off">
      <label className="of-reply">The market part, the same in every email<textarea rows={14} maxLength={6000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Not written yet" /></label>
      {error && <p className="late" role="alert">{error}</p>}
      <div className="row">
        <button className="of-btn main" disabled={Boolean(busy) || !text.trim() || (checkin.approved && !changed)} onClick={() => run("ok", { body: text, approve: true })}>{checkin.approved && !changed ? "Approved" : busy === "ok" ? "Saving" : "I've read it, use this"}</button>
        {changed && <button className="of-btn" disabled={Boolean(busy)} onClick={() => setText(checkin.body)}>Undo my changes</button>}
        {checkin.canWrite && <button className="of-btn" disabled={Boolean(busy)} onClick={() => run("write", { write: true })}>{busy === "write" ? "Looking things up, about a minute" : "Look up newer figures"}</button>}
      </div>
      {checkin.sources.length > 0 && <details className="of-earlier"><summary>Where each figure came from</summary><ul>{checkin.sources.map((s) => <li key={s.fact + s.url}>{s.fact}. <a href={s.url} target="_blank" rel="noreferrer">{new URL(s.url).hostname.replace(/^www\./, "")}</a></li>)}</ul></details>}
    </div>
  );
}

// Everybody at once, only from a connected Gmail: the app's own address may send
// 100 emails a day, and sign-in links come out of the same 100.
function SendAll({ owners, build, onSent }) {
  const [step, setStep] = useState("");
  const [sent, setSent] = useState(0);
  const [error, setError] = useState("");
  const go = async () => {
    setStep("busy"); setError(""); setSent(0);
    for (const o of owners) {
      const m = build(o);
      try { const r = await call("/api/office/email", { kind: "owner", ref: m.refId, to: o.email, subject: m.subject, text: m.text, gmailOnly: true }); onSent(m, r); setSent((x) => x + 1); }
      catch (e) { setError(`It stopped at ${o.name}. ${e.message}`); setStep(""); return; }
    }
    setStep("done");
  };
  if (step === "done") return <p role="status">All {sent} are on their way from your Gmail. They take a few minutes to go out.</p>;
  return (
    <div className="row">
      {step === "" && <button className="of-btn main" onClick={() => setStep("ask")}>Send to all {owners.length}</button>}
      {step !== "" && <span>{step === "busy" ? `Sending, ${sent} of ${owners.length} done` : `Send ${plural(owners.length, "separate email")} from your Gmail, each with that owner's own homes in it?`}</span>}
      {step === "ask" && <><button className="of-btn main" onClick={go}>Yes, send them</button><button className="of-btn" onClick={() => setStep("")}>Cancel</button></>}
      {error && <span className="late" role="alert">{error}</span>}
    </div>
  );
}

export default function Owners({ owners, checkin, me, gmail, sample, log, onWrite, onSent, onChange }) {
  const ref = (o) => `${checkin.key}-${o.id}`;
  const build = (o) => ({ ...ownerCheckIn(o, me, { name: checkin.name, update: checkin.body }), kind: "owner", refId: ref(o), title: o.name });
  const left = owners.filter((o) => o.email && !log.mailed.has(`owner:${ref(o)}`));
  return (
    <>
      <Market checkin={checkin} onChange={onChange} />
      <h3 className="of-h3">{plural(owners.length, "owner")}</h3>
      <p className="of-intro soft">Each email starts with that owner&apos;s own homes: what&apos;s rented, what was fixed and what&apos;s still open. {checkin.approved ? "" : "Approve the market part first, then they can go out."}</p>
      {checkin.approved && left.length > 1 && gmail && <SendAll owners={left} build={build} onSent={onSent} />}
      {checkin.approved && left.length > 1 && !gmail && !sample && <p className="of-intro soft">Once your Gmail is connected you can send all of them with one button. Until then, send them one at a time.</p>}
      <List label="owners" rows={owners} kind="owner" refOf={ref}
        filters={[{ k: "left", label: "Not sent yet", test: (o) => !log.mailed.has(`owner:${ref(o)}`) }, { k: "all", label: "Everyone", test: () => true }]}
        cols={[
          { h: "Owner", v: (o) => o.name },
          { h: "Properties", v: (o) => (o.properties.length > 2 ? plural(o.properties.length, "property", "properties") : o.properties.join(", ")) },
          { h: "Homes", v: (o) => <>{o.homes}{o.empty > 0 && <> <Pill tone="amber">{o.empty} empty</Pill></>}</> },
          { h: "Open repairs", v: (o) => (o.openRepairs ? <Pill tone="amber">{o.openRepairs}</Pill> : 0) },
          { h: "Leases ending in 90 days", v: (o) => (o.ending ? <Pill tone="amber">{o.ending}</Pill> : 0) },
        ]}
        details={(o) => [
          ["Contact", <Contact key="c" email={o.email} phone={o.phone} />],
          ["Properties", o.properties.join("\n")],
          ["Fixed in the last 3 months", o.finished.join("\n") || "No repairs"],
        ]}
        letter={(o) => (checkin.approved ? { ...build(o), to: o.email, label: "Read and send" } : null)}
        log={log} onWrite={onWrite} />
    </>
  );
}
