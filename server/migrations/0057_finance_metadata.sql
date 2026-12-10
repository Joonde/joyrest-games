alter table agency_finance_drafts
  add column if not exists created_at timestamptz,
  add column if not exists updated_by text references users(id) on delete set null,
  add column if not exists status text not null default 'draft' check (status in ('draft', 'ready'));

-- По старым расчётам с правками точное время создания неизвестно.
update agency_finance_drafts set created_at = updated_at, updated_by = created_by where revision = 1 and created_at is null;
alter table agency_finance_drafts alter column created_at set default now();
