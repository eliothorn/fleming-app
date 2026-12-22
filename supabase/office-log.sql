-- What the office has emailed or ticked off on the office dashboard (/office),
-- so two people don't do the same thing twice. See lib/office/log.js.
--
-- Service-role only: RLS is on and there are no policies, the same as every
-- other app table.
create table if not exists public.office_log (
  id          bigserial primary key,
  action      text        not null check (action in ('email', 'done')),
  kind        text        not null,
  ref         text        not null,
  sent_to     text,
  subject     text,
  by_email    text        not null,
  by_name     text,
  created_at  timestamptz not null default now()
);

create index if not exists office_log_created_idx on public.office_log (created_at desc);

alter table public.office_log enable row level security;
