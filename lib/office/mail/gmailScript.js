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
  var a = ask_('hello', { me: me_(), aliases: aliases_() });
  if (a.code !== 200) throw new Error((a.body && a.body.error) || 'The dashboard could not be reached. Try again in a minute.');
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
    if (first.code !== 200) return;
    var state = PropertiesService.getScriptProperties().getProperties();
    forgetOld_(state);
    reportAnswered_(first.body.open || []);
    var todo = sendNewMail_(Number(first.body.since), state);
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

function sendNewMail_(since, state) {
  var found = [];
  for (var start = 0; start < 200; start += 50) {
    var page = GmailApp.search('in:inbox newer_than:3d', start, 50);
    page.forEach(function (t) {
      var last = t.getLastMessageDate().getTime();
      if (last > since && last > Number(state['seen:' + t.getId()] || 0)) found.push({ thread: t, last: last });
    });
    if (page.length < 50) break;
  }
  var ids = [], bad = 0;
  for (var i = 0; i < found.length || i === 0; i += 5) {
    var part = found.slice(i, i + 5);
    var a = ask_('mail', { messages: part.map(safely_).filter(Boolean) });
    if (a.code === 200) { ids = a.body.draft || []; part.forEach(markSeen_); continue; }
    if (a.code === 0 || a.code === 401) return ids; // no connection: nothing is marked as seen, so it all goes again
    // One of these may be the trouble, so each goes on its own. One that still
    // won't go is passed on as just its sender and subject.
    for (var j = 0; j < part.length; j++) {
      var one = ask_('mail', { messages: [safely_(part[j])].filter(Boolean) });
      if (one.code !== 200) one = ask_('mail', { messages: [bare_(part[j])].filter(Boolean) });
      if (one.code === 200) { ids = one.body.draft || []; markSeen_(part[j]); }
      else if (++bad > 2) return ids; // it isn't the email, so wait for the next run
    }
  }
  return ids;
}
function markSeen_(f) { PropertiesService.getScriptProperties().setProperty('seen:' + f.thread.getId(), String(f.last)); }
function safely_(f) {
  try { return describe_(f.thread); } catch (e) { console.error('Email not read: ' + e.message); return bare_(f); }
}
/** Just enough to list an email that couldn't be read or passed on whole. */
function bare_(f) {
  var thread = f.thread;
  try {
    var real = thread.getMessages().filter(function (m) { return !m.isDraft(); });
    var m = real[real.length - 1];
    if (!m || mine_(m)) return null;
    return { id: m.getId(), threadId: thread.getId(), at: m.getDate().getTime(), from: cut_(m.getFrom(), 300), subject: cut_(m.getSubject(), 200), link: thread.getPermalink(), partial: true };
  } catch (e) {
    return { id: 'unread-' + thread.getId() + '-' + f.last, threadId: thread.getId(), at: f.last, from: 'Unknown sender', subject: 'An email that could not be opened', link: thread.getPermalink(), partial: true };
  }
}
function cut_(s, n) { return String(s || '').slice(0, n); }

/** The newest email in a conversation, or null when it came from this account. */
function describe_(thread) {
  var messages = thread.getMessages();
  var real = messages.filter(function (m) { return !m.isDraft(); });
  if (!real.length) return null;
  var m = real[real.length - 1];
  if (mine_(m)) return null;
  var list = m.getHeader('List-Unsubscribe') + m.getHeader('List-Id');
  var auto = m.getHeader('Auto-Submitted');
  var group = list.toLowerCase().indexOf(me_().split('@')[1]) !== -1; // the office's own Google Group
  var base = {
    id: m.getId(), threadId: thread.getId(), at: m.getDate().getTime(), from: m.getFrom(), subject: m.getSubject(),
    link: thread.getPermalink()
  };
  if (list && !group) { base.skip = true; return base; }
  var earlier = real.slice(-5, -1);
  base.replyTo = m.getReplyTo();
  base.authResults = cut_(m.getHeader('Authentication-Results'), 4000);
  base.date = when_(m.getDate());
  base.body = cut_(newText_(m, earlier.length > 0), 20000);
  base.others = others_(m);
  var went = addresses_(m.getTo()).concat(addresses_(m.getCc()));
  base.to = [me_()].concat(aliases_()).filter(function (a) { return went.indexOf(a) !== -1; })[0] || me_();
  base.attachments = m.getAttachments({ includeInlineImages: false }).map(function (a) { return a.getName(); });
  base.earlier = earlier.map(function (e) { return { from: e.getFrom(), date: when_(e.getDate()), body: cut_(newText_(e, true), 3000) }; });
  base.notice = /(^|[._-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|bounces?)([._+-]|@)/i.test(address_(m.getFrom())) || (!!auto && !/^no\b/i.test(auto));
  base.started = messages.some(function (d) { return d.isDraft() && !ours_(d); }); // somebody started an answer
  return base;
}

/** Tells the dashboard which emails were answered or deleted here in Gmail. */
function reportAnswered_(open) {
  if (!open.length) return;
  var wrote = {};
  GmailApp.search('in:sent newer_than:3d', 0, 100).forEach(function (t) { wrote[t.getId()] = true; });
  var lookAtAll = new Date().getMinutes() < 5; // deleted mail is looked for once an hour
  var done = [];
  open.forEach(function (o) {
    if (!wrote[o.threadId] && !lookAtAll) return;
    var thread = GmailApp.getThreadById(o.threadId);
    if (!thread || thread.isInTrash() || thread.isInSpam()) { done.push(o.id); return; }
    var real = thread.getMessages().filter(function (m) { return !m.isDraft(); });
    if (real.length && mine_(real[real.length - 1])) done.push(o.id);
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
      var all = thread.getMessages();
      var real = all.filter(function (m) { return !m.isDraft(); });
      var last = real[real.length - 1];
      // They wrote again, or somebody started an answer. Leave it alone.
      if (last.getId() !== r.messageId || all.length !== real.length) { ask_('made', { id: r.id, draftId: 'none' }); return; }
      var draft = last.createDraftReply(r.reply, options_(r.reply, last));
      props.setProperty('draft:' + r.id, draft.getId() + '|' + print_(draft.getMessage().getPlainBody()) + '|' + Date.now());
      ask_('made', { id: r.id, draftId: draft.getId() });
    } catch (e) {
      console.error('Draft not saved: ' + e.message);
    }
  });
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
    var real = thread.getMessages().filter(function (m) { return !m.isDraft(); });
    var last = real[real.length - 1];
    if (mine_(last)) return before ? { ok: true } : { ok: false, problem: 'You already answered this one in Gmail.' };
    if (before) return { ok: false, problem: 'Gmail did not confirm this one. Look in your Sent mail before sending it again.' };
    if (last.getId() !== item.messageId) return { ok: false, problem: 'They wrote again after this reply was written. Read the new email first.' };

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

/** When you're busy over the next three weeks. Only the times, never what it is. */
function busy_() {
  var from = new Date();
  var to = new Date(from.getTime() + 22 * 86400000);
  return CalendarApp.getDefaultCalendar().getEvents(from, to).filter(function (e) {
    return e.getMyStatus() !== CalendarApp.GuestStatus.NO && !(e.getTransparency && e.getTransparency() === CalendarApp.EventTransparency.TRANSPARENT);
  }).map(function (e) { return [e.getStartTime().toISOString(), e.getEndTime().toISOString()]; });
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
function mine_(m) { return [me_()].concat(aliases_()).indexOf(address_(m.getFrom())) !== -1; }
function addresses_(s) { return String(s || '').toLowerCase().match(/[^\s<>,;:"'()]+@[^\s<>,;:"'()]+/g) || []; }
function others_(m) {
  var skip = [me_(), address_(m.getFrom())].concat(aliases_());
  var all = addresses_(m.getTo()).concat(addresses_(m.getCc()));
  return all.filter(function (a, i) { return all.indexOf(a) === i && skip.indexOf(a) === -1; }).slice(0, 20);
}
/** What they just wrote, without the older emails quoted underneath. */
function newText_(m, quoted) {
  var text = String(m.getPlainBody() || '').replace(/\r\n/g, '\n').trim();
  if (!quoted) return text;
  return text.replace(/\n+On [^\n]*(\n[^\n]*)?wrote:\s*\n[\s\S]*$/, '').trim() || text;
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
  var clean = String(s || '').replace(/\n+On [^\n]*(\n[^\n]*)?wrote:\s*\n[\s\S]*$/, '').replace(/\s+/g, ' ').trim();
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clean, Utilities.Charset.UTF_8));
}
function when_(date) { return Utilities.formatDate(date, 'America/New_York', "EEEE, MMMM d, yyyy 'at' h:mm a"); }
function forgetOld_(state) {
  Object.keys(state).forEach(function (k) {
    var days = k.indexOf('draft:') === 0 ? 20 : 5;
    if (Number(state[k].split('|').pop()) < Date.now() - days * 86400000) PropertiesService.getScriptProperties().deleteProperty(k);
  });
}
`;

// An account whose calendar isn't used isn't asked for permission to see it.
export function gmailScript({ server, key, calendar }) {
  const code = calendar ? CODE.replaceAll("/*CALENDAR*/", "").replaceAll("/*END*/", "") : CODE.replace(/\/\*CALENDAR\*\/[\s\S]*?\/\*END\*\//g, "");
  return code.replace("__SERVER__", server).replace("__KEY__", key);
}
