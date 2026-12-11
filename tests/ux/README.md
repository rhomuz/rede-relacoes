# Testes de usabilidade (telemóvel emulado)

Correm a app (`web/`) num Android emulado (Playwright, Pixel 7) com Supabase e IA **falsos**: nada sai do computador e não há custo.
Rede e casos são fictícios.

- `casos.js`: 50 casos de uso (capturas, pesquisas, consultas, gestão) e as respostas que a IA daria.
- `rede-semente.js`: as 30 entidades que os casos usam.
- `rede-grande.js`: junta-lhes ~1000 pessoas inventadas (ex-colegas, universidade, clube, família, 2.º e 3.º nível, duplicados plantados).
  É a rede usada por omissão, para os testes apanharem problemas de escala.
- `correr.mjs`: corre os 50 casos, conta toques, verifica o resultado na base de dados falsa e mede a rapidez dos ecrãs
  principais com o CPU 4× mais lento (limite 0,8 s por ação).
- `ecras.mjs` / `extra.mjs`: fotografias dos ecrãs principais.

```
node tests/ux/correr.mjs            # 50/50 e rapidez dentro do limite
node tests/ux/ecras.mjs /tmp/fotos  # capturas de ecrã
```

Para a rede pequena antiga: `arrancar({ pequena: true })` em `harness.mjs`.
