-- The office dashboard's daily list: the saved copy of Buildium's lists, what
-- has been checked off, the connected Gmail accounts and the mail waiting in
-- them. Run once, after office-log.sql. Safe to run again.
--
-- Everything here is server only. Row level security is on with no policies, so
-- the public and signed-in keys can't read any of it.

-- Buildium's lists as they were at the last check, so the page opens at once.
create table if not exists public.office_saved (
  part       text primary key,
  data       jsonb,
  at         timestamptz,
  problem    text,          -- what went wrong the last time it was checked
  problem_at timestamptz
);

-- A line on the to-do list that was checked off or put off. `until` is the day
-- it comes back if it is still open.
create table if not exists public.office_marks (
  key     text primary key,
  state   text not null check (state in ('done','later')),
  until   date,
  title   text,
  by_name text,
  owner_email text,                 -- set for email and tasks, which only one person sees
  at      timestamptz not null default now()
);

create table if not exists public.office_mailboxes (
  address      text primary key,
  owner_email  text not null,       -- the only sign-in that can see this mail
  business     text,
  sign_off     text,
  calendar     boolean not null default false,
  key_hash     text unique,         -- SHA-256 of the key inside the Gmail script
  busy         jsonb,               -- [[start, end], ...], never titles or names
  busy_at      timestamptz,
  aliases      jsonb,
  connected_at timestamptz,
  seen_at      timestamptz,         -- the script last asked for anything
  mail_at      timestamptz,         -- it last got new email through
  created_at   timestamptz not null default now()
);

create table if not exists public.office_mail (
  id          uuid primary key default gen_random_uuid(),
  mailbox     text not null references public.office_mailboxes(address) on delete cascade,
  message_id  text not null,
  thread_id   text not null,
  received_at timestamptz not null,
  from_name   text,
  from_email  text,
  subject     text,
  body        text,
  link        text,
  extra       jsonb,                -- reply-to, Google's sender check, others copied, earlier emails
  status      text not null default 'waiting'
              check (status in ('waiting','ready','sending','sent','answered','done','skipped')),
  tries       int not null default 0,
  working_at  timestamptz,
  category    text,
  urgency     text,
  summary     text,
  reply       text,
  who         text,
  decide      text,                 -- why this one needs Steve's own decision
  check_first boolean not null default false,
  notes       jsonb,
  cost        numeric,
  drafted_at  timestamptz,
  gmail_draft text,
  handled_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (mailbox, message_id)
);
create index if not exists office_mail_status_idx on public.office_mail (mailbox, status);

-- Replies and emails somebody pressed Send on, waiting for Gmail to send them.
create table if not exists public.office_outbox (
  id         uuid primary key default gen_random_uuid(),
  mailbox    text not null references public.office_mailboxes(address) on delete cascade,
  mail_id    uuid references public.office_mail(id) on delete cascade,
  kind       text,
  ref        text,
  sent_to    text not null,
  subject    text,
  body       text,
  reply_all  boolean not null default false,
  status     text not null default 'queued' check (status in ('queued','claimed','sent','failed','cancelled')),
  send_after timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz,
  problem    text,
  by_name    text,
  created_at timestamptz not null default now()
);
create index if not exists office_outbox_status_idx on public.office_outbox (mailbox, status);

-- Tasks found in an email, and ones typed in by hand.
create table if not exists public.office_tasks (
  id          uuid primary key default gen_random_uuid(),
  owner_email text not null,
  title       text not null,
  due         date,
  quote       text,                 -- the exact words in the email that ask for it
  mail_id     uuid references public.office_mail(id) on delete set null,
  mail_from   text,
  link        text,
  done_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists office_tasks_owner_idx on public.office_tasks (owner_email, done_at);

-- The office's own answers to common questions. A reply only states a policy
-- that is written here or on the public website.
create table if not exists public.office_rules (
  topic   text primary key,
  answer  text not null,
  by_name text,
  at      timestamptz not null default now()
);

-- The part of the quarterly owner email that is the same for everyone.
create table if not exists public.office_checkins (
  quarter     text primary key,     -- 2027-Q1
  body        text not null,
  sources     jsonb,
  approved_by text,
  approved_at timestamptz,
  at          timestamptz not null default now()
);

-- Added after the tables were first made.
alter table public.office_marks     add column if not exists owner_email text;
alter table public.office_mailboxes add column if not exists mail_at timestamptz;

alter table public.office_saved     enable row level security;
alter table public.office_marks     enable row level security;
alter table public.office_mailboxes enable row level security;
alter table public.office_mail      enable row level security;
alter table public.office_outbox    enable row level security;
alter table public.office_tasks     enable row level security;
alter table public.office_rules     enable row level security;
alter table public.office_checkins  enable row level security;
