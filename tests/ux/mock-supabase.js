// Supabase falso para testes de usabilidade (Playwright). Guarda tudo em localStorage.
// Substitui https://esm.sh/@supabase/supabase-js@2 quando a página é servida pelo harness.
const K = "mock-db";
const uid = () => crypto.randomUUID();
const agora = () => new Date().toISOString();
function db() { return JSON.parse(localStorage.getItem(K) ?? "null") ?? { entidades: [], relacoes: [], factos: [], feedback: [], capturas: [] }; }
function guardar(d) { localStorage.setItem(K, JSON.stringify(d)); }
const atraso = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function consulta(tabela) {
  const st = { op: "select", filtros: [], ordem: null, asc: true, valores: null };
  const q = {
    select() { return q; },
    order(c, o) { st.ordem = c; st.asc = o?.ascending !== false; return q; },
    eq(c, v) { st.filtros.push([c, v]); return q; },
    update(v) { st.op = "update"; st.valores = v; return q; },
    delete() { st.op = "delete"; return q; },
    insert(v) { st.op = "insert"; st.valores = v; return q; },
    then(res, rej) { return executar().then(res, rej); },
  };
  async function executar() {
    await atraso(30);
    const d = db();
    d[tabela] ??= [];
    const passa = (x) => st.filtros.every(([c, v]) => x[c] === v);
    if (st.op === "select") {
      let l = d[tabela].filter(passa);
      if (st.ordem) l = [...l].sort((a, b) => String(a[st.ordem]).localeCompare(String(b[st.ordem]), "pt") * (st.asc ? 1 : -1));
      return { data: l, error: null };
    }
    if (st.op === "insert") {
      const linhas = (Array.isArray(st.valores) ? st.valores : [st.valores]).map((v) => ({ id: uid(), criado_em: agora(), ...v }));
      d[tabela].push(...linhas); guardar(d); return { data: linhas, error: null };
    }
    if (st.op === "update") { for (const x of d[tabela]) if (passa(x)) Object.assign(x, st.valores); guardar(d); return { data: null, error: null }; }
    if (st.op === "delete") {
      const ids = new Set(d[tabela].filter(passa).map((x) => x.id));
      d[tabela] = d[tabela].filter((x) => !ids.has(x.id));
      if (tabela === "entidades") {
        d.relacoes = d.relacoes.filter((r) => !ids.has(r.origem_id) && !ids.has(r.destino_id));
        d.factos = d.factos.filter((f) => !ids.has(f.entidade_id));
      }
      guardar(d); return { data: null, error: null };
    }
  }
  return q;
}

function garantirEu(d) {
  let eu = d.entidades.find((e) => e.e_eu);
  if (!eu) { eu = { id: uid(), tipo: "pessoa", nome: "Eu", e_eu: true, sem_nome: false, criado_em: agora() }; d.entidades.push(eu); }
  return eu.id;
}

function gravarCaptura(p) {
  const d = db();
  const mapa = { eu: garantirEu(d) };
  let novas = 0, nrel = 0;
  for (const e of p.entidades ?? []) {
    let eid = e.id;
    if (eid) {
      const x = d.entidades.find((y) => y.id === eid);
      if (!x) return { error: { message: "entidade não existe" } };
      if (x.sem_nome && !e.sem_nome) { x.nome = e.nome; x.sem_nome = false; }
      if (e.descricao) x.descricao = e.descricao;
      x.sector ??= e.sector || null;
    } else {
      eid = uid(); novas++;
      d.entidades.push({ id: eid, tipo: e.tipo, nome: e.nome, sem_nome: !!e.sem_nome, descricao: e.descricao || null, sector: e.sector || null, notas: e.notas || null, e_eu: false, criado_em: agora() });
    }
    mapa[e.ref] = eid;
    for (const f of e.factos ?? []) if (!d.factos.some((x) => x.entidade_id === eid && norm(x.texto) === norm(f)))
      d.factos.push({ id: uid(), entidade_id: eid, texto: f, criado_em: agora() });
  }
  for (const r of p.relacoes ?? []) {
    if (!mapa[r.origem] || !mapa[r.destino]) return { error: { message: "relação com entidade desconhecida" } };
    d.relacoes.push({ id: uid(), origem_id: mapa[r.origem], destino_id: mapa[r.destino], tipo: r.tipo, tempo: r.tempo || "atual",
      data: r.data || null, forca: r.forca || "media", contexto: r.contexto || null, nota: r.nota || null, criado_em: agora() });
    nrel++;
  }
  d.capturas.push({ id: uid(), texto: p.texto, criado_em: agora() });
  guardar(d);
  return { data: { entidades_novas: novas, relacoes: nrel, mapa }, error: null };
}

function fundir(manter, remover) {
  const d = db();
  for (const r of d.relacoes) { if (r.origem_id === remover) r.origem_id = manter; if (r.destino_id === remover) r.destino_id = manter; }
  d.relacoes = d.relacoes.filter((r) => r.origem_id !== r.destino_id);
  for (const f of d.factos) if (f.entidade_id === remover) f.entidade_id = manter;
  const a = d.entidades.find((e) => e.id === manter), b = d.entidades.find((e) => e.id === remover);
  if (a.sem_nome && b && !b.sem_nome) { a.nome = b.nome; a.sem_nome = false; }
  a.descricao ??= b?.descricao; a.sector ??= b?.sector;
  if (b?.notas) a.notas = [a.notas, b.notas].filter(Boolean).join("\n");
  d.entidades = d.entidades.filter((e) => e.id !== remover);
  guardar(d); return { data: null, error: null };
}

// ---- IA falsa: usa as respostas preparadas nos casos de teste (window.__FIXTURES) ----
function extrair({ texto, respostas }) {
  const fx = (window.__FIXTURES?.extrair ?? []).find((f) => norm(f.texto).trim() === norm(texto).trim());
  const d = db();
  const base = fx ? structuredClone(fx.proposta) : { entidades: [], relacoes: [], perguntas: [] };
  if (respostas?.length && fx?.depois) Object.assign(base, structuredClone(fx.depois));
  // Correspondências: nomes que já existem na rede.
  for (const e of base.entidades) {
    e.factos ??= []; e.descricao ??= null; e.sector ??= null; e.sem_nome ??= false; e.certeza ??= "alta";
    const ex = d.entidades.find((x) => !x.e_eu && norm(x.nome) === norm(e.casa ?? e.nome));
    e.corresponde_a = ex?.id ?? null; e.corresponde_nome = ex?.nome ?? null;
    if (ex && e.casa) e.certeza = "baixa";
    delete e.casa;
  }
  for (const r of base.relacoes) { r.tempo ??= "atual"; r.forca ??= "media"; r.contexto ??= null; r.nota ??= null; r.data ??= null; }
  base.perguntas ??= [];
  return base;
}
function pesquisar({ pergunta }) {
  const fx = (window.__FIXTURES?.pesquisar ?? []).find((f) => norm(f.pergunta).trim() === norm(pergunta).trim());
  const d = db();
  const palavras = fx?.chaves ?? norm(pergunta).split(/\W+/).filter((w) => w.length > 4);
  const alvos = [];
  for (const e of d.entidades) {
    if (e.e_eu) continue;
    const txt = norm([e.nome, e.descricao, e.sector, e.notas, ...d.factos.filter((f) => f.entidade_id === e.id).map((f) => f.texto)].join(" "));
    const k = palavras.find((w) => txt.includes(norm(w)));
    if (k) alvos.push({ id: e.id, motivo: e.sector ? `${e.sector}` : (e.descricao ?? `menciona “${k}”`) });
  }
  return { interpretacao: fx?.interpretacao ?? "Procurei: " + palavras.join(", "), alvos: alvos.slice(0, 15) };
}

const sessao = { access_token: "x." + btoa(JSON.stringify({ amr: [{ method: "oauth" }] })).replace(/=+$/, "") + ".y", user: { id: "u1", user_metadata: { full_name: "Alex Teste" } } };

export function createClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: localStorage.getItem("mock-sem-sessao") ? null : sessao } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => localStorage.setItem("mock-sem-sessao", "1"),
      signInWithOAuth: async () => { localStorage.removeItem("mock-sem-sessao"); location.reload(); return {}; },
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2" } }) },
    },
    from: consulta,
    async rpc(nome, args) {
      await atraso(60);
      if (nome === "garantir_eu") { const d = db(); garantirEu(d); guardar(d); return { data: null, error: null }; }
      if (nome === "gravar_captura") return gravarCaptura(args.p);
      if (nome === "fundir_entidades") return fundir(args.manter, args.remover);
      return { data: null, error: { message: "rpc desconhecida " + nome } };
    },
    functions: {
      async invoke(nome, { body }) {
        await atraso(window.__ATRASO_IA ?? 300);
        if (nome === "extrair") return { data: extrair(body), error: null };
        if (nome === "pesquisar") return { data: pesquisar(body), error: null };
        return { data: null, error: { message: "função desconhecida" } };
      },
    },
  };
}
