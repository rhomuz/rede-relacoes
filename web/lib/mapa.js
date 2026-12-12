// Lógica do mapa da rede (sem DOM), para poder ser testada em Node.
// Níveis = distância ao utilizador; círculos = grupos automáticos à volta dele; sectores largos; duplicados.

export const normalizar = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Lista de adjacência: id → [{ id, rel }]. */
export function adjacencia(relacoes) {
  const adj = new Map();
  for (const r of relacoes) {
    for (const [a, b] of [[r.origem_id, r.destino_id], [r.destino_id, r.origem_id]]) {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push({ id: b, rel: r });
    }
  }
  return adj;
}

/** Distância (número de ligações) de cada entidade ao utilizador. Quem não tem caminho fica de fora. */
export function niveis(relacoes, euId) {
  const adj = adjacencia(relacoes);
  const n = new Map([[euId, 0]]);
  let fronteira = [euId];
  while (fronteira.length) {
    const prox = [];
    for (const u of fronteira) for (const { id } of adj.get(u) ?? []) if (!n.has(id)) { n.set(id, n.get(u) + 1); prox.push(id); }
    fronteira = prox;
  }
  return n;
}

/** Vizinhos de uma entidade, um por entidade, com todos os tipos de ligação entre os dois. */
export function vizinhos(rede, id, adj = adjacencia(rede.relacoes), porId = new Map(rede.entidades.map((e) => [e.id, e]))) {
  const m = new Map();
  for (const { id: o, rel } of adj.get(id) ?? []) {
    if (o === id || !porId.has(o)) continue;
    const v = m.get(o) ?? { e: porId.get(o), rels: [], tempo: rel.tempo };
    v.rels.push(rel.tipo);
    if (rel.tempo === "atual") v.tempo = "atual";
    m.set(o, v);
  }
  for (const v of m.values()) v.rels = [...new Set(v.rels)];
  return [...m.values()];
}

// Limites de palavra com letras acentuadas ("irmã", "mãe", "avó"): o \b do JS só conhece [A-Za-z0-9_].
const FAMILIA = /(?<!\p{L})(prim[oa]s?|irm[aã](o|os|s)?|irm[aã]os|pais?|m[aã]e|filh[oa]s?|tio|tia|tios|sobrinh\p{L}*|cunhad\p{L}*|casad\p{L}*|marido|mulher|av[oóô]s?|madrinha|padrinho)(?!\p{L})/iu;
const EX_COLEGA = /trabalhou com/i;

/**
 * Agrupa as ligações diretas do utilizador em círculos, para o mapa não ter dezenas de pontos soltos.
 * Regras (por ordem): família (e também a organização onde está, se houver); quem está numa empresa/grupo a que o utilizador também está ligado
 * (ex.: colegas, membros do mesmo clube); ex-colegas; quem partilha uma empresa com outro contacto;
 * empresas e grupos soltos. Círculos com menos de 2 membros desfazem-se.
 */
export function circulos(rede, euId, adj = adjacencia(rede.relacoes)) {
  const porId = new Map(rede.entidades.map((e) => [e.id, e]));
  const meus = vizinhos(rede, euId, adj, porId);
  const meusIds = new Set(meus.map((v) => v.e.id));
  const grupos = new Map();
  const junta = (nome, v) => { if (!grupos.has(nome)) grupos.set(nome, { nome, membros: [] }); grupos.get(nome).membros.push(v); };
  const casasCache = new Map();
  const casas = (v) => casasCache.get(v.e.id) ?? casasCache.set(v.e.id, vizinhos(rede, v.e.id, adj, porId).filter((w) => w.e.tipo !== "pessoa" && w.e.id !== euId)).get(v.e.id);
  // Organizações a que eu estou ligado e quantos contactos meus lá estão.
  const contaOrg = new Map();
  for (const v of meus) if (v.e.tipo === "pessoa") for (const w of casas(v)) if (meusIds.has(w.e.id)) contaOrg.set(w.e.id, (contaOrg.get(w.e.id) ?? 0) + 1);
  const resto = [];
  const cabecas = new Set();
  const familiaSo = []; // família sem organização em comum comigo: pode ainda juntar-se a colegas dela (abaixo)
  for (const v of meus) {
    if (v.e.tipo !== "pessoa") { resto.push(v); continue; }
    const familia = v.rels.some((t) => FAMILIA.test(t));
    if (familia) junta("Família", v);
    // Quem é família e trabalha numa organização onde tenho contactos aparece também lá.
    const org = casas(v).filter((w) => (contaOrg.get(w.e.id) ?? 0) >= 2).sort((a, b) => contaOrg.get(b.e.id) - contaOrg.get(a.e.id))[0];
    if (org) { junta(org.e.nome, v); cabecas.add(org.e.id); continue; }
    if (familia) { familiaSo.push(v); continue; }
    if (v.rels.some((t) => EX_COLEGA.test(t))) { junta("Ex-colegas", v); continue; }
    resto.push(v);
  }
  // A própria organização entra no seu círculo (é lá que está).
  const soltos = [];
  const orgsSoltas = [];
  for (const v of resto) {
    if (cabecas.has(v.e.id)) grupos.get(v.e.nome).membros.unshift(v);
    else if (v.e.tipo !== "pessoa") orgsSoltas.push(v);
    else soltos.push(v);
  }
  // Pessoas que partilham uma empresa (que eu não conheço diretamente).
  const porCasa = new Map();
  for (const v of [...soltos, ...familiaSo]) { const c = casas(v)[0]; if (c) { if (!porCasa.has(c.e.nome)) porCasa.set(c.e.nome, []); porCasa.get(c.e.nome).push(v); } }
  const ficam = [];
  for (const v of soltos) { const c = casas(v)[0]; if (c && porCasa.get(c.e.nome).length >= 2) junta(c.e.nome, v); else ficam.push(v); }
  for (const v of familiaSo) { const c = casas(v)[0]; if (c && porCasa.get(c.e.nome).length >= 2) junta(c.e.nome, v); }
  if (orgsSoltas.length >= 3) grupos.set("Empresas e grupos", { nome: "Empresas e grupos", membros: orgsSoltas }); else ficam.push(...orgsSoltas);
  const lista = [];
  for (const g of grupos.values()) if (g.membros.length >= 2) lista.push(g);
  const noMapa = new Set(lista.flatMap((g) => g.membros.map((v) => v.e.id)));
  for (const g of grupos.values()) if (g.membros.length < 2) ficam.push(...g.membros.filter((v) => !noMapa.has(v.e.id)));
  lista.sort((a, b) => b.membros.length - a.membros.length);
  return { circulos: lista, soltos: ficam };
}

/** Sectores largos para os atalhos (o sector gravado é texto livre). */
export const SECTORES = [
  ["Imobiliário e crédito", /imobil|credito|seguro|habita/],
  ["Energia", /energ|solar|eletric/],
  ["Indústria e têxtil", /text|industr|automov|frio|\bavac|molde|metal|serralh|ferrage|calcad|tinta|cortic/],
  ["Tecnologia", /software|ciber|informat|solucoes de ia|tecnolog|\berp\b|digital|\bti\b/],
  ["Consultoria e coaching", /consult|coach|formac/],
  ["Turismo e restauração", /turism|aloj|restaur|snack|hotel|vinho|enolog/],
  ["Comércio e distribuição", /comerc|distrib|bebida|aliment|transport|logist|retalho/],
  ["Eventos e media", /evento|livestream|photobooth|media|marketing|design|publicid/],
  ["Auto e oficinas", /oficina|\bauto\b|roady|automovel/],
  ["Saúde", /medic|saude|clinic|farmac/],
  ["Setor público", /camara|municip|publico|autarq/],
];
export function sectorLargo(e) {
  if (e.tipo !== "empresa" && e.tipo !== "grupo") return null;
  const s = normalizar([e.sector, e.descricao].filter(Boolean).join(" "));
  return SECTORES.find(([, re]) => re.test(s))?.[0] ?? null;
}

/** Pares de entidades que parecem a mesma (nome igual, ignorando acentos e "Lda"/"S.A."). */
const SUFIXOS = /\b(lda|limitada|unipessoal|s\.?a\.?|sa)\b/g;
// Tira acentos, "Lda"/"S.A." e o que estiver entre parênteses ("Ana Lima (Clube)").
export const chaveNome = (n) => normalizar(n).replace(/\([^)]*\)/g, " ").replace(SUFIXOS, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/** Nomes parecidos: iguais depois de limpos, ou (pessoas) o mais curto, com 2+ palavras, está todo no mais longo
 * e começa pelo mesmo nome ("Ivo Lameiro" / "Ivo Paulo Lameiro"). */
export function parecidos(a, b) {
  if (a.tipo !== b.tipo) return false;
  const ka = chaveNome(a.nome), kb = chaveNome(b.nome);
  if (ka === kb) return true;
  if (a.tipo !== "pessoa") return false;
  const [pc, pl] = [ka.split(" "), kb.split(" ")].sort((x, y) => x.length - y.length);
  return pc.length >= 2 && pc[0] === pl[0] && pc.every((p) => pl.includes(p));
}
export function duplicados(entidades, ignorar = new Set()) {
  // Só compara dentro do mesmo balde (pessoas: mesmo primeiro nome; resto: mesmo nome limpo). Rápido com milhares.
  const baldes = new Map();
  for (const e of entidades) {
    if (e.e_eu || e.sem_nome) continue;
    const k = chaveNome(e.nome);
    const b = e.tipo + "|" + (e.tipo === "pessoa" ? k.split(" ")[0] : k);
    if (!baldes.has(b)) baldes.set(b, []);
    baldes.get(b).push(e);
  }
  const pares = [];
  for (const l of baldes.values()) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    if (!parecidos(l[i], l[j])) continue;
    const k = [l[i].id, l[j].id].sort().join("|");
    if (!ignorar.has(k)) pares.push([l[i], l[j]]);
  }
  // Nomes iguais primeiro.
  return pares.sort((x, y) => (chaveNome(y[0].nome) === chaveNome(y[1].nome)) - (chaveNome(x[0].nome) === chaveNome(x[1].nome)));
}
export const chavePar = (a, b) => [a.id, b.id].sort().join("|");
