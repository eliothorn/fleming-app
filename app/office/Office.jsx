"use client";
// The office dashboard. It opens on the daily to-do list; every other section is
// a whole list behind one part of it. Nothing is sent and nothing changes in
// Buildium until somebody here presses the button for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut } from "@/lib/auth/client";
import { askFor, between, buildDay, finishedTitle } from "@/lib/office/day";
import { contractorPaperwork, ownerCheckIn, renewalFollowUp, renewalOffer, repairCheck } from "@/lib/office/letters";
import { eastern } from "@/lib/office/times";
import Day from "./Day";
import { Email, EmailSetup } from "./Email";
import Icon from "./icons";
import Install, { useInstall } from "./Install";
import Messages from "./Messages";
import Owners from "./Owners";
import Search from "./Search";
import { Chips, Compose, FinishRepair, Ghost, List, ListHead, Panes, Shared, call, clock, plain, plural, slotOf, useWide } from "./parts";
import { bill, contractor, renewal, repair, todo } from "./records";

const RENEWALS = [
  { k: "needs", label: "Needs an offer", has: ["needs"], note: "These leases end within 120 days or have already ended, and Buildium says no offer has gone out.", empty: "Every lease ending soon has an offer out." },
  { k: "waiting", label: "Waiting on tenant", has: ["waiting"], note: "The offer is out and the tenant hasn't finished answering.", empty: "No offers are waiting for an answer." },
  { k: "look", label: "Needs a look", has: ["review", "accepted", "declined", "check"], note: "These have an answer or a status that somebody in the office needs to deal with.", empty: "Nothing needs a look right now." },
  { k: "quiet", label: "Nothing to do", has: ["renewed", "later"], note: "Renewed in the last six months, or not due yet. Leases with no end date are here too." },
].map((f) => ({ ...f, was: f.has, test: (r) => f.has.includes(r.group) }));
const NAMES = { today: "To-do", email: "Email", messages: "Messages", renewals: "Renewals", repairs: "Repairs", contractors: "W-9s", loose: "Loose ends", owners: "Owners", setup: "Settings" };
const TWO_MINUTES = 2 * 60 * 1000;

// The section lives in the address, so Back works and a page can be bookmarked.
const fromHash = () => {
  const [section, first, focus] = decodeURIComponent(window.location.hash.slice(1)).split("/");
  return { section: NAMES[section] ? section : "today", first: first || null, focus: focus || null };
};

export default function Office({ me }) {
  const [view, setView] = useState({ section: "today", first: null, focus: null, turn: 0 });
  const [find, setFind] = useState("");
  const [main, setMain] = useState(null);
  const [renewals, setRenewals] = useState(null);
  const [log, setLog] = useState([]);
  const [logFailed, setLogFailed] = useState(false);
  const [marks, setMarks] = useState([]);
  const [desk, setDesk] = useState(null);
  const [feed, setFeed] = useState(null);
  const [checkin, setCheckin] = useState(null);
  const [problems, setProblems] = useState({});
  const [busy, setBusy] = useState(false);
  const [mail, setMail] = useState(null);
  const [say, setSay] = useState(null);
  const [leaving, setLeaving] = useState([]); // sent in the last minute, so still possible to stop
  const [more, setMore] = useState({}); // Show 5 more, only for the day it was pressed
  const [batch, setBatch] = useState(null); // Send to all owners
  const running = useRef(false);
  // What's been typed and not sent, by email, letter and chat. It outlives a
  // reload and signing in again, in this window only.
  const unsent = `office-unsent:${me.email}`;
  const [keep] = useState(() => { try { return JSON.parse(sessionStorage.getItem(unsent)) || {}; } catch { return {}; } });
  const turn = useRef(0);
  const stay = useRef(false);
  const pressed = useRef(false); // a tab or a button, and not the browser's Back
  const spots = useRef({}).current; // how far down each page was when he left it
  const tabs = useRef(null);
  const wide = useWide();
  const places = useRef({}).current; // what was picked in each list, and how far down it was
  const [flying, setFlying] = useState([]); // letters and replies being sent this second
  const sending = useRef(new Set()).current;
  const [again, setAgain] = useState({}); // goes up when Undo puts words back, so they show
  const asked = useRef({ n: 0 }).current; // counts the questions, and which one each answer on the page is from
  const edits = useRef(0); // goes up when something is checked off or noted
  const stopping = useRef(new Set()).current; // emails Undo was pressed on
  const reread = useRef("");
  const sheet = useRef(null); // the letter filling the screen, for what finishes after it closed
  sheet.current = mail;
  const [, setDraws] = useState(0);
  const install = useInstall();

  const problem = (k, e) => setProblems((p) => ({ ...p, [k]: e }));
  const clear = (k) => setProblems((p) => { const { [k]: had, ...rest } = p; return had ? rest : p; });
  // Each of these gives back what went wrong, or null. An answer that was asked
  // for before the one on the page would bring back what he's just dealt with, so
  // it's left out.
  const bring = useCallback((k, url, set) => {
    const nr = ++asked.n; const old = () => asked[k] > nr;
    return call(url).then((d) => { if (!old()) { asked[k] = nr; set(d); clear(k); } clear("signedOut"); return null; }).catch((e) => { if (!old()) problem(k, e); return e; });
  }, [asked]);
  const loadDesk = useCallback(() => bring("mail", "/api/office/mail", setDesk), [bring]);
  const loadFeed = useCallback(() => bring("feed", "/api/office/alerts", setFeed), [bring]);
  const loadCheckin = useCallback(() => bring("checkin", "/api/office/checkin", setCheckin), [bring]);

  // Buildium, asked now. Main first; the sent dates on renewals can take a few
  // rounds the first time, so it carries on until nothing more comes. `fresh` is
  // for when he asked, and only the first round needs it.
  const check = useCallback(async (parts, fresh) => {
    if (running.current) return null;
    running.current = true; setBusy(true);
    let wrong = null;
    const save = { main: setMain, renewals: setRenewals };
    for (const part of parts) {
      let last = Infinity; let anew = fresh;
      for (;;) {
        const r = await call("/api/office/refresh", { part, ...(anew ? { fresh: true } : {}) }).catch((e) => ({ problem: e.message, signedOut: e.signedOut }));
        anew = false;
        if (!r.data) wrong = r;
        if (r.signedOut) { problem("signedOut", r); break; }
        save[part]((had) => (r.data ? r : { ...had, problem: r.problem, due: false }));
        if (!r.data?.pending || r.data.pending >= last) break;
        last = r.data.pending;
      }
    }
    running.current = false; setBusy(false);
    return wrong;
  }, []);

  const load = useCallback(async () => {
    const before = edits.current;
    try {
      const j = await call("/api/office");
      // He checked something off while this was on its way, so it may not be in here.
      if (edits.current !== before) return load();
      // A refresh that failed on the way isn't known to the server, so what it said stays until Buildium answers.
      const newer = (now) => (had) => ((had?.at || "") > (now.at || "") ? had : had?.problem && had.at === now.at ? { ...now, problem: now.problem || had.problem } : now);
      setMain(newer(j.main)); setRenewals(newer(j.renewals)); clear("signedOut"); setLog(j.log); setLogFailed(j.logFailed); setMarks(j.marks); clear("main");
      const due = ["main", "renewals"].filter((p) => j[p].due || (p === "renewals" && j[p].data?.pending));
      if (due.length) check(due);
      return null;
    } catch (e) { problem("main", e); return e; }
  }, [check]);

  useEffect(() => {
    // Back closes an open letter. What was typed in it is kept.
    const read = () => { setView({ ...fromHash(), turn: turn.current }); setMail(null); setFind(""); 
      const down = pressed.current ? 0 : spots[window.location.hash] || 0;
      if (!stay.current) requestAnimationFrame(() => window.scrollTo(0, down));
      stay.current = pressed.current = false;
    };
    // Or it only steps out of the letter that filled the screen. See write().
    const back = () => { if (!window.history.state?.letter) setMail(null); };
    read(); window.addEventListener("hashchange", read); window.addEventListener("popstate", back);
    load(); loadDesk(); loadFeed(); loadCheckin();
    return () => { window.removeEventListener("hashchange", read); window.removeEventListener("popstate", back); };
  }, [load, loadDesk, loadFeed, loadCheckin]);
  useEffect(() => {
    const save = () => { try { sessionStorage.setItem(unsent, JSON.stringify(keep)); } catch { /* kept until the page closes */ } };
    const out = () => problem("signedOut", { signedOut: true });
    window.addEventListener("pagehide", save); document.addEventListener("visibilitychange", save); window.addEventListener("office-signed-out", out);
    return () => { save(); window.removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", save); window.removeEventListener("office-signed-out", out); };
  }, [keep, unsent]);
  // Left open all day it keeps up by itself: email and messages every couple of
  // minutes, and Buildium after each 6 o'clock check.
  useEffect(() => {
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < TWO_MINUTES - 5000) return;
      last = Date.now(); loadDesk(); loadFeed(); load(); loadCheckin();
    };
    const timer = setInterval(tick, TWO_MINUTES);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load, loadDesk, loadFeed, loadCheckin]);

  const { section, first, focus } = view;
  const hashOf = (to, filter, id) => `#${[to, filter || "", id || ""].join("/").replace(/\/+$/, "")}`;
  // Pressing the tab that's already open starts it fresh. Any other tab opens on
  // what was picked there last. `back` is for a list he's returning to.
  const go = useCallback((to, filter, id, back) => {
    turn.current += 1;
    setFind(""); setSay((had) => (had?.undo ? had : null)); setBatch((b) => (b?.done ? null : b));
    const hash = hashOf(to, filter, id);
    if (!filter && !id && !back && fromHash().section === to) for (const k of Object.keys(places)) if (k.split("-")[0] === to) delete places[k];
    if (window.location.hash !== hash) { spots[window.location.hash] = window.scrollY; pressed.current = !back; window.location.hash = hash; }
    else { setView({ ...fromHash(), turn: turn.current }); setMail(null); window.scrollTo(0, 0); }
  }, []);
  // The next email, and a filter button, take the place of the current address,
  // so Back goes to where he came from and not through each one.
  // The view changes at once, so nothing typed right after lands in the last one.
  const move = useCallback((to, filter, id) => { pressed.current = true; window.location.replace(hashOf(to, filter, id)); setView({ ...fromHash(), turn: turn.current }); }, []);
  const pick = (k) => { if (window.location.hash !== hashOf(section, k)) { stay.current = true; move(section, k); } };
  const tell = (text, undo, bad) => setSay({ text, undo, bad });
  useEffect(() => { document.title = section === "today" ? "Office dashboard" : `${NAMES[section]}, Office dashboard`; }, [section]);
  // Settings scrolls by itself, so Page Down needs the keyboard in it.
  useEffect(() => { if (wide && section === "setup") document.querySelector(".of-setup")?.focus({ preventScroll: true }); }, [wide, section, view.turn, Boolean(desk)]); // eslint-disable-line react-hooks/exhaustive-deps
  // On a phone the open tab slides into the middle of the row.
  useEffect(() => {
    const row = tabs.current?.firstChild; const open = row?.querySelector("[aria-current]");
    if (open) row.scrollLeft += open.getBoundingClientRect().left + open.offsetWidth / 2 - row.clientWidth / 2;
  }, [section, wide, Boolean(main && desk && feed)]); // and once the counts have made the row wider

  // ── What's loaded, put together ──
  // Days are counted when Buildium is read. This many have gone by since.
  const today = eastern().date;
  const passed = (at) => (at ? between(eastern(new Date(at)).date, today) : 0);
  const data = useMemo(() => {
    const n = passed(main?.at);
    if (!main?.data || !n) return main?.data;
    const older = (rows, ...counts) => rows.map((r) => ({ ...r, ...Object.fromEntries(counts.map((k) => [k, r[k] + n])) }));
    return { ...main.data, repairs: older(main.data.repairs, "age", "idle"), todos: older(main.data.todos, "idle"), bills: older(main.data.bills, "late") };
  }, [main, today]); // eslint-disable-line react-hooks/exhaustive-deps
  // Newest first, because the newest email about something is the one that counts.
  const entries = useMemo(() => [...(desk?.queued || []), ...log].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [desk?.queued, log]);
  const history = useMemo(() => {
    const mailed = new Map(); const done = new Set();
    for (const e of entries) { const key = `${e.kind}:${e.ref}`; if (e.action === "done") done.add(key); else if (!mailed.has(key)) mailed.set(key, e); }
    return { mailed, done };
  }, [entries]);
  const leases = useMemo(() => {
    // An offer is kept under the day the lease ends. When that day is corrected
    // in Buildium, what he's typed goes along.
    for (const k of Object.keys(keep).filter((x) => x.startsWith("renewal:"))) {
      const r = renewals?.data?.rows.find((x) => k.startsWith(`renewal:${x.id}-`));
      const now = r && `renewal:${r.id}-${r.ends || "open"}`;
      if (now && now !== k && !keep[now]) { keep[now] = keep[k]; delete keep[k]; }
    }
    const n = passed(renewals?.at);
    return renewals?.data?.rows.map((r) => ({
    ...r, daysLeft: r.daysLeft == null ? null : r.daysLeft - n, who: r.tenants.map((t) => t.name).join(" and ") || "Tenant",
    first: r.tenants.map((t) => t.name.split(" ")[0]).filter(Boolean).join(" and "),
    place: [r.property, r.unit && !r.property.endsWith(r.unit) ? `Unit ${r.unit}` : ""].filter(Boolean).join(", "),
    email: r.tenants.find((t) => t.email)?.email || "", phone: r.tenants.find((t) => t.phone)?.phone || "",
  })).sort((a, b) => (a.ends || "9999").localeCompare(b.ends || "9999"));
  }, [renewals, keep, today]); // eslint-disable-line react-hooks/exhaustive-deps
  // One finished here since Buildium was last checked is off the list already.
  const repairs = useMemo(() => {
    const closed = new Set(marks.filter((m) => m.key.startsWith("closed:") && m.at > (main?.at || "")).map((m) => m.key.slice(7)));
    // High priority, then new this week, then the longest without an update.
    const rank = (r) => (r.urgent ? 0 : r.age <= 7 ? 1 : 2);
    return (data?.repairs || []).filter((r) => !closed.has(String(r.id))).sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.age - b.age : b.idle - a.idle));
  }, [data, main?.at, marks]);
  const finished = useMemo(() => (data?.repairs || []).filter((r) => !repairs.includes(r)), [data, repairs]);
  // A repair finished here still counts as open in the owners' letters until
  // Buildium is read again, so opening Owners does that.
  const closedAt = marks.filter((m) => m.key.startsWith("closed:")).map((m) => m.at).sort().at(-1) || "";
  const counting = Boolean(main?.at) && closedAt > main.at;
  useEffect(() => {
    if (section !== "owners") reread.current = "";
    else if (counting && !busy && reread.current !== closedAt) { reread.current = closedAt; check(["main"], true); }
  }, [section, counting, busy, closedAt, check]);
  const connected = (desk?.boxes || []).filter((b) => b.state !== "off");
  const gmail = connected.some((b) => b.state === "on" && b.business === "Stephen Fleming Realty");
  const sample = /@fleming\.test$/.test(me.email);
  const unsentTo = checkin && data ? data.owners.filter((o) => !history.mailed.has(`owner:${checkin.key}-${o.id}`)) : [];
  const checkinNow = checkin && data ? { ...checkin, left: unsentTo.filter((o) => o.email).length, noEmail: unsentTo.filter((o) => !o.email).length } : null;

  const attempt = async (fn) => { try { await fn(); return true; } catch (e) { tell(e.message, null, true); return false; } };
  // Refresh, pressed by him, so what didn't come is said on whatever tab is open.
  // To-do has its own lines for the first three. Buildium goes first, because
  // load() asks it too when a check is due.
  const refresh = async () => {
    const failed = (text) => setSay({ text, bad: true, refresh: true });
    setSay((had) => (had?.refresh ? null : had)); // what the last one said
    const got = await Promise.all([check(["main", "renewals"], true), loadDesk(), loadFeed(), load(), loadCheckin()]);
    if (got.some((e) => e?.signedOut)) return;
    if (got.every(Boolean)) { failed("Nothing could be loaded just now. Check your internet and try again."); return; }
    const names = ["Buildium's lists", "your email", "the app's messages", "what's been checked off", "the owner check-ins"].filter((_, i) => got[i] && (i > 2 || fromHash().section !== "today"));
    const all = [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
    if (all) failed(`${all[0].toUpperCase()}${all.slice(1)} didn't load just now, so what you see is from before. Try again in a minute.`);
  };
  const desked = async (body) => { const r = await call("/api/office/mail", body); await loadDesk(); return r; };
  const shownAgain = (key) => setAgain((n) => ({ ...n, [key]: (n[key] || 0) + 1 }));
  // A line that can't be stopped any more keeps its place while others still can,
  // so no Undo moves under the mouse to a different email.
  const settle = (outbox, note) => setLeaving((l) => {
    const now = l.map((x) => (x.id === outbox && x.undo ? { ...x, undo: null, note, tall: document.getElementById(`going-${outbox}`)?.offsetHeight } : x));
    return now.some((x) => x.undo) ? now : [];
  });
  // Undone words go back where they were. If he's started another letter to the
  // same person since, they go under it.
  const putWords = (key, form) => {
    const had = keep[key];
    keep[key] = had?.text ? { ...had, text: `${had.text}\n\n${form.text}` } : form;
    shownAgain(key);
    return had?.text ? "It didn't go out. Its text is under what you were writing." : "";
  };
  // Once for each email, however often it's pressed. One that failed can be tried again.
  const undo = (outbox, restore, to) => async () => {
    if (stopping.has(outbox)) return;
    stopping.add(outbox);
    if (!(await attempt(() => stop(outbox, restore, to)))) stopping.delete(outbox);
  };
  const stop = async (outbox, restore, to) => {
    let word = "";
    const off = (note) => settle(outbox, note);
    // The line stays until there's an answer, so a dropped connection can be tried again.
    const { letter } = await desked({ do: "undo", id: outbox }).catch((e) => { if (e.status === 409) off("Too late to stop this one."); throw e; });
    off("This one was stopped.");
    if (restore) word = restore(); else if (letter) { const { key, ...form } = letter; word = putWords(key, form); }
    // By then the next one may be open, so it says whose this was.
    tell(word || (to ? `The one to ${to} didn't go out. What you wrote is still there.` : "It didn't go out. What you wrote is still here."));
  };
  // One line each, because two can go out within the same minute.
  const leave = (outbox, to, restore) => {
    setSay(null); setLeaving((l) => [...l, { id: outbox, to, undo: undo(outbox, restore, to) }]);
    setTimeout(() => settle(outbox, `The one to ${to} is on its way.`), 60_000);
  };

  const letterOf = (f) => ({ kind: f.kind, refId: f.ref, title: f.to, to: f.to, subject: f.subject, text: f.text, failed: f.id, label: "Open it again" });
  const notices = [
    ...(main?.problem ? [{ fixed: true, title: "Buildium didn't answer at the last check", sub: `Repairs, renewals and paperwork below are from ${main.at ? clock(main.at) : "an earlier check"}. Press Refresh to try again` }] : renewals?.problem ? [{ fixed: true, title: "The lease renewals didn't load at the last check", sub: `${renewals.at ? `The ones below are from ${clock(renewals.at)}. ` : ""}Press Refresh to try again` }] : []),
    ...(desk?.boxes || []).filter((b) => b.state === "quiet").map((b) => ({ key: `quiet:${b.address}`, fixed: true, title: `${b.address} stopped checking in`, sub: `New email there isn't reaching this list. The last check was ${clock(b.seen)}`, open: ["setup"], act: "Fix it" })),
    ...(desk?.claude.problem ? [{ fixed: true, title: "Replies aren't being written", sub: desk.claude.problem, open: ["setup"], act: "Open Settings" }] : []),
    ...(desk?.failed || []).map((f) => ({ key: `failed:${f.id}`, fixed: true, title: /Sent mail/.test(f.problem) ? `Check whether your email to ${f.to} was sent` : `An email to ${f.to} didn't send`, sub: `"${f.subject}". ${f.problem}`, failed: f.id, openAgain: () => write(letterOf(f)), letter: letterOf(f) })),
    ...(desk?.late || []).map((o) => ({ key: `late:${o.id}`, fixed: true, title: `Your email to ${o.to} hasn't gone out yet`, sub: `"${o.subject}". ${o.from} hasn't picked it up. If this stays here, open Settings`, open: ["setup"], act: "Open Settings", ...(o.queued ? { takeBack: undo(o.id) } : {}) })),
    ...(problems.mail && !problems.mail.signedOut ? [{ fixed: true, title: "Your email didn't load", sub: "Press Refresh to try again" }] : []),
    ...(feed?.missing.length || (problems.feed && !problems.feed.signedOut) ? [{ fixed: true, title: "Some of the app's messages and alerts didn't load", sub: feed?.missing.length ? feed.missing.join(", ") : "Press Refresh to try again" }] : []),
  ];
  const day = buildDay({
    me: me.name || me.email, lists: data ? { ...data, repairs, finished } : null, leases, mail: desk?.mail, tasks: desk?.tasks, chats: feed?.chats, alerts: feed?.alerts,
    checkin: checkinNow, notices, marks, log: entries, more: more.day === today ? more : {},
  });

  // ── Doing things ──
  // Lists asked for before or during one of these are asked for again. See load().
  const saved = async (url, body) => { edits.current += 1; try { return await call(url, body); } finally { edits.current += 1; } };
  const mark = async (key, state, extra = {}) => {
    const { mark: row } = await saved("/api/office/marks", { key, state, ...extra });
    setMarks((had) => [...(row ? [row] : []), ...had.filter((m) => m.key !== key)]);
  };
  const id = (key) => key.slice(key.indexOf(":") + 1);
  const checkOff = (item) => attempt(async () => {
    const back = () => putBack(item);
    if (item.key.startsWith("task:")) { await desked({ do: "task", id: id(item.key), done: true }); tell("Done.", back); }
    else if (item.key.startsWith("mail:")) { await act("handled", item.mail); }
    else {
      await mark(item.key, "done", { title: item.title });
      tell(/^(repair|renewal|contractor|todo|bill):/.test(item.key) ? "Off your list. It's still open in Buildium, so it comes back in a week." : item.key.startsWith("chat:") ? "Off your list. Nothing was sent." : "Off your list.", back);
    }
  });
  const later = (item, day) => attempt(async () => {
    await mark(item.key, "later", { until: day, title: item.title });
    tell(`Back on ${new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}.`, () => putBack({ ...item, later: true }));
  });
  const putBack = (x) => attempt(async () => {
    if (x.later) await mark(x.key, "clear");
    else if (x.key.startsWith("task:")) await desked({ do: "task", id: id(x.key), done: false });
    else if (x.key.startsWith("mail:")) await desked({ do: "reopen", id: id(x.key) });
    else await mark(x.key, "clear");
    tell("It's back on your list.");
  });
  const addTask = (title, due) => attempt(async () => { await desked({ do: "addTask", title, due }); tell(`Added "${title.trim()}" to your list.`); });
  const offList = (kind, ref, done) => attempt(async () => {
    await saved("/api/office/log", { kind, ref, done });
    setLog((l) => (done ? [{ action: "done", kind, ref: String(ref), at: new Date().toISOString(), by: me.name || me.email }, ...l] : l.filter((e) => !(e.action === "done" && e.kind === kind && e.ref === String(ref)))));
    if (done) tell("Taken off this year's list.", () => offList(kind, ref, false)); else tell("It's back on your list.");
  });
  const finish = async (row) => {
    const res = await fetch(`/api/buildium/orders/${/^\d+$/.test(row.id) ? `WO-${row.id}` : row.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }),
    }).catch(() => null);
    const j = await res?.json().catch(() => ({}));
    if (!res?.ok) return j?.error || "That didn't save. Check it in Buildium.";
    if (j.order?.dryRun) return "Changes to Buildium are switched off, so nothing was saved.";
    await attempt(() => mark(`closed:${row.id}`, "done", { title: finishedTitle(row) }));
    tell(`"${row.title}" is marked completed.`);
    return "";
  };
  const noted = (m, r) => { if (r.outbox) return; edits.current += 1; setLog((l) => [{ action: "email", kind: m.kind, ref: String(m.refId), at: new Date().toISOString(), by: me.name || me.email }, ...l]); };
  const SAMPLE = "This is a sample sign-in, so nothing was really sent.";
  // Sent again, so the ones that failed are settled. One opened from its own line
  // settles only that line, because two about the same repair can both have failed.
  const settleFailed = async (m) => {
    const old = m.failed ? [m.failed] : (desk?.failed || []).filter((f) => f.kind === m.kind && String(f.ref) === String(m.refId)).map((f) => f.id);
    for (const f of old) await desked({ do: "dismiss", id: f }).catch(() => {});
  };
  const sent = async (m, form, r) => {
    const key = `${m.kind}:${m.refId}`;
    if (sheet.current && slotOf(sheet.current) === slotOf(m)) shut();
    noted(m, r); delete keep[slotOf(m)];
    if (history.mailed.has(key)) shownAgain(key); // the first one closes when its date shows up
    await settleFailed(m);
    if (r.already) { tell(`That same email already went to ${form.to} today, so it wasn't sent again.`); await loadDesk(); }
    else if (r.outbox) { leave(r.outbox, form.to, () => {
      if (!m.failed) return putWords(key, { ...form, label: m.label, was: plain(m) });
      // The line it was opened from is gone, so it goes to that repair's or lease's own letter.
      const word = putWords(key, form);
      if (!letterNow(m)) write({ ...m, ...form, failed: undefined });
      return word;
    }); await loadDesk(); }
    else tell(r.sample ? SAMPLE : `Sent to ${form.to}.${r.logged === false ? " It couldn't be noted on the list, so the date won't show here later." : ""}`);
  };
  // One at a time for each letter, also when he leaves it and comes back while
  // it's still going out.
  const fly = async (key, fn) => {
    if (sending.has(key)) return;
    sending.add(key); setFlying([...sending]);
    try { await fn(); } finally { sending.delete(key); setFlying([...sending]); }
  };
  const sendLetter = (m, form) => fly(`${m.kind}:${m.refId}`, async () => {
    await sent(m, form, await call("/api/office/email", { kind: m.kind, ref: m.refId, to: form.to, subject: form.subject, text: form.text }));
  });
  const sendAll = async (list) => {
    if (batch?.busy) return;
    // The letters as they are now, so nothing typed later goes out by itself.
    // Only what he changed himself comes from the letter he started. The rest is
    // from Buildium today, and if both changed the same part he has to look.
    const clash = [];
    const out = list.map((m) => {
      const k = keep[`owner:${m.refId}`]; if (!k) return m;
      const now = plain(m); const x = { ...m };
      for (const f of ["to", "subject", "text"]) {
        if (k.was && k[f] === k.was[f]) continue;
        x[f] = k[f];
        if (k.was && now[f] !== k.was[f] && now[f] !== k[f] && !clash.includes(m.title)) clash.push(m.title);
      }
      return x;
    });
    if (clash.length) { setBatch({ sent: 0, total: out.length, error: `Nothing was sent. Buildium changed after you started the ${clash.length === 1 ? "email" : "emails"} to ${clash.join(", ")}. Open ${clash.length === 1 ? "it" : "each one"} below, then send it there or start it over.` }); return; }
    setBatch({ busy: true, sent: 0, total: out.length });
    for (const [i, m] of out.entries()) {
      try {
        const r = await call("/api/office/email", { kind: "owner", ref: m.refId, to: m.to, subject: m.subject, text: m.text, gmailOnly: true });
        delete keep[`owner:${m.refId}`]; noted(m, r);
        if (r.outbox) { asked.mail = ++asked.n; setDesk((d) => ({ ...d, queued: [{ action: "email", kind: "owner", ref: m.refId, at: new Date().toISOString() }, ...d.queued] })); }
        await settleFailed(m);
        setBatch({ busy: true, sent: i + 1, total: out.length });
      } catch (e) { setBatch({ sent: i, total: out.length, error: `It stopped at ${m.title}. ${e.message}` }); return; }
    }
    setBatch({ done: true, sent: out.length });
  };
  const reply = (m, { text, all, checked }) => fly(`mail:${m.id}`, async () => {
    const r = await call("/api/office/mail", { do: "send", id: m.id, text, all, checked, was: m.reply ?? "" }).catch(async (e) => { if (e.status === 409) await loadDesk(); throw e; });
    delete keep[`mail:${m.id}`];
    if (r.outbox) leave(r.outbox, m.from_name || m.from_email); else tell(SAMPLE);
    await loadDesk();
  });
  const act = async (what, m) => {
    await desked({ do: what, id: m.id }).catch(async (e) => { if (e.status === 409) await loadDesk(); throw e; });
    if (what === "handled") tell(m.partial ? "Marked as handled." : `Marked as no reply needed. Nothing was sent to ${m.from_name || m.from_email}.`, () => putBack({ key: `mail:${m.id}` }));
  };

  // The letters, the same ones from To-do as from each list.
  const letters = {
    renewal: (r) => {
      const about = { kind: "renewal", refId: `${r.id}-${r.ends || "open"}`, title: r.who, to: r.email };
      if (r.group === "needs" && r.ends) return { ...renewalOffer(r, me), ...about, rent: r.rent || 0, label: "Write offer", heading: "Renewal offer" };
      if (r.group === "waiting" && r.ends) return { ...renewalFollowUp(r, me), ...about, label: "Follow up", heading: "Follow-up" };
      return null;
    },
    repair: (r) => ({ ...repairCheck(r, me), kind: "repair", refId: r.id, title: r.who || r.title, to: r.email, label: "Ask if it's fixed" }),
    contractor: (v) => ({ ...contractorPaperwork(v, me, data.taxYear), kind: "contractor", refId: `${v.id}-${data.taxYear}`, title: v.name, to: v.email, label: askFor(v) }),
    owner: (x) => ({ ...ownerCheckIn(x, me, { name: checkin.name, update: checkin.body }), kind: "owner", refId: `${checkin.key}-${x.id}`, title: x.name, to: x.email, label: "Read and send" }),
  };
  const nav = [
    { k: "today", n: day.count },
    { k: "email", n: desk?.mail.filter((m) => ["waiting", "ready"].includes(m.status)).length },
    { k: "messages", n: feed?.chats.filter((c) => c.waiting).length },
    { k: "renewals" }, { k: "repairs" }, { k: "contractors" }, { k: "loose" }, { k: "owners" },
  ];
  const mine = connected.find((b) => b.state === "on" && b.address === me.email.toLowerCase())?.address || connected.find((b) => b.state === "on" && b.business === "Stephen Fleming Realty")?.address;
  const from = sample ? null : mine;
  // A letter that fills the screen is a step of its own in the browser, so Back
  // closes it and nothing else. Next reloads the page on a step without __NA.
  const write = (m) => {
    if (!window.history.state?.letter) window.history.pushState({ ...window.history.state, __NA: true, letter: true }, "");
    setMail({ ...m, from });
  };
  const shut = () => { if (!sheet.current) return; sheet.current = null; setMail(null); if (window.history.state?.letter) window.history.back(); };

  // The letter filling the screen, as it would be written now. The lists are
  // checked behind it, and an address can be corrected while it's open.
  function letterNow(m) {
    const rows = { renewal: leases, repair: repairs, contractor: data?.contractors, owner: checkin && data?.owners }[m.kind];
    for (const r of rows || []) { const x = letters[m.kind](r); if (x && String(x.refId) === String(m.refId)) return { ...x, from }; }
    return null;
  }
  const latest = mail && (mail.failed ? mail : letterNow(mail));
  const office = { wide, places, me, desk, keep, flying, fly, again, from, go, move, write, tell, sendLetter, redraw: () => setDraws((n) => n + 1), sheet: mail && slotOf(mail) };
  const shared = { log: history, onDone: offList, first, focus, pick };
  const letterFor = (kind) => (r) => { const m = letters[kind](r); return m && { ...m, from }; };
  const searching = find.trim().length > 1;
  const bills = first === "bills";
  const signedOut = Object.values(problems).some((p) => p?.signedOut);
  const pending = renewals?.data?.pending;
  const waiting = (title, what, k = "main", part = main) => {
    const wrong = problems[k]?.message || part?.problem;
    if (section === "setup") return <div className="of-page"><div className="of-pagehead"><h2>{title}</h2></div><p className={`of-empty of-card${wrong ? "" : " busy"}`} role="status">{wrong || `Reading ${what}. The first time can take up to a minute.`}</p></div>;
    return (
      <Panes place={{}} blank="" busy={!wrong} list={<>
        <ListHead icon={section} title={title} />
        <p className={`of-empty${wrong ? "" : " busy"}`} role="status">{wrong || `Reading ${what}. The first time can take up to a minute.`}</p>
        {!wrong && <Ghost />}
      </>} />
    );
  };
  const status = [
    main?.at && `Buildium was checked at ${clock(main.at)}.`,
    desk && (connected.length ? `Email was checked at ${sample ? clock(new Date().toISOString()) : clock(connected.map((b) => b.seen).sort().at(-1))}.` : "Email isn't connected yet."),
  ].filter(Boolean).join(" ");

  const finishing = (r, taken = (fn) => fn) => <FinishRepair key={r.id} row={r} onFinish={taken(finish)} />;
  const setup = <EmailSetup desk={desk} keep={keep} onChange={loadDesk} />;
  const account = <section className="of-card"><h3 className="of-h3">Your account</h3><p className="of-intro">Signed in as {me.email}.</p><div className="row"><button className="of-btn" onClick={async () => { const r = await signOut().catch(() => ({ error: true })); if (r?.error) { tell("You're still signed in. Check your internet and try again.", null, true); return; } for (const k of Object.keys(keep)) delete keep[k]; window.location.href = "/office/sign-in"; }}>Sign out</button></div></section>;

  return (
    <Shared.Provider value={office}>
    <div className={`of${wide ? " wide" : ""}`}>
      <header className="of-top"><div>
        <span className="of-logo" aria-hidden="true" />
        <h1>Office dashboard</h1>
        <div className="seek"><Icon name="search" size={19} /><input type="search" className="find" placeholder="Search a name, address or repair" aria-label="Search everything" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }} /></div>
        <div className="tools">
          <button className={busy ? "busy" : undefined} disabled={busy} onClick={refresh}><Icon name="refresh" size={19} />{busy ? "Checking" : "Refresh"}</button>
          <button aria-current={section === "setup" && !searching ? "page" : undefined} onClick={() => go("setup")}><Icon name="setup" size={19} />Settings</button>
        </div>
      </div></header>

      <nav className="of-tabs" aria-label="Sections" data-s={searching ? "setup" : section} ref={tabs}><ul>
        {nav.map((s) => (
          <li key={s.k}><a href={`#${s.k}`} data-s={s.k} aria-current={section === s.k && !searching ? "page" : undefined}
            onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(s.k); }}>
            <Icon name={s.k} size={19} />{NAMES[s.k]}{s.n > 0 && <span className="n">{s.n}</span>}
          </a></li>
        ))}
      </ul></nav>

      <main className="of-body" data-s={searching ? "setup" : section}>
        {signedOut && <div className="of-say" role="alert"><span>You&apos;ve been signed out.</span><a className="of-link" href="/office/sign-in">Sign in again</a></div>}
        {logFailed && <div className="of-say" role="status"><span>The list of what&apos;s already been emailed didn&apos;t load, so check before sending something twice.</span></div>}

        {searching && <Search {...{ find, desk, feed, leases, data, repairs, go }} onClear={() => setFind("")} />}

        {/* Left in place behind a search, so nothing half-typed is lost. */}
        <div key={`${section}${view.turn}`} className="of-section" hidden={searching}>
          {section === "today" && <Day day={day} status={status} onDone={checkOff} onLater={later} onDismiss={(x) => attempt(() => desked({ do: "dismiss", id: x.failed }))} onUndo={putBack} onAdd={addTask} onMore={(k) => setMore((m) => { const now = eastern().date; const had = m.day === now ? m : { day: now }; return { ...had, [k]: (had[k] || 0) + 5 }; })}
            onWrite={(x) => { const m = letters[x.write](x.r); if (m) write(m); else go(...x.open); }}
            opened={{ data, leases, repairs, feed, letters, mailed: history.mailed, finishing, onSend: reply, onAct: act, onFeed: () => { loadFeed(); tell("Your answer was sent."); } }}
            loading={problems.main && !main ? problems.main.message : !data ? (main?.problem || "Reading Buildium. The first time can take up to a minute.") : !leases && !renewals?.problem ? "Still reading the lease renewals." : ""}
            notice={desk && !connected.length && <div className="of-say"><span>Your Gmail accounts aren&apos;t connected yet, so new email doesn&apos;t show up here.</span><button className="of-link" onClick={() => go("setup")}>Connect them</button></div>} />}

          {section === "email" && (!desk ? waiting("Email", "your email", "mail", null)
            : !connected.length && !desk.mail.length ? <div className="of-page"><div className="of-pagehead"><h2>Email</h2></div>{setup}</div>
              : <Email {...{ focus, first, move, pick }} onSend={reply} onAct={act} />)}

          {section === "setup" && (!desk ? waiting("Settings", "your settings", "mail", null) : <div className="of-page of-setup" tabIndex={-1}>
            <div className="of-pagehead"><h2>Settings</h2></div>
            <EmailSetup desk={desk} keep={keep} onChange={loadDesk}>
              {install.show && <section className="of-card"><h3 className="of-h3">This computer</h3><p className="of-intro">Installing it gives the dashboard its own window and a place in the Start menu.</p><Install {...install} /></section>}
              {account}
            </EmailSetup>
          </div>)}
          {section === "setup" && !desk && <div className="of-page">{account}</div>}

          {section === "messages" && (!feed ? waiting("Messages and alerts", "the messages", "feed", null) : <Messages feed={feed} focus={focus} onChange={loadFeed} />)}

          {section === "renewals" && (!leases ? waiting("Lease renewals", "the leases", "main", renewals) : (
            <List label="lease renewals" name="renewals" back="Renewals" heads={["Tenant", "Lease ends"]} rows={leases} kind="renewal" filters={RENEWALS} all="See the ones that need an offer"
              refOf={(r) => `${r.id}-${r.ends || "open"}`} row={renewal.row} card={renewal.card} letter={letterFor("renewal")} {...shared}
              head={<ListHead icon="renewals" title="Lease renewals" />}
              tail={<p className="of-status">Offers go out from Buildium. The sent dates come from emails the office sent there.{pending ? ` Still looking up ${plural(pending, "email")}, so a few dates may be missing.` : ""}</p>} />
          ))}

          {section === "repairs" && (!data ? waiting("Repairs", "the repairs") : (
            <List label="repairs" name="repairs" back="Repairs" heads={["Home", "Last update"]} rows={repairs} kind="repair" all="See all open repairs"
              filters={[
                { k: "all", label: "All open", test: () => true, empty: "No repairs are open." },
                { k: "high", label: "High priority", test: (r) => r.urgent, empty: "No repairs are high priority right now." },
                { k: "new", label: "New this week", test: (r) => r.age <= 7, empty: "Nothing new was reported this week." },
                { k: "old", label: "No update in 2 weeks", test: (r) => r.idle > 14, empty: "Every open repair was updated in the last two weeks.", note: "A lot of these may already be fixed. You can email the resident to ask, then mark it finished." },
                { k: "nobody", label: "Nobody assigned", test: (r) => !r.assigned, empty: "Somebody is assigned to every open repair.", note: "No one in the office is assigned to these in Buildium." },
              ]}
              row={repair.row} card={repair.card} letter={letterFor("repair")} extra={finishing} {...shared}
              head={<ListHead icon="repairs" title="Repairs" />}
              tail={<details className="of-about"><summary>What Buildium&apos;s own page says</summary>
                <p>On Buildium&apos;s All tasks page, with to-dos counted too, there are {data.statuses.New.toLocaleString()} new, {data.statuses.InProgress.toLocaleString()} in progress, {data.statuses.Deferred.toLocaleString()} deferred, {data.statuses.Completed.toLocaleString()} completed and {data.statuses.Closed.toLocaleString()} closed. This list only has the open requests from residents and owners.</p>
              </details>} />
          ))}

          {section === "contractors" && (!data ? waiting("W-9s and insurance", "the contractors") : (
            <List label="contractors" name="contractors" back="W-9s" heads={["Contractor", `Paid in ${data.taxYear}`]} rows={data.contractors} kind="contractor" refOf={(v) => `${v.id}-${data.taxYear}`} all="See the ones with no W-9"
              filters={[
                { k: "w9", label: "No W-9", test: (v) => v.needsW9, empty: "Every contractor has a tax number in Buildium." },
                { k: "insurance", label: "No current insurance", test: (v) => v.needsInsurance, empty: "Every contractor has current insurance in Buildium." },
              ]}
              row={contractor(data.taxYear).row} card={contractor(data.taxYear).card} letter={letterFor("contractor")} doneLabel={`Not needed for ${data.taxYear}`} {...shared}
              head={<ListHead icon="contractors" title="W-9s and insurance" note={<>Contractors paid $2,000 or more in {data.taxYear} who are missing a <span className="whole">W-9</span> or insurance.</>} />}
              tail={<details className="of-about"><summary>About this list</summary>
                <p>These are the contractors marked for a 1099 in Buildium. Your accountant would know which of them really need one. They come off this list once the tax number and insurance date are in Buildium.</p>
              </details>} />
          ))}

          {section === "loose" && (!data ? waiting("Loose ends", "the to-dos") : (
            <List key={bills ? "bills" : "todos"} back="Loose ends" {...(bills
              ? { name: "loose-bills", label: "unpaid bills", heads: ["Vendor", "Amount"], rows: data.bills, row: bill.row, card: bill.card, empty: "No bills are past their due date." }
              : { name: "loose-todos", label: "to-dos", heads: ["To-do", "Last update"], rows: data.todos, row: todo.row, card: todo.card, empty: "No to-dos are open in Buildium." })} {...shared}
              head={<>
                <ListHead icon="loose" title="Loose ends" note="Some of these are probably done and just need to be closed in Buildium." />
                <Chips items={[{ k: "todos", label: "To-dos", n: data.todos.length }, { k: "bills", label: "Unpaid bills", n: data.bills.length }]} active={bills ? "bills" : "todos"} pick={pick} />
              </>} />
          ))}

          {section === "owners" && (!data || !checkin ? waiting("Owner check-ins", "the owners", problems.checkin ? "checkin" : "main") : (
            <Owners owners={data.owners} write={letters.owner} {...{ checkin, gmail, sample, first, focus, pick }} log={history} counting={counting && busy} stale={counting && !busy && Boolean(main.problem)} onCheck={() => check(["main"], true)} onChange={(d) => { asked.checkin = ++asked.n; setCheckin(d); }} run={batch} onSendAll={sendAll}
              head={<ListHead icon="owners" title="Owner check-ins" note={`One email to every owner each quarter, in January, April, July and October. This is the one for ${checkin.name}.`} />} />
          ))}
        </div>
      </main>

      {(say || leaving.length > 0) && <div className="of-toast" role="status">
        <div>
          {say && <p className={say.bad ? "bad" : undefined}><Icon name={say.bad ? "alert" : "check"} size={20} /><span>{say.text}</span> {say.undo && <button className="undo" onClick={() => { setSay(null); say.undo(); }}>Undo</button>}</p>}
          {[...leaving].reverse().map((x) => <p key={x.id} id={`going-${x.id}`} style={x.tall ? { minHeight: x.tall } : undefined}><Icon name="later" size={20} /><span>{x.note || `Going to ${x.to} in a minute or two.`}</span> {x.undo && <button className="undo" onClick={x.undo}>Undo</button>}</p>)}
        </div>
        <button className="of-link shut" onClick={() => { setSay(null); setLeaving([]); }}>Close</button>
      </div>}
      {mail && <Compose key={slotOf(mail)} modal mail={latest || mail} stray={!latest} onClose={shut} />}
    </div>
    </Shared.Provider>
  );
}
