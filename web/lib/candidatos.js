// CÓPIA de supabase/functions/_shared/candidatos.js (a app web é publicada sozinha). Um teste garante que são iguais.
// Escolhe as entidades da rede que provavelmente são mencionadas num texto,
// para a IA só receber essas (custo constante, não cresce com a rede).
// JS simples para poder ser testado em Node e usado no Deno.

const VAZIAS = new Set(("que com dos das uma uns umas para por pelo pela pelos pelas mas nem sua seu suas seus meu minha " +
  "meus minhas ele ela eles elas isso esta este essa esse aqui onde quando como muito muitos muitas tambem " +
  "conhece conheci conhecem trabalha trabalhou trabalham trabalhei agora vai foi era sao sou tem ter tinha " +
  "empresa empresas dono donos dona donas ceo diretor diretora chefe malta pessoal grupo junto juntos anos " +
  "sem nome irmao irma primo prima pai mae filho filha amigo amiga").split(/\s+/));

export function normalizar(s) {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function palavras(s) {
  return normalizar(s).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !VAZIAS.has(p));
}

/**
 * @template {{id:string, nome:string, e_eu?:boolean}} T
 * @param {T[]} entidades
 * @param {string} texto
 * @param {number} max
 * @returns {T[]} entidades ordenadas por relevância (até max)
 */
export function candidatos(entidades, texto, max = 40) {
  const pt = new Set(palavras(texto));
  const compacto = normalizar(texto).replace(/[^a-z0-9]/g, "");
  const pontuadas = [];
  for (const e of entidades) {
    if (e.e_eu) continue;
    const pn = palavras(e.nome);
    let pts = 0;
    for (const p of pn) {
      if (pt.has(p)) pts += 2;
      // "nuno" vs "nunos", "lusotrama" vs "luso trama": prefixos de 4+ letras
      else if (p.length >= 4 && [...pt].some((t) => t.length >= 4 && (t.startsWith(p) || p.startsWith(t)))) pts += 1;
    }
    // "solarnorte" no texto vs "Solar Norte" na rede
    const nc = normalizar(e.nome).replace(/[^a-z0-9]/g, "");
    if (nc.length >= 5 && compacto.includes(nc)) pts += 3;
    if (pts > 0) pontuadas.push({ e, pts });
  }
  return pontuadas.sort((a, b) => b.pts - a.pts).slice(0, max).map((x) => x.e);
}

/**
 * Entidades claramente nomeadas no texto: todas as palavras do nome aparecem,
 * ou o nome aparece colado. Serve para responder sem IA a "quem me faz chegar à Tecelvale?".
 * @template {{id:string, nome:string, e_eu?:boolean}} T
 * @param {T[]} entidades
 * @param {string} texto
 * @returns {T[]}
 */
export function mencionadas(entidades, texto) {
  const pt = new Set(palavras(texto));
  const compacto = normalizar(texto).replace(/[^a-z0-9]/g, "");
  return entidades.filter((e) => {
    if (e.e_eu) return false;
    const pn = palavras(e.nome);
    const nc = normalizar(e.nome).replace(/[^a-z0-9]/g, "");
    return (pn.length > 0 && pn.every((p) => pt.has(p))) || (nc.length >= 5 && compacto.includes(nc));
  });
}
