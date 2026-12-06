create table if not exists studio_activity (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  category text not null,
  action text not null,
  actor_id text,
  subject_id text,
  session_code text,
  request_id text not null,
  status smallint,
  surface text,
  detail text,
  location text,
  browser text,
  version text not null
);
create index if not exists studio_activity_at_idx on studio_activity (at);
