-- Mapa de relações: esquema inicial.
-- Cada linha pertence a um utilizador (user_id). RLS garante isolamento por conta
-- e exige sessão com 2FA (aal2).

create type tipo_entidade as enum ('pessoa', 'empresa', 'grupo', 'local');
create type tempo_relacao as enum ('passado', 'atual', 'futuro');
create type forca_relacao as enum ('forte', 'media', 'fraca');

create table entidades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  tipo tipo_entidade not null,
  nome text not null,                 -- "Nuno Reis" ou, sem nome, "CEO da Solar Norte"
  sem_nome boolean not null default false,
  descricao text,                     -- resumo curto: "Diretor de produto na Codexa"
  sector text,                        -- empresas: inferido pela IA, corrigível
  notas text,                         -- notas livres do utilizador
  e_eu boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index on entidades (user_id);
create unique index um_eu_por_conta on entidades (user_id) where e_eu;

create table capturas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  texto text not null,
  criado_em timestamptz not null default now()
);
create index on capturas (user_id);

create table relacoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  origem_id uuid not null references entidades on delete cascade,
  destino_id uuid not null references entidades on delete cascade,
  tipo text not null,                 -- livre: "irmã de", "trabalha em", "conhece"
  tempo tempo_relacao not null default 'atual',
  data text,                          -- opcional, texto livre: "2019", "desde 2021"
  forca forca_relacao not null default 'media',
  contexto text,                      -- como/onde se conheceram
  nota text,                          -- "relevante porque…"
  captura_id uuid references capturas on delete set null,
  criado_em timestamptz not null default now(),
  check (origem_id <> destino_id)
);
create index on relacoes (user_id);
create index on relacoes (origem_id);
create index on relacoes (destino_id);

create table factos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  entidade_id uuid not null references entidades on delete cascade,
  texto text not null,
  captura_id uuid references capturas on delete set null,
  criado_em timestamptz not null default now()
);
create index on factos (entidade_id);

-- RLS: só o dono, e só com 2FA verificado.
alter table entidades enable row level security;
alter table capturas enable row level security;
alter table relacoes enable row level security;
alter table factos enable row level security;

create policy dono_2fa on entidades for all to authenticated
  using (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2');
create policy dono_2fa on capturas for all to authenticated
  using (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2');
create policy dono_2fa on relacoes for all to authenticated
  using (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2');
create policy dono_2fa on factos for all to authenticated
  using (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = auth.uid() and (auth.jwt() ->> 'aal') = 'aal2');

-- Relações só entre entidades do próprio utilizador.
create function verificar_relacao() returns trigger
language plpgsql security invoker as $$
begin
  if not exists (select 1 from entidades where id = new.origem_id and user_id = new.user_id)
     or not exists (select 1 from entidades where id = new.destino_id and user_id = new.user_id) then
    raise exception 'entidade de outra conta';
  end if;
  return new;
end $$;
create trigger relacoes_mesma_conta before insert or update on relacoes
  for each row execute function verificar_relacao();

-- Garante que o próprio utilizador existe como nó. Devolve o id.
create function garantir_eu() returns uuid
language plpgsql security invoker as $$
declare v uuid;
begin
  select id into v from entidades where e_eu and user_id = auth.uid();
  if v is null then
    insert into entidades (tipo, nome, e_eu) values ('pessoa', 'Eu', true) returning id into v;
  end if;
  return v;
end $$;

-- Grava o resultado confirmado de uma captura, tudo ou nada.
-- p = {
--   texto: "...",
--   entidades: [{ ref, id|null, tipo, nome, sem_nome, descricao, sector, factos: [..] }],
--   relacoes:  [{ origem, destino, tipo, tempo, data, forca, contexto, nota }]   -- origem/destino = ref ou "eu"
-- }
-- Entidade com id = existente (atualiza campos vazios / dá nome a quem não tinha).
create function gravar_captura(p jsonb) returns jsonb
language plpgsql security invoker as $$
declare
  eu uuid := garantir_eu();
  cap uuid;
  e jsonb; r jsonb; f text;
  mapa jsonb := jsonb_build_object('eu', eu);
  eid uuid;
  n_ent int := 0; n_rel int := 0;
begin
  insert into capturas (texto) values (coalesce(p->>'texto', '')) returning id into cap;

  for e in select * from jsonb_array_elements(coalesce(p->'entidades', '[]')) loop
    if nullif(e->>'id', '') is not null then
      eid := (e->>'id')::uuid;
      update entidades set
        nome = case when sem_nome and not coalesce((e->>'sem_nome')::boolean, false)
                    then e->>'nome' else nome end,
        sem_nome = sem_nome and coalesce((e->>'sem_nome')::boolean, false),
        descricao = coalesce(nullif(e->>'descricao', ''), descricao),
        sector = coalesce(sector, nullif(e->>'sector', '')),
        atualizado_em = now()
      where id = eid;
      if not found then raise exception 'entidade % não existe', eid; end if;
    else
      insert into entidades (tipo, nome, sem_nome, descricao, sector)
      values ((e->>'tipo')::tipo_entidade, e->>'nome',
              coalesce((e->>'sem_nome')::boolean, false),
              nullif(e->>'descricao', ''), nullif(e->>'sector', ''))
      returning id into eid;
      n_ent := n_ent + 1;
    end if;
    mapa := mapa || jsonb_build_object(e->>'ref', eid);
    for f in select jsonb_array_elements_text(coalesce(e->'factos', '[]')) loop
      if not exists (select 1 from factos where entidade_id = eid and lower(texto) = lower(f)) then
        insert into factos (entidade_id, texto, captura_id) values (eid, f, cap);
      end if;
    end loop;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p->'relacoes', '[]')) loop
    if mapa->>(r->>'origem') is null or mapa->>(r->>'destino') is null then
      raise exception 'relação com entidade desconhecida: % -> %', r->>'origem', r->>'destino';
    end if;
    insert into relacoes (origem_id, destino_id, tipo, tempo, data, forca, contexto, nota, captura_id)
    values ((mapa->>(r->>'origem'))::uuid, (mapa->>(r->>'destino'))::uuid, r->>'tipo',
            coalesce(nullif(r->>'tempo', ''), 'atual')::tempo_relacao, nullif(r->>'data', ''),
            coalesce(nullif(r->>'forca', ''), 'media')::forca_relacao,
            nullif(r->>'contexto', ''), nullif(r->>'nota', ''), cap);
    n_rel := n_rel + 1;
  end loop;

  return jsonb_build_object('captura', cap, 'entidades_novas', n_ent, 'relacoes', n_rel, 'mapa', mapa);
end $$;

-- Junta duas entidades (a segunda desaparece, tudo passa para a primeira).
create function fundir_entidades(manter uuid, remover uuid) returns void
language plpgsql security invoker as $$
declare a entidades; b entidades;
begin
  select * into a from entidades where id = manter;
  select * into b from entidades where id = remover;
  if a.id is null or b.id is null or a.id = b.id then raise exception 'entidades inválidas'; end if;
  if b.e_eu then raise exception 'não é possível remover o próprio utilizador'; end if;

  update entidades set
    nome = case when a.sem_nome and not b.sem_nome then b.nome else a.nome end,
    sem_nome = a.sem_nome and b.sem_nome,
    descricao = coalesce(a.descricao, b.descricao),
    sector = coalesce(a.sector, b.sector),
    notas = nullif(concat_ws(E'\n', a.notas, b.notas), ''),
    atualizado_em = now()
  where id = manter;

  delete from relacoes where (origem_id = remover and destino_id = manter)
                          or (origem_id = manter and destino_id = remover);
  update relacoes set origem_id = manter where origem_id = remover;
  update relacoes set destino_id = manter where destino_id = remover;
  update factos set entidade_id = manter where entidade_id = remover;
  delete from entidades where id = remover;
end $$;

grant execute on function garantir_eu() to authenticated;
grant execute on function gravar_captura(jsonb) to authenticated;
grant execute on function fundir_entidades(uuid, uuid) to authenticated;
revoke execute on function garantir_eu() from anon, public;
revoke execute on function gravar_captura(jsonb) from anon, public;
revoke execute on function fundir_entidades(uuid, uuid) from anon, public;
