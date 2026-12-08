# Testes de usabilidade (telemóvel emulado)

Correm a app (`web/`) num Android emulado (Playwright, Pixel 7) com Supabase e IA **falsos**: nada sai do computador e não há custo.
Rede e casos são fictícios.

- `casos.js`: 50 casos de uso (capturas, pesquisas, consultas, gestão) e as respostas que a IA daria.
- `rede-semente.js`: rede de partida (30 entidades).
- `correr.mjs`: corre os 50 casos, conta toques e verifica o resultado na base de dados falsa.
- `ecras.mjs` / `extra.mjs`: fotografias dos ecrãs principais.

```
node tests/ux/correr.mjs            # 50/50 esperado
node tests/ux/ecras.mjs /tmp/fotos  # capturas de ecrã
```
