-- Run this once in the Supabase SQL editor (after schema.sql).
-- Safe to run twice: everything is "if not exists" or "or replace".
--
-- Chat between people on the app, and announcements from the office.
--
-- Two kinds of conversation:
--   office  one per person. Any member of staff can read it and answer it, so a
--           resident's question is not stuck with whoever is on holiday.
--           Announcements are delivered here too, which is why a reply to one
--           goes privately to the office and not to everybody who received it.
--   direct  exactly two people. Nobody else can read it, staff included.
--
-- Only the server (service role) touches these tables. RLS is on with no
-- policies, so the anon key can neither read nor write them; who may see what
-- is decided in lib/messages/index.js.

create table if not exists public.conversations (
  id               uuid primary key default gen_random_uuid(),
  -- 'office:<user>' or 'direct:<lower id>:<higher id>'. Unique, so two people
  -- pressing send at the same moment cannot end up in two conversations.
  key              text not null unique,
  kind             text not null check (kind in ('office', 'direct')),
  user_a           uuid not null references auth.users(id) on delete cascade,
  user_b           uuid references auth.users(id) on delete cascade,
  created_at       timestamptz not null default now(),
  -- Kept by the trigger below, so an inbox is one query, not one per row.
  last_at          timestamptz,
  last_sender      uuid,
  last_body        text,
  -- The same for the last message that wasn't an announcement, which is what
  -- staff see. A question still needs an answer after an announcement has gone
  -- out on top of it, and a conversation holding nothing but announcements
  -- (chat_at is null) is not shown to staff at all.
  chat_at          timestamptz,
  chat_sender      uuid,
  chat_from_office boolean not null default false,
  chat_body        text,
  check ((kind = 'office' and user_b is null) or (kind = 'direct' and user_b is not null and user_a <> user_b))
);

create index if not exists conversations_a_idx on public.conversations (user_a, last_at desc);
create index if not exists conversations_b_idx on public.conversations (user_b, last_at desc);
create index if not exists conversations_office_idx on public.conversations (chat_at desc) where kind = 'office';

create table if not exists public.broadcasts (
  -- Chosen by the sender's screen, so a retry after a dropped connection is
  -- recognised as the same announcement rather than sent twice.
  id            uuid primary key,
  sender_id     uuid references auth.users(id) on delete set null,
  sender_name   text,
  body          text not null,
  audience      text not null,
  recipients    integer not null default 0,
  notified      integer not null default 0,
  emailed       integer not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists public.messages (
  id              uuid primary key,   -- chosen by the sender's screen, as above
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid references auth.users(id) on delete set null,
  from_office     boolean not null default false,
  body            text not null check (char_length(body) between 1 and 4000),
  broadcast_id    uuid references public.broadcasts(id) on delete set null,
  created_at      timestamptz not null default now()
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);
create index if not exists messages_sender_idx on public.messages (sender_id, created_at desc);

-- How far each person has read. For an office conversation every member of
-- staff has their own row.
create table if not exists public.conversation_reads (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  read_at         timestamptz not null,
  primary key (conversation_id, user_id)
);

-- Whether residents, owners and contractors can find someone in the list. No
-- row means they have not been asked yet, which counts as no. Staff can always
-- be found and can always reach everyone.
create table if not exists public.message_prefs (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  findable   boolean not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.message_blocks (
  blocker    uuid not null references auth.users(id) on delete cascade,
  blocked    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);

-- A copy of the text is kept, so the record survives the message being removed.
create table if not exists public.message_reports (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid,
  -- The message in the reporter's office conversation that told staff about it.
  notice_id   uuid,
  reporter_id uuid references auth.users(id) on delete set null,
  reported_id uuid references auth.users(id) on delete set null,
  body        text not null,
  created_at  timestamptz not null default now()
);

create index if not exists message_reports_notice_idx on public.message_reports (notice_id);

-- Emails sent about messages. The email plan allows 100 a day across the whole
-- app, sign-in links included, so chat has to know how much it has used.
create table if not exists public.message_emails (
  id              bigint generated always as identity primary key,
  user_id         uuid references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  created_at      timestamptz not null default now()
);

create index if not exists message_emails_time_idx on public.message_emails (created_at desc);
create index if not exists message_emails_who_idx on public.message_emails (user_id, conversation_id, created_at desc);

create or replace function public.touch_conversation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations c set
    last_at     = new.created_at,
    last_sender = new.sender_id,
    last_body   = left(new.body, 160)
  where c.id = new.conversation_id
    and (c.last_at is null or c.last_at <= new.created_at);
  if new.broadcast_id is null then
    update public.conversations c set
      chat_at          = new.created_at,
      chat_sender      = new.sender_id,
      chat_from_office = new.from_office,
      chat_body        = left(new.body, 160)
    where c.id = new.conversation_id
      and (c.chat_at is null or c.chat_at <= new.created_at);
  end if;
  return null;
end;
$$;

drop trigger if exists messages_touch on public.messages;
create trigger messages_touch after insert on public.messages
  for each row execute function public.touch_conversation();

alter table public.conversations      enable row level security;
alter table public.broadcasts         enable row level security;
alter table public.messages           enable row level security;
alter table public.conversation_reads enable row level security;
alter table public.message_prefs      enable row level security;
alter table public.message_blocks     enable row level security;
alter table public.message_reports    enable row level security;
alter table public.message_emails     enable row level security;
