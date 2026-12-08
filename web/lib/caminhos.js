// Caminhos na rede do utilizador até aos alvos, ordenados por força.
// Puro (sem DOM nem rede) para poder ser testado em Node.

export const PESO_FORCA = { forte: 1, media: 0.6, fraca: 0.3 };
export const PESO_TEMPO = { atual: 1, futuro: 0.9, passado: 0.75 };
// Passar por uma empresa/grupo/local ("ambos trabalharam na Modanet") vale menos que por uma pessoa.
const PESO_NO_INTERMEDIO = { pessoa: 1, empresa: 0.5, grupo: 0.5, local: 0.4 };

export function pesoRelacao(r) {
  return (PESO_FORCA[r.forca] ?? 0.5) * (PESO_TEMPO[r.tempo] ?? 1);
}

/**
 * @param {{entidades: any[], relacoes: any[]}} rede
 * @param {string} euId
 * @param {string[]} alvos ids das entidades-alvo
 * @param {{maxArestas?: number, porAlvo?: number, total?: number}} [opts]
 * @returns {{alvo: string, nos: string[], arestas: any[], pontuacao: number}[]}
 */
export function encontrarCaminhos(rede, euId, alvos, opts = {}) {
  const maxArestas = opts.maxArestas ?? 3;
  const porAlvo = opts.porAlvo ?? 3;
  const total = opts.total ?? 30;
  const tipo = new Map(rede.entidades.map((e) => [e.id, e.tipo]));
  const adj = new Map();
  for (const r of rede.relacoes) {
    for (const [a, b] of [[r.origem_id, r.destino_id], [r.destino_id, r.origem_id]]) {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push({ vizinho: b, rel: r });
    }
  }
  const alvoSet = new Set(alvos);
  const porAlvoRes = new Map();

  // DFS limitada; caminhos simples (sem repetir nós).
  const nos = [euId];
  const arestas = [];
  const visitados = new Set([euId]);
  function dfs(atual, pontuacao) {
    if (arestas.length > 0 && alvoSet.has(atual)) {
      const lista = porAlvoRes.get(atual) ?? [];
      lista.push({ alvo: atual, nos: [...nos], arestas: [...arestas], pontuacao });
      porAlvoRes.set(atual, lista);
      return; // não continua através de um alvo
    }
    if (arestas.length >= maxArestas) return;
    if (arestas.length > 0) pontuacao *= PESO_NO_INTERMEDIO[tipo.get(atual)] ?? 0.5;
    for (const { vizinho, rel } of adj.get(atual) ?? []) {
      if (visitados.has(vizinho)) continue;
      visitados.add(vizinho); nos.push(vizinho); arestas.push(rel);
      dfs(vizinho, pontuacao * pesoRelacao(rel));
      visitados.delete(vizinho); nos.pop(); arestas.pop();
    }
  }
  dfs(euId, 1);

  const ordenar = (a, b) => b.pontuacao - a.pontuacao || a.arestas.length - b.arestas.length;
  const res = [];
  for (const lista of porAlvoRes.values()) {
    // Um caminho por primeiro intermediário: evita 3 variações do mesmo "via Nuno".
    const vistos = new Set();
    for (const c of lista.sort(ordenar)) {
      const chave = c.nos[1];
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      res.push(c);
      if (vistos.size >= porAlvo) break;
    }
  }
  return res.sort(ordenar).slice(0, total);
}

/** Normaliza texto para pesquisa simples (sem acentos, minúsculas). */
export function normalizar(s) {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Pesquisa simples por nome, descrição, sector, notas e factos. */
export function filtrarEntidades(entidades, factos, termo) {
  const t = normalizar(termo).trim();
  if (!t) return entidades;
  const palavras = t.split(/\s+/);
  const factosPor = new Map();
  for (const f of factos) factosPor.set(f.entidade_id, (factosPor.get(f.entidade_id) ?? "") + " " + f.texto);
  return entidades.filter((e) => {
    const alvo = normalizar([e.nome, e.descricao, e.sector, e.notas, factosPor.get(e.id)].join(" "));
    return palavras.every((p) => alvo.includes(p));
  });
}
