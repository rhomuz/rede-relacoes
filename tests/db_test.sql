-- Corre contra Postgres local com stubs de auth (ver tests/README). Falha com erro se algo não bate.
grant select, insert, update, delete on all tables in schema public to authenticated;
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
set role authenticated;

-- sem 2FA: não vê nada nem insere
set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
do $$ begin
  perform garantir_eu();
  raise exception 'devia ter falhado sem aal2';
exception when insufficient_privilege then null;
end $$;

-- palavra-passe sem 2FA: recusado; Google (oauth) sem 2FA: aceite
set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1","amr":[{"method":"password","timestamp":1}]}';
do $$ begin
  perform garantir_eu();
  raise exception 'devia ter falhado com password sem aal2';
exception when insufficient_privilege then null;
end $$;
set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1","amr":[{"method":"oauth","timestamp":1}]}';
select garantir_eu() is not null as eu_ok_google;

set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select garantir_eu() is not null as eu_ok;

-- captura 1: CEO sem nome + clube de networking
select gravar_captura('{
 "texto":"Conheci o CEO da solarnorte no jantar de natal do clube negócios norte",
 "entidades":[
  {"ref":"e1","tipo":"pessoa","nome":"CEO da Solar Norte","sem_nome":true},
  {"ref":"e2","tipo":"empresa","nome":"Solar Norte","sector":null},
  {"ref":"e3","tipo":"grupo","nome":"Clube Negócios Norte"}],
 "relacoes":[
  {"origem":"eu","destino":"e1","tipo":"conhece","tempo":"atual","forca":"fraca","contexto":"jantar de Natal do Clube Negócios Norte"},
  {"origem":"e1","destino":"e2","tipo":"CEO de","tempo":"atual","forca":"forte"},
  {"origem":"eu","destino":"e3","tipo":"membro de","forca":"media"}]}') ->> 'relacoes' as rel1;

-- captura 2: dá nome ao CEO (entidade existente) e acrescenta facto
select gravar_captura(jsonb_build_object('texto','O CEO da Solar Norte é o Manuel Pinto, faz fagotes',
 'entidades', jsonb_build_array(jsonb_build_object('ref','e1','id',(select id from entidades where nome='CEO da Solar Norte'),
   'tipo','pessoa','nome','Manuel Pinto','sem_nome',false,'factos',jsonb_build_array('faz fagotes'))),
 'relacoes','[]'::jsonb));
select nome, sem_nome from entidades where nome = 'Manuel Pinto';
do $$ begin
  if not exists (select 1 from entidades where nome='Manuel Pinto' and not sem_nome) then raise exception 'fusão por nome falhou'; end if;
  if (select count(*) from factos) <> 1 then raise exception 'factos'; end if;
end $$;

-- relação com ref desconhecida: tudo ou nada
do $$ begin
  perform gravar_captura('{"texto":"x","entidades":[{"ref":"a","tipo":"pessoa","nome":"Fantasma"}],"relacoes":[{"origem":"a","destino":"zz","tipo":"conhece"}]}');
  raise exception 'devia falhar';
exception when raise_exception then
  if sqlerrm = 'devia falhar' then raise; end if;
end $$;
do $$ begin if exists (select 1 from entidades where nome='Fantasma') then raise exception 'não foi atómico'; end if; end $$;

-- fundir duplicado
select gravar_captura('{"texto":"y","entidades":[{"ref":"a","tipo":"pessoa","nome":"Manuel"}],"relacoes":[{"origem":"eu","destino":"a","tipo":"conhece","forca":"media"}]}');
select fundir_entidades((select id from entidades where nome='Manuel Pinto'), (select id from entidades where nome='Manuel'));
do $$ begin
  if exists (select 1 from entidades where nome='Manuel') then raise exception 'fusão'; end if;
  if (select count(*) from relacoes r join entidades e on e.id=r.destino_id where e.nome='Manuel Pinto') <> 2 then raise exception 'relações fundidas'; end if;
end $$;

-- outra conta não vê nada e não liga às minhas entidades
set request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
do $$ begin if (select count(*) from entidades) <> 0 then raise exception 'fuga entre contas'; end if; end $$;
select garantir_eu();
do $$ begin
  insert into relacoes (origem_id, destino_id, tipo) values
    ((select id from entidades where e_eu), (select id from entidades where nome = 'x' limit 1), 'conhece');
  raise exception 'devia falhar';
exception when not_null_violation or raise_exception then
  if sqlerrm = 'devia falhar' then raise; end if;
end $$;

-- apagar pessoa remove relações e factos
set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
delete from entidades where nome='Manuel Pinto';
do $$ begin if exists (select 1 from factos) then raise exception 'cascade'; end if; end $$;
reset role;
select 'TODOS OS TESTES DB OK';
