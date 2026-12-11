// Índice da rede, calculado uma vez por carregamento (sem DOM, testável em Node).
// Com 1000 pessoas, procurar um caminho, contar contactos ou pesquisar texto passa a ser imediato.
import { adjacencia, circulos as calcularCirculos, duplicados as calcularDuplicados, normalizar } from "./mapa.js";
import { pesoRelacao } from "./caminhos.js";

export function criarIndice(rede, euId) {
  const porId = new Map(rede.entidades.map((e) => [e.id, e]));
  const adj = adjacencia(rede.relacoes);

  // Distância a mim (BFS) e, para cada um, o melhor "pai" no caminho mais curto:
  // pessoa antes de empresa (é a quem se pede), depois a ligação mais forte.
  const nivel = new Map([[euId, 0]]);
  let fronteira = [euId];
  while (fronteira.length) {
    const prox = [];
    for (const u of fronteira) for (const { id } of adj.get(u) ?? []) {
      if (!nivel.has(id) && porId.has(id)) { nivel.set(id, nivel.get(u) + 1); prox.push(id); }
    }
    fronteira = prox;
  }
  const pai = new Map();
  for (const [id, n] of nivel) {
    if (n === 0) continue;
    let melhor = null, pont = -1;
    for (const { id: w, rel } of adj.get(id) ?? []) {
      if (nivel.get(w) !== n - 1) continue;
      const e = porId.get(w);
      const p = (e.tipo === "pessoa" ? 1 : 0.5) * pesoRelacao(rel);
      if (p > pont) { pont = p; melhor = { id: w, rel }; }
    }
    pai.set(id, melhor);
  }

  const cacheViz = new Map();
  /** Vizinhos únicos, com os tipos de ligação, o tempo (atual se alguma for atual) e a primeira ligação. */
  function vizinhos(id) {
    if (cacheViz.has(id)) return cacheViz.get(id);
    const m = new Map();
    for (const { id: o, rel } of adj.get(id) ?? []) {
      if (o === id || !porId.has(o)) continue;
      const v = m.get(o) ?? { e: porId.get(o), rels: [], tempo: rel.tempo, rel };
      v.rels.push(rel.tipo);
      if (rel.tempo === "atual" && v.tempo !== "atual") { v.tempo = "atual"; v.rel = rel; }
      m.set(o, v);
    }
    for (const v of m.values()) v.rels = [...new Set(v.rels)];
    const l = [...m.values()];
    cacheViz.set(id, l);
    return l;
  }
  const cacheCont = new Map();
  /** Quantas pessoas (fora eu) estão ligadas a esta entidade: mede quanto ela "abre portas". */
  function contactos(id) {
    if (!cacheCont.has(id)) cacheCont.set(id, vizinhos(id).filter((v) => v.e.tipo === "pessoa" && !v.e.e_eu).length);
    return cacheCont.get(id);
  }
  /** Ligações (registos) de uma entidade. */
  const ligacoes = (id) => (adj.get(id) ?? []).map((x) => x.rel).filter((r, i, l) => l.indexOf(r) === i);

  /** Caminho mais curto de mim até lá: [eu, ..., id], com as ligações entre eles. */
  function caminho(id) {
    if (!nivel.has(id)) return null;
    const nos = [id], arestas = [];
    while (pai.get(nos[0])) { const p = pai.get(nos[0]); arestas.unshift(p.rel); nos.unshift(p.id); }
    return { nos, arestas };
  }
  /** Primeira pessoa no caminho (a quem pedir a apresentação); null se conheço diretamente ou não há caminho. */
  function aQuemPedir(id) {
    const c = caminho(id);
    if (!c || c.nos.length <= 2) return null;
    return c.nos.slice(1, -1).map((x) => porId.get(x)).find((x) => x.tipo === "pessoa") ?? null;
  }
  /** Outras pessoas que conheço e que estão ligadas a esta (alternativas para pedir). */
  function pontes(id) {
    return vizinhos(id).filter((v) => nivel.get(v.e.id) === 1 && v.e.tipo === "pessoa")
      .sort((a, b) => pesoRelacao(b.rel) - pesoRelacao(a.rel) || contactos(b.e.id) - contactos(a.e.id));
  }

  let textos = null;
  /** Texto normalizado de cada entidade (nome, descrição, sector, notas, factos), para pesquisar. */
  function texto(id) {
    if (!textos) {
      const factos = new Map();
      for (const f of rede.factos ?? []) factos.set(f.entidade_id, (factos.get(f.entidade_id) ?? "") + " " + f.texto);
      textos = new Map(rede.entidades.map((e) => [e.id, normalizar([e.nome, e.descricao, e.sector, e.notas, factos.get(e.id)].join(" "))]));
    }
    return textos.get(id) ?? "";
  }

  let circ = null;
  const circulos = () => (circ ??= calcularCirculos(rede, euId, adj));
  let dups = null, dupsChave = null;
  function duplicados(ignorar = new Set()) {
    const k = [...ignorar].sort().join(",");
    if (dupsChave !== k) { dups = calcularDuplicados(rede.entidades, ignorar); dupsChave = k; }
    return dups;
  }

  return { porId, adj, nivel, pai, vizinhos, contactos, ligacoes, caminho, aQuemPedir, pontes, texto, circulos, duplicados };
}
