create table if not exists agency_finance_drafts (
  id text primary key,
  title text not null,
  event_id text references events(id) on delete set null,
  revision integer not null default 1,
  input jsonb not null,
  totals jsonb not null,
  created_by text references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists agency_finance_drafts_updated_idx on agency_finance_drafts (updated_at desc);
create index if not exists agency_finance_drafts_event_idx on agency_finance_drafts (event_id);
