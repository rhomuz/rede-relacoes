-- Pares marcados como "não são a mesma pessoa/empresa" na fila de duplicados.
-- Guardado na base de dados para não voltar a perguntar, em nenhum aparelho.
create table duplicados_ignorados (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  par text not null,            -- "<id menor>|<id maior>"
  criado_em timestamptz not null default now(),
  unique (user_id, par)
);
alter table duplicados_ignorados enable row level security;
create policy dono_seguro on duplicados_ignorados for all to authenticated
  using (user_id = auth.uid() and sessao_segura())
  with check (user_id = auth.uid() and sessao_segura());
grant select, insert, delete on duplicados_ignorados to authenticated;
revoke all on duplicados_ignorados from anon;
