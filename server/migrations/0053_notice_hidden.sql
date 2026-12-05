-- Личные скрытия. Время отличает повторные ожидания ответа для одного клиента.
create table if not exists notice_hidden (
  user_id text not null references users (id) on delete cascade,
  notice_id text not null,
  notice_at timestamptz not null,
  hidden_at timestamptz not null default now(),
  primary key (user_id, notice_id, notice_at)
);
