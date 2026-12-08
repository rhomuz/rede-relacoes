-- Projetos Supabase recentes não dão acesso automático às tabelas novas.
-- Dá acesso só a utilizadores autenticados; o isolamento por conta continua a ser feito pelas regras (RLS).
grant usage on schema public to authenticated;
grant select, insert, update, delete on entidades, relacoes, factos, capturas to authenticated;
grant usage on type tipo_entidade, tempo_relacao, forca_relacao to authenticated;
grant execute on function sessao_segura() to authenticated;
revoke all on entidades, relacoes, factos, capturas from anon;
