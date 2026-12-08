-- Notas de feedback sobre a própria app (ideias, problemas), escritas no telemóvel.
create table feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  texto text not null,
  ecra text,                -- onde estava quando escreveu (ex.: "confirmar")
  resolvido boolean not null default false,
  criado_em timestamptz not null default now()
);
create index on feedback (user_id);
alter table feedback enable row level security;
create policy dono_seguro on feedback for all to authenticated
  using (user_id = auth.uid() and sessao_segura())
  with check (user_id = auth.uid() and sessao_segura());
grant select, insert, update, delete on feedback to authenticated;
revoke all on feedback from anon;
