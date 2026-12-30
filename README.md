# Rede de relações (protótipo)

App web instalável (PWA) para registar quem conheces, onde, e quem essas pessoas conhecem, e depois perguntar "quem me apresenta a…".

- **Captar**: escreve ou dita uma frase. A IA propõe pessoas, empresas, grupos, locais e ligações (com tempo e força). Confirmas, corriges e gravas.
- **Rede**: lista com pesquisa simples (nome, empresa, sector, notas, factos) e ficha de cada entidade (editar, juntar duplicados, apagar).
- **Pesquisar**: pergunta em linguagem natural; a app mostra os caminhos de ti até ao alvo, ordenados por força.
- **Mais**: o teu perfil, exportação completa em JSON, sair.

## Como está feito

| Parte | Onde | O quê |
|---|---|---|
| `web/` | GitHub Pages (grátis) | A app em si: HTML/JS sem passo de compilação. |
| `supabase/migrations/` | Supabase (UE) | Base de dados. Cada linha é do seu dono; só se lê com sessão Google ou com 2FA. |
| `supabase/functions/` | Supabase Edge Functions | `extrair` (frase → proposta) e `pesquisar` (pergunta → alvos). Só aqui está a chave da API do Claude. |
| `.github/workflows/` | GitHub Actions | `deploy.yml` publica a base de dados e as funções; `pages.yml` publica a app; `manter-ativo.yml` consulta a base de dados 4 vezes por dia para o plano grátis do Supabase não a pausar. |

Modelo de IA: `claude-haiku-5-5` por omissão (o mais barato). A captura só envia à IA as entidades cujo nome parece aparecer na frase, por isso o custo não cresce com a rede. Para um modelo mais capaz, define o segredo `CLAUDE_MODEL` no Supabase (ex.: `claude-sonnet-5-5`).

## Instalação (uma vez)

1. **Supabase**: criar projeto em supabase.com, região *Central EU (Frankfurt)* ou *West EU*. Guardar a palavra-passe da base de dados.
2. **Chave do Claude**: em platform.claude.com → API keys, criar chave. Definir um limite de gasto mensal.
3. **GitHub** (este repositório) → Settings → Secrets and variables → Actions → criar:
   - `SUPABASE_ACCESS_TOKEN` (supabase.com → Account → Access tokens)
   - `SUPABASE_PROJECT_REF` (o código do projeto, no endereço `https://<ref>.supabase.co`)
   - `SUPABASE_DB_PASSWORD`
   - `ANTHROPIC_API_KEY`
   Depois: Actions → "Publicar Supabase" → Run workflow.
4. **`web/config.js`**: pôr o URL do projeto e a *publishable key* (Project Settings → API Keys). São públicos.
5. **GitHub Pages**: Settings → Pages → Source: *GitHub Actions*. A app fica em `https://<utilizador>.github.io/rede-relacoes/`.
6. **Login Google**: Google Cloud Console → criar cliente OAuth (Web) com redirect `https://<ref>.supabase.co/auth/v1/callback`; Supabase → Authentication → Providers → Google → colar Client ID e Secret.
6b. **Supabase → Authentication → URL Configuration**: Site URL = o endereço do GitHub Pages.
7. Abrir a app e entrar com Google (a verificação em 2 passos é a da conta Google). Alternativa: email + palavra-passe, que exige código de uma app de autenticação.
8. **Supabase → Authentication → Sign In / Providers**: desligar "Allow new users to sign up".
9. No Android (Chrome): menu ⋮ → "Instalar app".

## Testes

```
npm test                       # caminhos e pesquisa simples
psql -f tests/auth_stub.sql -f supabase/migrations/*.sql -f tests/db_test.sql   # regras da BD num Postgres local vazio
```

Os nomes de pessoas e empresas nos testes e exemplos são fictícios. Nenhum segredo vive neste repositório.
