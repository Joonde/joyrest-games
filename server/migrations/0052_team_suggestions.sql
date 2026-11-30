-- Предложения отделены от ответов, очков и личных голосов.
create table if not exists team_suggestions (
  session_id text not null references sessions (id) on delete cascade,
  step integer not null,
  team_id text not null,
  player_id text not null,
  value jsonb not null,
  submitted_at timestamptz not null default now(),
  primary key (session_id, step, player_id)
);

create index if not exists team_suggestions_team on team_suggestions (session_id, step, team_id);
