// Lógica do mapa da rede (sem DOM), para poder ser testada em Node.
// Níveis = distância ao utilizador; círculos = grupos automáticos à volta dele;
// disposição = anéis + afastamento de sobreposições; sectores largos; duplicados.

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
export function vizinhos(rede, id, adj = adjacencia(rede.relacoes)) {
  const porId = new Map(rede.entidades.map((e) => [e.id, e]));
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

const FAMILIA = /\b(prim[oa]s?|irm[aã]o?s?|pai|m[aã]e|filh[oa]|tio|tia|sobrinh|cunhad|casad|marido|mulher|av[oó]|madrinha|padrinho)\b/i;
const EX_COLEGA = /trabalhou com/i;

/**
 * Agrupa as ligações diretas do utilizador em círculos, para o mapa não ter dezenas de pontos soltos.
 * Regras (por ordem): família; quem está numa empresa/grupo a que o utilizador também está ligado
 * (ex.: colegas, membros do mesmo clube); ex-colegas; quem partilha uma empresa com outro contacto;
 * empresas e grupos soltos. Círculos com menos de 2 membros desfazem-se.
 */
export function circulos(rede, euId) {
  const adj = adjacencia(rede.relacoes);
  const meus = vizinhos(rede, euId, adj);
  const meusIds = new Set(meus.map((v) => v.e.id));
  const grupos = new Map();
  const junta = (nome, v) => { if (!grupos.has(nome)) grupos.set(nome, { nome, membros: [] }); grupos.get(nome).membros.push(v); };
  const casas = (v) => vizinhos(rede, v.e.id, adj).filter((w) => w.e.tipo !== "pessoa" && w.e.id !== euId);
  // Organizações a que eu estou ligado e quantos contactos meus lá estão.
  const contaOrg = new Map();
  for (const v of meus) if (v.e.tipo === "pessoa") for (const w of casas(v)) if (meusIds.has(w.e.id)) contaOrg.set(w.e.id, (contaOrg.get(w.e.id) ?? 0) + 1);
  const resto = [];
  const cabecas = new Set();
  for (const v of meus) {
    if (v.e.tipo !== "pessoa") { resto.push(v); continue; }
    if (v.rels.some((t) => FAMILIA.test(t))) { junta("Família", v); continue; }
    const org = casas(v).filter((w) => (contaOrg.get(w.e.id) ?? 0) >= 2).sort((a, b) => contaOrg.get(b.e.id) - contaOrg.get(a.e.id))[0];
    if (org) { junta(org.e.nome, v); cabecas.add(org.e.id); continue; }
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
  for (const v of soltos) { const c = casas(v)[0]; if (c) { if (!porCasa.has(c.e.nome)) porCasa.set(c.e.nome, []); porCasa.get(c.e.nome).push(v); } }
  const ficam = [];
  for (const v of soltos) { const c = casas(v)[0]; if (c && porCasa.get(c.e.nome).length >= 2) junta(c.e.nome, v); else ficam.push(v); }
  if (orgsSoltas.length >= 3) grupos.set("Empresas e grupos", { nome: "Empresas e grupos", membros: orgsSoltas }); else ficam.push(...orgsSoltas);
  const lista = [];
  for (const g of grupos.values()) { if (g.membros.length < 2) ficam.push(...g.membros); else lista.push(g); }
  lista.sort((a, b) => b.membros.length - a.membros.length);
  return { circulos: lista, soltos: ficam };
}

/**
 * Posições no mapa (centro = 0,0). Círculos no anel de dentro, pessoas a meio, empresas fora;
 * depois afasta o que se sobrepõe (contando com o nome por baixo de cada ponto).
 * @param {{chave:string, tipo:'circulo'|'pessoa'|'outro', tamanho:number, rotulo:number}[]} itens
 */
export function dispor(itens, W, H) {
  const R = W / 2 - 34;
  const anel = { circulo: R * 0.52, pessoa: R * 0.78, outro: R * 0.95 };
  const circs = itens.filter((i) => i.tipo === "circulo");
  const angC = new Map(circs.map((c, k) => [c.chave, -Math.PI / 2 + (k + 0.5) * (2 * Math.PI / circs.length) + 0.3]));
  const pos = [];
  for (const c of circs) pos.push({ ...c, ang: angC.get(c.chave), r: anel.circulo });
  for (const t of ["pessoa", "outro"]) {
    const l = itens.filter((i) => i.tipo === t);
    l.forEach((i, k) => pos.push({ ...i, ang: -Math.PI / 2 + (k + 0.5) * (2 * Math.PI / l.length) + (t === "outro" ? 0.2 : 0.05), r: anel[t] }));
  }
  pos.forEach((q, i) => {
    q.ang += i * 0.013; // evita pontos exatamente iguais
    q.x = Math.cos(q.ang) * q.r; q.y = Math.sin(q.ang) * q.r; q.r0 = q.r;
    q.raio = Math.max(q.tamanho / 2 + 16, q.rotulo / 2 + 4);
  });
  const raioCentro = 52;
  for (let it = 0; it < 300; it++) {
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
      const a = pos[i], b = pos[j];
      const dx = b.x - a.x, dy = (b.y - a.y) * 1.25; const d = Math.hypot(dx, dy) || 0.01;
      const min = a.raio + b.raio;
      if (d < min) { const m = (min - d) / 2 / d; a.x -= dx * m; a.y -= dy * m / 1.25; b.x += dx * m; b.y += dy * m / 1.25; }
    }
    for (const q of pos) {
      const d = Math.hypot(q.x, q.y) || 0.01; const alvo = Math.max(q.r0, raioCentro + q.raio);
      const nd = d + (alvo - d) * 0.06; q.x *= nd / d; q.y *= nd / d;
      q.x = Math.max(-W / 2 + q.raio + 2, Math.min(W / 2 - q.raio - 2, q.x));
      q.y = Math.max(-H / 2 + q.raio, Math.min(H / 2 - q.raio - 8, q.y));
    }
  }
  return new Map(pos.map((q) => [q.chave, { x: q.x, y: q.y }]));
}

/**
 * Como dispor(), mas itens com o mesmo `grupo` ficam juntos (mancha leve da empresa por trás).
 * Devolve { pos: Map(chave → {x,y}), manchas: [{grupo, x, y, r}] }.
 * @param {{chave:string, tipo:string, tamanho:number, rotulo:number, grupo?:string}[]} itens
 */
export function disporGrupos(itens, W, H) {
  const R = Math.min(W, H) / 2 - 30;
  const grupos = new Map();
  const blocos = []; // por ordem à volta do centro: um grupo inteiro ou um item solto
  for (const it of itens) {
    if (!it.grupo) { blocos.push({ itens: [it], peso: 1 }); continue; }
    if (!grupos.has(it.grupo)) { const b = { grupo: it.grupo, itens: [], peso: 0 }; grupos.set(it.grupo, b); blocos.push(b); }
    grupos.get(it.grupo).itens.push(it);
  }
  for (const b of blocos) if (b.grupo) b.peso = 1.2 + Math.sqrt(b.itens.length) * 1.1;
  // Grupos e soltos alternados, para os grupos não ficarem todos do mesmo lado.
  const gs = blocos.filter((b) => b.grupo).sort((a, b) => b.peso - a.peso), ss = blocos.filter((b) => !b.grupo);
  const ordem = [];
  const passo = gs.length ? Math.max(1, Math.floor(ss.length / gs.length)) : 0;
  let si = 0;
  for (const g of gs) { ordem.push(g); for (let k = 0; k < passo && si < ss.length; k++) ordem.push(ss[si++]); }
  while (si < ss.length) ordem.push(ss[si++]);
  const total = ordem.reduce((s, b) => s + b.peso, 0) || 1;
  const pos = [];
  let acc = 0;
  for (const b of ordem) {
    const ang = -Math.PI / 2 + ((acc + b.peso / 2) / total) * 2 * Math.PI;
    acc += b.peso;
    if (!b.grupo) {
      const it = b.itens[0];
      const r = (it.tipo === "circulo" ? 0.55 : it.tipo === "pessoa" ? 0.8 : 0.95) * R;
      pos.push({ ...it, x: Math.cos(ang) * r, y: Math.sin(ang) * r, r0: r });
      continue;
    }
    const rg = R * 0.62, ax = Math.cos(ang) * rg, ay = Math.sin(ang) * rg;
    b.itens.forEach((it, k) => { // girassol à volta da âncora do grupo
      const d = 15 * Math.sqrt(k + 0.5), a = k * 2.39996;
      pos.push({ ...it, x: ax + Math.cos(a) * d, y: ay + Math.sin(a) * d, r0: null });
    });
  }
  for (const q of pos) q.raio = Math.max(q.tamanho / 2 + 8, (q.rotulo ?? 0) / 2 + 2);
  const raioCentro = 50;
  for (let it = 0; it < 260; it++) {
    const centros = new Map();
    for (const q of pos) if (q.grupo) { const c = centros.get(q.grupo) ?? { x: 0, y: 0, n: 0 }; c.x += q.x; c.y += q.y; c.n++; centros.set(q.grupo, c); }
    for (const q of pos) if (q.grupo) { const c = centros.get(q.grupo); q.x += (c.x / c.n - q.x) * 0.03; q.y += (c.y / c.n - q.y) * 0.03; }
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
      const a = pos[i], b = pos[j];
      const extra = a.grupo !== b.grupo ? 10 : 0; // espaço entre manchas
      const dx = b.x - a.x, dy = (b.y - a.y) * 1.2; const d = Math.hypot(dx, dy) || 0.01;
      const min = a.raio + b.raio + extra;
      if (d < min) { const m = (min - d) / 2 / d; a.x -= dx * m; a.y -= dy * m / 1.2; b.x += dx * m; b.y += dy * m / 1.2; }
    }
    for (const q of pos) {
      const d = Math.hypot(q.x, q.y) || 0.01;
      const alvo = q.r0 != null ? Math.max(q.r0, raioCentro + q.raio) : Math.max(d, raioCentro + 30 + q.raio);
      const nd = d + (alvo - d) * (q.r0 != null ? 0.06 : 1); q.x *= nd / d; q.y *= nd / d;
      q.x = Math.max(-W / 2 + q.raio, Math.min(W / 2 - q.raio, q.x));
      q.y = Math.max(-H / 2 + q.raio, Math.min(H / 2 - q.raio - 8, q.y));
    }
  }
  const manchas = [];
  for (const g of grupos.keys()) {
    const l = pos.filter((q) => q.grupo === g);
    let x = l.reduce((s, q) => s + q.x, 0) / l.length, y = l.reduce((s, q) => s + q.y, 0) / l.length;
    const r = Math.max(...l.map((q) => Math.hypot(q.x - x, q.y - y) + 22));
    // A mancha inteira tem de caber no plano: empurra o grupo para dentro se for preciso.
    const dx = Math.max(0, -W / 2 + 4 - (x - r)) - Math.max(0, x + r - (W / 2 - 4));
    const dy = Math.max(0, -H / 2 + 16 - (y - r)) - Math.max(0, y + r - (H / 2 - 4));
    for (const q of l) { q.x += dx; q.y += dy; }
    x += dx; y += dy;
    manchas.push({ grupo: g, x, y, r });
  }
  return { pos: new Map(pos.map((q) => [q.chave, { x: q.x, y: q.y }])), manchas };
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
  const l = entidades.filter((e) => !e.e_eu && !e.sem_nome);
  const pares = [];
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    if (!parecidos(l[i], l[j])) continue;
    const k = [l[i].id, l[j].id].sort().join("|");
    if (!ignorar.has(k)) pares.push([l[i], l[j]]);
  }
  // Nomes iguais primeiro.
  return pares.sort((x, y) => (chaveNome(y[0].nome) === chaveNome(y[1].nome)) - (chaveNome(x[0].nome) === chaveNome(x[1].nome)));
}
export const chavePar = (a, b) => [a.id, b.id].sort().join("|");
