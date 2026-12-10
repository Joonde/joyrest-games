alter table users add column if not exists agency_profile jsonb not null default '{}'::jsonb;

create table if not exists agency_staff_styles (
  id text primary key,
  name text not null check (char_length(name) between 1 and 60),
  name_key text not null unique
);

insert into agency_staff_styles (id, name, name_key)
select id, name, translate(name, 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя') from (values
  ('classic', 'Классический'), ('modern', 'Современный'), ('humorous', 'Юмористический'),
  ('refined', 'Интеллигентный'), ('energetic', 'Энергичный'), ('interactive', 'Интерактивный'),
  ('improvised', 'Импровизационный'), ('intimate', 'Камерный'), ('premium', 'Премиальный'),
  ('youth', 'Молодёжный'), ('business', 'Официально-деловой'), ('family', 'Семейный')) as initial(id, name)
on conflict do nothing;
