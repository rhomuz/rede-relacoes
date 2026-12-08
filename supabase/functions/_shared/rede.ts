// Lê a rede do utilizador (com RLS) e transforma-a em texto compacto para a IA.

// deno-lint-ignore no-explicit-any
type Cliente = any;

export interface Entidade {
  id: string; tipo: string; nome: string; sem_nome: boolean;
  descricao: string | null; sector: string | null; notas: string | null; e_eu: boolean;
}
export interface Relacao {
  id: string; origem_id: string; destino_id: string; tipo: string;
  tempo: string; forca: string; contexto: string | null; nota: string | null; data: string | null;
}
export interface Facto { entidade_id: string; texto: string }

export async function lerRede(supabase: Cliente) {
  const [e, r, f] = await Promise.all([
    supabase.from("entidades").select("id,tipo,nome,sem_nome,descricao,sector,notas,e_eu"),
    supabase.from("relacoes").select("id,origem_id,destino_id,tipo,tempo,forca,contexto,nota,data"),
    supabase.from("factos").select("entidade_id,texto"),
  ]);
  for (const x of [e, r, f]) if (x.error) throw new Error(x.error.message);
  return {
    entidades: e.data as Entidade[],
    relacoes: r.data as Relacao[],
    factos: f.data as Facto[],
  };
}

/**
 * Uma linha por entidade: id curto (E1, E2…), tipo, nome, descrição, sector, factos.
 * Devolve também o mapa id curto → uuid, para traduzir a resposta da IA.
 */
export function catalogo(
  rede: Awaited<ReturnType<typeof lerRede>>,
  opts: { comNotas?: boolean; entidades?: Entidade[] } = {},
) {
  const comNotas = opts.comNotas ?? false;
  const curto = new Map<string, string>();
  let n = 0;
  const factosPor = new Map<string, string[]>();
  for (const f of rede.factos) {
    if (!factosPor.has(f.entidade_id)) factosPor.set(f.entidade_id, []);
    factosPor.get(f.entidade_id)!.push(f.texto);
  }
  const texto = (opts.entidades ?? rede.entidades)
    .filter((e) => !e.e_eu)
    .map((e) => {
      const c = "E" + ++n;
      curto.set(c, e.id);
      const partes = [c, e.tipo, e.nome + (e.sem_nome ? " (sem nome)" : "")];
      if (e.descricao) partes.push(e.descricao);
      if (e.sector) partes.push("sector: " + e.sector);
      const fs = factosPor.get(e.id);
      if (fs?.length) partes.push("factos: " + fs.join("; "));
      if (comNotas && e.notas) partes.push("notas: " + e.notas.replace(/\s+/g, " ").slice(0, 300));
      return partes.join(" | ");
    })
    .join("\n");
  return { texto, curto };
}

/** Relações de uma entidade, em texto ("Eu — trabalhou em → Modanet (passado)"). */
export function relacoesDe(rede: Awaited<ReturnType<typeof lerRede>>, id: string, max = 30) {
  const nome = new Map(rede.entidades.map((e) => [e.id, e.nome]));
  return rede.relacoes
    .filter((r) => r.origem_id === id || r.destino_id === id)
    .slice(0, max)
    .map((r) => `${nome.get(r.origem_id)} — ${r.tipo} → ${nome.get(r.destino_id)} (${r.tempo})`)
    .join("\n");
}
