"use client";
// The search box at the top looks through every section at once.
import { useMemo, useState } from "react";
import { haystack, matches, words } from "@/lib/office/search";
import { Pic, plural, shortDate } from "./parts";

const FEW = 5;
const row = (id, title, sub, more, first = null) => ({ id, first, title, sub, hay: haystack([title, sub, more]) });

export default function Search({ find, desk, feed, leases, data, repairs, go, onClear }) {
  const [all, setAll] = useState({});
  const places = useMemo(() => [
    { k: "email", label: "Email", rows: (desk?.mail || []).map((m) => row(m.id, m.from_name || m.from_email, m.summary || m.subject, [m.from_email, m.subject, m.who, (m.body || "").slice(0, 3000)], ["waiting", "ready"].includes(m.status) ? null : "handled")) },
    { k: "messages", label: "Messages", rows: (feed?.chats || []).map((c) => row(c.id, c.title, c.sub, [c.preview])) },
    { k: "renewals", label: "Lease renewals", rows: (leases || []).map((r) => row(r.id, r.who, `${r.place}${r.ends ? `. Lease ends ${shortDate(r.ends)}` : ""}`, [r.tenants.map((t) => [t.email, t.phone])])) },
    { k: "repairs", label: "Repairs", rows: (data ? repairs : []).map((r) => row(r.id, r.place || "No address", `${r.title}${r.who ? `. ${r.who}` : ""}`, [r.contractor, r.detail, r.email, r.phone])) },
    { k: "contractors", label: "W-9s and insurance", rows: (data?.contractors || []).map((v) => row(v.id, v.name, v.kind, [v.email, v.phone])) },
    { k: "loose", label: "Loose ends", rows: [
      ...(data?.todos || []).map((t) => row(t.id, t.title, t.place, [t.detail], "todos")),
      ...(data?.bills || []).map((b) => row(b.id, b.vendor, `Unpaid bill${b.memo ? ` for ${b.memo}` : ""}`, [b.number], "bills")),
    ] },
    { k: "owners", label: "Owners", rows: (data?.owners || []).map((o) => row(o.id, o.name, o.properties.join(", "), [o.email, o.phone])) },
  ], [desk?.mail, feed?.chats, leases, data, repairs]);
  const typed = words(find);
  const found = places.map((p) => ({ ...p, rows: p.rows.filter((r) => matches(r.hay, typed)) })).filter((p) => p.rows.length);
  const total = found.reduce((n, p) => n + p.rows.length, 0);
  const loading = !desk || !feed || !leases || !data;

  return (
    <div className="of-page">
      <div className="of-pagehead">
        <h2>Search</h2>
        <p className="soft" role="status">{total ? `${plural(total, "match", "matches")} for ${find.trim()}.` : ""}{loading ? " Some lists are still loading." : ""}</p>
        {total > 0 && <button className="of-btn quiet" onClick={onClear}>Clear search</button>}
      </div>
      {!total && <div className="of-empty of-card"><p>Nothing here matches {find.trim()}. Finished repairs aren&apos;t listed.</p><button className="of-btn" onClick={onClear}>Clear search</button></div>}
      <div className={`of-results${found.length === 1 ? " one" : ""}`}>
        {found.map((p) => (
          <section key={p.k} data-s={p.k} className="of-group of-card" aria-labelledby={`f-${p.k}`}>
            <h3 id={`f-${p.k}`} className="of-head"><Pic icon={p.k} />{p.label}<span className="of-num">{p.rows.length}</span></h3>
            <ul className="of-panel of-found">
              {(all[p.k] ? p.rows : p.rows.slice(0, FEW)).map((r) => (
                <li key={`${r.first}${r.id}`}><button onClick={() => go(p.k, r.first, r.id)}><b>{r.title}</b>{r.sub && <span>{r.sub}</span>}</button></li>
              ))}
              {p.rows.length > FEW && !all[p.k] && <li className="of-rest"><button className="of-link" onClick={() => setAll((a) => ({ ...a, [p.k]: true }))}>Show all {p.rows.length}</button></li>}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
