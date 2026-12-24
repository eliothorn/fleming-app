// The script that goes into each Gmail account, handed out by the dashboard
// with the account's own key already in it. It runs inside Google, under the
// person's own sign-in, so the dashboard never holds a Gmail password.
//
// It keeps no opinions: which mail needs a reply, and what the reply says, is
// decided on the server, so a change there never means pasting this again.
//
// String.raw keeps the backslashes below as they are. No backticks or dollar
// braces inside.
const CODE = String.raw`/**
 * Fleming office dashboard: the part that lives in this Gmail account.
 *
 * Every 5 minutes it looks for new email, passes it to the dashboard, and saves
 * the replies that come back as drafts. Every minute it sends the replies
 * somebody pressed Send on in the dashboard, and only those.
 *
 * To switch it on, choose "setup" in the menu above and press Run.
 * To switch it off, choose "stop" and press Run.
 */
var SERVER = '__SERVER__';
var KEY = '__KEY__';
var MAX_RUN_MS = 4.5 * 60 * 1000; // Google stops a script at 6 minutes

function setup() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL); // asks again for a box that was left unticked
  var a = ask_('hello', { me: me_(), aliases: aliases_() });
  if (a.code !== 200) throw new Error((a.body && a.body.error) || 'The dashboard could not be reached. Try again in a minute.');
  adopt_(a.body.drafts || []);
  stop();
  ScriptApp.newTrigger('everyFiveMinutes').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('everyMinute').timeBased().everyMinutes(1).create();
  everyFiveMinutes();
  Logger.log('Connected. You can close this page now.');
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function everyFiveMinutes() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the last run is still going
  try {
    var began = Date.now();
    var first = ask_('check', { aliases: aliases_()/*CALENDAR*/, busy: busy_()/*END*/ });
    var props = PropertiesService.getScriptProperties();
    // The key stops working when the script is pasted again somewhere else or the
    // account is removed. After an hour of that this copy switches itself off.
    if (first.code === 401) {
      var no = Number(props.getProperty('refused') || 0) + 1;
      props.setProperty('refused', String(no));
      if (no >= 12) stop();
    }
    if (first.code !== 200) return;
    props.deleteProperty('refused');
    var state = props.getProperties();
    var days = Number(first.body.days) || 3; // how far back to look, longer after a gap
    forgetOld_(state);
    reportAnswered_((first.body.open || []).concat(first.body.back || []), days);
    var todo = sendNewMail_(Number(first.body.since), days, state, began);
    // Three at a time. The server saves each reply itself, so one that takes
    // too long to come back is picked up on the next run.
    for (var i = 0; i < todo.length && Date.now() - began < MAX_RUN_MS - 100000; i += 3) {
      askAll_('draft', todo.slice(i, i + 3).map(function (id) { return { id: id }; }));
    }
    saveDrafts_();
  } finally {
    lock.releaseLock();
  }
}

function everyMinute() {
  var lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return;
  try {
    var a = ask_('outbox', {});
    if (a.code !== 200) return;
    (a.body.send || []).forEach(function (item) {
      var r = sendOne_(item);
      ask_('sent', { id: item.id, ok: r.ok, problem: r.problem || '' });
    });
  } finally {
    lock.releaseLock();
  }
}

// New mail ------------------------------------------------------------------

function sendNewMail_(since, days, state, began) {
  var found = [];
  for (var start = 0; start < (days > 3 ? 1000 : 200); start += 50) {
    var page = GmailApp.search('in:inbox newer_than:' + days + 'd', start, 50);
    page.forEach(function (t) {
      var last = t.getLastMessageDate().getTime();
      if (last > since && last > Number(state['seen:' + t.getId()] || 0)) found.push({ thread: t, last: last });
    });
    if (page.length < 50) break;
  }
  var ids = [], bad = 0;
  for (var i = 0; i < found.length || i === 0; i += 5) {
    if (i && Date.now() - began > MAX_RUN_MS - 100000) return ids; // the rest goes on the next run
    var part = found.slice(i, i + 5), more = i + 5 < found.length;
    var a = ask_('mail', { messages: listOf_(part, since), more: more });
    if (a.code === 200) { ids = a.body.draft || []; part.forEach(markSeen_); continue; }
    if (a.code === 0 || a.code === 401) return ids; // no connection: nothing is marked as seen, so it all goes again
    // One of these may be the trouble, so each goes on its own. One that still
    // won't go is passed on as just its sender and subject.
    for (var j = 0; j < part.length; j++) {
      var one = ask_('mail', { messages: listOf_([part[j]], since), more: more });
      if (one.code !== 200) one = ask_('mail', { messages: listOf_([part[j]], since, true), more: more });
      if (one.code === 200) { ids = one.body.draft || []; markSeen_(part[j]); }
      else if (++bad > 2) return ids; // it isn't the email, so wait for the next run
    }
  }
  return ids;
}
// One that couldn't be opened isn't marked, so it's tried again on the next run.
function markSeen_(f) { if (!f.unread) PropertiesService.getScriptProperties().setProperty('seen:' + f.thread.getId(), String(f.last)); }
/** The emails in these conversations that still wait for an answer. */
function listOf_(part, since, short) {
  var out = [];
  part.forEach(function (f) {
    var thread = f.thread;
    f.unread = false;
    try {
      var all = read_(thread);
      // The last one from each person, unless they were written back to since.
      all.filter(function (x) { return !x.mine && x.at > since && !later_(all, x).length; }).slice(-10).forEach(function (x) {
        try { out.push(short ? bare_(thread, x.m) : describe_(thread, all, x)); }
        catch (e) { console.error('Email not read: ' + e.message); out.push(bare_(thread, x.m)); }
      });
    } catch (e) {
      f.unread = true;
      out.push({ id: 'unread-' + thread.getId() + '-' + f.last, threadId: thread.getId(), at: f.last, from: 'Unknown sender', subject: 'An email that could not be opened', link: thread.getPermalink(), partial: true });
    }
  });
  return out;
}
/** Just enough to list an email that couldn't be read or passed on whole. */
function bare_(thread, m) {
  return { id: m.getId(), threadId: thread.getId(), at: m.getDate().getTime(), from: cut_(m.getFrom(), 300), subject: cut_(m.getSubject(), 200), link: thread.getPermalink(), partial: true };
}
function cut_(s, n) { return String(s || '').slice(0, n); }

// Who is talking to whom ----------------------------------------------------
//
// Gmail keeps a forward in the same conversation, and the answer to that forward
// too. Neither is an answer to the person who wrote in first, so an email is
// only ever looked at together with what that same person wrote or was sent.

/** A conversation without its drafts: who wrote each email and who it went to. */
function read_(thread) {
  return thread.getMessages().filter(function (m) { return !m.isDraft(); }).map(function (m) {
    var from = address_(m.getFrom()), back = addresses_(m.getReplyTo()), to = addresses_(m.getTo());
    var list = [m.getHeader('List-Id'), m.getHeader('List-ID'), m.getHeader('List-Post')].join(' ').toLowerCase();
    // This account's own address, or a Google Group it came in through, isn't a person.
    var person = function (a) {
      return a && own_().indexOf(a) === -1 && list.indexOf('<' + a.replace('@', '.') + '>') === -1 && list.indexOf('<mailto:' + a + '>') === -1;
    };
    // A website form sends everybody's email from one address. Whoever the
    // replies go to is the one who wrote it.
    var by = back.filter(person);
    if (!by.length) by = [from].filter(person);
    return {
      m: m, id: m.getId(), at: m.getDate().getTime(), mine: mine_(m), first: to, to: to.concat(addresses_(m.getCc())), by: by,
      // Where else an answer goes. Other people write there too.
      shared: [from].concat(back).filter(function (a) { return by.indexOf(a) === -1 && (person(a) || !back.some(person)); })
    };
  });
}
/** The part of a conversation that has to do with whoever wrote this email. */
function with_(all, x) {
  return all.filter(function (y) {
    return y === x || (y.mine ? y.to : y.to.concat(y.by)).some(function (a) { return x.by.indexOf(a) !== -1; }) ||
      (y.mine && y.first.some(function (a) { return x.shared.indexOf(a) !== -1; })); // copying the group on a forward isn't an answer
  });
}
/**
 * What came after an email: this account writing back, or them writing again.
 * After somebody put it back to answer, at the time in "again", an earlier answer
 * no longer counts. Something they wrote in the last minutes before that still
 * does, because it may not have been on the page yet.
 */
function later_(all, x, again) {
  var rest = with_(all, x), from = Number(again) || 0;
  return rest.slice(rest.indexOf(x) + 1).filter(function (y) { return y.at > (y.mine ? from : from - 600000); });
}
/** One email by its id. For a conversation that couldn't be opened before, it's the last one that had come in by then. */
function find_(all, id) {
  var upTo = String(id).indexOf('unread-') === 0 ? Number(String(id).split('-').pop()) : 0;
  return all.filter(function (x) { return upTo ? !x.mine && x.at <= upTo : x.id === id; }).pop();
}
function byMe_(x) { return x.mine; }
/** Whether two addresses are at the same company: shop.com and mail.shop.com. */
function near_(a, b) {
  a = '.' + a.split('@')[1]; b = '.' + b.split('@')[1];
  return a.slice(-b.length) === b || b.slice(-a.length) === a;
}

/** Everything the dashboard needs to know about one email. */
function describe_(thread, all, x) {
  var m = x.m;
  var list = m.getHeader('List-Unsubscribe') + m.getHeader('List-Id');
  var auto = m.getHeader('Auto-Submitted');
  var group = list.toLowerCase().indexOf(me_().split('@')[1]) !== -1; // the office's own Google Group
  var base = {
    id: m.getId(), threadId: thread.getId(), at: m.getDate().getTime(), from: m.getFrom(), subject: m.getSubject(),
    link: thread.getPermalink()
  };
  // A website form or listing service writes for somebody else: the replies go to
  // them. That's never a newsletter or a notice, whatever the sender looks like.
  var from = address_(m.getFrom()), lead = x.by.length > 0 && x.by.indexOf(from) === -1;
  // A mailing list that puts its own address in From isn't such a form, and
  // neither is a company that gets its replies at another address of its own.
  var form = lead && x.shared.indexOf(from) !== -1 && !x.by.some(function (a) { return near_(a, from); });
  if (list && !group && !form) { base.skip = true; return base; }
  var earlier = with_(all, x).slice(-5, -1).map(function (e) { return e.m; });
  base.replyTo = m.getReplyTo();
  base.by = x.by;
  base.authResults = cut_(m.getHeader('Authentication-Results'), 4000);
  base.date = when_(m.getDate());
  base.body = cut_(newText_(m, earlier.length > 0), 20000);
  base.others = others_(m);
  var went = addresses_(m.getTo()).concat(addresses_(m.getCc()));
  base.to = [me_()].concat(aliases_()).filter(function (a) { return went.indexOf(a) !== -1; })[0] || me_();
  base.attachments = m.getAttachments({ includeInlineImages: false }).map(function (a) { return a.getName(); });
  base.earlier = earlier.map(function (e) { return { from: e.getFrom(), date: when_(e.getDate()), body: cut_(newText_(e, true), 3000) }; });
  base.notice = !lead && (/(^|[._-])(no[._-]?reply|do[._-]?not[._-]?reply|mailer-daemon|postmaster|notifications?|bounces?)([._+-]|@)/i.test(from) || (!!auto && !/^no\b/i.test(auto)));
  base.started = thread.getMessages().some(function (d) { return d.isDraft() && !ours_(d); }); // somebody started an answer
  return base;
}

/** Tells the dashboard which emails were answered or deleted here in Gmail. */
function reportAnswered_(open, days) {
  if (!open.length) return;
  var wrote = {};
  GmailApp.search('in:sent newer_than:' + days + 'd', 0, 100).forEach(function (t) { wrote[t.getId()] = true; });
  var lookAtAll = new Date().getMinutes() < 5; // deleted mail is looked for once an hour
  var done = [];
  open.forEach(function (o) {
    if (!wrote[o.threadId] && !lookAtAll) return;
    // One that can't be opened this minute is looked at again next time, and
    // doesn't hold up the others or the new email.
    try {
      var thread = GmailApp.getThreadById(o.threadId);
      if (!o.again && (!thread || thread.isInTrash() || thread.isInSpam())) { done.push(o.id); return; }
      if (!thread) return;
      var all = read_(thread), x = find_(all, o.messageId);
      if (x && later_(all, x, o.again).some(byMe_)) done.push(o.id);
    } catch (e) { console.error('Could not look at one conversation: ' + e.message); }
  });
  if (done.length) ask_('answered', { ids: done });
}

// Drafts --------------------------------------------------------------------

function saveDrafts_() {
  var a = ask_('ready', {});
  if (a.code !== 200) return;
  var props = PropertiesService.getScriptProperties();
  (a.body.gone || []).forEach(function (id) { dropDraft_(id); ask_('made', { id: id, draftId: 'none' }); });
  (a.body.replies || []).forEach(function (r) {
    var had = props.getProperty('draft:' + r.id);
    if (had) { ask_('made', { id: r.id, draftId: had.split('|')[0] }); return; }
    try {
      var thread = GmailApp.getThreadById(r.threadId);
      var all = read_(thread), x = find_(all, r.messageId);
      // They wrote again, or somebody started an answer. Leave it alone.
      if (!x || later_(all, x, r.again).length || thread.getMessages().length !== all.length) { ask_('made', { id: r.id, draftId: 'none' }); return; }
      var draft = x.m.createDraftReply(r.reply, options_(r.reply, x.m));
      props.setProperty('draft:' + r.id, draft.getId() + '|' + print_(draft.getMessage().getPlainBody()) + '|' + Date.now());
      ask_('made', { id: r.id, draftId: draft.getId() });
    } catch (e) {
      console.error('Draft not saved: ' + e.message);
    }
  });
}

/** The drafts an earlier copy of this script saved, unless somebody changed them since. */
function adopt_(list) {
  if (!list.length) return;
  try {
    var props = PropertiesService.getScriptProperties(), marks = {}, ours = list.map(function (x) { return x.draftId; });
    GmailApp.getDrafts().forEach(function (d) { if (ours.indexOf(d.getId()) !== -1) marks[d.getId()] = print_(d.getMessage().getPlainBody()); });
    list.forEach(function (x) {
      if (!props.getProperty('draft:' + x.id) && marks[x.draftId] !== undefined && marks[x.draftId] === print_(x.reply)) props.setProperty('draft:' + x.id, x.draftId + '|' + marks[x.draftId] + '|' + Date.now());
    });
  } catch (e) { console.error('Older drafts not looked at: ' + e.message); }
}
/** Our own draft for an email that no longer needs one. One that was edited stays. */
function dropDraft_(id) {
  var props = PropertiesService.getScriptProperties();
  var saved = String(props.getProperty('draft:' + id) || '').split('|');
  GmailApp.getDrafts().forEach(function (d) {
    if (saved[0] && d.getId() === saved[0] && print_(d.getMessage().getPlainBody()) === saved[1]) d.deleteDraft();
  });
  props.deleteProperty('draft:' + id);
}
/** A draft this script saved and nobody has changed since. */
function ours_(message) {
  var mark = print_(message.getPlainBody()), all = PropertiesService.getScriptProperties().getProperties();
  return Object.keys(all).some(function (k) { return k.indexOf('draft:') === 0 && all[k].split('|')[1] === mark; });
}

// Sending -------------------------------------------------------------------

/** Sends one email somebody pressed Send on. Never twice. */
function sendOne_(item) {
  var props = PropertiesService.getScriptProperties();
  var key = 'sent:' + item.id;
  var before = String(props.getProperty(key) || '').split('|')[0];
  if (before === 'yes') return { ok: true };
  try {
    if (!item.messageId) {
      if (before) return { ok: false, problem: 'Gmail did not confirm this one. Look in your Sent mail before sending it again.' };
      props.setProperty(key, 'going|' + Date.now());
      GmailApp.sendEmail(item.to, item.subject, item.text, { htmlBody: html_(item.text) });
      props.setProperty(key, 'yes|' + Date.now());
      return { ok: true };
    }
    var thread = GmailApp.getThreadById(item.threadId);
    if (!thread) return { ok: false, problem: 'That conversation is no longer in Gmail.' };
    var all = read_(thread), x = find_(all, item.messageId);
    if (!x) return { ok: false, problem: 'That email is no longer in Gmail.' };
    var later = later_(all, x, item.again), last = x.m;
    if (later.some(byMe_)) return before ? { ok: true } : { ok: false, problem: 'You already answered this one in Gmail.' };
    if (before) return { ok: false, problem: 'Gmail did not confirm this one. Look in your Sent mail before sending it again.' };
    if (later.some(function (y) { return y.by.some(function (a) { return x.by.indexOf(a) !== -1; }); })) return { ok: false, problem: 'They wrote again after this reply was written. Read the new email first.' };
    if (later.length) return { ok: false, problem: 'Somebody else wrote to them in this conversation after this reply was written. Read that email first, then answer this one in Gmail if it still needs it.' };

    var saved = String(props.getProperty('draft:' + item.mailId) || '').split('|');
    var draft = null;
    if (saved[0]) GmailApp.getDrafts().forEach(function (d) { if (d.getId() === saved[0]) draft = d; });
    if (draft && print_(draft.getMessage().getPlainBody()) !== saved[1]) return { ok: false, problem: 'You changed this reply in Gmail. Send it from there, or delete that draft and try again.' };

    props.setProperty(key, 'going|' + Date.now());
    if (item.all) last.replyAll(item.text, options_(item.text, last)); else last.reply(item.text, options_(item.text, last));
    props.setProperty(key, 'yes|' + Date.now());
    try { if (draft) draft.deleteDraft(); } catch (e) { console.error('Old draft left behind: ' + e.message); }
    return { ok: true };
  } catch (e) {
    console.error('Not sent: ' + e.message);
    return { ok: false, problem: 'Gmail did not send it. Look in your Sent mail before trying again.' };
  }
}

/*CALENDAR*/// Calendar ------------------------------------------------------------------

/**
 * When you're busy over the next three weeks. Only the times, never what it is.
 * Null when the calendar can't be read, because an empty list means always free.
 */
function busy_() {
  try {
    var from = new Date();
    var to = new Date(from.getTime() + 22 * 86400000);
    return CalendarApp.getDefaultCalendar().getEvents(from, to).filter(function (e) {
      return e.getMyStatus() !== CalendarApp.GuestStatus.NO && !(e.getTransparency && e.getTransparency() === CalendarApp.EventTransparency.TRANSPARENT);
    }).map(function (e) { return [e.getStartTime().toISOString(), e.getEndTime().toISOString()]; });
  } catch (e) {
    console.error('Calendar not read: ' + e.message);
    return null;
  }
}
/*END*/
// Small things --------------------------------------------------------------

function request_(what, body) {
  body['do'] = what;
  return {
    url: SERVER, method: 'post', contentType: 'application/json', headers: { 'x-mailbox-key': KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: false
  };
}
function answer_(res) {
  var code = res.getResponseCode(), body = null;
  try { body = JSON.parse(res.getContentText()); } catch (e) { body = null; }
  return { code: code, body: body };
}
function ask_(what, body) {
  try {
    var r = request_(what, body);
    return answer_(UrlFetchApp.fetch(r.url, r));
  } catch (e) {
    return { code: 0, body: null };
  }
}
function askAll_(what, bodies) {
  try { UrlFetchApp.fetchAll(bodies.map(function (b) { return request_(what, b); })); } catch (e) { console.error('Drafting: ' + e.message); }
}
function me_() { return Session.getEffectiveUser().getEmail().toLowerCase(); }
function aliases_() { return GmailApp.getAliases().map(function (a) { return a.toLowerCase(); }); }
function address_(value) {
  var m = String(value || '').match(/<([^<>\s]+@[^<>\s]+)>\s*$/);
  return (m ? m[1] : String(value || '')).trim().toLowerCase();
}
var OWN = null; // this account's own addresses, looked up once a run
function own_() { return OWN || (OWN = [me_()].concat(aliases_())); }
function mine_(m) { return own_().indexOf(address_(m.getFrom())) !== -1; }
// An apostrophe can be part of an address (pat.o'brien@...), or a quote around it.
function addresses_(s) {
  return (String(s || '').toLowerCase().match(/[^\s<>,;:"()]+@[^\s<>,;:"'()]+/g) || []).map(function (a) { return a.replace(/^'+/, ''); });
}
function others_(m) {
  var skip = [me_(), address_(m.getFrom())].concat(aliases_());
  var all = addresses_(m.getTo()).concat(addresses_(m.getCc()));
  return all.filter(function (a, i) { return all.indexOf(a) === i && skip.indexOf(a) === -1; }).slice(0, 20);
}
/** What they just wrote, without the older emails quoted underneath. */
function newText_(m, quoted) {
  var text = String(m.getPlainBody() || '').replace(/\r\n/g, '\n').trim();
  if (!quoted) return text;
  // Someone who answers between the quoted lines wrote part of what's down there,
  // so it only goes when every line of it is quoted.
  return text.replace(/\nOn [^\n]*(\n[^\n]*)?wrote:\s*\n([\s\S]*)$/, function (whole, second, rest) {
    return rest.split('\n').every(function (line) { return !line.trim() || /^\s*>/.test(line); }) ? '' : whole;
  }).trim() || text;
}
/** Answers from the address they wrote to, when this account has more than one. */
function options_(text, m) {
  var o = { htmlBody: html_(text) };
  var to = addresses_(m.getTo()).concat(addresses_(m.getCc()));
  aliases_().forEach(function (a) { if (to.indexOf(a) !== -1 && to.indexOf(me_()) === -1) o.from = a; });
  return o;
}
function html_(s) {
  return '<div>' + s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br>') + '</div>';
}
/** A short mark of a draft's wording, to notice when somebody edits it. */
function print_(s) {
  var clean = String(s || '').replace(/\nOn [^\n]*(\n[^\n]*)?wrote:\s*\n[\s\S]*$/, '').replace(/\s+/g, ' ').trim();
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clean, Utilities.Charset.UTF_8));
}
function when_(date) { return Utilities.formatDate(date, 'America/New_York', "EEEE, MMMM d, yyyy 'at' h:mm a"); }
function forgetOld_(state) {
  Object.keys(state).forEach(function (k) {
    var days = k.indexOf('draft:') === 0 ? 20 : 35;
    if (Number(state[k].split('|').pop()) < Date.now() - days * 86400000) PropertiesService.getScriptProperties().deleteProperty(k);
  });
}
`;

// An account whose calendar isn't used isn't asked for permission to see it.
export function gmailScript({ server, key, calendar }) {
  const code = calendar ? CODE.replaceAll("/*CALENDAR*/", "").replaceAll("/*END*/", "") : CODE.replace(/\/\*CALENDAR\*\/[\s\S]*?\/\*END\*\//g, "");
  return code.replace("__SERVER__", server).replace("__KEY__", key);
}
