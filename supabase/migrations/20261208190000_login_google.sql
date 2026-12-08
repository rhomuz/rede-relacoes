-- Aceitar também sessões iniciadas com conta Google (a 2FA fica a cargo da Google).
-- Sessões com email + palavra-passe continuam a exigir 2FA (aal2).
create function sessao_segura() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or exists (select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
                 where a ->> 'method' = 'oauth');
$$;

do $$
declare t text;
begin
  foreach t in array array['entidades', 'capturas', 'relacoes', 'factos'] loop
    execute format('drop policy dono_2fa on %I', t);
    execute format('create policy dono_seguro on %I for all to authenticated
      using (user_id = auth.uid() and sessao_segura())
      with check (user_id = auth.uid() and sessao_segura())', t);
  end loop;
end $$;
